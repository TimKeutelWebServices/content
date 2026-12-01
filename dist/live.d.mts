export { LIVE_DUMP_TABLE } from '../dist/runtime/internal/live.js';

interface GenerateDumpOptions {
    /** Root of the Nuxt app whose content should be parsed. */
    cwd: string;
    /** Extra Nuxt config overrides (e.g. a different content directory). */
    overrides?: Record<string, unknown>;
}
/** SQL statements per collection, each ending in ` -- <hash>` like the build dump. */
type CollectionDump = Record<string, string[]>;
declare function generateDump(options: GenerateDumpOptions): Promise<CollectionDump>;
interface ApplyDumpOptions {
    /** PostgreSQL connection string. */
    url: string;
    /** Only these collections (default: all in the dump). */
    collections?: string[];
}
interface ApplyDumpResult {
    collections: Record<string, number>;
}
/**
 * Writes a dump into PostgreSQL, one transaction per collection: recreate the
 * table, insert the rows, record the checksum, and store the statements in
 * `_nuxt_content_live_dump` for Nuxt Studio.
 *
 * The database needs the "C" collation to sort text like SQLite; the
 * `datetime` domain is created here if missing.
 */
declare function applyDump(dump: CollectionDump, options: ApplyDumpOptions): Promise<ApplyDumpResult>;

export { applyDump, generateDump };
export type { ApplyDumpOptions, ApplyDumpResult, CollectionDump, GenerateDumpOptions };
