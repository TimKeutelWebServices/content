/**
 * Content store for live content (see POSTGRES-LIVE.md).
 *
 * Every environment (e.g. `preview`, `prod`) is one PostgreSQL schema holding
 * the raw files — the source of truth — plus Nuxt Content's own tables, which
 * the materializer derives from those files. Shared by the CLI and the server
 * routes; no Nuxt import here.
 */
import type pg from 'pg'

export const FILES_TABLE = '_nuxt_content_live_files'
export const REVISIONS_TABLE = '_nuxt_content_live_revisions'
export const STATE_TABLE = '_nuxt_content_live_state'

/** Bad input from a request — answered with 400 (h3 reads `statusCode`). */
function invalid(message: string): Error {
  return Object.assign(new Error(`[nuxt-content-live] ${message}`), { statusCode: 400, statusMessage: message })
}

/** Environment names become schema names — keep them to plain identifiers. */
export function assertEnv(env: string): string {
  if (!/^[a-z][a-z0-9_]{0,30}$/.test(env)) {
    throw invalid(`invalid environment name "${env}"`)
  }
  return env
}

/** Store paths are relative to the content directory, never absolute or escaping it. */
export function assertPath(path: string): string {
  const clean = path.replace(/^\/+/, '')
  if (!clean || clean.split('/').some(part => part === '..' || part === '') || clean.includes('\0')) {
    throw invalid(`invalid content path "${path}"`)
  }
  return clean
}

type Queryable = Pick<pg.Pool | pg.PoolClient | pg.Client, 'query'>

export interface StoredFile { path: string, content: string, rev: number, updatedAt: string, updatedBy: string | null }
export interface FileChange { path: string, content: string | null, rev?: number }
export interface CommitOptions { author?: string, message?: string }
export interface DiffEntry { path: string, status: 'added' | 'modified' | 'deleted', fromRev: number | null, toRev: number | null }
export interface Revision { id: number, path: string, content: string | null, rev: number, author: string | null, message: string | null, createdAt: string }

export class ConflictError extends Error {
  constructor(public path: string, public expected: number | undefined, public actual: number | null) {
    super(`[nuxt-content-live] "${path}" changed meanwhile (expected rev ${expected ?? 'none'}, found ${actual ?? 'none'})`)
  }
}

export async function ensureStore(db: Queryable, env: string): Promise<void> {
  const s = assertEnv(env)
  await db.query(`DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace WHERE t.typname = 'datetime' AND n.nspname = 'public') THEN
      CREATE DOMAIN public.datetime AS text;
    END IF;
  END $$;`)
  await db.query(`CREATE SCHEMA IF NOT EXISTS ${s}`)
  await db.query(`CREATE TABLE IF NOT EXISTS ${s}.${FILES_TABLE} (
    path text PRIMARY KEY,
    content text NOT NULL,
    rev integer NOT NULL,
    updated_at timestamptz NOT NULL DEFAULT now(),
    updated_by text)`)
  await db.query(`CREATE TABLE IF NOT EXISTS ${s}.${REVISIONS_TABLE} (
    id bigserial PRIMARY KEY,
    path text NOT NULL,
    content text,
    rev integer NOT NULL,
    author text,
    message text,
    created_at timestamptz NOT NULL DEFAULT now())`)
  await db.query(`CREATE INDEX IF NOT EXISTS ${REVISIONS_TABLE}_path ON ${s}.${REVISIONS_TABLE} (path, id)`)
  await db.query(`CREATE TABLE IF NOT EXISTS ${s}.${STATE_TABLE} (key text PRIMARY KEY, value text NOT NULL)`)
}

const fileColumns = `path, content, rev, updated_at AS "updatedAt", updated_by AS "updatedBy"`

export async function getFile(db: Queryable, env: string, path: string): Promise<StoredFile | null> {
  const { rows } = await db.query(`SELECT ${fileColumns} FROM ${assertEnv(env)}.${FILES_TABLE} WHERE path = $1`, [assertPath(path)])
  return rows[0] ?? null
}

export async function listFiles(db: Queryable, env: string, prefix = ''): Promise<Omit<StoredFile, 'content'>[]> {
  const { rows } = await db.query(
    `SELECT path, rev, updated_at AS "updatedAt", updated_by AS "updatedBy" FROM ${assertEnv(env)}.${FILES_TABLE}
     WHERE starts_with(path, $1) ORDER BY path COLLATE "C"`, [prefix])
  return rows
}

export async function exportFiles(db: Queryable, env: string): Promise<{ path: string, content: string }[]> {
  const { rows } = await db.query(`SELECT path, content FROM ${assertEnv(env)}.${FILES_TABLE} ORDER BY path COLLATE "C"`)
  return rows
}

export async function getState(db: Queryable, env: string, key: string): Promise<string | null> {
  const { rows } = await db.query(`SELECT value FROM ${assertEnv(env)}.${STATE_TABLE} WHERE key = $1`, [key])
  return rows[0]?.value ?? null
}

export async function setState(db: Queryable, env: string, key: string, value: string): Promise<void> {
  await db.query(`INSERT INTO ${assertEnv(env)}.${STATE_TABLE} (key, value) VALUES ($1, $2)
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, [key, value])
}

/** Monotonic counter of changes per environment; the materializer records which one it built. */
export async function currentRevision(db: Queryable, env: string): Promise<number> {
  const { rows } = await db.query(`SELECT coalesce(max(id), 0)::int AS id FROM ${assertEnv(env)}.${REVISIONS_TABLE}`)
  return rows[0].id
}

/**
 * Writes files in one transaction. `content: null` deletes. With `rev` set the
 * write is refused if the stored file has moved on (optimistic locking);
 * a new file expects no stored file (`rev` 0 or omitted).
 */
export async function commitFiles(pool: pg.Pool, env: string, changes: FileChange[], options: CommitOptions = {}): Promise<{ revision: number, files: { path: string, rev: number | null }[] }> {
  const s = assertEnv(env)
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const result: { path: string, rev: number | null }[] = []
    for (const change of changes) {
      const path = assertPath(change.path)
      const { rows } = await client.query(`SELECT rev, content FROM ${s}.${FILES_TABLE} WHERE path = $1 FOR UPDATE`, [path])
      const current = rows[0] as { rev: number, content: string } | undefined
      // Already in the wanted state: a no-op, never a conflict. This makes a
      // retried save idempotent — when the first attempt was stored but its
      // response never reached the editor (connection cut), the retry still
      // carries the old rev and would otherwise be rejected as a conflict.
      if (change.content === null ? !current : current?.content === change.content) {
        result.push({ path, rev: current?.rev ?? null })
        continue
      }
      if (change.rev !== undefined && (current?.rev ?? 0) !== change.rev) {
        throw new ConflictError(path, change.rev, current?.rev ?? null)
      }
      if (change.content === null) {
        if (!current) {
          result.push({ path, rev: null })
          continue
        }
        await client.query(`DELETE FROM ${s}.${FILES_TABLE} WHERE path = $1`, [path])
        await client.query(`INSERT INTO ${s}.${REVISIONS_TABLE} (path, content, rev, author, message) VALUES ($1, NULL, $2, $3, $4)`,
          [path, current.rev + 1, options.author ?? null, options.message ?? null])
        result.push({ path, rev: null })
        continue
      }
      const rev = (current?.rev ?? 0) + 1
      await client.query(`INSERT INTO ${s}.${FILES_TABLE} (path, content, rev, updated_at, updated_by) VALUES ($1, $2, $3, now(), $4)
        ON CONFLICT (path) DO UPDATE SET content = EXCLUDED.content, rev = EXCLUDED.rev, updated_at = now(), updated_by = EXCLUDED.updated_by`,
      [path, change.content, rev, options.author ?? null])
      await client.query(`INSERT INTO ${s}.${REVISIONS_TABLE} (path, content, rev, author, message) VALUES ($1, $2, $3, $4, $5)`,
        [path, change.content, rev, options.author ?? null, options.message ?? null])
      result.push({ path, rev })
    }
    await client.query('COMMIT')
    return { revision: await currentRevision(pool, env), files: result }
  }
  catch (error) {
    await client.query('ROLLBACK')
    throw error
  }
  finally {
    client.release()
  }
}

/** What would change in `to` if `from` were promoted onto it (content comparison, not revisions). */
export async function diffEnvironments(db: Queryable, from: string, to: string, prefix = ''): Promise<DiffEntry[]> {
  const f = assertEnv(from)
  const t = assertEnv(to)
  const { rows } = await db.query(`
    SELECT coalesce(a.path, b.path) AS path,
      CASE WHEN b.path IS NULL THEN 'added' WHEN a.path IS NULL THEN 'deleted' ELSE 'modified' END AS status,
      a.rev AS "fromRev", b.rev AS "toRev"
    FROM ${f}.${FILES_TABLE} a FULL OUTER JOIN ${t}.${FILES_TABLE} b ON a.path = b.path
    WHERE (a.path IS NULL OR b.path IS NULL OR a.content <> b.content)
      AND starts_with(coalesce(a.path, b.path), $1)
    ORDER BY coalesce(a.path, b.path) COLLATE "C"`, [prefix])
  return rows
}

/** Makes `to` equal to `from` (all differing files, or only `paths`), recorded as revisions in `to`. */
export async function promote(pool: pg.Pool, from: string, to: string, options: CommitOptions & { paths?: string[] } = {}) {
  const diff = await diffEnvironments(pool, from, to)
  const wanted = options.paths ? new Set(options.paths.map(assertPath)) : null
  const selected = diff.filter(d => !wanted || wanted.has(d.path))
  const changes: FileChange[] = []
  for (const entry of selected) {
    const source = entry.status === 'deleted' ? null : await getFile(pool, from, entry.path)
    changes.push({ path: entry.path, content: source?.content ?? null })
  }
  const result = changes.length
    ? await commitFiles(pool, to, changes, { author: options.author, message: options.message ?? `promote ${from} → ${to}` })
    : { revision: await currentRevision(pool, to), files: [] }
  return { ...result, diff: selected }
}

export async function history(db: Queryable, env: string, path?: string, limit = 50): Promise<Revision[]> {
  const params: unknown[] = [limit]
  const where = path ? (params.push(assertPath(path)), 'WHERE path = $2') : ''
  const { rows } = await db.query(`SELECT id::int, path, content, rev, author, message, created_at AS "createdAt"
    FROM ${assertEnv(env)}.${REVISIONS_TABLE} ${where} ORDER BY id DESC LIMIT $1`, params)
  return rows
}

/** Imports files (first migration). With `ifEmpty` nothing happens once the environment holds any file. */
export async function seedFiles(pool: pg.Pool, env: string, files: { path: string, content: string }[], options: CommitOptions & { ifEmpty?: boolean } = {}) {
  await ensureStore(pool, env)
  if (options.ifEmpty) {
    const { rows } = await pool.query(`SELECT count(*)::int AS n FROM ${assertEnv(env)}.${FILES_TABLE}`)
    if (rows[0].n > 0) {
      return { seeded: 0, skipped: true }
    }
  }
  const { files: written } = await commitFiles(pool, env, files.map(f => ({ path: f.path, content: f.content })), { author: options.author ?? 'seed', message: options.message ?? 'seed from files' })
  return { seeded: written.length, skipped: false }
}
