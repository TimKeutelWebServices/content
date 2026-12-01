import { defineEventHandler, getQuery } from "h3";
import { authorizeLive, useContentLive } from "../useContentLive.js";
export default defineEventHandler(async (event) => {
  await authorizeLive(event, "read");
  const live = useContentLive();
  return live.status(String(getQuery(event).env || live.env));
});
