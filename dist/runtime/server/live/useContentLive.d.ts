import type { H3Event } from 'h3';
import { type CommitOptions, type FileChange } from '../../internal/live-store.js';
export type LiveAction = 'read' | 'write' | 'promote' | 'invalidate';
export interface LiveAuthorizeContext {
    event: H3Event;
    action: LiveAction;
    /** Set to true by a `content:live:authorize` hook to allow the request. */
    allowed: boolean;
    /** Who is acting — recorded as revision author. */
    author?: string;
}
/** The environment this server renders (NUXT_CONTENT_LIVE_ENV, default `prod`). */
export declare function currentLiveEnv(): string;
/**
 * Lets the request through if it carries NUXT_CONTENT_LIVE_TOKEN or a
 * `content:live:authorize` hook allows it (e.g. a valid Nuxt Studio session).
 * Answers 404 otherwise, so the routes don't reveal they exist.
 */
export declare function authorizeLive(event: H3Event, action: LiveAction): Promise<LiveAuthorizeContext>;
export interface MaterializeOutcome {
    ok: boolean;
    env: string;
    revision?: number;
    ms?: number;
    error?: string;
    invalidated: string[];
}
export declare function materializeEnv(env: string): Promise<MaterializeOutcome>;
/**
 * Brings this server's page cache in line with the content that was just
 * materialized: pages are marked stale (served once more while they re-render)
 * and warmed, lists derived from the content are dropped, and so is every page
 * that is not in the new sitemap — a deleted or hidden entry answers with what
 * the app says about a missing page right away, not with its old content.
 */
export declare function markCacheStale(): Promise<{
    marked: number;
    removed: number;
    warming: number;
}>;
export declare function useContentLive(): {
    env: string;
    pool: import("pg").Pool;
    getFile(env: string, path: string): Promise<import("../../internal/live-store.js").StoredFile | null>;
    listFiles(env: string, prefix?: string): Promise<Omit<import("../../internal/live-store.js").StoredFile, "content">[]>;
    history: (env: string, path?: string, limit?: number) => Promise<import("../../internal/live-store.js").Revision[]>;
    diff: (from: string, to: string, prefix?: string) => Promise<import("../../internal/live-store.js").DiffEntry[]>;
    /** Store the changes, then rebuild `env` (awaited) — returns once the pages show them. */
    commit(env: string, changes: FileChange[], options?: CommitOptions): Promise<{
        materialized: MaterializeOutcome;
        revision: number;
        files: {
            path: string;
            rev: number | null;
        }[];
    }>;
    promote(from: string, to: string, options?: CommitOptions & {
        paths?: string[];
    }): Promise<{
        materialized: MaterializeOutcome | null;
        diff: import("../../internal/live-store.js").DiffEntry[];
        revision: number;
        files: {
            path: string;
            rev: number | null;
        }[];
    }>;
    materialize: typeof materializeEnv;
    status(env: string): Promise<{
        env: string;
        revision: number;
        materializedRevision: number;
        materializedAt: string | null;
        upToDate: boolean;
    }>;
};
