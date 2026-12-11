import { hash } from "nitropack/runtime/internal/hash";
export function pageCacheKey(path) {
  let pathname;
  try {
    pathname = decodeURI(path.split(/[?#]/)[0]).replace(/\W/g, "").slice(0, 16) || "index";
  } catch {
    pathname = "-";
  }
  return `${pathname}.${hash(path)}`;
}
export function isKeyOf(storageKey, pageKeys) {
  return storageKey.replace(/\.json$/, "").split(":").some((segment) => pageKeys.has(segment));
}
function contentType(entry) {
  const header = Object.entries(entry.value?.headers ?? {}).find(([name]) => name.toLowerCase() === "content-type");
  return String(header?.[1] ?? "");
}
export function isPage(entry) {
  return contentType(entry).startsWith("text/html");
}
export function isDerivedList(storageKey, entry) {
  return /^(?:text\/(?:xml|plain)|application\/.*xml)/.test(contentType(entry)) || storageKey.split(":").some((segment) => segment.startsWith("__sitemap__"));
}
export function sitemapPaths(xml) {
  return [...new Set([...xml.matchAll(/<loc>https?:\/\/[^/<]+(\/[^<]*)?<\/loc>/g)].map((m) => m[1] || "/"))].filter((p) => !/\.\w+$/.test(p));
}
