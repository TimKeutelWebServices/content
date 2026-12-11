/** Nitro's cache key of a path (`defineCachedEventHandler` → `getKey`, nitropack/runtime/internal/cache). */
export declare function pageCacheKey(path: string): string;
/** Does the storage key belong to one of `pageKeys`? Headers named in `varies` follow the path as further segments. */
export declare function isKeyOf(storageKey: string, pageKeys: Set<string>): boolean;
export interface CachedRoute {
    value?: {
        headers?: Record<string, unknown>;
    };
}
/** A rendered page, as opposed to the data routes a render reads (image sizes, icons) — those stay. */
export declare function isPage(entry: CachedRoute): boolean;
/**
 * Lists derived from the content (sitemap and the sources it reads, feeds,
 * llms.txt): one stale answer is already wrong, and they are cheap to build —
 * dropped, not marked. Other JSON is left alone: an app caches expensive
 * lookups there that a content change does not touch.
 */
export declare function isDerivedList(storageKey: string, entry: CachedRoute): boolean;
/** The paths of a sitemap's pages (files such as images or nested sitemaps left out). */
export declare function sitemapPaths(xml: string): string[];
