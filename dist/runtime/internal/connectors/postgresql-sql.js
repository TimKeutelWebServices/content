export function numberPlaceholders(sql) {
  let out = "";
  let n = 0;
  let quote = null;
  for (let i = 0; i < sql.length; i++) {
    const c = sql[i];
    if (quote) {
      out += c;
      if (c === quote) {
        if (sql[i + 1] === quote) {
          out += sql[++i];
        } else {
          quote = null;
        }
      }
      continue;
    }
    if (c === "'" || c === '"') {
      quote = c;
      out += c;
      continue;
    }
    out += c === "?" ? `$${++n}` : c;
  }
  return out;
}
export function sqliteNullOrdering(sql) {
  const at = sql.lastIndexOf(" ORDER BY ");
  if (at === -1) {
    return sql;
  }
  const tail = sql.slice(at).replace(/("[^"]+"|\w+) (ASC|DESC)\b(?! NULLS)/g, (_m, field, dir) => `${field} ${dir} NULLS ${dir === "ASC" ? "FIRST" : "LAST"}`);
  return sql.slice(0, at) + tail;
}
export function isDDL(sql) {
  return /^\s*(?:CREATE|DROP|ALTER)\s/i.test(sql);
}
export const ENSURE_DATETIME_DOMAIN = `DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace WHERE t.typname = 'datetime' AND n.nspname = 'public') THEN
    CREATE DOMAIN public.datetime AS text;
  END IF;
END $$;`;
