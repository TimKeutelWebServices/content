import { createError, defineEventHandler, getQuery } from "h3";
import { authorizeLive, useContentLive } from "../useContentLive.js";
export default defineEventHandler(async (event) => {
  await authorizeLive(event, "read");
  const live = useContentLive();
  const query = getQuery(event);
  const env = String(query.env || live.env);
  if (query.path) {
    const file = await live.getFile(env, String(query.path));
    if (!file) {
      throw createError({ statusCode: 404, statusMessage: "file not found" });
    }
    return file;
  }
  return live.listFiles(env, String(query.prefix || ""));
});
