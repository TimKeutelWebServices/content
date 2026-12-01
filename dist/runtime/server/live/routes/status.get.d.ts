/** GET ?env= — store revision vs. the revision the tables were last built from. */
declare const _default: import("h3").EventHandler<import("h3").EventHandlerRequest, Promise<{
    env: string;
    revision: number;
    materializedRevision: number;
    materializedAt: string | null;
    upToDate: boolean;
}>>;
export default _default;
