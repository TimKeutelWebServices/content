/**
 * SQL rewrites that make PostgreSQL answer Nuxt Content's queries the way
 * SQLite does. Kept free of any driver import so it can be unit-tested.
 *
 * Nuxt Content generates its SQL (dump and query builder) in the SQLite
 * dialect and writes values inline. The stock `db0/connectors/postgresql`
 * (0.3.4) turns every `?` into `$n` — including those inside string
 * literals — which corrupts any content containing a question mark.
 */

/**
 * `?` → `$1, $2, …`, but never inside '…' literals ('' is an escaped quote)
 * or "…" identifiers. Only call this when parameters are actually bound.
 */
export function numberPlaceholders(sql: string): string {
  let out = ''
  let n = 0
  let quote: string | null = null
  for (let i = 0; i < sql.length; i++) {
    const c = sql[i]!
    if (quote) {
      out += c
      if (c === quote) {
        if (sql[i + 1] === quote) {
          out += sql[++i]
        }
        else {
          quote = null
        }
      }
      continue
    }
    if (c === '\'' || c === '"') {
      quote = c
      out += c
      continue
    }
    out += c === '?' ? `$${++n}` : c
  }
  return out
}

/**
 * SQLite treats NULL as the smallest value (first on ASC, last on DESC);
 * PostgreSQL does the opposite. Rewrites the trailing ORDER BY clause the
 * query builder emits (`"field" ASC|DESC, …`) to spell SQLite's order out.
 */
export function sqliteNullOrdering(sql: string): string {
  const at = sql.lastIndexOf(' ORDER BY ')
  if (at === -1) {
    return sql
  }
  const tail = sql.slice(at).replace(/("[^"]+"|\w+) (ASC|DESC)\b(?! NULLS)/g, (_m, field: string, dir: string) =>
    `${field} ${dir} NULLS ${dir === 'ASC' ? 'FIRST' : 'LAST'}`)
  return sql.slice(0, at) + tail
}

/** DDL that must not run concurrently (parallel CREATE TABLE IF NOT EXISTS collides in pg_type). */
export function isDDL(sql: string): boolean {
  return /^\s*(?:CREATE|DROP|ALTER)\s/i.test(sql)
}

/**
 * The dump declares SQLite's `DATETIME`, which PostgreSQL lacks. A domain over
 * `text` stores and sorts the values exactly as SQLite does
 * (`YYYY-MM-DD HH:MM:SS`, compared as text).
 */
export const ENSURE_DATETIME_DOMAIN = `DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace WHERE t.typname = 'datetime' AND n.nspname = 'public') THEN
    CREATE DOMAIN public.datetime AS text;
  END IF;
END $$;`
