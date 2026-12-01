/**
 * POST { env?, message?, files: [{ path, content | null, rev? }] } — Nuxt
 * Studio's `commitFiles`. Answers once the environment shows the change; 409
 * if a file moved on since it was read (`rev`).
 */
declare const _default: import("h3").EventHandler<import("h3").EventHandlerRequest, Promise<{
    materialized: import("../useContentLive.js").MaterializeOutcome;
    revision: number;
    files: {
        path: string;
        rev: number | null;
    }[];
}>>;
export default _default;
