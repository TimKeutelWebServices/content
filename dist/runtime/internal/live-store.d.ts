/**
 * Content store for live content (see POSTGRES-LIVE.md).
 *
 * Every environment (e.g. `preview`, `prod`) is one PostgreSQL schema holding
 * the raw files — the source of truth — plus Nuxt Content's own tables, which
 * the materializer derives from those files. Shared by the CLI and the server
 * routes; no Nuxt import here.
 */
import type pg from 'pg';
export declare const FILES_TABLE = "_nuxt_content_live_files";
export declare const REVISIONS_TABLE = "_nuxt_content_live_revisions";
export declare const STATE_TABLE = "_nuxt_content_live_state";
/** Environment names become schema names — keep them to plain identifiers. */
export declare function assertEnv(env: string): string;
/** Store paths are relative to the content directory, never absolute or escaping it. */
export declare function assertPath(path: string): string;
type Queryable = Pick<pg.Pool | pg.PoolClient | pg.Client, 'query'>;
export interface StoredFile {
    path: string;
    content: string;
    rev: number;
    updatedAt: string;
    updatedBy: string | null;
}
export interface FileChange {
    path: string;
    content: string | null;
    rev?: number;
}
export interface CommitOptions {
    author?: string;
    message?: string;
}
export interface DiffEntry {
    path: string;
    status: 'added' | 'modified' | 'deleted';
    fromRev: number | null;
    toRev: number | null;
}
export interface Revision {
    id: number;
    path: string;
    content: string | null;
    rev: number;
    author: string | null;
    message: string | null;
    createdAt: string;
}
export declare class ConflictError extends Error {
    path: string;
    expected: number | undefined;
    actual: number | null;
    constructor(path: string, expected: number | undefined, actual: number | null);
}
export declare function ensureStore(db: Queryable, env: string): Promise<void>;
export declare function getFile(db: Queryable, env: string, path: string): Promise<StoredFile | null>;
export declare function listFiles(db: Queryable, env: string, prefix?: string): Promise<Omit<StoredFile, 'content'>[]>;
export declare function exportFiles(db: Queryable, env: string): Promise<{
    path: string;
    content: string;
}[]>;
export declare function getState(db: Queryable, env: string, key: string): Promise<string | null>;
export declare function setState(db: Queryable, env: string, key: string, value: string): Promise<void>;
/** Monotonic counter of changes per environment; the materializer records which one it built. */
export declare function currentRevision(db: Queryable, env: string): Promise<number>;
/**
 * Writes files in one transaction. `content: null` deletes. With `rev` set the
 * write is refused if the stored file has moved on (optimistic locking);
 * a new file expects no stored file (`rev` 0 or omitted).
 */
export declare function commitFiles(pool: pg.Pool, env: string, changes: FileChange[], options?: CommitOptions): Promise<{
    revision: number;
    files: {
        path: string;
        rev: number | null;
    }[];
}>;
/** What would change in `to` if `from` were promoted onto it (content comparison, not revisions). */
export declare function diffEnvironments(db: Queryable, from: string, to: string, prefix?: string): Promise<DiffEntry[]>;
/** Makes `to` equal to `from` (all differing files, or only `paths`), recorded as revisions in `to`. */
export declare function promote(pool: pg.Pool, from: string, to: string, options?: CommitOptions & {
    paths?: string[];
}): Promise<{
    diff: DiffEntry[];
    revision: number;
    files: {
        path: string;
        rev: number | null;
    }[];
}>;
export declare function history(db: Queryable, env: string, path?: string, limit?: number): Promise<Revision[]>;
/** Imports files (first migration). With `ifEmpty` nothing happens once the environment holds any file. */
export declare function seedFiles(pool: pg.Pool, env: string, files: {
    path: string;
    content: string;
}[], options?: CommitOptions & {
    ifEmpty?: boolean;
}): Promise<{
    seeded: number;
    skipped: boolean;
}>;
export {};
