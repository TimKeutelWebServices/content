# Live Content mit PostgreSQL (Fork-Branch `content-postgres`)

Dieser Branch ist ein Fork von [nuxt/content](https://github.com/nuxt/content) auf Basis
**v3.15.2**. Er macht PostgreSQL zur Quelle der Inhalte: Eine Änderung steht nach einem
Neu-Rendern der Seite online, **ohne Neubau**. Nuxt Content bleibt die Lese- und Renderschicht,
`queryCollection()` und `<ContentRenderer>` bleiben unverändert.

Begleitender Fork für den Editor: [TimKeutelWebServices/nuxt-studio](https://github.com/TimKeutelWebServices/nuxt-studio),
Branch `content-postgres` (siehe dort `POSTGRES-LIVE.md`).

## Warum

Nuxt Content parst die Inhalte beim `nuxt build` und legt sie als SQL-Dump ins Image. Zur
Laufzeit importiert der Server diesen Dump in seine Datenbank, sobald dessen Checksumme nicht
mehr passt. Die Datenbank ist damit nur ein Cache des Builds, und jede Inhaltsänderung braucht
einen Neubau. Das gilt auch mit `database: { type: 'postgresql' }`.

Ziel des Vorhabens:

- Änderungen im Editor sind in Sekunden live statt nach einem Neubau von Minuten.
- Pro Umgebung ein eigener Datenstand (z. B. `preview` und `prod`), der von einer Umgebung in
  die andere übernommen werden kann.
- Wiederverwendbar für jedes Nuxt-Projekt mit Nuxt Content und Nuxt Studio.
- Keine Einbußen bei der Performance, verlustfreie Übernahme bestehender Inhalte.

## Stand

| Teil | Status |
|---|---|
| Eigener PostgreSQL-Connector (Pool, SQLite-Semantik, Fragezeichen-Fix) | ✅ in diesem Branch |
| Option `content.live` (kein Reimport aus dem Build, Studio-Dump aus der DB, kein Browser-Cache) | ✅ in diesem Branch |
| Materializer `nuxt-content-live materialize` / `@nuxt/content/live` | ✅ in diesem Branch |
| Inhalte als Rohtext in der DB (Quelle der Wahrheit, Revisionen) | ⏳ geplant |
| Umgebungen (preview → prod übernehmen, Rollback) | ⏳ geplant |
| Seiten-Cache nach Änderung als abgelaufen markieren | ⏳ geplant (heute Sache der App) |
| Nuxt Studio speichert in die DB statt nach Git | ⏳ geplant, im Studio-Fork |

Im Entwicklungsmodus (`nuxt dev`) ändert sich nichts: Nuxt Content liest weiter die Dateien.

## Was der Fork gegenüber Nuxt Content ändert

Alles wurde gefunden, indem eine echte Site einmal mit SQLite und einmal mit PostgreSQL gebaut
und jede Seite (alle Sitemap-URLs, Feed, Sitemap, `llms.txt`, 404-Fälle) verglichen wurde.

| Datei | Änderung | Warum |
|---|---|---|
| `src/runtime/internal/connectors/postgresql.ts` | eigener Connector statt `db0/connectors/postgresql` | db0 0.3.4 ersetzt **jedes** `?` durch `$n`, auch in Textwerten — der Dump schreibt Werte direkt ins SQL, also wurde jedes Fragezeichen im Content verfälscht (`send?phone=` → `send$2phone=`). Außerdem ein einziger `pg.Client` ohne Pool. |
| `…/connectors/postgresql-sql.ts` | SQL-Anpassungen | `DATETIME` gibt es in PostgreSQL nicht (Domain `datetime` über `text`, wie SQLite es speichert); NULL sortiert in SQLite zuerst (`NULLS FIRST/LAST`); `COUNT` als Zahl; DDL nacheinander (paralleles `CREATE TABLE IF NOT EXISTS` kollidiert). |
| `src/utils/database.ts` | `postgres`/`postgresql` → eigener Connector | |
| `src/module.ts`, `src/types/module.ts` | Option `live` | schaltet `integrityCheck` ab, rendert die Dumps nicht vor, setzt `runtimeConfig.(public.)content.live` |
| `src/runtime/presets/node/database-handler.ts` | `/__nuxt_content/<c>/sql_dump.txt` aus `_nuxt_content_live_dump` | Nuxt Studio lädt diesen Dump als Ausgangsbasis — vorgerendert wäre er nach der ersten Änderung veraltet |
| `src/runtime/internal/database.client.ts` | Dump nicht in localStorage cachen | der Cache-Schlüssel ist die Build-Checksumme, die sich bei Live-Änderungen nicht ändert |
| `src/live.ts`, `bin/nuxt-content-live.mjs` | Materializer | erzeugt die Zeilen mit genau dem Parser des Builds und schreibt sie in die DB |

## Installation in einem Projekt

```jsonc
// package.json — der Dist-Branch enthält das gebaute dist/
"@nuxt/content": "git+https://github.com/TimKeutelWebServices/content.git#content-postgres-dist",
"pg": "^8"
```

Der Lockfile pinnt einen Commit des Dist-Branches. Der Branch wird nur ergänzt, nie
umgeschrieben.

```ts
// nuxt.config.ts
export default defineNuxtConfig({
  content: {
    live: true,
    database: { type: 'postgresql', url: process.env.NUXT_CONTENT_DATABASE_URL },
  },
})
```

Der Adaptertyp wird beim Build festgelegt. Die URL lässt sich zur Laufzeit mit
`NUXT_CONTENT_DATABASE_URL` setzen, so steckt keine Zugangsangabe im Image.
`NUXT_CONTENT_DATABASE_POOL_MAX` begrenzt den Pool (Standard 10).

### Anforderungen an die Datenbank

```sql
CREATE DATABASE content TEMPLATE template0 LC_COLLATE 'C' LC_CTYPE 'C' ENCODING 'UTF8';
```

Die Collation `C` ist Pflicht: Nur damit sortiert PostgreSQL Text wie SQLite
(`ORDER BY title` mit Umlauten, Groß-/Kleinschreibung). Den Typ `datetime` legen Connector und
Materializer selbst an.

## Ablauf: Build, Materialisieren, Start

Mit `live: true` importiert der Server **nie** aus dem Build. Die Tabellen legt der Materializer
an, und zwar **bevor** der neue Server Anfragen bekommt:

```bash
nuxt build                                   # Code, wie bisher
nuxt-content-live materialize --url "$NUXT_CONTENT_DATABASE_URL"   # Inhalte → DB
node .output/server/index.mjs                # Server starten / umschalten
```

Der Materializer lädt Nuxt (ohne Vite-Build) und liest die Inhalte mit demselben Parser,
denselben Transformern und denselben Hooks wie `nuxt build`. Gemessen: eine Site mit
61 Dateien in 1,2–1,5 s, 360 MB Speicher. Er braucht den Quellcode samt `node_modules` und
läuft deshalb als eigener Job, nicht im Laufzeit-Image. Pro Collection schreibt er in einer
Transaktion; laufende Abfragen sehen den alten oder den neuen Stand, nie einen halben.

- `--dry-run` zeigt nur, was geschrieben würde.
- `--collections a,b` schreibt nur diese Collections.
- Programmatisch: `import { generateDump, applyDump } from '@nuxt/content/live'`.

**Bei einer Schemaänderung** (Feld in `content.config.ts`) passt die Tabellenstruktur nicht mehr
zum neuen Build. Der Materializer baut die Tabelle neu auf. Läuft er nicht vor dem Start, findet
der Server keine passende Tabelle und die Seiten bleiben leer.

## Gemessen (Spike, eine Site mit 26 URLs + zweite Site mit 19)

| | SQLite (Original) | PostgreSQL (Fork) |
|---|---|---|
| Inhalt aller Antworten | Referenz | identisch (Unterschied nur Reihenfolge der `<style>`-Blöcke, pixelgleich) |
| Render bei Cache-Miss, Median / p95 | 65 / 272 ms | 53 / 113 ms |
| 10 parallele Renders, Median / p95 | 843 / 996 ms | 810 / 1037 ms |
| Änderung → sichtbar | Neubau (Minuten) | nach Neu-Rendern (0,34 s mit Cache-Invalidierung) |
| Zeilen nach Materialisieren | Referenz | bytegleich (`__hash__`) |

## Bekannte Grenzen

- Nur PostgreSQL ist für `live` getestet. Der Dump-Handler ist der des `node`-Presets.
- Die Inhalte kommen heute noch aus den Dateien des Projekts (der Materializer liest sie von der
  Platte). Inhalte als Rohtext in der DB und Umgebungen sind der nächste Schritt.
- Nach einer Änderung muss die App ihren Seiten-Cache (z. B. Nitro-`swr`) selbst als abgelaufen
  markieren. Das gehört später in dieses Paket.
- Studios Browser-Parser (comark) ist nicht der Build-Parser (`@nuxtjs/mdc`). Bytegleiche Zeilen
  liefert nur der Materializer.

## Fork pflegen

- `upstream` ist `nuxt/content`. Ein Update heißt: neuen Release-Tag holen, `content-postgres`
  darauf rebasen, Tests laufen lassen, pushen. Der Workflow baut daraufhin den Dist-Branch neu.
- Tests der Änderungen: `test/unit/postgresqlSql.test.ts`, angepasst
  `test/unit/resolveDatabaseAdapter.test.ts`. Vorher einmal
  `pnpm exec nuxt-module-build build --stub && pnpm exec nuxt-module-build prepare`.
- Der Ende-zu-Ende-Vergleich (alle Seiten SQLite gegen PostgreSQL, Live-Änderung, Neustart)
  steht im Skill `.claude/skills/nuxt-content-live/SKILL.md`.
