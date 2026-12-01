#!/usr/bin/env node
// nuxt-content-live — live content tooling. See POSTGRES-LIVE.md.
//
//   nuxt-content-live materialize [--cwd <app>] [--url <postgres-url>] [--collections a,b] [--dry-run]
//
// Parses the app's content with the build's own parser and writes it into the
// production database (tables + Nuxt Studio baseline). --url defaults to
// NUXT_CONTENT_DATABASE_URL. --dry-run only prints the statement counts.
import { resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { applyDump, generateDump } from '../dist/live.mjs'

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    'cwd': { type: 'string', default: process.cwd() },
    'url': { type: 'string', default: process.env.NUXT_CONTENT_DATABASE_URL },
    'collections': { type: 'string' },
    'dry-run': { type: 'boolean', default: false },
  },
})

if (positionals[0] !== 'materialize') {
  console.error('usage: nuxt-content-live materialize [--cwd <app>] [--url <postgres-url>] [--collections a,b] [--dry-run]')
  process.exit(2)
}

const started = performance.now()
const dump = await generateDump({ cwd: resolve(values.cwd) })
const collections = values.collections?.split(',').map(s => s.trim()).filter(Boolean)
const counts = Object.fromEntries(Object.entries(dump)
  .filter(([name]) => !collections || collections.includes(name))
  .map(([name, list]) => [name, list.length]))

if (values['dry-run']) {
  console.log(JSON.stringify({ dryRun: true, collections: counts }, null, 2))
  process.exit(0)
}
if (!values.url) {
  console.error('nuxt-content-live: no database — pass --url or set NUXT_CONTENT_DATABASE_URL')
  process.exit(2)
}

const result = await applyDump(dump, { url: values.url, collections })
console.log(JSON.stringify({ ...result, ms: Math.round(performance.now() - started) }, null, 2))
