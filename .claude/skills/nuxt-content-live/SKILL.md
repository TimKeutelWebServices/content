---
name: nuxt-content-live
description: Nuxt Content mit PostgreSQL als Live-Quelle einbauen, betreiben und prüfen (TKWS-Fork von nuxt/content, Branch content-postgres). Inhalte sind nach einer Änderung ohne Neubau online. Nutzen bei "Content live aus der Datenbank", "Postgres für Nuxt Content", "ohne Rebuild", "nuxt-content-live", "materialize", "Content-Fork", "content-postgres", und wenn ein Projekt den Fork einbinden, aktualisieren oder seine Ausgabe gegen SQLite vergleichen soll.
---

# Nuxt Content live aus PostgreSQL

Der Fork `TimKeutelWebServices/content` (Branch `content-postgres`, gebaut auf
`content-postgres-dist`) macht PostgreSQL zur Quelle der Inhalte. Hintergrund, Änderungen und
Messwerte: `POSTGRES-LIVE.md` im Fork. Diese Anleitung beschreibt, wie man ihn **benutzt**.

## Einbinden in ein Projekt

1. Abhängigkeiten:
   ```jsonc
   "@nuxt/content": "git+https://github.com/TimKeutelWebServices/content.git#content-postgres-dist",
   "pg": "^8"
   ```
   Danach installieren; der Lockfile pinnt den Commit.
2. `nuxt.config.ts`:
   ```ts
   content: {
     live: true,
     database: { type: 'postgresql', url: process.env.NUXT_CONTENT_DATABASE_URL },
   }
   ```
   Den Typ legt der Build fest, die URL kommt zur Laufzeit über `NUXT_CONTENT_DATABASE_URL`.
   Keine Zugangsdaten als Build-Argument.
3. Datenbank anlegen, **mit Collation `C`**, sonst sortiert Text anders als in SQLite:
   ```sql
   CREATE DATABASE content TEMPLATE template0 LC_COLLATE 'C' LC_CTYPE 'C' ENCODING 'UTF8';
   ```
4. Deploy-Reihenfolge: `nuxt build` → `nuxt-content-live materialize` → neuen Server starten.
   Der Materializer braucht Quellcode und `node_modules` (eigener Job oder Build-Stage), nicht
   das schlanke Laufzeit-Image.

## Regeln, die man nicht brechen darf

- **Materialisieren vor dem Start.** Mit `live: true` legt der Server keine Tabellen an. Fehlt
  eine (erste Inbetriebnahme, Schemaänderung), bleiben die Seiten leer. Sie antworten aber
  trotzdem mit 200, ein Health-Check auf eine Inhaltsseite merkt das also nicht, solange er
  nur den Status prüft.
- **Nur PostgreSQL mit diesem Fork.** Der Connector `db0/connectors/postgresql` verfälscht
  jedes `?` im Content. Wer Nuxt Content ohne den Fork auf PostgreSQL stellt, hat kaputte Links.
- **Seiten-Cache selbst invalidieren.** Nach einer Änderung muss die App gecachte Seiten als
  abgelaufen markieren. Bei Nitro-`swr`: `mtime = 0` auf den Einträgen unter
  `cache:nitro:routes`. Dann wird einmal der alte Stand ausgeliefert und im Hintergrund neu
  gerendert. Eigene Header gehen dabei durch den Cache-Wrapper verloren: Interne Routen
  brauchen eine Regel `{ swr: false, cache: false }`.
- `nuxt dev` liest weiter Dateien; der Live-Modus gilt nur für gebaute Server.

## Prüfen, ob ein Projekt mit dem Fork gleich rendert

Vor jedem Umstieg und nach jedem Fork-Update:

1. Zwei Builds derselben Inhalte: einmal ohne `live`/ohne PostgreSQL (SQLite-Referenz), einmal
   mit. Getrennte `.output`-Ordner, zwei Ports, Telemetrie aus (`OTEL_SDK_DISABLED=true`).
2. Für die PostgreSQL-Variante `nuxt-content-live materialize` gegen eine frische Datenbank.
3. Alle URLs aus `/sitemap.xml` plus Feed, `llms.txt`, eine 404-URL von beiden holen und
   vergleichen. Unterschiede zuerst **zeilenweise sortiert** vergleichen: Die Reihenfolge der
   `<style>`-Blöcke unterscheidet sich erwartbar (andere Latenz → andere Reihenfolge, in der
   async-Komponenten fertig werden), der Inhalt darf es nicht.
4. Nach `?`-Artefakten suchen: `grep -o '[a-zA-Z]\$[0-9]\+'` in den PostgreSQL-Antworten muss
   0 Treffer haben.
5. Live-Test: eine Zeile in `_content_<collection>` ändern (samt neuem `__hash__`), Server neu
   starten → die Änderung muss bleiben, und `/__nuxt_content/<c>/sql_dump.txt` muss sie zeigen
   (`base64 -d | gunzip`).

## Fork aktualisieren

`git fetch upstream --tags`, `content-postgres` auf den neuen Tag rebasen, Konflikte in den
Dateien aus der Tabelle in `POSTGRES-LIVE.md` lösen, `pnpm exec vitest run test/unit`, pushen.
Der Workflow `content-postgres-dist` baut den Dist-Branch. Im Projekt dann den Lockfile auf den
neuen Commit ziehen und den Vergleich oben wiederholen.

## Diese Skill-Datei in anderen Projekten verfügbar machen

Den Ordner nach `~/.claude/skills/nuxt-content-live` verlinken oder kopieren, dann steht der
Skill in jedem Projekt zur Verfügung.
