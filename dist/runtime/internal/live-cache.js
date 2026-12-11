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
export function isDerivedList(entry) {
  return /^(?:text\/(?:xml|plain)|application\/.*(?:xml|json))/.test(String(entry.value?.headers?.["content-type"] ?? ""));
}
export function sitemapPaths(xml) {
  return [...new Set([...xml.matchAll(/<loc>https?:\/\/[^/<]+(\/[^<]*)?<\/loc>/g)].map((m) => m[1] || "/"))].filter((p) => !/\.\w+$/.test(p));
}
