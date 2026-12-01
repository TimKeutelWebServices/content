import pg from 'pg';
export { LIVE_DUMP_TABLE } from '../dist/runtime/internal/live.js';
export * from '../dist/runtime/internal/live-store.js';

/** SQL statements per collection, each ending in ` -- <hash>` like the build dump. */
type CollectionDump = Record<string, string[]>;
interface GenerateDumpOptions {
    /** Root of the Nuxt app whose content should be parsed. */
    cwd: string;
    /** Parse this directory instead of `<cwd>/content` (NUXT_CONTENT_LIVE_SOURCE_DIR). */
    sourceDir?: string;
    /** Extra Nuxt config overrides. */
    overrides?: Record<string, unknown>;
}
declare function generateDump(options: GenerateDumpOptions): Promise<CollectionDump>;
declare function createPool(url: string): Promise<pg.Pool>;
interface ApplyDumpOptions {
    /** Target environment (schema). */
    env: string;
    /** Only these collections (default: all in the dump). */
    collections?: string[];
}
/**
 * Writes a dump into one environment, one transaction per collection:
 * recreate the table, insert the rows, record the checksum, and store the
 * statements in `_nuxt_content_live_dump` for Nuxt Studio. Readers see the old
 * or the new collection, never half of it.
 */
declare function applyDump(db: pg.PoolClient | pg.Client, dump: CollectionDump, options: ApplyDumpOptions): Promise<Record<string, number>>;
interface MaterializeOptions {
    /** Root of the Nuxt app (source + node_modules). */
    cwd: string;
    /** PostgreSQL connection string (without search_path). */
    url: string;
    env: string;
    /** Parse the files on disk instead of the stored ones (first deploy, tests). */
    fromDisk?: boolean;
}
interface MaterializeResult {
    env: string;
    revision: number;
    collections: Record<string, number>;
    ms: number;
}
/** Stored files → Nuxt Content tables of one environment. */
declare function materialize(options: MaterializeOptions): Promise<MaterializeResult>;
interface SeedOptions {
    url: string;
    env: string;
    /** Directory the store paths are relative to (usually `<app>/content`). */
    dir: string;
    /** Globs relative to `dir` (default: everything). */
    include?: string[];
    /** Do nothing once the environment holds any file. */
    ifEmpty?: boolean;
}
/** Files on disk → store (the first migration). Content is stored byte for byte. */
declare function seedFromDirectory(options: SeedOptions): Promise<{
    seeded: number;
    skipped: boolean;
    files: number;
}>;
/** Store → files on disk (local development, archive). */
declare function exportToDirectory(options: {
    url: string;
    env: string;
    dir: string;
}): Promise<{
    files: number;
}>;

export { applyDump, createPool, exportToDirectory, generateDump, materialize, seedFromDirectory };
export type { ApplyDumpOptions, CollectionDump, GenerateDumpOptions, MaterializeOptions, MaterializeResult, SeedOptions };
