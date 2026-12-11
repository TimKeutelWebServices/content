/** POST (token only) — this server's cached pages are stale; called after its environment was rebuilt. */
declare const _default: import("h3").EventHandler<import("h3").EventHandlerRequest, Promise<{
    marked: number;
    removed: number;
    warming: number;
}>>;
export default _default;
