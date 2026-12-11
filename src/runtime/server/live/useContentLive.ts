/**
 * Server API for live content (see POSTGRES-LIVE.md), auto-imported in Nitro
 * as `useContentLive()`. Used by the `/__nuxt_content/_live/*` routes and by
 * the app's own server code (e.g. an MCP server).
 *
 * Writes go to the store; the Nuxt Content tables of an environment are then
 * rebuilt by the materializer (a child process — it needs the app's source and
 * node_modules, set NUXT_CONTENT_LIVE_APP_DIR) and every server showing that
 * environment is told to mark its page cache stale.
 */
import { spawn } from 'node:child_process'
import { join } from 'node:path'
import pg from 'pg'
import type { H3Event } from 'h3'
import { createError, getHeader } from 'h3'
import type { RuntimeConfig } from '@nuxt/content'
import {
  commitFiles, currentRevision, diffEnvironments, ensureStore, getFile, getState, history, listFiles, promote,
  type CommitOptions, type FileChange,
} from '../../internal/live-store'
import { isDerivedList, isKeyOf, isPage, pageCacheKey, sitemapPaths, type CachedRoute } from '../../internal/live-cache'
import { useNitroApp, useRuntimeConfig, useStorage } from '#imports'

export type LiveAction = 'read' | 'write' | 'promote' | 'invalidate'

export interface LiveAuthorizeContext {
  event: H3Event
  action: LiveAction
  /** Set to true by a `content:live:authorize` hook to allow the request. */
  allowed: boolean
  /** Who is acting — recorded as revision author. */
  author?: string
}

let pool: pg.Pool | undefined
function usePool(): pg.Pool {
  const url = (useRuntimeConfig().content as RuntimeConfig['content']).database as { url?: string }
  if (!url?.url) {
    throw new Error('[nuxt-content-live] no database url (content.database.url / NUXT_CONTENT_DATABASE_URL)')
  }
  pool ||= new pg.Pool({ connectionString: url.url, max: 4 })
  return pool
}

/** The environment this server renders (NUXT_CONTENT_LIVE_ENV, default `prod`). */
export function currentLiveEnv(): string {
  return process.env.NUXT_CONTENT_LIVE_ENV || 'prod'
}

function token(): string | undefined {
  return process.env.NUXT_CONTENT_LIVE_TOKEN || undefined
}

/**
 * Lets the request through if it carries NUXT_CONTENT_LIVE_TOKEN or a
 * `content:live:authorize` hook allows it (e.g. a valid Nuxt Studio session).
 * Answers 404 otherwise, so the routes don't reveal they exist.
 */
export async function authorizeLive(event: H3Event, action: LiveAction): Promise<LiveAuthorizeContext> {
  const ctx: LiveAuthorizeContext = { event, action, allowed: false }
  const t = token()
  if (t && getHeader(event, 'x-nuxt-content-live-token') === t) {
    ctx.allowed = true
    ctx.author = 'token'
    return ctx
  }
  if (action !== 'invalidate') {
    await useNitroApp().hooks.callHook('content:live:authorize' as never, ctx as never)
  }
  if (!ctx.allowed) {
    throw createError({ statusCode: 404 })
  }
  return ctx
}

// One materialization at a time in this process; a request arriving while one
// runs waits for it and then runs once more, so the last write always lands.
const queues = new Map<string, Promise<unknown>>()

export interface MaterializeOutcome { ok: boolean, env: string, revision?: number, ms?: number, error?: string, invalidated: string[] }

function runMaterializer(env: string): Promise<{ revision: number, ms: number }> {
  const appDir = process.env.NUXT_CONTENT_LIVE_APP_DIR
  if (!appDir) {
    return Promise.reject(new Error('NUXT_CONTENT_LIVE_APP_DIR is not set — this server cannot materialize'))
  }
  const url = ((useRuntimeConfig().content as RuntimeConfig['content']).database as { url?: string }).url!
  const bin = join(appDir, 'node_modules', '@nuxt', 'content', 'bin', 'nuxt-content-live.mjs')
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [bin, 'materialize', '--env', env, '--cwd', appDir], {
      cwd: appDir,
      env: { ...process.env, NUXT_CONTENT_DATABASE_URL: url, NUXT_CONTENT_LIVE_ENV: env, OTEL_SDK_DISABLED: 'true' },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let out = ''
    let err = ''
    child.stdout.on('data', (d) => {
      out += d
    })
    child.stderr.on('data', (d) => {
      err += d
    })
    child.on('error', reject)
    child.on('close', (code) => {
      if (code !== 0) {
        return reject(new Error(`materializer exited with ${code}: ${err.trim().split('\n').slice(-5).join(' | ')}`))
      }
      try {
        const json = JSON.parse(out.slice(out.indexOf('{')))
        resolve({ revision: json.revision, ms: json.ms })
      }
      catch {
        reject(new Error(`materializer output unreadable: ${out.slice(-300)}`))
      }
    })
  })
}

/** Tell every server rendering `env` that its cached pages are stale. */
async function invalidateEnv(env: string): Promise<string[]> {
  const urls = (process.env[`NUXT_CONTENT_LIVE_INVALIDATE_${env.toUpperCase()}`] || '').split(',').map(s => s.trim()).filter(Boolean)
  const done: string[] = []
  if (env === currentLiveEnv()) {
    await markCacheStale()
    done.push('self')
  }
  const t = token()
  await Promise.all(urls.map(async (base) => {
    try {
      await (globalThis as unknown as { $fetch: typeof fetch & ((url: string, opts?: object) => Promise<unknown>) }).$fetch(`${base.replace(/\/$/, '')}/__nuxt_content/_live/invalidate`, {
        method: 'POST',
        headers: t ? { 'x-nuxt-content-live-token': t } : {},
        timeout: 10_000,
      })
      done.push(base)
    }
    catch (error) {
      console.error(`[nuxt-content-live] invalidate ${base} failed:`, (error as Error).message)
    }
  }))
  return done
}

export function materializeEnv(env: string): Promise<MaterializeOutcome> {
  const previous = queues.get(env) ?? Promise.resolve()
  const run = previous.catch(() => {}).then(async (): Promise<MaterializeOutcome> => {
    try {
      const { revision, ms } = await runMaterializer(env)
      const invalidated = await invalidateEnv(env)
      return { ok: true, env, revision, ms, invalidated }
    }
    catch (error) {
      console.error(`[nuxt-content-live] materialize ${env} failed:`, (error as Error).message)
      return { ok: false, env, error: (error as Error).message, invalidated: [] }
    }
  })
  queues.set(env, run)
  return run
}

/**
 * Brings this server's page cache in line with the content that was just
 * materialized: pages are marked stale (served once more while they re-render)
 * and warmed, lists derived from the content are dropped, and so is every page
 * that is not in the new sitemap — a deleted or hidden entry answers with what
 * the app says about a missing page right away, not with its old content.
 */
export async function markCacheStale(): Promise<{ marked: number, removed: number, warming: number }> {
  const cache = useStorage('cache')
  const keys = (await cache.getKeys('nitro')).filter(k => k.startsWith('nitro:routes:') || k.startsWith('nitro:handlers:'))
  const pages: string[] = []
  let marked = 0
  let removed = 0
  for (const key of keys) {
    const entry = await cache.getItem<CachedRoute & { mtime?: number }>(key)
    if (!entry || typeof entry !== 'object' || !('mtime' in entry)) {
      continue
    }
    if (isDerivedList(key, entry)) {
      await cache.removeItem(key)
      removed++
      continue
    }
    await cache.setItem(key, { ...entry, mtime: 0 })
    marked++
    if (isPage(entry)) {
      pages.push(key)
    }
  }

  const nitro = useNitroApp()
  const headers = { 'x-internal-request': '1' }
  const sitemap = await nitro.localFetch('/sitemap.xml', { headers }).then(r => r.ok ? r.text() : '').catch(() => '')
  const paths = sitemapPaths(sitemap)

  // Without a complete sitemap there is no telling which pages are gone: leave
  // them stale. A database that is down leaves one that only lacks its entries.
  const databaseUp = await usePool().query('SELECT 1').then(() => true, () => false)
  if (paths.length && databaseUp) {
    const listed = new Set(paths.map(pageCacheKey))
    for (const key of pages) {
      if (!isKeyOf(key, listed)) {
        await cache.removeItem(key)
        removed++
      }
    }
  }

  // Background: the caller does not wait for the whole site to re-render.
  void (async () => {
    for (const path of paths) {
      await nitro.localFetch(path, { headers: { ...headers, accept: 'text/html' } }).catch(() => {})
    }
  })()
  return { marked, removed, warming: paths.length }
}

export function useContentLive() {
  const db = usePool()
  return {
    env: currentLiveEnv(),
    pool: db,
    async getFile(env: string, path: string) {
      await ensureStore(db, env)
      return getFile(db, env, path)
    },
    async listFiles(env: string, prefix = '') {
      await ensureStore(db, env)
      return listFiles(db, env, prefix)
    },
    history: (env: string, path?: string, limit?: number) => history(db, env, path, limit),
    diff: (from: string, to: string, prefix?: string) => diffEnvironments(db, from, to, prefix),
    /** Store the changes, then rebuild `env` (awaited) — returns once the pages show them. */
    async commit(env: string, changes: FileChange[], options: CommitOptions = {}) {
      await ensureStore(db, env)
      const result = await commitFiles(db, env, changes, options)
      return { ...result, materialized: await materializeEnv(env) }
    },
    async promote(from: string, to: string, options: CommitOptions & { paths?: string[] } = {}) {
      await ensureStore(db, from)
      await ensureStore(db, to)
      const result = await promote(db, from, to, options)
      return { ...result, materialized: result.files.length ? await materializeEnv(to) : null }
    },
    materialize: materializeEnv,
    async status(env: string) {
      await ensureStore(db, env)
      const revision = await currentRevision(db, env)
      const materializedRevision = Number(await getState(db, env, 'materialized_revision') ?? -1)
      return {
        env,
        revision,
        materializedRevision,
        materializedAt: await getState(db, env, 'materialized_at'),
        upToDate: materializedRevision >= revision,
      }
    },
  }
}
