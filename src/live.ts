/**
 * Live content tooling — `@nuxt/content/live` (Node only). See POSTGRES-LIVE.md.
 *
 * `generateDump()` runs exactly the parser `nuxt build` runs (same transformers,
 * same MDC options, same hooks) by loading Nuxt without building it, and
 * returns the SQL statements per collection. `applyDump()` writes them into
 * the production database, together with the copy Nuxt Studio loads as its
 * baseline. Together they replace "the build imports its dump" when
 * `content.live` is on.
 */
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'pathe'
import { loadNuxt } from '@nuxt/kit'
import { LIVE_DUMP_TABLE } from './runtime/internal/live'

export { LIVE_DUMP_TABLE }

export interface GenerateDumpOptions {
  /** Root of the Nuxt app whose content should be parsed. */
  cwd: string
  /** Extra Nuxt config overrides (e.g. a different content directory). */
  overrides?: Record<string, unknown>
}

/** SQL statements per collection, each ending in ` -- <hash>` like the build dump. */
export type CollectionDump = Record<string, string[]>

export async function generateDump(options: GenerateDumpOptions): Promise<CollectionDump> {
  const buildDir = await mkdtemp(join(tmpdir(), 'nuxt-content-live-'))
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
  }
}

export interface ApplyDumpOptions {
  /** PostgreSQL connection string. */
  url: string
  /** Only these collections (default: all in the dump). */
  collections?: string[]
}

export interface ApplyDumpResult {
  collections: Record<string, number>
}

/**
 * Writes a dump into PostgreSQL, one transaction per collection: recreate the
 * table, insert the rows, record the checksum, and store the statements in
 * `_nuxt_content_live_dump` for Nuxt Studio.
 *
 * The database needs the "C" collation to sort text like SQLite; the
 * `datetime` domain is created here if missing.
 */
export async function applyDump(dump: CollectionDump, options: ApplyDumpOptions): Promise<ApplyDumpResult> {
  const { default: pg } = await import('pg')
  const client = new pg.Client({ connectionString: options.url })
  await client.connect()
  const result: ApplyDumpResult = { collections: {} }
  try {
    await client.query(`DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'datetime') THEN
        CREATE DOMAIN datetime AS text;
      END IF;
    END $$;`)
    await client.query(`CREATE TABLE IF NOT EXISTS ${LIVE_DUMP_TABLE} (
      collection text NOT NULL, seq int NOT NULL, statement text NOT NULL,
      PRIMARY KEY (collection, seq))`)

    const names = options.collections ?? Object.keys(dump)
    for (const name of names) {
      const statements = dump[name]
      if (!statements) {
        throw new Error(`[nuxt-content-live] collection "${name}" is not in the dump`)
      }
      await client.query('BEGIN')
      try {
        for (const statement of statements) {
          const sql = statement.replace(/ -- [\w-]+$/, '')
          // The dump assumes an empty info table; replace this collection's row.
          if (sql.startsWith('INSERT INTO _content_info ')) {
            const id = sql.match(/VALUES \('([^']+)'/)?.[1]
            if (id) {
              await client.query('DELETE FROM _content_info WHERE id = $1', [id])
            }
          }
          await client.query(sql)
        }
        await client.query(`DELETE FROM ${LIVE_DUMP_TABLE} WHERE collection = $1`, [name])
        for (const [seq, statement] of statements.entries()) {
          await client.query(`INSERT INTO ${LIVE_DUMP_TABLE} (collection, seq, statement) VALUES ($1, $2, $3)`, [name, seq, statement])
        }
        await client.query('COMMIT')
        result.collections[name] = statements.length
      }
      catch (error) {
        await client.query('ROLLBACK')
        throw error
      }
    }
  }
  finally {
    await client.end()
  }
  return result
}
