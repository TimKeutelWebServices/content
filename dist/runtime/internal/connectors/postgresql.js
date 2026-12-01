import pg from "pg";
import { ENSURE_DATETIME_DOMAIN, isDDL, numberPlaceholders, sqliteNullOrdering } from "./postgresql-sql.js";
pg.types.setTypeParser(20, (value) => Number.parseInt(value, 10));
export default function postgresqlConnector(opts) {
  const env = process.env.NUXT_CONTENT_LIVE_ENV;
  const pool = new pg.Pool({
    ..."url" in opts ? { connectionString: opts.url } : opts,
    max: Number(process.env.NUXT_CONTENT_DATABASE_POOL_MAX || "max" in opts && opts.max || 10),
    ...env && /^[a-z][a-z0-9_]{0,30}$/.test(env) ? { options: `-c search_path=${env},public` } : {}
  });
  let ready;
  let ddl = Promise.resolve();
  async function query(sql, params = []) {
    ready ||= pool.query(ENSURE_DATETIME_DOMAIN).catch(() => {
    });
    await ready;
    const text = sqliteNullOrdering(params.length ? numberPlaceholders(sql) : sql);
    if (isDDL(text)) {
      const run = ddl.then(() => pool.query(text, params));
      ddl = run.catch(() => {
      });
      return run;
    }
    return pool.query(text, params);
  }
  function prepare(sql) {
    let bound = [];
    const stmt = {
      bind(...params) {
        bound = params;
        return stmt;
      },
      all: (...params) => query(sql, params.length ? params : bound).then((r) => r.rows),
      get: (...params) => query(sql, params.length ? params : bound).then((r) => r.rows[0]),
      run: (...params) => query(sql, params.length ? params : bound).then((r) => ({ success: true, changes: r.rowCount }))
    };
    return stmt;
  }
  return {
    name: "nuxt-content-postgresql",
    dialect: "postgresql",
    getInstance: () => pool,
    exec: (sql) => query(sql),
    prepare,
    dispose: () => pool.end()
  };
}
