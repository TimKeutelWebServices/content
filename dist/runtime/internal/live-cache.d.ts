/** Nitro's cache key of a path (`defineCachedEventHandler` → `getKey`, nitropack/runtime/internal/cache). */
export declare function pageCacheKey(path: string): string;
/** Does the storage key belong to one of `pageKeys`? Headers named in `varies` follow the path as further segments. */
export declare function isKeyOf(storageKey: string, pageKeys: Set<string>): boolean;
/**
 * Lists derived from the content (sitemap and its sources, feeds, llms.txt):
 * one stale answer is already wrong, and they are cheap to build — dropped, not
 * marked.
 */
export declare function isDerivedList(entry: {
    value?: {
        headers?: Record<string, unknown>;
    };
}): boolean;
/** The paths of a sitemap's pages (files such as images or nested sitemaps left out). */
export declare function sitemapPaths(xml: string): string[];
