import { defineEventHandler, getQuery } from 'h3'
import { authorizeLive, useContentLive } from '../useContentLive'

/** GET ?from=preview&to=prod — files that differ (what a promote would change). */
export default defineEventHandler(async (event) => {
  await authorizeLive(event, 'read')
  const query = getQuery(event)
  return useContentLive().diff(String(query.from || 'preview'), String(query.to || 'prod'), String(query.prefix || ''))
})
