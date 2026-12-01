import { promisify } from 'node:util'
import { gzip } from 'node:zlib'
import { eventHandler, getRouterParam, setHeader } from 'h3'
import { useStorage } from 'nitropack/runtime'
import type { RuntimeConfig } from '@nuxt/content'
import loadDatabaseAdapter from '../../internal/database.server'
import { LIVE_DUMP_TABLE } from '../../internal/live'
import { useRuntimeConfig } from '#imports'

const compress = promisify(gzip)

export default eventHandler(async (event) => {
  const collection = getRouterParam(event, 'collection')! || event.path?.split('/')?.[2] || ''
  setHeader(event, 'Content-Type', 'text/plain')

  // Live content: the dump Nuxt Studio loads as its baseline comes from the
  // database (written by `nuxt-content-live materialize`), not from the build.
  const conf = useRuntimeConfig().content as RuntimeConfig['content']
  if (conf.live) {
    setHeader(event, 'Cache-Control', 'no-store')
    const rows = await loadDatabaseAdapter(conf)
      .all<{ statement: string }>(`SELECT statement FROM ${LIVE_DUMP_TABLE} WHERE collection = ? ORDER BY seq`, [collection])
      .catch(() => [] as { statement: string }[])
    if (rows.length) {
      return (await compress(JSON.stringify(rows.map(r => r.statement)))).toString('base64')
    }
  }

  const data = await useStorage().getItem(`build:content:database.compressed.mjs`) || ''
  if (data) {
    const lineStart = `export const ${collection} = "`
    const content = String(data).split('\n').find(line => line.startsWith(lineStart))
    if (content) {
      return content
        .substring(lineStart.length, content.length - 1)
    }
  }

  return await import('#content/dump').then(m => m[collection])
})
