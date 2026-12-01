import { defineEventHandler, getQuery } from "h3";
import { authorizeLive, useContentLive } from "../useContentLive.js";
export default defineEventHandler(async (event) => {
  await authorizeLive(event, "read");
  const query = getQuery(event);
  return useContentLive().diff(String(query.from || "preview"), String(query.to || "prod"), String(query.prefix || ""));
});
