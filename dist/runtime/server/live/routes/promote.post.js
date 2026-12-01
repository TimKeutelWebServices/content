import { defineEventHandler, readBody } from "h3";
import { authorizeLive, useContentLive } from "../useContentLive.js";
export default defineEventHandler(async (event) => {
  const auth = await authorizeLive(event, "promote");
  const body = await readBody(event) || {};
  return useContentLive().promote(body.from || "preview", body.to || "prod", { paths: body.paths, author: auth.author, message: body.message });
});
