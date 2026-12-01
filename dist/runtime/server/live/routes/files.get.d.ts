/** GET ?path=<content path>[&env=] — raw file + rev (Nuxt Studio's `fetchFile`), or ?prefix= for a listing. */
declare const _default: import("h3").EventHandler<import("h3").EventHandlerRequest, Promise<import("../../../internal/live-store.js").StoredFile | Omit<import("../../../internal/live-store.js").StoredFile, "content">[]>>;
export default _default;
