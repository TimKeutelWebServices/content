/**
 * Which entries of Nitro's route cache survive a content change (pure — used by
 * `markCacheStale()` in ../server/live/useContentLive).
 *
 * A changed page may be served stale once more while it re-renders. A *deleted*
 * one must not: its re-render fails with a 404, Nitro never stores an answer
 * >= 400, and with `swr` the old page would be served from then on forever.
 */
import { hash } from 'nitropack/runtime/internal/hash'

/** Nitro's cache key of a path (`defineCachedEventHandler` → `getKey`, nitropack/runtime/internal/cache). */
export function pageCacheKey(path: string): string {
  let pathname: string
  try {
    pathname = decodeURI(path.split(/[?#]/)[0]!).replace(/\W/g, '').slice(0, 16) || 'index'
  }
  catch {
    pathname = '-'
  }
  return `${pathname}.${hash(path)}`
}

/** Does the storage key belong to one of `pageKeys`? Headers named in `varies` follow the path as further segments. */
export function isKeyOf(storageKey: string, pageKeys: Set<string>): boolean {
  return storageKey.replace(/\.json$/, '').split(':').some(segment => pageKeys.has(segment))
}

/**
 * Lists derived from the content (sitemap and its sources, feeds, llms.txt):
 * one stale answer is already wrong, and they are cheap to build — dropped, not
 * marked.
 */
export function isDerivedList(entry: { value?: { headers?: Record<string, unknown> } }): boolean {
  return /^(?:text\/(?:xml|plain)|application\/.*(?:xml|json))/.test(String(entry.value?.headers?.['content-type'] ?? ''))
}

/** The paths of a sitemap's pages (files such as images or nested sitemaps left out). */
export function sitemapPaths(xml: string): string[] {
  return [...new Set([...xml.matchAll(/<loc>https?:\/\/[^/<]+(\/[^<]*)?<\/loc>/g)].map(m => m[1] || '/'))]
    .filter(p => !/\.\w+$/.test(p))
}
