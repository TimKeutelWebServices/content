import { spawn } from "node:child_process";
import { join } from "node:path";
import pg from "pg";
import { createError, getHeader } from "h3";
import {
  commitFiles,
  currentRevision,
  diffEnvironments,
  ensureStore,
  getFile,
  getState,
  history,
  listFiles,
  promote
} from "../../internal/live-store.js";
import { isDerivedList, isKeyOf, isPage, pageCacheKey, sitemapPaths } from "../../internal/live-cache.js";
import { useNitroApp, useRuntimeConfig, useStorage } from "#imports";
let pool;
function usePool() {
  const url = useRuntimeConfig().content.database;
  if (!url?.url) {
    throw new Error("[nuxt-content-live] no database url (content.database.url / NUXT_CONTENT_DATABASE_URL)");
  }
  pool ||= new pg.Pool({ connectionString: url.url, max: 4 });
  return pool;
}
export function currentLiveEnv() {
  return process.env.NUXT_CONTENT_LIVE_ENV || "prod";
}
function token() {
  return process.env.NUXT_CONTENT_LIVE_TOKEN || void 0;
}
export async function authorizeLive(event, action) {
  const ctx = { event, action, allowed: false };
  const t = token();
  if (t && getHeader(event, "x-nuxt-content-live-token") === t) {
    ctx.allowed = true;
    ctx.author = "token";
    return ctx;
  }
  if (action !== "invalidate") {
    await useNitroApp().hooks.callHook("content:live:authorize", ctx);
  }
  if (!ctx.allowed) {
    throw createError({ statusCode: 404 });
  }
  return ctx;
}
const queues = /* @__PURE__ */ new Map();
function runMaterializer(env) {
  const appDir = process.env.NUXT_CONTENT_LIVE_APP_DIR;
  if (!appDir) {
    return Promise.reject(new Error("NUXT_CONTENT_LIVE_APP_DIR is not set \u2014 this server cannot materialize"));
  }
  const url = useRuntimeConfig().content.database.url;
  const bin = join(appDir, "node_modules", "@nuxt", "content", "bin", "nuxt-content-live.mjs");
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [bin, "materialize", "--env", env, "--cwd", appDir], {
      cwd: appDir,
      env: { ...process.env, NUXT_CONTENT_DATABASE_URL: url, NUXT_CONTENT_LIVE_ENV: env, OTEL_SDK_DISABLED: "true" },
      stdio: ["ignore", "pipe", "pipe"]
    });
    let out = "";
    let err = "";
    child.stdout.on("data", (d) => {
      out += d;
    });
    child.stderr.on("data", (d) => {
      err += d;
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code !== 0) {
        return reject(new Error(`materializer exited with ${code}: ${err.trim().split("\n").slice(-5).join(" | ")}`));
      }
      try {
        const json = JSON.parse(out.slice(out.indexOf("{")));
        resolve({ revision: json.revision, ms: json.ms });
      } catch {
        reject(new Error(`materializer output unreadable: ${out.slice(-300)}`));
      }
    });
  });
}
async function invalidateEnv(env) {
  const urls = (process.env[`NUXT_CONTENT_LIVE_INVALIDATE_${env.toUpperCase()}`] || "").split(",").map((s) => s.trim()).filter(Boolean);
  const done = [];
  if (env === currentLiveEnv()) {
    await markCacheStale();
    done.push("self");
  }
  const t = token();
  await Promise.all(urls.map(async (base) => {
    try {
      await globalThis.$fetch(`${base.replace(/\/$/, "")}/__nuxt_content/_live/invalidate`, {
        method: "POST",
        headers: t ? { "x-nuxt-content-live-token": t } : {},
        timeout: 1e4
      });
      done.push(base);
    } catch (error) {
      console.error(`[nuxt-content-live] invalidate ${base} failed:`, error.message);
    }
  }));
  return done;
}
export function materializeEnv(env) {
  const previous = queues.get(env) ?? Promise.resolve();
  const run = previous.catch(() => {
  }).then(async () => {
    try {
      const { revision, ms } = await runMaterializer(env);
      const invalidated = await invalidateEnv(env);
      return { ok: true, env, revision, ms, invalidated };
    } catch (error) {
      console.error(`[nuxt-content-live] materialize ${env} failed:`, error.message);
      return { ok: false, env, error: error.message, invalidated: [] };
    }
  });
  queues.set(env, run);
  return run;
}
export async function markCacheStale() {
  const cache = useStorage("cache");
  const keys = (await cache.getKeys("nitro")).filter((k) => k.startsWith("nitro:routes:") || k.startsWith("nitro:handlers:"));
  const pages = [];
  let marked = 0;
  let removed = 0;
  for (const key of keys) {
    const entry = await cache.getItem(key);
    if (!entry || typeof entry !== "object" || !("mtime" in entry)) {
      continue;
    }
    if (isDerivedList(key, entry)) {
      await cache.removeItem(key);
      removed++;
      continue;
    }
    await cache.setItem(key, { ...entry, mtime: 0 });
    marked++;
    if (isPage(entry)) {
      pages.push(key);
    }
  }
  const nitro = useNitroApp();
  const headers = { "x-internal-request": "1" };
  const sitemap = await nitro.localFetch("/sitemap.xml", { headers }).then((r) => r.ok ? r.text() : "").catch(() => "");
  const paths = sitemapPaths(sitemap);
  const databaseUp = await usePool().query("SELECT 1").then(() => true, () => false);
  if (paths.length && databaseUp) {
    const listed = new Set(paths.map(pageCacheKey));
    for (const key of pages) {
      if (!isKeyOf(key, listed)) {
        await cache.removeItem(key);
        removed++;
      }
    }
  }
  void (async () => {
    for (const path of paths) {
      await nitro.localFetch(path, { headers: { ...headers, accept: "text/html" } }).catch(() => {
      });
    }
  })();
  return { marked, removed, warming: paths.length };
}
export function useContentLive() {
  const db = usePool();
  return {
    env: currentLiveEnv(),
    pool: db,
    async getFile(env, path) {
      await ensureStore(db, env);
      return getFile(db, env, path);
    },
    async listFiles(env, prefix = "") {
      await ensureStore(db, env);
      return listFiles(db, env, prefix);
    },
    history: (env, path, limit) => history(db, env, path, limit),
    diff: (from, to, prefix) => diffEnvironments(db, from, to, prefix),
    /** Store the changes, then rebuild `env` (awaited) — returns once the pages show them. */
    async commit(env, changes, options = {}) {
      await ensureStore(db, env);
      const result = await commitFiles(db, env, changes, options);
      return { ...result, materialized: await materializeEnv(env) };
    },
    async promote(from, to, options = {}) {
      await ensureStore(db, from);
      await ensureStore(db, to);
      const result = await promote(db, from, to, options);
      return { ...result, materialized: result.files.length ? await materializeEnv(to) : null };
    },
    materialize: materializeEnv,
    async status(env) {
      await ensureStore(db, env);
      const revision = await currentRevision(db, env);
      const materializedRevision = Number(await getState(db, env, "materialized_revision") ?? -1);
      return {
        env,
        revision,
        materializedRevision,
        materializedAt: await getState(db, env, "materialized_at"),
        upToDate: materializedRevision >= revision
      };
    }
  };
}
