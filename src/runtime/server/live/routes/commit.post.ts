import { createError, defineEventHandler, readBody } from 'h3'
import { ConflictError, type FileChange } from '../../../internal/live-store'
import { authorizeLive, useContentLive } from '../useContentLive'

/**
 * POST { env?, message?, files: [{ path, content | null, rev? }] } — Nuxt
 * Studio's `commitFiles`. Answers once the environment shows the change; 409
 * if a file moved on since it was read (`rev`).
 */
export default defineEventHandler(async (event) => {
  const auth = await authorizeLive(event, 'write')
  const body = await readBody<{ env?: string, message?: string, files?: FileChange[] }>(event)
  if (!Array.isArray(body?.files) || !body.files.length) {
    throw createError({ statusCode: 400, statusMessage: 'files required' })
  }
  const live = useContentLive()
  try {
    return await live.commit(body.env || live.env, body.files, { author: auth.author, message: body.message })
  }
  catch (error) {
    if (error instanceof ConflictError) {
      throw createError({ statusCode: 409, statusMessage: error.message, data: { path: error.path, expected: error.expected, actual: error.actual } })
    }
    throw error
  }
})
