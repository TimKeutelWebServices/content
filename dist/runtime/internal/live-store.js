export const FILES_TABLE = "_nuxt_content_live_files";
export const REVISIONS_TABLE = "_nuxt_content_live_revisions";
export const STATE_TABLE = "_nuxt_content_live_state";
function invalid(message) {
  return Object.assign(new Error(`[nuxt-content-live] ${message}`), { statusCode: 400, statusMessage: message });
}
export function assertEnv(env) {
  if (!/^[a-z][a-z0-9_]{0,30}$/.test(env)) {
    throw invalid(`invalid environment name "${env}"`);
  }
  return env;
}
export function assertPath(path) {
  const clean = path.replace(/^\/+/, "");
  if (!clean || clean.split("/").some((part) => part === ".." || part === "") || clean.includes("\0")) {
    throw invalid(`invalid content path "${path}"`);
  }
  return clean;
}
export class ConflictError extends Error {
  constructor(path, expected, actual) {
    super(`[nuxt-content-live] "${path}" changed meanwhile (expected rev ${expected ?? "none"}, found ${actual ?? "none"})`);
    this.path = path;
    this.expected = expected;
    this.actual = actual;
  }
}
export async function ensureStore(db, env) {
  const s = assertEnv(env);
  await db.query(`DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace WHERE t.typname = 'datetime' AND n.nspname = 'public') THEN
      CREATE DOMAIN public.datetime AS text;
    END IF;
  END $$;`);
  await db.query(`CREATE SCHEMA IF NOT EXISTS ${s}`);
  await db.query(`CREATE TABLE IF NOT EXISTS ${s}.${FILES_TABLE} (
    path text PRIMARY KEY,
    content text NOT NULL,
    rev integer NOT NULL,
    updated_at timestamptz NOT NULL DEFAULT now(),
    updated_by text)`);
  await db.query(`CREATE TABLE IF NOT EXISTS ${s}.${REVISIONS_TABLE} (
    id bigserial PRIMARY KEY,
    path text NOT NULL,
    content text,
    rev integer NOT NULL,
    author text,
    message text,
    created_at timestamptz NOT NULL DEFAULT now())`);
  await db.query(`CREATE INDEX IF NOT EXISTS ${REVISIONS_TABLE}_path ON ${s}.${REVISIONS_TABLE} (path, id)`);
  await db.query(`CREATE TABLE IF NOT EXISTS ${s}.${STATE_TABLE} (key text PRIMARY KEY, value text NOT NULL)`);
}
const fileColumns = `path, content, rev, updated_at AS "updatedAt", updated_by AS "updatedBy"`;
export async function getFile(db, env, path) {
  const { rows } = await db.query(`SELECT ${fileColumns} FROM ${assertEnv(env)}.${FILES_TABLE} WHERE path = $1`, [assertPath(path)]);
  return rows[0] ?? null;
}
export async function listFiles(db, env, prefix = "") {
  const { rows } = await db.query(
    `SELECT path, rev, updated_at AS "updatedAt", updated_by AS "updatedBy" FROM ${assertEnv(env)}.${FILES_TABLE}
     WHERE starts_with(path, $1) ORDER BY path COLLATE "C"`,
    [prefix]
  );
  return rows;
}
export async function exportFiles(db, env) {
  const { rows } = await db.query(`SELECT path, content FROM ${assertEnv(env)}.${FILES_TABLE} ORDER BY path COLLATE "C"`);
  return rows;
}
export async function getState(db, env, key) {
  const { rows } = await db.query(`SELECT value FROM ${assertEnv(env)}.${STATE_TABLE} WHERE key = $1`, [key]);
  return rows[0]?.value ?? null;
}
export async function setState(db, env, key, value) {
  await db.query(`INSERT INTO ${assertEnv(env)}.${STATE_TABLE} (key, value) VALUES ($1, $2)
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, [key, value]);
}
export async function currentRevision(db, env) {
  const { rows } = await db.query(`SELECT coalesce(max(id), 0)::int AS id FROM ${assertEnv(env)}.${REVISIONS_TABLE}`);
  return rows[0].id;
}
export async function commitFiles(pool, env, changes, options = {}) {
  const s = assertEnv(env);
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = [];
    for (const change of changes) {
      const path = assertPath(change.path);
      const { rows } = await client.query(`SELECT rev, content FROM ${s}.${FILES_TABLE} WHERE path = $1 FOR UPDATE`, [path]);
      const current = rows[0];
      if (change.content === null ? !current : current?.content === change.content) {
        result.push({ path, rev: current?.rev ?? null });
        continue;
      }
      if (change.rev !== void 0 && (current?.rev ?? 0) !== change.rev) {
        throw new ConflictError(path, change.rev, current?.rev ?? null);
      }
      if (change.content === null) {
        if (!current) {
          result.push({ path, rev: null });
          continue;
        }
        await client.query(`DELETE FROM ${s}.${FILES_TABLE} WHERE path = $1`, [path]);
        await client.query(
          `INSERT INTO ${s}.${REVISIONS_TABLE} (path, content, rev, author, message) VALUES ($1, NULL, $2, $3, $4)`,
          [path, current.rev + 1, options.author ?? null, options.message ?? null]
        );
        result.push({ path, rev: null });
        continue;
      }
      const rev = (current?.rev ?? 0) + 1;
      await client.query(
        `INSERT INTO ${s}.${FILES_TABLE} (path, content, rev, updated_at, updated_by) VALUES ($1, $2, $3, now(), $4)
        ON CONFLICT (path) DO UPDATE SET content = EXCLUDED.content, rev = EXCLUDED.rev, updated_at = now(), updated_by = EXCLUDED.updated_by`,
        [path, change.content, rev, options.author ?? null]
      );
      await client.query(
        `INSERT INTO ${s}.${REVISIONS_TABLE} (path, content, rev, author, message) VALUES ($1, $2, $3, $4, $5)`,
        [path, change.content, rev, options.author ?? null, options.message ?? null]
      );
      result.push({ path, rev });
    }
    await client.query("COMMIT");
    return { revision: await currentRevision(pool, env), files: result };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
export async function diffEnvironments(db, from, to, prefix = "") {
  const f = assertEnv(from);
  const t = assertEnv(to);
  const { rows } = await db.query(`
    SELECT coalesce(a.path, b.path) AS path,
      CASE WHEN b.path IS NULL THEN 'added' WHEN a.path IS NULL THEN 'deleted' ELSE 'modified' END AS status,
      a.rev AS "fromRev", b.rev AS "toRev"
    FROM ${f}.${FILES_TABLE} a FULL OUTER JOIN ${t}.${FILES_TABLE} b ON a.path = b.path
    WHERE (a.path IS NULL OR b.path IS NULL OR a.content <> b.content)
      AND starts_with(coalesce(a.path, b.path), $1)
    ORDER BY coalesce(a.path, b.path) COLLATE "C"`, [prefix]);
  return rows;
}
export async function promote(pool, from, to, options = {}) {
  const diff = await diffEnvironments(pool, from, to);
  const wanted = options.paths ? new Set(options.paths.map(assertPath)) : null;
  const selected = diff.filter((d) => !wanted || wanted.has(d.path));
  const changes = [];
  for (const entry of selected) {
    const source = entry.status === "deleted" ? null : await getFile(pool, from, entry.path);
    changes.push({ path: entry.path, content: source?.content ?? null });
  }
  const result = changes.length ? await commitFiles(pool, to, changes, { author: options.author, message: options.message ?? `promote ${from} \u2192 ${to}` }) : { revision: await currentRevision(pool, to), files: [] };
  return { ...result, diff: selected };
}
export async function history(db, env, path, limit = 50) {
  const params = [limit];
  const where = path ? (params.push(assertPath(path)), "WHERE path = $2") : "";
  const { rows } = await db.query(`SELECT id::int, path, content, rev, author, message, created_at AS "createdAt"
    FROM ${assertEnv(env)}.${REVISIONS_TABLE} ${where} ORDER BY id DESC LIMIT $1`, params);
  return rows;
}
export async function seedFiles(pool, env, files, options = {}) {
  await ensureStore(pool, env);
  if (options.ifEmpty) {
    const { rows } = await pool.query(`SELECT count(*)::int AS n FROM ${assertEnv(env)}.${FILES_TABLE}`);
    if (rows[0].n > 0) {
      return { seeded: 0, skipped: true };
    }
  }
  const { files: written } = await commitFiles(pool, env, files.map((f) => ({ path: f.path, content: f.content })), { author: options.author ?? "seed", message: options.message ?? "seed from files" });
  return { seeded: written.length, skipped: false };
}
