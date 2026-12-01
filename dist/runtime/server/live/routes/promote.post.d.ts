/** POST { from?, to?, paths?, message? } — make `to` equal to `from`, then rebuild `to`. */
declare const _default: import("h3").EventHandler<import("h3").EventHandlerRequest, Promise<{
    materialized: import("../useContentLive.js").MaterializeOutcome | null;
    diff: import("../../../internal/live-store.js").DiffEntry[];
    revision: number;
    files: {
        path: string;
        rev: number | null;
    }[];
}>>;
export default _default;
