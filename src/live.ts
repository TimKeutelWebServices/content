/**
 * Live content tooling — `@nuxt/content/live` (Node only). See POSTGRES-LIVE.md.
 *
 * - `generateDump()` runs exactly the parser `nuxt build` runs (same
 *   transformers, MDC options and hooks) by loading Nuxt without building it.
 * - `applyDump()` writes those statements into one environment (= schema).
 * - `materialize()` does both from the files stored in the database.
 * - `seedFromDirectory()` / `exportToDirectory()` move files between disk and
 *   the store (first migration, local development, archive).
 */
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'pathe'
import { glob } from 'tinyglobby'
import { loadNuxt } from '@nuxt/kit'
import type pg from 'pg'
import { LIVE_DUMP_TABLE } from './runtime/internal/live'
import { assertEnv, currentRevision, ensureStore, exportFiles, seedFiles, setState } from './runtime/internal/live-store'

export * from './runtime/internal/live-store'
export { LIVE_DUMP_TABLE }

/** SQL statements per collection, each ending in ` -- <hash>` like the build dump. */
export type CollectionDump = Record<string, string[]>

export interface GenerateDumpOptions {
  /** Root of the Nuxt app whose content should be parsed. */
  cwd: string
  /** Parse this directory instead of `<cwd>/content` (NUXT_CONTENT_LIVE_SOURCE_DIR). */
  sourceDir?: string
  /** Extra Nuxt config overrides. */
  overrides?: Record<string, unknown>
}

export async function generateDump(options: GenerateDumpOptions): Promise<CollectionDump> {
  const buildDir = await mkdtemp(join(tmpdir(), 'nuxt-content-live-build-'))
  const previousSource = process.env.NUXT_CONTENT_LIVE_SOURCE_DIR
  if (options.sourceDir) {
    process.env.NUXT_CONTENT_LIVE_SOURCE_DIR = options.sourceDir
  }
  const nuxt = await loadNuxt({
    cwd: options.cwd,
    dev: false,
    ready: true,
    overrides: { logLevel: 'silent', ...options.overrides, buildDir },
  })
  try {
    // Nuxt Content parses every file in `modules:done` and keeps the result on
    // the raw-dump template's options (utils/templates.ts → rawSQLDumpTemplate).
    const template = nuxt.options.build.templates.find(t => t.filename === 'content/sql_dump.txt')
    const dump = (template?.options as { manifest?: { dump?: CollectionDump } } | undefined)?.manifest?.dump
    if (!dump) {
      throw new Error('[nuxt-content-live] no content dump found — is @nuxt/content installed in this app?')
    }
    return structuredClone(dump)
  }
  finally {
    await nuxt.close()
    await rm(buildDir, { recursive: true, force: true })
    if (options.sourceDir) {
      if (previousSource === undefined) {
        delete process.env.NUXT_CONTENT_LIVE_SOURCE_DIR
      }
      else {
        process.env.NUXT_CONTENT_LIVE_SOURCE_DIR = previousSource
      }
    }
  }
}

export async function createPool(url: string): Promise<pg.Pool> {
  const { default: pgModule } = await import('pg')
  return new pgModule.Pool({ connectionString: url, max: 2 })
}

/** One materialization at a time per database: the parser's cache file and the tables are shared. */
async function withLock<T>(pool: pg.Pool, fn: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect()
  try {
    await client.query(`SELECT pg_advisory_lock(hashtext('nuxt-content-live'))`)
    return await fn(client)
  }
  finally {
    await client.query(`SELECT pg_advisory_unlock(hashtext('nuxt-content-live'))`).catch(() => {})
    client.release()
  }
}

export interface ApplyDumpOptions {
  /** Target environment (schema). */
  env: string
  /** Only these collections (default: all in the dump). */
  collections?: string[]
}

/**
 * Writes a dump into one environment, one transaction per collection:
 * recreate the table, insert the rows, record the checksum, and store the
 * statements in `_nuxt_content_live_dump` for Nuxt Studio. Readers see the old
 * or the new collection, never half of it.
 */
export async function applyDump(db: pg.PoolClient | pg.Client, dump: CollectionDump, options: ApplyDumpOptions): Promise<Record<string, number>> {
  const env = assertEnv(options.env)
  await ensureStore(db, env)
  await db.query(`SET search_path TO ${env}, public`)
  await db.query(`CREATE TABLE IF NOT EXISTS ${LIVE_DUMP_TABLE} (
    collection text NOT NULL, seq int NOT NULL, statement text NOT NULL,
    PRIMARY KEY (collection, seq))`)

  const result: Record<string, number> = {}
  for (const name of options.collections ?? Object.keys(dump)) {
    const statements = dump[name]
    if (!statements) {
      throw new Error(`[nuxt-content-live] collection "${name}" is not in the dump`)
    }
    await db.query('BEGIN')
    try {
      for (const statement of statements) {
        const sql = statement.replace(/ -- [\w-]+$/, '')
        // The dump assumes an empty info table; replace this collection's row.
        if (sql.startsWith('INSERT INTO _content_info ')) {
          const id = sql.match(/VALUES \('([^']+)'/)?.[1]
          if (id) {
            await db.query('DELETE FROM _content_info WHERE id = $1', [id])
          }
        }
        await db.query(sql)
      }
      await db.query(`DELETE FROM ${LIVE_DUMP_TABLE} WHERE collection = $1`, [name])
      for (const [seq, statement] of statements.entries()) {
        await db.query(`INSERT INTO ${LIVE_DUMP_TABLE} (collection, seq, statement) VALUES ($1, $2, $3)`, [name, seq, statement])
      }
      await db.query('COMMIT')
      result[name] = statements.length
    }
    catch (error) {
      await db.query('ROLLBACK')
      throw error
    }
  }
  await db.query('SET search_path TO DEFAULT')
  return result
}

export interface MaterializeOptions {
  /** Root of the Nuxt app (source + node_modules). */
  cwd: string
  /** PostgreSQL connection string (without search_path). */
  url: string
  env: string
  /** Parse the files on disk instead of the stored ones (first deploy, tests). */
  fromDisk?: boolean
}

export interface MaterializeResult {
  env: string
  revision: number
  collections: Record<string, number>
  ms: number
}

/** Stored files → Nuxt Content tables of one environment. */
export async function materialize(options: MaterializeOptions): Promise<MaterializeResult> {
  const started = performance.now()
  const env = assertEnv(options.env)
  const pool = await createPool(options.url)
  try {
    return await withLock(pool, async (client) => {
      await ensureStore(client, env)
      const revision = await currentRevision(client, env)
      let sourceDir: string | undefined
      if (!options.fromDisk) {
        sourceDir = await mkdtemp(join(tmpdir(), `nuxt-content-live-${env}-`))
        for (const file of await exportFiles(client, env)) {
          const target = join(sourceDir, file.path)
          await mkdir(dirname(target), { recursive: true })
          await writeFile(target, file.content)
        }
      }
      try {
        const dump = await generateDump({ cwd: options.cwd, sourceDir })
        const collections = await applyDump(client, dump, { env })
        await setState(client, env, 'materialized_revision', String(revision))
        await setState(client, env, 'materialized_at', new Date().toISOString())
        return { env, revision, collections, ms: Math.round(performance.now() - started) }
      }
      finally {
        if (sourceDir) {
          await rm(sourceDir, { recursive: true, force: true })
        }
      }
    })
  }
  finally {
    await pool.end()
  }
}

export interface SeedOptions {
  url: string
  env: string
  /** Directory the store paths are relative to (usually `<app>/content`). */
  dir: string
  /** Globs relative to `dir` (default: everything). */
  include?: string[]
  /** Do nothing once the environment holds any file. */
  ifEmpty?: boolean
}

/** Files on disk → store (the first migration). Content is stored byte for byte. */
export async function seedFromDirectory(options: SeedOptions) {
  const keys = await glob(options.include ?? ['**/*'], { cwd: options.dir, dot: true, onlyFiles: true })
  const files = await Promise.all(keys.sort().map(async path => ({ path, content: await readFile(join(options.dir, path), 'utf8') })))
  const pool = await createPool(options.url)
  try {
    return { files: files.length, ...await seedFiles(pool, assertEnv(options.env), files, { ifEmpty: options.ifEmpty }) }
  }
  finally {
    await pool.end()
  }
}

/** Store → files on disk (local development, archive). */
export async function exportToDirectory(options: { url: string, env: string, dir: string }) {
  const pool = await createPool(options.url)
  try {
    const files = await exportFiles(pool, assertEnv(options.env))
    for (const file of files) {
      const target = join(options.dir, file.path)
      await mkdir(dirname(target), { recursive: true })
      await writeFile(target, file.content)
    }
    return { files: files.length }
  }
  finally {
    await pool.end()
  }
}
