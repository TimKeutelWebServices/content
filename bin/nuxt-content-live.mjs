#!/usr/bin/env node
// nuxt-content-live — live content tooling. See POSTGRES-LIVE.md.
//
//   nuxt-content-live materialize --env <env> [--from-disk] [--cwd <app>] [--url <postgres-url>]
//   nuxt-content-live seed        --env <env> [--include "site/**" --include ".studio/**"] [--if-empty] [--dir <content-dir>]
//   nuxt-content-live export      --env <env> --dir <target-dir>
//   nuxt-content-live diff        --from preview --to prod
//   nuxt-content-live promote     --from preview --to prod [--path a.md --path b.md]
//
// --url defaults to NUXT_CONTENT_DATABASE_URL, --env to NUXT_CONTENT_LIVE_ENV,
// --cwd to the current directory, --dir to <cwd>/content.
import { resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { createPool, diffEnvironments, exportToDirectory, materialize, promote, seedFromDirectory } from '../dist/live.mjs'

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    'cwd': { type: 'string', default: process.cwd() },
    'url': { type: 'string', default: process.env.NUXT_CONTENT_DATABASE_URL },
    'env': { type: 'string', default: process.env.NUXT_CONTENT_LIVE_ENV },
    'dir': { type: 'string' },
    'include': { type: 'string', multiple: true },
    'path': { type: 'string', multiple: true },
    'from': { type: 'string' },
    'to': { type: 'string' },
    'if-empty': { type: 'boolean', default: false },
    'from-disk': { type: 'boolean', default: false },
  },
})

const command = positionals[0]
const fail = (message) => {
  console.error(`nuxt-content-live: ${message}`)
  process.exit(2)
}
if (!values.url) {
  fail('no database — pass --url or set NUXT_CONTENT_DATABASE_URL')
}
const cwd = resolve(values.cwd)
const print = value => console.log(JSON.stringify(value, null, 2))

switch (command) {
  case 'materialize':
    if (!values.env) fail('--env is required')
    print(await materialize({ cwd, url: values.url, env: values.env, fromDisk: values['from-disk'] }))
    break
  case 'seed':
    if (!values.env) fail('--env is required')
    print(await seedFromDirectory({ url: values.url, env: values.env, dir: resolve(values.dir ?? `${cwd}/content`), include: values.include, ifEmpty: values['if-empty'] }))
    break
  case 'export':
    if (!values.env || !values.dir) fail('--env and --dir are required')
    print(await exportToDirectory({ url: values.url, env: values.env, dir: resolve(values.dir) }))
    break
  case 'diff':
  case 'promote': {
    if (!values.from || !values.to) fail('--from and --to are required')
    const pool = await createPool(values.url)
    try {
      print(command === 'diff'
        ? await diffEnvironments(pool, values.from, values.to)
        : await promote(pool, values.from, values.to, { paths: values.path, author: 'cli' }))
    }
    finally {
      await pool.end()
    }
    break
  }
  default:
    fail('usage: nuxt-content-live <materialize|seed|export|diff|promote> … (see POSTGRES-LIVE.md)')
}
