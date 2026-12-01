import pg from 'pg'
import type { Connector, Primitive } from 'db0'
import { ENSURE_DATETIME_DOMAIN, isDDL, numberPlaceholders, sqliteNullOrdering } from './postgresql-sql'

/**
 * PostgreSQL connector for Nuxt Content (replaces `db0/connectors/postgresql`).
 *
 * Differences to the db0 connector, each one found by rendering a real site
 * against both SQLite and PostgreSQL and diffing every page:
 *
 * - placeholders are numbered outside string literals only (db0 corrupted
 *   every `?` in content, e.g. `send?phone=` → `send$2phone=`);
 * - a `pg.Pool` instead of one shared `pg.Client` (db0 serialised every query
 *   of the process over a single connection);
 * - SQLite semantics the generated SQL relies on: a `datetime` domain, NULL
 *   ordering, COUNT as number, and serialised DDL.
 *
 * Text ordering matches SQLite only if the database uses the "C" collation
 * (`CREATE DATABASE … TEMPLATE template0 LC_COLLATE 'C' LC_CTYPE 'C'`).
 */

// int8 (COUNT(*)) arrives as string by default; SQLite returns a number.
pg.types.setTypeParser(20, (value: string) => Number.parseInt(value, 10))

type Options = { url: string } | pg.PoolConfig

export default function postgresqlConnector(opts: Options): Connector<pg.Pool> {
  // Live content: one schema per environment (POSTGRES-LIVE.md); `public`
  // stays on the path for the `datetime` domain.
  const env = process.env.NUXT_CONTENT_LIVE_ENV
  const pool = new pg.Pool({
    ...('url' in opts ? { connectionString: opts.url } : opts),
    max: Number(process.env.NUXT_CONTENT_DATABASE_POOL_MAX || ('max' in opts && opts.max) || 10),
    ...(env && /^[a-z][a-z0-9_]{0,30}$/.test(env) ? { options: `-c search_path=${env},public` } : {}),
  })

  let ready: Promise<unknown> | undefined
  let ddl: Promise<unknown> = Promise.resolve()

  async function query(sql: string, params: Primitive[] = []) {
    ready ||= pool.query(ENSURE_DATETIME_DOMAIN).catch(() => {})
    await ready
    const text = sqliteNullOrdering(params.length ? numberPlaceholders(sql) : sql)
    if (isDDL(text)) {
      const run = ddl.then(() => pool.query(text, params))
      ddl = run.catch(() => {})
      return run
    }
    return pool.query(text, params)
  }

  function prepare(sql: string) {
    let bound: Primitive[] = []
    const stmt = {
      bind(...params: Primitive[]) {
        bound = params
        return stmt
      },
      all: (...params: Primitive[]) => query(sql, params.length ? params : bound).then(r => r.rows),
      get: (...params: Primitive[]) => query(sql, params.length ? params : bound).then(r => r.rows[0]),
      run: (...params: Primitive[]) => query(sql, params.length ? params : bound).then(r => ({ success: true, changes: r.rowCount })),
    }
    return stmt
  }

  return {
    name: 'nuxt-content-postgresql',
    dialect: 'postgresql',
    getInstance: () => pool,
    exec: (sql: string) => query(sql),
    prepare,
    dispose: () => pool.end(),
  } as unknown as Connector<pg.Pool>
}
