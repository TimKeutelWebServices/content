import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'pathe';
import { loadNuxt } from '@nuxt/kit';
import { LIVE_DUMP_TABLE } from '../dist/runtime/internal/live.js';
export { LIVE_DUMP_TABLE } from '../dist/runtime/internal/live.js';

async function generateDump(options) {
  const buildDir = await mkdtemp(join(tmpdir(), "nuxt-content-live-"));
  const nuxt = await loadNuxt({
    cwd: options.cwd,
    dev: false,
    ready: true,
    overrides: { logLevel: "silent", ...options.overrides, buildDir }
  });
  try {
    const template = nuxt.options.build.templates.find((t) => t.filename === "content/sql_dump.txt");
    const dump = template?.options?.manifest?.dump;
    if (!dump) {
      throw new Error("[nuxt-content-live] no content dump found \u2014 is @nuxt/content installed in this app?");
    }
    return structuredClone(dump);
  } finally {
    await nuxt.close();
    await rm(buildDir, { recursive: true, force: true });
  }
}
async function applyDump(dump, options) {
  const { default: pg } = await import('pg');
  const client = new pg.Client({ connectionString: options.url });
  await client.connect();
  const result = { collections: {} };
  try {
    await client.query(`DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'datetime') THEN
        CREATE DOMAIN datetime AS text;
      END IF;
    END $$;`);
    await client.query(`CREATE TABLE IF NOT EXISTS ${LIVE_DUMP_TABLE} (
      collection text NOT NULL, seq int NOT NULL, statement text NOT NULL,
      PRIMARY KEY (collection, seq))`);
    const names = options.collections ?? Object.keys(dump);
    for (const name of names) {
      const statements = dump[name];
      if (!statements) {
        throw new Error(`[nuxt-content-live] collection "${name}" is not in the dump`);
      }
      await client.query("BEGIN");
      try {
        for (const statement of statements) {
          const sql = statement.replace(/ -- [\w-]+$/, "");
          if (sql.startsWith("INSERT INTO _content_info ")) {
            const id = sql.match(/VALUES \('([^']+)'/)?.[1];
            if (id) {
              await client.query("DELETE FROM _content_info WHERE id = $1", [id]);
            }
          }
          await client.query(sql);
        }
        await client.query(`DELETE FROM ${LIVE_DUMP_TABLE} WHERE collection = $1`, [name]);
        for (const [seq, statement] of statements.entries()) {
          await client.query(`INSERT INTO ${LIVE_DUMP_TABLE} (collection, seq, statement) VALUES ($1, $2, $3)`, [name, seq, statement]);
        }
        await client.query("COMMIT");
        result.collections[name] = statements.length;
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      }
    }
  } finally {
    await client.end();
  }
  return result;
}

export { applyDump, generateDump };
