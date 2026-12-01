import { defineEventHandler, readBody } from 'h3'
import { authorizeLive, useContentLive } from '../useContentLive'

/** POST { from?, to?, paths?, message? } — make `to` equal to `from`, then rebuild `to`. */
export default defineEventHandler(async (event) => {
  const auth = await authorizeLive(event, 'promote')
  const body = await readBody<{ from?: string, to?: string, paths?: string[], message?: string }>(event) || {}
  return useContentLive().promote(body.from || 'preview', body.to || 'prod', { paths: body.paths, author: auth.author, message: body.message })
})
