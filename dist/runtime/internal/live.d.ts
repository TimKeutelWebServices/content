/**
 * Shared names for live content (see POSTGRES-LIVE.md).
 *
 * The table deliberately does not start with `_content_`: that prefix maps a
 * table to a collection (`refineContentFields`), and a collection named `dump`
 * would collide.
 */
export declare const LIVE_DUMP_TABLE = "_nuxt_content_live_dump";
