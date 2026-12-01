import { defineEventHandler } from 'h3'
import { authorizeLive, markCacheStale } from '../useContentLive'

/** POST (token only) — this server's cached pages are stale; called after its environment was rebuilt. */
export default defineEventHandler(async (event) => {
  await authorizeLive(event, 'invalidate')
  return markCacheStale()
})
