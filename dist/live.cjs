'use strict';

const promises = require('node:fs/promises');
const node_os = require('node:os');
const pathe = require('pathe');
const tinyglobby = require('tinyglobby');
const kit = require('@nuxt/kit');
const live_js = require('../dist/runtime/internal/live.js');
const liveStore_js = require('../dist/runtime/internal/live-store.js');

async function generateDump(options) {
  const buildDir = await promises.mkdtemp(pathe.join(node_os.tmpdir(), "nuxt-content-live-build-"));
  const previousSource = process.env.NUXT_CONTENT_LIVE_SOURCE_DIR;
  if (options.sourceDir) {
    process.env.NUXT_CONTENT_LIVE_SOURCE_DIR = options.sourceDir;
  }
  const nuxt = await kit.loadNuxt({
    cwd: options.cwd,
    dev: false,
    ready: true,
    overrides: { logLevel: "silent", ...options.overrides, buildDir }
  });
  try {
    const template = nuxt.options.build.templates.find((t) => t.filename === "content/sql_dump.txt");
    const dump = template?.options?.manifest?.dump;
    if (!dump) {
      throw new Error("[nuxt-content-live] no content dump found \u2014 is @nuxt/content installed in this app?");
    }
    return structuredClone(dump);
  } finally {
    await nuxt.close();
    await promises.rm(buildDir, { recursive: true, force: true });
    if (options.sourceDir) {
      if (previousSource === void 0) {
        delete process.env.NUXT_CONTENT_LIVE_SOURCE_DIR;
      } else {
        process.env.NUXT_CONTENT_LIVE_SOURCE_DIR = previousSource;
      }
    }
  }
}
async function createPool(url) {
  const { default: pgModule } = await import('pg');
  return new pgModule.Pool({ connectionString: url, max: 2 });
}
async function withLock(pool, fn) {
  const client = await pool.connect();
  try {
    await client.query(`SELECT pg_advisory_lock(hashtext('nuxt-content-live'))`);
    return await fn(client);
  } finally {
    await client.query(`SELECT pg_advisory_unlock(hashtext('nuxt-content-live'))`).catch(() => {
    });
    client.release();
  }
}
async function applyDump(db, dump, options) {
  const env = liveStore_js.assertEnv(options.env);
  await liveStore_js.ensureStore(db, env);
  await db.query(`SET search_path TO ${env}, public`);
  await db.query(`CREATE TABLE IF NOT EXISTS ${live_js.LIVE_DUMP_TABLE} (
    collection text NOT NULL, seq int NOT NULL, statement text NOT NULL,
    PRIMARY KEY (collection, seq))`);
  const result = {};
  for (const name of options.collections ?? Object.keys(dump)) {
    const statements = dump[name];
    if (!statements) {
      throw new Error(`[nuxt-content-live] collection "${name}" is not in the dump`);
    }
    await db.query("BEGIN");
    try {
      for (const statement of statements) {
        const sql = statement.replace(/ -- [\w-]+$/, "");
        if (sql.startsWith("INSERT INTO _content_info ")) {
          const id = sql.match(/VALUES \('([^']+)'/)?.[1];
          if (id) {
            await db.query("DELETE FROM _content_info WHERE id = $1", [id]);
          }
        }
        await db.query(sql);
      }
      await db.query(`DELETE FROM ${live_js.LIVE_DUMP_TABLE} WHERE collection = $1`, [name]);
      for (const [seq, statement] of statements.entries()) {
        await db.query(`INSERT INTO ${live_js.LIVE_DUMP_TABLE} (collection, seq, statement) VALUES ($1, $2, $3)`, [name, seq, statement]);
      }
      await db.query("COMMIT");
      result[name] = statements.length;
    } catch (error) {
      await db.query("ROLLBACK");
      throw error;
    }
  }
  await db.query("SET search_path TO DEFAULT");
  return result;
}
async function materialize(options) {
  const started = performance.now();
  const env = liveStore_js.assertEnv(options.env);
  const pool = await createPool(options.url);
  try {
    return await withLock(pool, async (client) => {
      await liveStore_js.ensureStore(client, env);
      const revision = await liveStore_js.currentRevision(client, env);
      let sourceDir;
      if (!options.fromDisk) {
        sourceDir = await promises.mkdtemp(pathe.join(node_os.tmpdir(), `nuxt-content-live-${env}-`));
        for (const file of await liveStore_js.exportFiles(client, env)) {
          const target = pathe.join(sourceDir, file.path);
          await promises.mkdir(pathe.dirname(target), { recursive: true });
          await promises.writeFile(target, file.content);
        }
      }
      try {
        const dump = await generateDump({ cwd: options.cwd, sourceDir });
        const collections = await applyDump(client, dump, { env });
        await liveStore_js.setState(client, env, "materialized_revision", String(revision));
        await liveStore_js.setState(client, env, "materialized_at", (/* @__PURE__ */ new Date()).toISOString());
        return { env, revision, collections, ms: Math.round(performance.now() - started) };
      } finally {
        if (sourceDir) {
          await promises.rm(sourceDir, { recursive: true, force: true });
        }
      }
    });
  } finally {
    await pool.end();
  }
}
async function seedFromDirectory(options) {
  const keys = await tinyglobby.glob(options.include ?? ["**/*"], { cwd: options.dir, dot: true, onlyFiles: true });
  const files = await Promise.all(keys.sort().map(async (path) => ({ path, content: await promises.readFile(pathe.join(options.dir, path), "utf8") })));
  const pool = await createPool(options.url);
  try {
    return { files: files.length, ...await liveStore_js.seedFiles(pool, liveStore_js.assertEnv(options.env), files, { ifEmpty: options.ifEmpty }) };
  } finally {
    await pool.end();
  }
}
async function exportToDirectory(options) {
  const pool = await createPool(options.url);
  try {
    const files = await liveStore_js.exportFiles(pool, liveStore_js.assertEnv(options.env));
    for (const file of files) {
      const target = pathe.join(options.dir, file.path);
      await promises.mkdir(pathe.dirname(target), { recursive: true });
      await promises.writeFile(target, file.content);
    }
    return { files: files.length };
  } finally {
    await pool.end();
  }
}

exports.LIVE_DUMP_TABLE = live_js.LIVE_DUMP_TABLE;
exports.applyDump = applyDump;
exports.createPool = createPool;
exports.exportToDirectory = exportToDirectory;
exports.generateDump = generateDump;
exports.materialize = materialize;
exports.seedFromDirectory = seedFromDirectory;
Object.prototype.hasOwnProperty.call(liveStore_js, '__proto__') &&
  !Object.prototype.hasOwnProperty.call(exports, '__proto__') &&
  Object.defineProperty(exports, '__proto__', {
    enumerable: true,
    value: liveStore_js['__proto__']
  });

Object.keys(liveStore_js).forEach(function (k) {
  if (k !== 'default' && !Object.prototype.hasOwnProperty.call(exports, k)) exports[k] = liveStore_js[k];
});
