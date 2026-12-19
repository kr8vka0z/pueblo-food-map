# scripts/ — runbook

Every script's own header comment is the primary source of truth (what it
reads, what it writes, why it exists) — this file is the map between them:
run order, what's automated vs. by-hand, and the shared dependency pin.
Deeper operational detail lives in [`AGENTS.md`](../AGENTS.md): the
"Automated venue-refresh pipeline" section (guardrails, chunked writes) and
the secrets table in [`docs/agents/secrets.md`](../docs/agents/secrets.md) (credentials). Local runs are below;
the product-level story (why the pipeline exists, what it fixed) is in
[`README.md`](../README.md)'s "Data sources" section. Read those, not this
file, for the *why* — this file is only the *what runs when*.

## Data pipeline — automated weekly (`refresh-proposals.yml`)

**Runs in CI**, weekly cron (`0 6 * * 1` UTC, Mondays — changed from monthly in #543) + manual `workflow_dispatch`,
orchestrated by `refresh-ingest.ts` — never run directly by a person in
production (`--db-mode remote` writes real D1). Order, each step re-running
the named script UNMODIFIED:

| Step | Script | Reads | Writes |
|---|---|---|---|
| 1a | `scrape-plentiful.py` | `directory.plentiful.org/colorado/pueblo` (live HTTP) | `data/raw/pueblo-pantries.json`, `src/data/pantries-plentiful.ts` |
| 1b | `fetch-osm-grocery.py` | Overpass API (live HTTP) | `data/raw/pueblo-grocery.json` |
| 1c | `ingest-osm-grocery.py` | `data/raw/pueblo-grocery.json` + `public/data/pueblo-county-boundary.geojson` | `src/data/grocery-osm.ts` |
| 1d | `refresh/careAndShare.ts` (inside `refresh-ingest.ts`) | Care and Share's Find Food map API (`api.accessfood.org`, live HTTP, one request every 3.5 s) | nothing on disk in the repo; a contact-free cache in a temp dir per run |
| — | `refresh/website.ts` | Not in this workflow: the server's weekly timer runs it (see "Venue website reader" below) | — |
| 2 | `refresh-ingest.ts` itself | current D1 `venues` rows + the freshly-regenerated files above | `change_proposals` rows (one exception: a pure "date-only" proposal auto-applies to `venues.last_verified`) |

Step 2's diff/guardrail/link-health logic isn't inline in `refresh-ingest.ts`
— it's the pure, unit-tested modules in `scripts/refresh/` (`diffEngine.ts`,
`linkHealth.ts`, `proposalSql.ts`, `sqlChunks.ts`, plus `triage.ts` and
`renamePairs.ts` from #543, the Jev triage and rename pairing). None of those run
standalone; `refresh-ingest.ts` is the only entry point that imports them.

`fetch-osm-grocery.py` → `ingest-osm-grocery.py` is a fixed pair: the first
is the only thing in this repo that actually talks to Overpass (its own
header explains the gap it fills — `ingest-osm-grocery.py` only ever
converted an already-downloaded dump), the second's `INCLUDE_EXTS`/tag
mapping expects exactly the shape the first writes.

Run locally the same way CI does (targets Miniflare's local D1, not
production):

```
bunx tsx scripts/refresh-ingest.ts --db-mode local
```

Watch only the Care and Share reader, writing nothing (reads the live API
at its slow pace, diffs against the chosen database, prints every match and
change):

```
bunx tsx scripts/refresh-ingest.ts --db-mode local --only care_and_share --dry-run
```

## SNAP and WIC list check — monthly (`refresh-snap-wic.yml`)

**Runs in CI**, the 15th of each month (`0 7 15 * *` UTC) + manual
`workflow_dispatch`, as `refresh-ingest.ts --only snap_wic`
(`refresh/benefitLists.ts`). Reads USDA's SNAP retailer feature service on
ArcGIS (one request) and the Colorado WIC store page plus its Google My Maps
KML (two requests), and writes `usda_snap` / `cdphe_wic` review cards. Watch
it without writing (live lists, your chosen database):

```
bunx tsx scripts/refresh-ingest.ts --db-mode local --only snap_wic --dry-run
```

A local database needs migrations and venue rows first:
`bunx wrangler d1 migrations apply pueblo-food-map-admin --local`, then load
grocery/convenience/farm rows into `venues`.

## Venue website reader — weekly on the server, not in CI

`refresh/website.ts` (+ `refresh/websiteIo.ts`) runs only as
`refresh-ingest.ts --only website`, from the server's systemd timer
(`ops/systemd/README.md`), because it needs Gemini through the Antigravity
CLI (`agy`) logged in on that machine. It reads venue websites and the Pueblo
Food Project gardens page (live HTTP, public addresses only, one site every
4 s; no browser, so a JavaScript-only page is unreadable) and writes `website` proposals. Needs migration `0025` on the
target database. Watch it without writing (real pages, real Gemini):

```
bunx tsx scripts/refresh-ingest.ts --db-mode local --only website --dry-run
```

`PFM_GEMINI_MODEL` overrides the model (default `gemini-3.8-flash-medium`: Argon's quota is small and shared with other work);
`AGY_BIN` the CLI path.

`--db-mode <local|staging|remote>` picks the DATABASE, not just a flag —
`remote` is production, only ever run by the real workflow. Full rationale
and the staging/local database-name mapping: `refresh-ingest.ts`'s own file
header, and AGENTS.md's "Automated venue-refresh pipeline" bullet on
`--db-mode`.

### Dependencies

- **Python:** `python3` + `beautifulsoup4==4.14.3` — pinned to match what
  `refresh-proposals.yml` installs (`pip install beautifulsoup4==4.14.3`).
  No `requirements.txt` for this one dependency (ponytail rung 2/3, per
  `scrape-plentiful.py`'s own note) — install it by hand before running
  `scrape-plentiful.py` or the ingest pair locally.
- **Bun / Node:** `bunx tsx` (a pinned devDependency — `bun install --frozen-lockfile` first; Node 22 is still required for `wrangler`).

### Self-checks (no network, run after touching the parsers)

`ci.yml` runs both on every PR; run them locally before pushing a parser change.

```
python3 scripts/scrape-plentiful.py --self-check   # hours-card parser, fixture-based
python3 scripts/test_fetch_osm_grocery.py           # Overpass partial-result guard
```

## Data pipeline — by hand only, never run in CI

Not wired into `refresh-proposals.yml` — each is a one-off or an
infrequent re-run someone triggers deliberately, not part of the weekly
automated diff:

| Script | Purpose | When to re-run |
|---|---|---|

## Release and security automation

Run by workflows, not by hand (except the manual cut in AGENTS.md "Release
schedule"). Each has a `.test.mjs` beside it except `section.sh`.

| Script | Purpose | Run by |
|---|---|---|
| `release/decide.mjs` | Decides what a cut does: nothing, a new PR, update the open PR, or stop with a reason | `release.yml` |
| `release/update-release-pr.sh` | Updates an open release PR in place: body first, then the push, and puts the old body back if the push really failed | `release.yml` |
| `release/prepare.mjs` | Picks the next version, bumps it, and lists the PRs merged since the last release | `release.yml` |
| `release/section.sh` | Extracts one version's CHANGELOG section (the GitHub Release notes; proves the section parses) | `release.yml`, `deploy-prod.yml` |
| `release/check-push-target.sh` | Refuses to push unless `origin` still points at this repo | `release.yml`, and `security/audit-fix.sh` (so `security-fix.yml`) |
| `security/audit-fix.sh` | Patches production-dependency advisories in `bun.lock` on `dev` | `security-fix.yml` |
| `security/audit-prod.mjs` | Required production-dependency CVE gate (`bun audit --prod`, minus build-only ignore list) | `weekly-security-audit.yml`, `security/audit-fix.sh` |

`prepare.mjs` reads PR titles as Conventional Commits; `pr-title.yml` is the
check that enforces that on PRs into `dev`.

## Not part of the data pipeline

Present in this directory but not "venue data ingestion" — listed so an
unfamiliar reader doesn't mistake them for part of the flow above:

| Script | Purpose |
|---|---|
| `load-real-blessing-boxes.ts` | Generates ready-to-apply SQL for Kyle's real blessing-box address list |
| `seed-dev.sql` | Fake venue rows for the staging admin D1 database's UI states |
| `auth-cli.config.ts` | CLI-only Better Auth config for `@better-auth/cli generate`/`migrate` — never imported by the app |
| `check-banned.mjs` | Banned-string lint (old font names, retired Tailwind palettes) — wired into `bun run lint` |
| `check-pages-serve.sh` | `vite build`, serves the Worker in local workerd, and requests real venue/report pages (200 with the venue name) and unknown ids (404), and checks venue and Blessing Boxes pages keep `<title>` and the canonical link in `<head>` (#948) — `ci.yml` runs it so a `next` / vinext / vite bump that breaks them fails its PR |
| `smoke.sh` | Post-deploy smoke test of a deployed Worker origin (200s, `/es` bodies, 404s, noindex policy) — run by `deploy-prod.yml` and `deploy-dev.yml` |
| `check-design-drift.mjs` | Token parity check between `globals.css` and `DESIGN.md` — `bun run design:drift`, a blocking CI gate |
| `admin-preview/` | Signed-in admin preview on made-up data in local workerd, with one public link — `admin-preview/start.sh`; see its README |

## Not built: GTFS transit data

Evaluated and dropped (#133, 2026-09-24, Kyle) — the Bus direction button
(`DirectionButtons.tsx`) deep-links straight to Google Maps
(`travelmode=transit`), so nothing in this codebase would consume GTFS data
even if it were ingested. No script here fetches or converts it, and none
is planned.
