import { defineEventHandler } from "h3";
import { authorizeLive, markCacheStale } from "../useContentLive.js";
export default defineEventHandler(async (event) => {
  await authorizeLive(event, "invalidate");
  return markCacheStale();
});
