# Architecture — Pueblo Food Map

> Reader: human engineers and AI coders who need the mental model before
> touching code. For operational tasks (tokens, secrets, deploy, rollback,
> migrations) see [AGENTS.md](AGENTS.md).

This file describes the current design only. Build narratives, superseded
designs and incident write-ups that used to live here were moved on
2026-09-24 to the infra-kb note "PFM ARCHITECTURE History — 2026-09-24
Trim" (alongside the "PFM AGENTS History — …" notes). Most source files also
carry a header comment with the detailed WHY; this file links to them rather
than repeating them.

---

## What this is

A static, mobile-first civic web map of free and low-cost food resources in
Pueblo County, Colorado. The audience is low-income and food-insecure
residents, many of whom are Spanish-speaking. Venues are edited in a
Cloudflare D1 database through the admin panel and published into a static
TypeScript snapshot the build imports, so the public map makes no runtime
venue fetch (blessing boxes are the one exception — read live from D1).
Visual identity is codified in [DESIGN.md](DESIGN.md) (agent-facing token
mirror and aesthetic guide; `globals.css @theme` is the canonical token source).

---

## Components at a glance

```
Browser
  └── SplashScreen (first-visit gate, z-9000 overlay)
  └── MapWrapper   (all state + interaction logic)
        ├── Map.tsx          (Mapbox GL canvas; SSR-skipped via dynamic import)
        ├── VenueMarker.tsx  (Lucide MapPin button inside each Mapbox Marker)
        ├── EventLayer.tsx   (special-event star pins, drawn after the place
        │     pins; owns the once-a-minute clock — see "Events" → "Map pins")
        │     └── EventMarker.tsx  (one star pin; NOW rings + label while live)
        ├── EventStrip.tsx   ("happening today" strip under the search bar;
        │     map view only; owns its own minute-clock subscription — "Events"
        │     → "Strip, filter and list")
        ├── EventListSection.tsx  (events above the places in ListView)
        ├── EventCardBody.tsx  (the event card, lazy; phone = inside BottomSheet,
        │     desktop = inside DesktopSidePanel via EventPanel.tsx — "Event card")
        ├── BottomSheet.tsx  (mobile: the card sheet; ScrollSheet.tsx moves it,
        │     and a fixed bottom RouteStrip bar shows while a walking route is on — "Phone card sheet")
        ├── ScrollSheet.tsx  (the native-scroll sheet with CSS scroll snap, #923)
        ├── VenueCardBody.tsx  (the place card's content, one copy for both
        │     shells — variant "sheet" in BottomSheet, "panel" in
        │     DesktopVenueWindow, which always shows full details, #732;
        │     a blessing box uses BoxCardBody instead)
        ├── DesktopSidePanel.tsx  (desktop: fixed right-hand panel shell —
        │     inset/size/chrome, Escape, focus-to-heading + focus-return,
        │     #682. Content is ONE of: DesktopVenueWindow (venue/box card —
        │     no longer marker-anchored; the map pans the pin clear of the
        │     panel instead, #682 8a) or HamburgerMenuContent (Saved list /
        │     Menu, #682 8b) — MapWrapper's `sidePanelView` union picks which,
        │     mutually exclusive on desktop only)
        ├── DirectionButtons.tsx  (Walk: in-app route + WalkStepper, #555;
        │     Bus/Drive: Google Maps deep links)
        ├── SearchBar / ViewSuggestion / SearchResultsPopover / FilterPanel
        │     (Filters button opens FilterPanel — categories + Open now/SNAP/
        │     WIC, #513; slides in from the left and out, held mounted and
        │     showing its last open content while it slides out —
        │     src/lib/usePresence.ts, #917 round 3. No standing Map/List control, #514: an empty focused
        │     bar offers the other view, a typed one adds "See all N matches
        │     as a list", and the Menu has a List/Map line)
        ├── HamburgerMenu    (shell: mobile full-height sheet, or desktop
        │     dropdown on non-map pages via PageNav — position, backdrop,
        │     focus trap/return, Escape, scroll lock; on a phone it slides in
        │     from the right and out, keeping the view it closed on, Saved or
        │     Menu, until the slide ends — usePresence.ts, #917 round 3. Renders
        │     HamburgerMenuContent — List/Map line, saved places, links,
        │     language — split out by #682 8b so the SAME content also
        │     renders inside DesktopSidePanel on the map page's desktop
        │     layout, above. Opened by BottomNav at a section)
        ├── ListView         (full-screen nearest-first list, map mode off)
        ├── GuidedTour.tsx   (lazy, #159: step overlay pointing at the real
        │     controls — see "Guided tour")
        └── BottomNav        (Near me · Saved · Boxes · Help · Menu — bar below
              2xl (1536px), floating pill at 2xl+; Boxes toggles the
              blessing_box filter, #516; docs/bottom-nav-spec.md)

Next.js App Router (Cloudflare Worker)
  └── src/app/(site)/  — a route group (URL-invisible, #689 PR 1), holding every
        public and admin route below. Its OWN root layout, alongside the SECOND
        one at src/app/es/ (#689 PR 2) — Next.js requires multiple root layouts
        to give an /es page a server-rendered `<html lang="es">`.
    └── layout.tsx      (metadata/viewport from src/lib/site.ts's ROOT_METADATA/
          ROOT_VIEWPORT; renders <RootShell lang="en"> — font preload, WebSite
          JSON-LD, LocaleProvider — reads no cookie, ServiceWorkerRegister →
          public/sw.js, see "Offline / installable app", #130 — and Analytics)
    └── not-found.tsx   (branded 404 for an explicit notFound() call inside this
          route tree — venue/[id], box/[id], event/[id], report/[venueId])
    └── forbidden.tsx   (branded 403 for next/navigation's forbidden(), admin/page.tsx)
    └── page.tsx        (Server Component: metadata + src/components/HomeShell.tsx,
          shared with /es — venue-index JSON-LD, sr-only <h1>, crawl links;
          mounts HomePageClient.tsx — splash gate + MapWrapper)
    └── about, privacy, resources, venues, venue/[id], box/[id] …
          (public pages; each localized body is a client "Content" component)
    └── report/[venueId], suggest, feedback  (+ submit/route.ts each)
    └── admin/**  (admin panel — see "Admin panel")
  └── src/app/es/  — the /es tree's own root layout (#689 PR 2). Thin wrapper
        pages for every mirrored route (page.tsx, about/, resources/, venues/,
        venue/[id]/, the four SEO hubs and event/[id]/ — `ls src/app/es`
        is the live list) each pass locale: "es" to buildPageMetadata and
        the venueSchema.ts builders, and render the SAME client "Content"
        components as their (site)/ counterparts — no page logic duplicated.
        es/not-found.tsx exists only for the dynamic /es/event/[id] (#762),
        the one in-tree notFound() under /es: dynamicParams=false on
        es/venue/[id] means an unknown venue id 404s at Next's ROUTING level,
        before that page's own notFound() call ever runs. Unmatched /es/* URLs
        (including an unknown venue id) fall through to the EN
        app/global-not-found.tsx — an accepted tradeoff; see "i18n model"
        below for why a catch-all route meant to fix that measured worse, not
        better. The event pages (event/[id], es/event/[id]) are dynamic —
        see "Event page" under "Events".
  └── src/components/RootShell.tsx — the shared <html>/<body> shell (font
        preload, WebSite JSON-LD, LocaleProvider, Analytics, SW register)
        (site)/layout.tsx, es/layout.tsx and global-not-found.tsx (below) all
        render, parameterized by `lang` (#689 PR 1; PR 2's es/layout.tsx
        reuses it with lang="es", which also locks LocaleProvider to Spanish)
  └── src/app/global-not-found.tsx — 404 for a URL that matches no route at
        all (required once (site)/ became a route group with no top-level
        app/layout.tsx to compose a 404 from; `experimental.globalNotFound` in
        next.config.ts). Reuses RootShell + ROOT_METADATA/ROOT_VIEWPORT since
        it has no parent layout to inherit them from.
  └── src/app/manifest.ts, robots.ts, sitemap.ts, favicon.ico, apple-icon.png,
        globals.css — stay at the src/app/ root, outside (site)/: special
        metadata files and globals.css need no layout, and global-not-found.tsx
        needs the same globals.css import.
  └── src/app/api/**   (route handlers — no layout, so route groups don't
        apply; api/public/** is unauthenticated box reads and writes,
        api/admin/** backs the admin panel)
  └── SiteFooter.tsx (slim nav footer on every public page but the map — the crawl path to /venues)

Data layer (static TS modules, no API calls at render time)
  └── src/data/venues.ts          (public venue list — see "Data aggregator" below)
  └── src/data/published-venues.ts    (D1 snapshot written by admin Publish)
  └── src/data/grocery-osm.ts, pantries-plentiful.ts
        (scraper source arrays; not read by the public map since the #237 cutover)
  └── src/types/venue.ts          (canonical Venue type)

Lib (selected)
  └── src/lib/i18n.ts, LocaleContext.tsx, useDocumentTitle.ts  (i18n)
  └── src/lib/hours.ts   (open-status logic)
  └── src/lib/favorites.ts, distance.ts, searchVenues.ts
  └── src/lib/turnstile.ts, formRateLimit.ts  (form protection)
  └── src/lib/adminDb.ts, adminSession.ts, adminOrigin.ts  (admin gate)
  └── src/lib/adminOwner.ts, authEvents.ts, activityLog.ts  (owner-only Activity log, #679)
  └── src/lib/publishVenues.ts    (Publish engine)
  └── src/lib/blessingBoxes.ts    (live box reads)

Scripts (never imported by the app) — every one is listed, with run order,
in scripts/README.md
```

---

## Data aggregator pattern

All venue data is served from a single export: `venues` in
`src/data/venues.ts`. Components never import `published-venues.ts` or the
source arrays directly.

**Keep the list out of pages that don't show it (#721).** Importing anything
from `src/data/venues.ts` in a browser component ships the whole list with it,
so category labels and colors live in `src/lib/categories.ts`, the venue pages
get their summary text and nearby list from the server, and `PageNav` imports
the list (plus live boxes) only when its Saved list first opens.

```
Cloudflare D1 `venues` (status draft/published, category != blessing_box)
           ↓  admin clicks Publish → POST /api/admin/publish
           ↓  (src/lib/publishVenues.ts: snapshot, validate, commit via a
           ↓   publish-bot PR, then promote drafts in D1)
src/data/published-venues.ts   (literal Venue[] array + publishedAt)
           ↓
export const venues: Venue[]   (src/data/venues.ts — re-exported directly)
```

**D1 is the source of truth; `published-venues.ts` is its build-time
snapshot.** Since the #237 admin cutover the file is regenerated in full by
every Publish (its own header says do not hand-edit). `venues.ts` reads it as
a static ESM import, so the public map does no runtime venue fetch and the
pages stay statically cacheable. The snapshot is ordered by `id`
(`fetchPublishSnapshot`, `publishVenues.ts`). How Publish works: "Admin
panel" below.

**The source arrays no longer feed the map.** `grocery-osm.ts` and
`pantries-plentiful.ts` are still regenerated by the scrapers. Only tests
import them now; the refresh pipeline reads the two scraper outputs to
diff against D1 — see "Automated venue-refresh pipeline" below. The 10
hand-curated Pueblo Food Project records live only in D1.

**SNAP/WIC acceptance is a plain D1 field, admin-editable, no overlay.**
It used to live only in a static `benefit-flags.ts` file applied as a
runtime overlay so it survived scraper regeneration (#127). Migration
`0014` copied those matches into D1's `accepts_snap`/`accepts_wic` columns
(filling only NULLs), production got the migration and a Publish on
2026-09-25, and the overlay was deleted as dead code (#597) — D1 is now the
sole, permanently admin-editable source for both fields.

**Blessing boxes bypass this entirely** — see "Blessing Boxes" below.

**Canonical type:** `src/types/venue.ts` defines the `Venue` interface and
`VenueCategory` union. Every data source conforms to this type; there is no
source-specific type.

---

## Automated venue-refresh pipeline

**Why it exists:** after the #237 cutover, re-running the scrapers only
rewrote source `.ts` files nothing reads, so the only way to change a live
venue was a hand edit in `/admin` — every `last_verified` sat at 2026-05 for
four months. The fix is a **proposal pipeline, not a direct feed**: it
implements the ingestion half of the auto-refresh design in
`docs/admin/cloudflare-native-admin-spec.md` §6, writing into the
`change_proposals` table (`migrations/0001_init_admin_schema.sql`).

```
scripts/scrape-plentiful.py ─┐
scripts/fetch-osm-grocery.py ┤→ scripts/ingest-osm-grocery.py ─┐
                              │                                 ├→ scripts/refresh-ingest.ts
                        current D1 `venues` rows ───────────────┤   (scripts/refresh/diffEngine.ts,
                                                                 │    scripts/refresh/linkHealth.ts)
                                                                 ↓
                                                    D1 `change_proposals` rows
                                                    (status='pending')
```

Runs weekly in CI (`refresh-proposals.yml`, cron changed monthly→weekly in #543); run order and local use:
`scripts/README.md`; runtime secrets: AGENTS.md "Secrets"; guardrail and
chunked-write gotchas: AGENTS.md "Automated venue-refresh pipeline".

- **`fetch-osm-grocery.py`** is the only thing that talks to Overpass;
  `ingest-osm-grocery.py` only converts its download and is reused unmodified.
- **`diffEngine.ts`** is pure and unit-tested. It diffs each source's fresh
  records against D1's `draft`/`published` rows for that `source_type`,
  comparing only a **source-owned field allowlist**. OSM's `address`,
  `operator` and `hours_weekly` are excluded: they came from a one-off
  enrichment script (`scripts/scrub-osm-venues.ts`, deleted in #596; history
  in commit `c1e4536`/PR #102), so a plain re-run never reproduces them and
  diffing would propose wiping them. Found by running the pipeline end to
  end against local D1; the allowlist's own comment has the specifics.
  **Plentiful owns `hours_irregular` too, since #400** — the scraper emits
  "Once a month" + "4th Tuesday" as a structured `monthly_ordinal` entry (an
  unparseable non-weekly row becomes a prose `other` entry) instead of a
  sentence in `notes`. It's in `DESTRUCTIVE_CLEAR_GUARD` alongside
  `hours_weekly`/`phone` (a scrape that loses a schedule never proposes
  clearing it) and normalized for equality (sorted keys, slots and entries)
  so a re-scrape of an unchanged schedule proposes nothing.
- **Freshness:** a venue whose source-owned fields are unchanged still gets a
  "date-only" proposal (unless already stamped today). It needs no click
  (Kyle, 2026-09-15), and since the Venue Data Rebuild step 1 (2026-10-25)
  it **no longer moves `venues.last_verified`**: a download is not a
  confirmation. `proposalSql.ts`'s `buildProposalWriteStatements()` writes a
  `listed` fetch row to `venue_observations` (migration `0021`) and an
  already-`approved` proposal row with `applied_at` NULL (kept because
  `refreshAlerts.ts`'s staleness check reads it); no `venues` or `audit_log`
  write. `last_verified` now moves only when a person approves a real change
  or edits the venue; an approve stamps the approval date (Denver), never the
  card's own older date, and the stale check ignores the card's stamp (#866).
  It uses the
  same `isDateOnlyUpdateProposal()` predicate as the Places tab's
  `ToReviewSummaryBox`'s bulk-approve (`src/lib/adminProposals.ts` — #674
  folded the standalone `/admin/flags` queue that used to own this button
  into Places), so the two can't disagree on what counts.
  Every other shape is only ever a pending proposal, with one opt-in
  exception — see "Jev triage + rename pairing" below.
- **Jev triage + rename pairing (#543)** — `scripts/refresh/triage.ts` +
  `renamePairs.ts`, run only after every guardrail above. Each non-date-only,
  non-`link_health` proposal gets one batched call to Jev (an LLM triage
  service), which stores a lane on the row (`triage_lane`, migration `0016`):
  updates classify as likely-noise vs. needs-a-human; removes always stay
  needs-a-human; adds get no call. Degrades to untriaged (never fails) on a
  missing key, a 5xx/timeout, or 3 failures in a row. A same-source
  remove+add pair within 100m or matching phone becomes one rename proposal
  instead of two (`buildRenameProposal`); approving it writes
  `venue_id_aliases` so the next run maps the old id forward and the pair
  never re-proposes. **The one exception to "every other shape is only ever
  a pending proposal" above:** `proposalSql.ts`'s
  `buildAiAutoApplyStatements`, gated by `REFRESH_AI_AUTO_APPLY` (off by
  default), writes a `venues` mutation directly from the ingestion job
  itself — actor `refresh-pipeline-ai`, full `audit_log` row — when a
  phone/url change is formatting-only once normalized AND Jev scores it
  "same value" > 0.9. This re-check is deterministic and independent of
  Jev's score, so a miscalibrated triage answer alone can't trigger a write.
  Operational detail: the `0016` `schemaReady` probe and the per-run cost
  line are in `scripts/refresh-ingest.ts`; `JEV_API_KEY` is in AGENTS.md
  "Secrets"; the `REFRESH_AI_AUTO_APPLY` rule is in AGENTS.md "Automated
  venue-refresh pipeline".
- **Observations and venue pins (Venue Data Rebuild step 1).**
  `venue_observations` (migration `0021`) records what a source said about one
  field of one venue and when, apart from the published record: fetch rows
  from the refresh job, and **pins** — source `venue_direct`, written when an
  admin saves the edit form with "The place told us" ticked (PATCH
  `/api/admin/venues/[id]`, `pinWrites` in `adminVenueEditSql.ts`: the
  hours/contact fields the save changed, or every filled one if none did;
  never for blessing boxes). The newest pin per (venue, field) is live. A
  refresh proposal touching a pinned field never auto-applies through any
  lane (checked first in `buildProposalWriteStatements`) and carries the pin
  in `proposed_diff.meta.pins` (with `age_days` and `stale` past 12 months),
  which `ProposalCard.tsx` shows beside the change. Rejecting it once
  silences it: rejection memory keys on `diff_hash`, which ignores `meta`.
  Friendly Harbor's hours are pinned by the migration itself. Migration `0020`
  widened `change_proposals.source` for the rebuild's new sources
  (`care_and_share`, `website`, `usda_snap`, `cdphe_wic`); `venues.source_type`
  is unchanged until a new source creates venues. `0022` loaded the
  2026-10-25 hand-checked fixes as pending `website` proposals (`meta` holds
  `source_url` and `summary`; `notes` is appliable for `website` proposals only).
- **Care and Share reader (Venue Data Rebuild step 2,
  `scripts/refresh/careAndShare.ts`).** Care and Share is the named authority
  for hours, address, phone and website of its partner pantries and meal
  sites. `fetchCareAndShare` pages the Vivery "AccessFood" JSON behind
  careandshare.org/findfood (`LocationSearch` from the Pueblo County box's
  centre, radius to its corners, kept to the real county outline
  `public/data/pueblo-county-boundary.geojson` by point-in-polygon; then
  `LocationSchedules`),
  one request every 3.5 s. Any refusal, non-2xx, timeout, bad JSON or zero
  in-county result stops the source for that run: nothing from it is
  written and the job fails loudly; a missing listing never reads as a
  closure, and venues Care and Share doesn't list get nothing. Contact
  names/emails/phones are dropped at the parse boundary (`toCasLocation`'s
  field allowlist), so they reach no proposal, cache or log.
  `convertSchedules` turns Vivery rows (`dayOfWeek` 1 = Sunday; `daysOfMonth`
  "3rd" = a `monthly_ordinal`) into `hours_weekly`/`hours_irregular`, or
  refuses on anything it can't express exactly (a free-text note such as
  "And 4 to 6", every-other-week, `weeksOfMonth`, "call for hours"): then no
  hours change is proposed, the raw schedule text goes in `meta.schedule_text`
  and `meta.needs_review`, and the card always reads "needs a human".
  Matching runs only over our `pantry`/`meal_site` rows of any
  `source_type` (the category filter already leaves out blessing boxes): an alias
  on file or our venue with id `cas-<locationId>` first; then **strong** =
  name overlap ≥ 0.75, within 150 m, AND the same phone (renamePairs'
  `haversineDistanceKm`/`normalizedPhoneTail`), or — when Care and Share's
  listing has no phone at all — an identical name (1.0) within 150 m,
  unless our address is a venue pin. A strong match **writes
  `venue_id_aliases` itself** (`created_by` `refresh-pipeline`) — until this
  step aliases were only written on a human approval (migration `0016`'s
  comment predates this). That run's proposal carries `meta.new_alias`:
  the switch never applies it, the card says "New link", and rejecting it
  deletes the alias (trigger `trg_reject_undoes_new_alias`, migration
  `0024`; a future rebuild of `change_proposals` must re-create it), and
  that listing→venue pair is never auto-linked again (`REJECTED_LINKS_SQL`;
  the listing drops out rather than coming back as an add). Anything weaker but close is an **unconfirmed
  match**: a normal proposal with `meta.match`, which approving records as
  the alias (`applyApprovedProposal`). Two listings on one of our venues
  (Care and Share lists Lynn Gardens twice) become one review card with no
  field diff, whose `meta.match.upstream_ids` approving records as aliases,
  after which the listings read as one (diffed against the lowest id's
  address/phone/website, with every listing's schedule rows merged). A
  review-only card (no field change; `match`/`needs_review`) whose exact
  content Kyle already approved is not re-proposed (`dropAlreadyReviewed`),
  and rejection memory covers rejects, so neither returns weekly; its hash
  includes the schedule text, so a new schedule does come back. A listing with no candidate is an `add` (always Kyle; created
  as `source_type` `manual`, because `venues.source_type`'s CHECK has no
  `care_and_share`: `venueSourceTypeFor` in `adminProposals.ts`). Diffs
  compare canonical forms (24h sorted slots, abbreviated street line, phone
  digits, bare host+path), and an empty field on their side never clears
  ours. Identical = the date-only "still listed" path. Watch it without
  writing: `--only care_and_share --dry-run` (scripts/README.md).
- **Venue website reader (Venue Data Rebuild step 3,
  `scripts/refresh/website.ts`, I/O in `websiteIo.ts`).** The authority for
  hours, address, phone and open/closed of pantries and meal sites with no
  `care_and_share` alias, and (via the Pueblo Food Project gardens page) of
  gardens and edible landscapes. Never blessing boxes or events. Runs only
  as `--only website`, from the server's weekly timer (`ops/systemd/`,
  Monday 02:00 MT, a clean `origin/main` checkout), never in GitHub
  Actions: Gemini is the Antigravity CLI `agy` under Kyle's login there
  (`--sandbox`; model `PFM_GEMINI_MODEL`, default `gemini-3.8-flash-medium`).
  agy starts with every `CLOUDFLARE_*`/`OP_*` variable
  removed (`untrustedChildEnv`); the timer hands the D1 token over as a file
  (`PFM_SECRETS_FILE`) that `refresh-ingest.ts` reads and deletes at start
  and passes only to wrangler, so it is in no environment or file agy can
  read.
  Our code fetches each page itself (Node `http`/`https`, one site every
  4 s): every hop, redirects followed by hand, must be a public name AND
  connect through a pinned DNS lookup that refuses any loopback, private,
  link-local, tailnet or IPv4-mapped answer (`isPublicIp`), so no page can
  steer a request at this server's own services. There is no browser
  fallback: a page that needs JavaScript, refuses us or is near-empty is
  unreadable and writes nothing. Hours proposals touch only the kind of
  schedule the quote states (weekly or monthly), never clearing the other. Gemini reads only that text (fenced as untrusted, empty
  temp dir as cwd, no paths) and returns each field with a verbatim quote;
  a field survives only if the quote is in our text and agrees with the
  value (phone digits, house number, "closed"). Hours are converted by our
  own parser (`parseHoursQuote`) and count as exact only when its reading
  equals Gemini's AND the quote names the food service; a condition word
  (except, appointment, office, worship…), a date, or a disagreement makes
  a `needs_review` card with the quote instead. An address without a house
  number never replaces ours. A stated permanent closure is a `remove`
  (always Kyle); a page that fails or says nothing writes nothing for that
  venue (never a closure); every page failing, or any Gemini failure
  (quota, timeout, bad output), aborts the source with zero writes and a
  non-zero exit. **Discovery:** a venue whose `url` is a directory
  (Plentiful etc.) or missing, or a social page, gets ONE web search by
  Gemini; each candidate is fetched and counts only if the venue's name
  and house number + street are on it, then it is proposed as `url`
  (pending url proposals are re-read; approved/rejected ones end the
  search; "found none" is a `website_search` row in `venue_observations`,
  retried after 90 days; candidates are stored nowhere). **Kyle's
  rejections are field-level:** a value he rejected from this source is
  dropped even inside a bigger proposal (`rejectedFieldValues`); migration
  `0025` seeds one for Friendly Harbor's stale "last Friday" so it never
  reaches the queue while any other new value does, with the pin shown. The
  gardens page is re-read with Gemini only when its text fingerprint
  (`page_fingerprints`, 0025) changes; places on it we don't list are only
  logged (an add needs coordinates). The reader never supersedes 0022's
  hand-checked `website` cards. Each run ends with one `SUMMARY
  website-reader:` line in the journal.
- **SNAP and WIC list check (Venue Data Rebuild step 4, #938,
  `scripts/refresh/benefitLists.ts`).** Monthly, from its own workflow
  (`refresh-snap-wic.yml`, `--only snap_wic`), not the weekly job. Compares
  `accepts_snap` / `accepts_wic` on grocery, convenience and farm venues
  against two public lists: USDA's retailer-locator feature service on
  ArcGIS for SNAP (currently authorized stores only, one query for State CO,
  County PUEBLO; not the yearly historical zip on the data page, which is up
  to a year stale), and the Google My Maps KML that coloradowic.gov's
  find-a-store page links for WIC (no coordinates, so in-county is a ZIP
  list and matching is name + street number). The WIC map id is pinned and
  checked against the page each run. Any failed, refused, truncated or empty
  download writes nothing for that list and fails the job; the other list
  still writes. Matching reuses Care and Share's `nameScore`/`streetKey` and
  distance thresholds (no phone rule): **listed** (list yes, map no/unknown)
  proposes the tick; **maybe listed** (only an uncertain match, map
  no/unknown) proposes it with `needs_review`; a **shared** match (a record
  equally likely to be two of our venues, on a venue the map already ticks)
  is also a `maybe_listed` `needs_review` card but changes no field:
  approving it only links the record to that venue (`venue_id_aliases`);
  **not listed** (map yes, nothing on the list) is a
  review-only card that changes no field, because dropping off a list never
  means "doesn't accept". Only location evidence (same street number, or
  within 50 m, or 150 m with a half-matching name) stops a "not listed"
  card, so a chain's same-name store elsewhere can't hide a drop-off, and a
  record one venue matches strongly is never offered to another. Agreeing
  stores write the date-only "still listed" row (no card). A list missing
  ≥ max(5, 20%) of the map's ticked stores is treated as a bad read (the
  abnormal-drop guardrail). Cards carry the tick in column form (0/1/null),
  so approve's stale check matches the stored row; `applyApprovedProposal`
  applies `accepts_snap`/`accepts_wic` for these two sources only.
- **The automatic switch (`src/lib/sourceSwitch.ts`, migration `0023`).**
  Per (source, field), counted from `change_proposals` history: each
  human-approved update that applied something adds one per field;
  a rejection, or a `source_switch_resets` row, restarts it; automatic rows
  (pipeline actors, or approved with nothing applied) neither count nor
  break. A reset is written by PATCH `/api/admin/venues/[id]` when an edit
  changes a field whose current value is exactly what that source's newest
  applied change wrote (`resetsForEdit`): that is how "approve, then fix
  it" and undoing an automatic change show up, since Approve itself applies
  unedited. At 5 the pair is on, and `proposalSql.ts`'s switch lane applies
  a plain update whose every field is switched on — never an add, remove,
  clear, rename, unconfirmed match, `needs_review` card, or pinned field
  (pins are checked first) — under `refresh-pipeline-auto`, with an
  `audit_log` row and an accepted `venue_observations` row per field, and
  **without** moving `last_verified`. `care_and_share` and `website` are
  switchable (`SWITCH_SOURCES`), except `website`'s `url` (a site the reader
  found is always a person's call); Plentiful/OSM are narrowed in step 5.
  Hand-loaded `website` rows (0022's fixes, 0025's seed) are not counted.
  The Places page shows each pair's count via
  `SourceSwitchPanel`, read in the page's one parallel batch of reads; a
  failed switch read leaves the panel out instead of failing the page.
- **`linkHealth.ts`** checks each stored `url` (HEAD, falling back to GET)
  and proposes clearing it only on 404/410 — never on 403 (often a bot-block
  of the checker), 429, 5xx or timeout, which are logged only.
- **Guardrails, all fail loud (non-zero exit):** per-source zero-record
  abort; per-source abnormal-drop abort (≥ max(5, 20%) of active rows
  missing); a 150-proposal cap that aborts the whole run. Stricter than §6,
  which writes flagged removal proposals instead — chosen because the job
  runs unattended, and writing nothing beats half-writing.
- **Review:** the Places tab (`src/app/(site)/admin/places/page.tsx`,
  `VenueListView.tsx`'s "To review" column, `ProposalCard.tsx`,
  `api/admin/proposals/[id]/{approve,reject}`, #390, plus bulk
  `approve-date-only`, and `api/admin/review/batch`, #992, which runs up to
  100 proposal and submission decisions in order through the same
  `src/lib/adminReviewActions.ts` functions the single routes use, one
  item's failure never stopping the rest) — originally a standalone `/admin/flags` queue
  (`ProposalsReviewView.tsx`), folded into Places by #674, which now
  redirects there — is the only HUMAN-facing code path that turns a
  real-change proposal into a `venues` mutation — the ingestion job's own
  opt-in auto-apply lane (#543, above) is the one machine exception. How it
  handles the
  supersede race, stale applies and rejection memory: infra-kb "PFM AGENTS
  History — Venue-Refresh Pipeline", "Change-proposal review queue (#390)".
  A reject saves the card's optional reason in `change_proposals.review_reason`
  (#904, migration `0028`, null when none was given); the admin doesn't show it.
  Auto-supersede (§6.10a) and rejection memory (§6.10b) stay the ingestion
  job's concern, with one review-side exception: approving an update
  supersedes that venue's other pending update cards whose every change is
  now already on the venue (duplicate cards; `applyApprovedProposal`), and a
  card the server reports as already handled just leaves the list, not an
  error. Rename, match, needs_review and new_alias cards are never treated
  as duplicates.
- **Hiding a known-dead link (#234):** while a `link_health` finding is still
  `pending`, Publish (`fetchPendingDeadLinks` + `stripDeadLinkUrls`,
  `publishVenues.ts`) drops that exact flagged `url` from the snapshot, which
  covers the card, `/venue/<id>` and JSON-LD with no client JS. It compares
  the venue's *current* `url` to the flagged one, so a hand-fixed URL
  republishes at once. Ceiling: a pending finding alone doesn't light the
  Publish bar (`summarizePublishChanges` counts only venue-row changes), so
  hiding waits for the next Publish for any reason.
- **Alerts (#238 pending-age, #234 per-source staleness)** —
  `src/lib/refreshAlerts.ts`, run daily from the scheduled jobs below:
  emails `issues@pueblofoodmap.com` when a proposal has been `pending` over
  14 days, or a source has written no proposal in 40 days. Every successful
  run writes at least one row per source, so `MAX(created_at)` stands in for
  "last completed run" with no extra table; the file header has that
  reasoning and its `ponytail:` ceiling.

---

## Scheduled jobs

`custom-worker.ts` wraps vinext's fetch handler and adds `scheduled()`,
driven by one prod-only 5-minute cron. All the branching lives in
`src/lib/scheduledTasks.ts`'s `runScheduledTasks` (testable, unlike
`custom-worker.ts`, which imports a Vite virtual module — see that file's header):

- **Heartbeat** — pings Healthchecks.io every tick (a dead-man's switch:
  Healthchecks.io alerts when the pings stop).
- **Email retention (#594, 09:00 UTC daily)** — `src/lib/emailRetention.ts`
  blanks the email on `public_submissions` rows and rejected `box_adopters`
  rows after 90 days (rows kept), and deletes `alert_subscriptions` rows
  unsubscribed over 90 days (deleted, not blanked — the file header explains
  the UNIQUE-constraint and resubscribe risks).
- **Refresh alerts (09:30 UTC daily)** — see above; a separate slot so the
  two daily jobs never collide.
- **Dashboard snapshot warm (#992, hourly at minute 0)** —
  `refreshDashboardSnapshot` (`src/lib/dashboardSnapshot.ts`) for the
  default `30d` period, with the analytics tokens read from the env binding;
  see "Analytics snapshot" under the admin Dashboard.

Each daily job checks its own time gate on every tick and runs once a day,
so D1 isn't queried 288 times a day. Each job has its own `ctx.waitUntil`,
so a slow or failing job never delays the ping or the other job. Each daily job has a real-SQLite
`.sql.test.ts` as its pre-production proof, because staging has no cron.

---

## Viewport / selection state machine (MapWrapper)

All interactive state lives in `MapWrapper` (`src/components/MapWrapper.tsx`).
`Map.tsx` is a controlled component — it receives props and fires callbacks;
it holds no business logic.

Key state atoms and their roles:

| State | Type | Purpose |
|---|---|---|
| `selectedVenueId` | `string \| null` | Which venue card is open |
| `selectedEventId` | `string \| null` | Which special-event star pin is selected (#758, from `useMapUI`); opens the event card (#759); mirrored into `?event=<id>`, mutually exclusive with `selectedVenueId` |
| `viewport` | `'located' \| 'pueblo-center'` | Splash exit mode; determines initial map center |
| `viewMode` | `'map' \| 'list'` | Map canvas vs. full-screen list |
| `query` | `string` | Text search input |
| `selectedCategories` | `Set<VenueCategory> \| null` | Multi-select category filter (FilterPanel, #513); drives the category-autozoom effect |
| `filterOpenNow / filterSnap / filterWic` | `boolean` | FilterPanel's "Show only" switches (Saved in the bottom bar replaced the old favorites toggle, #513) |
| `filterPanelOpen` | `boolean` | Whether FilterPanel is open (#513) |
| `isDrifted` | `boolean` | User-location dot has left the viewport — shows "Re-center" |
| `isLocating` | `boolean` | Geo request in flight — spinner on BottomNav's "Near me" |
| `locationFailure` | `LocationFailure \| null` | Which message `LocationHelpCard` shows (denied / failed + reason), or null (#739) |
| `outsideCountyVisible` | `boolean` | Toast when the position is outside Pueblo County |
| `isPopoverOpen / activeIndex` | `boolean / number` | Typeahead popover ARIA state |
| `mapboxMap` | `mapboxgl.Map \| null` | Map instance, from Map.tsx's `onMapReady` |
| walking route | `useWalkingRoute` | The route (GeoJSON, distance/time, steps), the venue it targets, the stepper's turn and camera target, and the "share your location" hint (#134, #207, #555). Hands each card one `walk` object via `walkFor(id)`. Its latest-*request*-wins counter is bumped per request and per explicit clear, never on selection change (the Map prop is render-gated on the route's venue matching `selectedVenueId` instead) |

**Walking directions.** `parseWalkSteps(route)` (pure, `src/lib/walkRoute.ts`) turns the
Directions API legs into `WalkStep[]`, dropping any step with no instruction
or a malformed `maneuver.location` — the stepper flies the camera to that
coordinate, so a locationless step would crash it. `WalkStepper`
(`DirectionButtons.tsx`, #555) shows one turn at a time with Back/Next
(disabled at the ends, never hidden) and reuses `WalkStepsList` for its
"All turns" disclosure. `useWalkingRoute`'s `stepTo` is the one place a step
change lands: it sets `activeStepIndex`, moves the camera via
`focusPoint`/`focusRequestId`, and calls `refreshLocation` (MapWrapper's
`requestStepLocationRefresh`), which re-reads the user's position without
bumping `recenterRequestId` (that would start a competing flyTo).

**Walk without a location (#207).** Walk never uses `PUEBLO_CENTER` as the
origin — a route from downtown would mislead (Bus/Drive deep links omit
`origin` and let Google use the device's location). When `userLocation` is
null:

```
Walk tapped, userLocation === null
  → useWalkingRoute's walk() stashes venue.id in awaitingVenueIdRef
  → calls requestLocation()   (MapWrapper's handleLocateRequest: the same geo.request() flow "Near me" uses)
  → resume effect watches geo.state, applies decideWalkResume(awaitingVenueId, selectedVenueId, geo.state):
      granted + position     → fetchRoute(venue, position)    — draws the real route
      denied / failed        → setHintVenueId(venue.id)       — "share your location" hint, no route
      stale (venue no longer selected) → noop, nothing drawn or shown
```

`decideWalkResume` is pure and lives in `src/lib/walkRoute.ts`. The effect also waits out the
transient `{granted, position:null}` state (the Permissions API can fire
before `getCurrentPosition` succeeds) so a real grant isn't read as a denial.
`fetchRoute` takes `origin` as a parameter so the effect can pass the
just-resolved position without waiting for a re-render.

**Filtering pipeline** (computed in `useMemo`, run on every state change):

1. `allVenues` (stable module-level array) → attach Haversine distances from
   `origin` (user position or Pueblo center).
2. Apply category, open-now, SNAP, WIC, favorites, walking-distance filters.
3. Sort nearest-first.
4. Apply text search (`searchVenues`).
5. Result: `filteredVenues` — the only venue list passed to `Map` and `ListView`.

**Geolocation flow:**

```
User taps "Near me" (BottomNav)
  → handleNearMe() switches to map view if in list view, then
  → handleLocateRequest()
    → stamps userRequestedAtRef
    → increments recenterRequestId  (Map.tsx flyTo fires even if position unchanged)
    → calls geo.request()   (ONE try at low accuracy, ≤5 min cached fix, 5 s timeout, #921;
                              code 1 is the only "denied"; a timeout / unavailable error is
                              GeoState {permission:'failed', reason:'timeout'|'unavailable'} at
                              once, which the next tap simply retries — #738)
  → useEffect watches geo.state
    → clears isLocating when permission resolves
    → sets locationFailure (LocationHelpCard) if permission is 'denied' OR 'failed' AND a fresh user request was pending; clears it on a granted position (#739)
    → shows outsideCountyVisible if position is outside PUEBLO_COUNTY_BBOX
```

**Splash → auto-locate:** `SplashScreen` and `MapWrapper` run separate
`useGeolocation` instances. After "Find food near me", a `useEffect` on
`viewport === 'located'` runs `handleLocateRequest` once so the map centers
on the user without a second tap (#141; see `autoLocateDoneRef`).

**Drift detection:** `handleMoveEnd` checks whether the user-location dot is
inside the viewport shrunk by `DRIFT_PAD_DEG` (`src/lib/mapBounds.ts`; 0.002°, ~220 m) on every
edge, so "Re-center" doesn't flicker when the dot sits on the edge.

---

## i18n model

`t(key, locale, vars?)` (`src/lib/i18n.ts`) looks up the visitor's language
and falls back to English if a key is missing. The strings are split across
three plain `Record<string, string>` files so the browser only downloads what
it uses (#723):

- `src/lib/i18n.ts` — the English strings client components use, plus
  `ES_ON_EVERY_PAGE`, the two Spanish strings English pages show (the splash's
  Spanish button, the menu's "Ver en español").
- `src/lib/i18n.es.ts` — the Spanish twins of the client strings. The browser
  loads it only for a Spanish visitor: `SpanishMessages` (rendered by
  `src/app/es/layout.tsx`) registers it before the `/es` tree renders, and
  `LocaleContext`'s `setLocale("es")` / saved-cookie sync fetch it with
  `loadSpanish()` and switch only once it has loaded.
- `src/lib/i18n.server.ts` — strings only server code uses (email, page
  metadata, hub pages, JSON-LD, the event page), both languages.

On the server (RSC and SSR builds) and in vitest, `i18n.ts` merges all three
at module start behind `import.meta.env.SSR || import.meta.env.MODE === "test"`,
so server rendering is always complete in both languages; the browser build
drops that block. `src/__tests__/i18n.test.ts` walks the `"use client"` import
graph (`src/__tests__/helpers/clientI18nKeys.ts`) and fails if client code
uses a key that isn't in the browser dictionaries.

**Locale (the switchable client toggle) vs. tree (the route you're served
from) are two different things** — #689 PR 2 made this split explicit.
`LocaleContext` (`src/lib/LocaleContext.tsx`) holds the active `locale` in
React state and writes it to the `pfm-locale` cookie on change; it also
exposes a separate `tree` field, fixed for the provider's lifetime at
whichever root layout served the page. On the EN tree (`src/app/(site)/`,
no `initialLocale` passed to `LocaleProvider`), the provider still starts at
`"en"` and switches to the saved cookie's locale in an effect after
hydration (#289) — a Spanish visitor sees English briefly on a hard page
load there, for the same reason as before (#287: a server-side `cookies()`
read would make the route dynamic and lose the static edge caching these
pages depend on — see AGENTS.md "Discoverability / SEO" for the outage that
makes this constraint load-bearing). `localizedHref`
(`src/lib/localizedHref.ts`) always keys off `tree`, never `locale` — an EN
page whose locale cookie says "es" still links within the EN tree, so a
visitor never half-migrates.

**Two route trees, not one — what's mirrored and what isn't.** This is the
one place it's stated; code comments point here.

The in-scope routes (`/`, `/venues`, `/venue/[id]`, `/resources`,
`/about`, the four SEO hubs `/food-pantries`, `/snap-wic-stores`,
`/community-gardens`, `/blessing-boxes`, `/events/share` and `/event/[id]`;
`ls src/app/es` is the live list) are **mirrored**: each has a full `/es` twin with its own root
layout (`src/app/es/layout.tsx`, `lang="es"`, `LocaleProvider
initialLocale="es"` — which also LOCKS the tree, so a stale `pfm-locale=en`
cookie can never flip an `/es` page back to English post-hydration).

| Surface, on a MIRRORED page | Language |
|---|---|
| `<html lang>` | Server-rendered, matches the tree — `"en"` or `"es"` (#689 PR 2; two root layouts, `RootShell` shared) |
| Visible page body | Matches the tree — the SAME client "Content" component (`useLocale()`, #289) renders under whichever provider is active |
| `<title>`, `<meta>` description, OpenGraph/Twitter | Server-rendered, matches the tree (`buildPageMetadata`'s `locale`/`mirrored` options, `src/lib/site.ts`); `hreflang` alternates (`en`/`es`/`x-default` → EN) point at the counterpart URL |
| JSON-LD (venue schema, WebSite, `/about`'s FAQPage) | Matches the tree — every builder in `src/lib/venueSchema.ts` takes an optional `locale` (defaults `"en"`), sets `inLanguage` and `/es` URLs. Supersedes the old #386 "always English" rule |
| URLs | English slugs under `/es` (`/es/venues`, `/es/venue/<id>`) — not translated |

Non-mirrored pages (`/suggest`, `/feedback`, `/privacy`, `/report/*`,
`/box/*`, `/boxes/activity`, `/alerts/*`, `/admin/*`, `/api/*` — #689 "Out"
scope) keep the PRE-#689 behavior exactly: single URL, English-only
`<title>`/metadata/JSON-LD, visible body follows the client-side locale
toggle only, `<title>` corrected client-side after hydration (#589, #605,
#610 — below). `/venue/[id]` and `/es/venue/[id]` both deliberately keep
their SSR `<title>` as the venue's proper name — nothing to translate
(#287's original reasoning still applies there, just per-tree now).

**Unmatched /es/* URLs render the ENGLISH 404, not a Spanish one** — an
accepted tradeoff (#689 PR 2 follow-up, round 2). There is no `es/[...rest]`
catch-all: an es/venue/[id] id outside `generateStaticParams` 404s at Next's
ROUTING level (dynamicParams=false), before that page's own `notFound()`
call ever runs. The only in-tree `es/not-found.tsx` serves the dynamic
`/es/event/[id]` (#762); it has the same blank first paint noted below. The
catch-all (tried and removed) measured WORSE on low-end
phones than the prerendered `app/global-not-found.tsx` it replaced:
`notFound()` thrown from a genuinely dynamic, per-request route ships
Next's own blank `__next_error__` shell (no CSS, no-store, fetched fresh
every time), not the instant, cacheable, fully-branded English fallback.
Every unmatched `/es/*` URL — a bad venue id or a wholly made-up path —
now falls through to that same English `global-not-found.tsx`, same as
any unmatched EN-tree URL.

**`<title>` on a NON-mirrored page (#589; client-side fix #605, self-heal
#610):** Next.js Metadata renders `<title>` once, server-side, always in
English (`buildPageMetadata`/`generateMetadata`, `src/lib/site.ts`).
`useDocumentTitle` (`src/lib/useDocumentTitle.ts`) corrects it for the
current locale after hydration and on a live EN↔ES toggle; every localized
page's "Content" component calls it with a `t()`-composed string. A plain
`document.title = ...` wasn't enough on a hard load while metadata was
streamed: Next's streaming-metadata Suspense chunk could arrive after the
hook's effect and overwrite `<title>`'s DOM node directly (bypassing the
setter) — a real timing race, not a fixed order. Since #948,
`htmlLimitedBots: /.*/` in `next.config.ts` turns streaming metadata off, so
the server sends `<title>` inside `<head>` before any script runs and that
race should no longer occur; the observer stays as a cheap guard (nothing
has verified that no other late `<title>` write exists). So the hook
self-heals with a `MutationObserver` on `document.head`,
disconnected on unmount so a page that stays English (`/venue/[id]`) is
never corrected by a stale observer. The hook's header has the full trace.
**On a mirrored page** the server `<title>` is already correct for its tree
(English on `(site)/`, Spanish on `es/`), so `useDocumentTitle` is called
with `skip: tree === "es"` (#689 PR 2) — a true no-op there, not a
harmless-but-wasted re-write of the same string.

**Translation notes:**
- Mexican / Latin American Spanish throughout (not Castilian).
- US government program names (SNAP, WIC) are not translated.
- Keys marked `[CHECK]` in the ES dictionary need review by a native
  Mexican-Spanish speaker for regional naturalness.

---

## Crawlability and indexing

The SEO/AEO plan (`docs/seo-aeo-plan.md`, Phase 0) is the source for this section.
The rules it sets:

- **Every venue page must be reachable through server-rendered links**, not only
  through the sitemap. `/` has a visually hidden `<nav>` (skip-link style) that
  links to `/venues`, `/resources`, `/about` and the three hub pages below
  (the `/es` page has a Spanish twin). `SiteFooter` links to `/venues`,
  `/resources` and the three hubs on every other public page, including
  `/venue/<id>`. `/venues` links to every venue and to the three hubs. The map's own links only exist after JS runs.
- **`/venue/<id>`** has a visible breadcrumb (Map › All places › name) plus a
  matching `BreadcrumbList` JSON-LD (`buildVenueBreadcrumbJsonLd`). The page's
  ODbL credit comes from `SiteFooter`.
- **The sitemap is build-time data plus one live read**: the static routes plus
  the published venues, plus (since #762, `force-dynamic`) the published
  upcoming and live events read from D1 per request, in both languages; any
  failure of that read lists no events and never fails the sitemap (see
  "Event page"). `src/__tests__/seo.test.ts` fails if a static sitemap URL has no
  `page.tsx`. That's how the old `/boxes` entry 404'd unnoticed. Blessing
  Boxes aren't in it: `/box/<id>` is a `noindex` redirect shell into the map
  card. Boxes appear in the sitemap only as the read-only `/blessing-boxes` list
  (+ its `/es` twin; REVIEW.md). Every mirrored route's entry carries `alternates.languages`
  pointing at its `/es` (or EN) counterpart, and the counterpart itself is a
  SEPARATE full entry — not just a cross-reference (#689 PR 2, `src/app/sitemap.ts`).
- **Only `pueblofoodmap.com` is indexable.** `custom-worker.ts` adds
  `X-Robots-Tag: noindex, nofollow` to every response on any other host
  (dev., *.workers.dev), via `src/lib/indexingHost.ts`. This is deliberately a
  header, not a robots.txt `Disallow`: a crawler must be able to fetch a page
  to see its noindex and drop it. The post-deploy smoke test
  (`scripts/smoke.sh`, both deploy workflows) fails if a workers.dev origin
  stops sending it, and on prod if the canonical host ever sends it.

- **`/llms.txt`** is a hand-written static file, `public/llms.txt` (llmstxt.org
  format). Cloudflare Workers Static Assets serves it before the Worker runs
  (`text/plain; charset=utf-8`, no route or middleware involved, same as
  `sw.js`), and the post-deploy smoke test (`scripts/smoke.sh`) checks it. It carries no counts, so it
  can't go stale; update it by hand when a public page is added or renamed.
- **AI crawler policy** lives in `src/app/robots.ts` (WHY in its header):
  answer/search bots are allowed, training-only crawlers are blocked.

### Answer-first venue pages (SEO/AEO plan Phase 2, `src/lib/venueSummary.ts`)

`buildVenueSummary(venue, locale, options?)` assembles a venue's answer-first
paragraph — what it is (with "free" wording only for `FREE_CATEGORIES`), its
hours in words, SNAP/WIC only when confirmed `true`, and "Last verified" —
from verified `Venue` fields only, entirely at build time (no `new Date()`,
no client-only `Intl`). It's called from **both** sides of the render: the
server (`buildVenueJsonLd`'s `description`, `venuePageMetadataFields`'s meta
description) and the client (`VenueContent`'s on-page paragraph, at the
page's own current `locale`) — the same function, so the three can never
drift apart. One deliberate exception (#921): for a SNAP store,
`buildVenueMetaDescription` moves the SNAP/WIC fact first and names the store
("Loaf 'N Jug accepts SNAP/EBT."), because a description opening "It
accepts..." has nothing for "it"; the on-page paragraph and JSON-LD keep the
summary's order and wording. `{ includeAddress: false }` drops the street address from the
sentence (VenueContent passes this — the address is already shown in the
header just above); the default (`true`, used by meta/JSON-LD) keeps it.

- **City parsing** (`parseVenueCityCore`/`parseVenueCity`): pulls the city
  out of a free-text address for the page `<title>`
  (`"{Name} – {category} in {City}, CO"`, ladder-shortened to fit ≤ 70
  rendered chars, never truncating the name; a SNAP store first tries
  `"{Name}, {City}, CO: Accepts SNAP/EBT"`, then `"{Name}, {City}: Accepts
  SNAP/EBT"`, then `"{Name}, {City}: SNAP/EBT"`, then the normal ladder, so
  the place is never dropped, #921) and the no-address sentence.
  The core returns `string | null`; `buildVenueJsonLd`'s `addressLocality`
  uses the core directly and OMITS the field on `null` rather than emit
  fallback prose ("Pueblo County") as a structured-data city name.
- **Postal code** (`extractPostalCode`, venueSchema.ts): takes the LAST
  5-digit group in the address, not the first — a leading 5-digit house
  number (e.g. "37137 US 50 Bus...") would otherwise win over the real zip.
- **OSM placeholder guard** (`PLACEHOLDER_ADDRESS`): a venue whose
  `address` is literally "Address not in OpenStreetMap" (an OSM import gap)
  never shows that string in the summary, `<meta description>`, or JSON-LD
  `streetAddress` — same guard the map card and venue page apply
  (`displayAddress`, beside the constant; their fallback is raw lat/lng; a sentence falls
  back to the parsed city instead).
- **`sameAs`** is emitted only when a venue's `url` is unique among
  published venues (`URL_COUNTS`, computed once at module load) — 10
  gardens/edible landscapes share one Pueblo Food Project program-page URL,
  which is not any single venue's own identity.
- **Nearby** (`nearbyVenues`): the 3–5 nearest same-category published
  venues by haversine distance (`src/lib/distance.ts`), computed in the
  server `src/lib/venuePageData.tsx` (shared by the EN and ES venue pages) and passed to `VenueContent`
  as a prop — adds no client JS.

---

### Hub pages (SEO/AEO plan Phase 3, #709)

`/food-pantries`, `/snap-wic-stores` and `/community-gardens`, each with an `/es`
twin (`localizedHref`'s `MIRRORED_STATIC` lists them). They are the pages meant to
rank for the queries people type ("food pantry Pueblo", "SNAP stores Pueblo").
`/blessing-boxes` (PR B, below) is the fourth, and the one dynamic exception.

- **Server components with a `locale` prop**, not the `/venues` client-component
  pattern: `src/components/HubPages.tsx` exports `FoodPantriesHub`,
  `SnapWicHub` and `CommunityGardensHub`. The six `page.tsx` files are thin
  wrappers (`buildPageMetadata` with `mirrored: true` on BOTH trees, then the hub
  with a fixed locale), so the routes stay static and add no client JS beyond
  the existing `PageNav`/`SiteFooter` chrome.
- **List logic is pure** (`src/lib/hubPages.ts`): pantries sorted by name; SNAP/WIC
  places by strict `=== true` with counts computed from the filtered list;
  gardens then edible landscapes; `allFree()` gates "free" wording on
  `FREE_CATEGORIES`; `hubAddress()` hides the OSM placeholder; `hubHours()` is
  `buildHoursSentence` (venueSummary.ts). A place with no hours says
  "Hours not listed. Check before you go." — never invented hours.
- **JSON-LD** is the house builders fed the exact rendered list:
  `buildVenueListJsonLd` (ItemList) on every hub, and `FaqSection` builds the
  FAQPage from the same items array it renders, so the schema text can't drift
  from the visible text. `/resources` gets the same `FaqSection` through
  `resourcesFaqJsonLd()` (`src/lib/resourcesFaq.ts`), passed to the client
  `ResourcesContent` as `faqJsonLd`; `ResourcesContent` renders the visible FAQ
  with `faqItemsFor`. The official source URLs and fetch dates for those
  answers are in the header of `src/lib/resourcesFaq.ts`.
- **Sitemap and smoke test:** each hub has EN + ES entries with alternates;
  the post-deploy smoke test (`scripts/smoke.sh`) checks all eight (incl. `/blessing-boxes`) for 200 and the `/es` ones for `<html lang="es">`.
- **`/blessing-boxes` (+ `/es`) is the dynamic one.** Boxes live only in D1, and
  admin edits must show immediately, so both page files set
  `export const dynamic = "force-dynamic"` (route-segment config; it affects only
  those two routes — the build's route table shows them as ƒ and nothing else
  changed). `src/lib/blessingBoxesHubData.ts` reads D1 through `getCloudflareContext().env.ADMIN_DB` +
  `loadLiveBoxesForHub` (the boxes query + visible check-ins for `status`; same
  SQL and mapper as `loadLiveBoxes`, minus its photo/adopter/needs reads; never
  `getAdminDb`, never host contact), wrapped in React `cache()` so
  `generateMetadata` and the page share one load per request. On a
  D1 error it returns `degraded: true`: the page shows an honest message with a
  map link (never "0 boxes"), no JSON-LD, and the metadata adds
  `robots: { index: false, follow: true }`. Each box links to the map card at
  `/?venue=<id>` (`/es?venue=<id>`). Read-only per REVIEW.md: no check-in,
  photo, adopt or alert controls. No page caching (`force-dynamic`); the cost is 2 D1 reads (~30 box rows, then their check-ins; one more check-in read per
  extra 100 boxes) per page view, and the upgrade path is an edge-cached read like `src/lib/edgeCache.ts`.

## Form-route triad

Three user-submission flows share the same structure:

```
/report/[venueId]/page.tsx   → ReportForm   → POST /report/submit
/suggest/page.tsx            → SuggestForm  → POST /suggest/submit
/feedback/page.tsx           → FeedbackForm → POST /feedback/submit
```

Each route handler (`src/app/(site)/*/submit/route.ts`) runs the same pipeline:

1. Content-Type guard
2. **Cloudflare Turnstile** verification — rejects bots before any further
   processing. The client widget (`src/lib/useTurnstile.ts`, Cloudflare's own
   `api.js` script, no wrapper library) renders inside the form; its response
   token is submitted with the form data.
3. Honeypot check — a hidden `website` field; bots fill it, humans don't.
   Returns a fake `{ok: true}` to bots (silent drop, no signal).
4. D1-backed rate limit (#587) — `src/lib/formRateLimit.ts`'s
   `checkFormRateLimit()`, a thin wrapper over the Blessing Boxes check-in
   path's shared D1 counter (`src/lib/checkinRateLimit.ts`): 5 req/IP/hour
   plus a site-wide 50/hour per form. D1, not an in-process `Map`, because
   Workers run many isolates with no shared memory; the file header has the
   cap reasoning.
5. Server-side field validation (mirrors client-side).
6. Email via Resend to the appropriate `@pueblofoodmap.com` address.

**`/suggest/submit` and `/report/submit` also queue (#258):** after step 5
they insert one pending `public_submissions` row
(`migrations/0002_public_submissions.sql`) before the email — the record an
admin reviews on the Places tab (#675 folded the standalone
`/admin/submissions` queue in; see "Admin panel" below). The insert has its own try/catch: a D1
failure is logged (`db_write_failed`) and never blocks the email or changes
the response, so the email stays the authoritative success signal.
`/feedback/submit` never queues — general feedback has nothing for an admin
to act on (it does reach D1, for step 4 only).

**Why Turnstile over reCAPTCHA:** the app runs on Cloudflare Workers.
Turnstile is a first-party Cloudflare product with a simpler integration
model and no Google dependency — appropriate for a civic app serving
populations that may distrust Google tracking.

**PII policy:** in the form handlers, IP addresses are used only for
rate-limiting — never logged or persisted. The one other use is analytics: the
`/ingest` relay passes the visitor IP (`CF-Connecting-IP`, as
`X-Forwarded-For`) to PostHog for a city lookup, and PostHog's "Discard client
IP data" setting throws it away after (#919, `src/lib/ingestTarget.ts`). Contact emails go to Resend in the email body; the route handlers
do not log them.

**What Cloudflare Workers Logs keeps:** logs are on for prod and staging
(`wrangler.jsonc` `observability`) with `invocation_logs: false`. Only the
app's own console lines (`src/lib/logger.ts`) and uncaught exceptions are
stored, each tagged with the request method, URL path and Ray ID. The query
string is stripped (`redact_query_string: true`), because alert confirm/stop
links carry a live subscription token in `?t=`. Cloudflare's per-request
invocation records are off, because they store every request header, client
IP included. Measured on a probe Worker 2026-10-22: no headers and no IP
appear in the stored events. Since #971, `custom-worker.ts` and
`src/instrumentation.ts` also copy scrubbed server errors (`src/lib/posthogError.ts`)
and console/logger lines (`src/lib/posthogLogs.ts`) to PostHog Error Tracking and
PostHog Logs, and `src/lib/posthogServerEvent.ts` emits anonymous server counts
(random UUID, `$process_person_profile: false`, `$geoip_disable: true`).

---

## Map library — Mapbox GL JS via react-map-gl

The map renders via `mapbox-gl` v3 + `react-map-gl` v8 (import path
`react-map-gl/mapbox`), using the `streets-v12` Mapbox hosted basemap style.
It replaced react-leaflet in May 2026 (#44–#48); the issues and commits
record the swap, not the reason.

**Loading is deliberately staged,** because mapbox-gl dominated mobile
performance:

- **Client-only.** `mapbox-gl` needs `globalThis` and a WebGL canvas, so
  `MapWrapper.tsx` loads `Map.tsx` with `next/dynamic` + `ssr: false`. That
  must stay in a Client Component — `ssr: false` is silently ignored in
  Server Components.
- **Code-split (#202).** `HomePageClient.tsx` dynamic-imports `MapWrapper`
  (`SplashScreen` is a static import since the mobile-LCP fix), moving synchronous JS (geolocation
  hooks, venue data, sheet controls) out of the blocking parse window to
  cut TBT on throttled phones.
- **Deferred (#226).** `next/dynamic` fetches its chunk the moment the
  component first *renders*, so `useDeferredMapLoad`
  (`src/lib/useDeferredMapLoad.ts`) gates whether `<MapCanvas>` renders at
  all. Until then MapWrapper shows `ListView` in the same box (already
  interactive, no layout shift). The map loads on whichever comes first:
  idle time (`requestIdleCallback` with a timeout, or a `setTimeout`
  fallback for Safari) or the first pointerdown/touchstart/scroll/keydown/
  focusin — keyboard events included so assistive-tech users get the same
  early trigger.
- **Held behind the splash (#588).** While the first-visit splash covers the
  screen, the `hold` argument suppresses only the idle branch, so mapbox-gl's
  ~530ms parse doesn't run while nobody can see the map (and Lighthouse's
  never-interacting run stops paying for it). A tap on a splash CTA still
  starts the load at once, in parallel with the geolocation request;
  releasing `hold` is itself a trigger.
- **Deep links load eagerly.** `?venue=<id>` or `/#venue=<id>` passes
  `eager`, so the map loads on first render; the #132 deep-link effect then
  waits for `mapboxMap` before selecting the venue.

**Token scopes:** the public token (`pk.*`, `NEXT_PUBLIC_MAPBOX_TOKEN`) needs
only `styles:tiles`, `styles:read`, `fonts:read`. Narrowing the scope
reduces the blast radius if the token leaks via client bundle inspection.
See [AGENTS.md](AGENTS.md) for rotation procedure and URL restrictions.

---

## Hosting — Cloudflare Workers via vinext

The app is a Next.js App Router project built for Cloudflare Workers by
vinext (Cloudflare's Next.js API on Vite): `vite build` with `vite.config.ts`
(vinext + `@cloudflare/vite-plugin`) writes the Worker to `dist/server` and the
public assets to `dist/client`, and `custom-worker.ts` wraps vinext's handler.
Nothing is prerendered at build time; `generateStaticParams` pages render on
first request per Worker instance and are then served from memory. Bindings
come from `cloudflare:workers` through `src/lib/cloudflareContext.ts`. It moved
off Vercel in May 2026 (#42/#53; the reason isn't recorded) and from OpenNext
(`@opennextjs/cloudflare`) to vinext in October 2026.

**Deploys run through GitHub Actions only.** Workers Builds is disconnected
(`deploy-prod.yml`'s header explains why the two must never run together).
Push to `main` → `deploy-prod.yml` deploys the top-level `wrangler.jsonc`
Worker (`pueblo-food-map`, pueblofoodmap.com); push to `dev` →
`deploy-dev.yml` deploys the staging Worker at dev.pueblofoodmap.com. `main`
only receives the release PR, `hotfix/*` and `publish-bot` (below). Only
`deploy-prod.yml` has a `workflow_dispatch` recovery trigger.

**CI is the gate.** `ci.yml` runs `lint → design:lint → design:drift →
typecheck → test:ci → Python scraper self-tests → build` on every PR into
`main`/`dev` and every push to `main`, and is a required check on both
branches. Production-dependency CVEs are gated by the required "Dependency CVE
Audit" job in `weekly-security-audit.yml`. The deploy
workflows re-run only lint, design:drift and typecheck, since nothing
reaches either branch without that check (changed 2026-09-23: the full
re-run cost ~3 min per deploy and let flaky tests block green changes).

**One scoped exception:** a `publish-bot` PR whose merge-base diff touches
*exactly* `src/data/published-venues.ts` skips lint, design:lint,
design:drift, the full test suite (replaced by a published-data/venue-shape
subset), the Python scraper self-tests, and the blocking production `bun audit`
in "Dependency CVE Audit"; typecheck and build always run. The diff check, not
the branch name, is the safety property — see the comment in
`.github/actions/detect-data-only/action.yml`, the step both workflows share.

**Release flow (replaced ad-hoc `dev` → `main` promotions).** Work
merges to `dev` (`pr-title.yml` requires Conventional Commit PR titles).
`release.yml` (`workflow_dispatch` only, when Kyle says "cut the release") first
runs `scripts/release/decide.mjs`: identical files on `dev` and `main` end the
run green with no PR, an open release PR is updated in place or left alone, and
a stuck sync PR stops the run red. It then runs
`scripts/release/prepare.mjs` (dry run: next version
from the merged-PR titles — `feat` → minor, else patch, major only via a forced
version — plus the PR list), has Claude write the plain-language CHANGELOG.md
section (the run fails unless that is the only file changed, and unless
`scripts/release/check-push-target.sh` confirms `origin` still pushes to this
repo — the model step shares the checkout that holds the write token), then bumps
`package.json` itself (`bun.lock` does not store the root version) and opens
`Release vX.Y.Z` from `release/vX.Y.Z`
into `main`. `main` requires linear history, so it is squash-merged; that
triggers `deploy-prod.yml`. Once the smoke checks pass, two independent jobs
run: `release` tags `vX.Y.Z` and publishes the GitHub Release from that
CHANGELOG section (a no-op when the version already has a release, which keeps
`publish-bot` merges from tagging anything), and `sync-dev` (after ANY push to
`main`) opens a `sync/main-<sha>` PR into `dev` with auto-merge as a MERGE
COMMIT, unless `dev` already contains `main`. Squash releases leave `main` and
`dev` with diverged histories; the merge commit re-joins them, carries hotfix
code and venue data to staging, and keeps the next release PR conflict-free.
`main-source-guard` (`main-source-guard.yml`) rejects PRs into `main` unless
from `release/*`, `hotfix/*` or `publish-bot`. Since a squash means the `v*`
tag doesn't carry dev's old commits, the `release` job also writes a lightweight
`cut/vX.Y.Z` tag on the dev commit that went live; the next release's PR list
starts at the newest reachable `cut/*` tag (falling back to the newest `v*` tag
for the first run and for hotfixes). Operating rules and the hotfix lane:
AGENTS.md "Release schedule".

**`GITHUB_TOKEN` pushes don't trigger workflows.** GitHub won't start a
workflow for a push made with `GITHUB_TOKEN`, so a workflow that merges into
`main` that way lands a commit that never deploys, with no red signal.
That's why Dependabot targets `dev` (#375) and its auto-merge uses a GitHub
App token (`RELEASE_PLEASE_APP_*` secrets, named for a retired workflow), and
why Publish uses the `GITHUB_PUBLISH_TOKEN` PAT. Auto-merge only waits for CI
because the `dev` ruleset requires the same checks as `main` (delete that
ruleset and auto-merge silently becomes merge-on-open). A consequence: a
dependency bump, security bumps included, waits on `dev` until the next
release. Any new workflow that pushes to `main` must avoid `GITHUB_TOKEN`. Incident history:
infra-kb "PFM ARCHITECTURE History — 2026-09-24 Trim".

**Security fixes.** Dependabot *security* updates always target `main` (they
ignore `target-branch`), so they are off in repo settings and `security-fix.yml`
replaces them: daily it runs `scripts/security/audit-fix.sh` on `dev`, which
checks the required production gate (`scripts/security/audit-prod.mjs`, running
`bun audit --prod`) first and, only when prod fails, applies
`bun audit fix --lockfile-only --ignore-scripts --minimum-release-age=259200`
(build-tool-only advisories are skipped while production is clean and left to
weekly Dependabot; when production is red, Bun's `audit fix` upgrades vulnerable
dev-only packages in `bun.lock` in the same PR, so a bundled dev-tool bump that
breaks lint or build falls back to a hand fix using the issue's recipe; a version
under 3 days old is never locked, since the PR merges with no human). If the
required "Dependency CVE Audit"
command passes on the fixed lockfile it opens an auto-merging
`fix/security-advisories` PR into `dev` with an App token, reusing only a
same-repo PR (`--head` matches by branch name, so a fork PR could otherwise be
adopted). A fix that would still leave the check red is not shipped: while the
check is red nothing merges unless one PR turns it green, so a partial PR could
never land. Issue state follows dev's own lockfile: one bot-authored issue,
"Security check is failing and cannot be fixed automatically", is created or
edited while dev fails (not when the PR was just created and is minutes from
merging) and closed when dev passes. The run is green when the result was
reported (fixed, or issue raised) and red when the job itself could not run.

**Environment variables:** `NEXT_PUBLIC_*` vars are baked into the client
bundle at build time, so they are GitHub Actions repo secrets injected into
the `deploy-prod.yml`/`deploy-dev.yml` build (not Cloudflare dashboard build
variables — that was only true under Workers Builds). Runtime secrets
(`RESEND_API_KEY`, `TURNSTILE_SECRET_KEY`, …) are `wrangler secret put` on
the Worker and read at request time. Full list: the secrets table in
`docs/agents/secrets.md`.

---

## Offline / installable app (#130)

The map can be installed to a phone's home screen and keeps working with no
connection — minus the map itself (Mapbox tiles are out of scope).

**Pieces.**
- `src/app/manifest.ts` → `/manifest.webmanifest` (name, `short_name` "Food
  Map", `start_url` `/`, standalone, bone-50 colours tied to `ROOT_VIEWPORT`'s
  (`src/lib/site.ts`) `themeColor` by `manifest.test.ts`). Icons in
  `public/icons/` plus `src/app/apple-icon.png` are PNGs drawn from the OG
  image's pin mark.
- `public/sw.js` — hand-written service worker, no Workbox. Served as a plain
  static file (never bundled); `public/_headers` sends `Cache-Control:
  no-cache` so each deploy's copy reaches visitors.
- `src/components/ServiceWorkerRegister.tsx` (mounted in `layout.tsx`) —
  registers `/sw.js` in production builds only, after `load` and then browser
  idle, so it never competes with first paint. In dev it unregisters any
  worker left over from a local `vite preview`.
- Offline notice — `useMapUI`'s map-unavailable fallback (#165) now carries a
  reason. WebGL missing → "Map unavailable" (unchanged). WebGL fine but
  `navigator.onLine` false at mount → list view with "Map needs a connection.
  The list still works." Checked once on mount only: going offline mid-session
  leaves a working map alone, and coming back online needs a reload.

**What's cached** (one cache, `pfm-<CACHE_VERSION>`):

| Request | Strategy |
|---|---|
| `/`, `/venues`, `/resources` and their `/es` twins — navigations only | Network-first; the cached copy is served only when the network fails, else the same page from the other tree (`/` ↔ `/es`, `/venues` ↔ `/es/venues`), since only one tree is precached and the installed app always launches at `/`. Keyed by path, so `/?venue=x` shares `/`'s entry. |
| `/_next/static/*`, `/fonts/*`, `/icons/*`, `/manifest.webmanifest` | Stale-while-revalidate. The hashed `/_next/static` files are `immutable` in the HTTP cache, so the revalidate step is normally served from disk rather than the network. |
| Any other same-origin page navigation (e.g. `/about`, `/venue/<id>`) | Network-only — never cached itself. On a network failure it falls back to the precached shell of its own tree (`/` or `/es`, else the other one) rather than the browser's own offline error page (below), never to the requested page's real content. |
| `/api/*`, `/admin*`, `/alerts*` (subscription token in `?t=`), `/box/*` (live D1), anything cross-origin (Mapbox, analytics, Turnstile), any non-GET | Never touched, never falls back — straight to the network. |

**Same-session offline navigation (#130 follow-up).** A `next/link` tap (BottomNav's "Help", the Menu drawer's links) is a client-side transition, not a page load: Next fetches an RSC payload first, which the router itself falls back to a real browser navigation for when that fetch fails (its own console warning: "Failed to fetch RSC payload ... Falling back to browser navigation"). That fallback navigation used to have nowhere to land when the target page was never visited/cached offline (e.g. tapping "About" for the first time with no connection) — the browser showed its native offline error page instead of the app. Fixed by giving every other same-origin navigation a shell-fallback (table above): the visitor lands on the cached `/` map shell — a working app, not a dead end — rather than the target page's real content, since that was never fetched. `src/__tests__/serviceWorkerShellFallback.test.ts` covers the new classification and fallback function.

**Install-time precache.** On a first visit every request happens before the
worker controls the page, so none of it passes through the worker. `install`
therefore fetches the three shell pages itself and caches every
`/_next/static` and `/fonts` URL their HTML references. Only the open page's
language tree is precached (`/`, `/venues`, `/resources`, or the `/es`
three), read from the uncontrolled window that registered the worker (#721);
the other tree's shells are cached network-first on first visit. The venue dataset is
compiled into those pages and bundles (`src/data/published-venues.ts`), so
the list and the in-map venue card work offline. Live blessing-box status
(`/api/public/blessing-boxes`) does not — `useBoxesList` already treats a
failed fetch as "no boxes". `/venue/<id>` detail pages and other routes are
not cached.

**Bust the cache:** bump `CACHE_VERSION` in `public/sw.js`. The new worker
installs on visitors' next page load, takes over immediately (`skipWaiting` +
`clients.claim`), and deletes every older `pfm-*` cache on activate. Ordinary
deploys don't need a bump for correctness: shell pages are network-first,
and new hashed assets are new URLs. Storage is another matter. A previous
deploy's `/_next/static` entries are never evicted until the version bumps,
so the cache grows by roughly one shell's worth of chunks per deploy a
visitor sees. ponytail: bump `CACHE_VERSION` every few releases. The upgrade
path is pruning `/_next/static` entries that the freshly fetched shell HTML
no longer references.

**Disable it:** set `KILL_SWITCH = true` in `public/sw.js` and deploy. On
visitors' next page load the replacement worker deletes every `pfm-*` cache,
answers no requests, and unregisters itself. Removing
`<ServiceWorkerRegister />` alone is NOT enough — a worker that is already
installed keeps running until something replaces it. To clear one browser
by hand: DevTools → Application → Service workers → Unregister, then Storage
→ Clear site data.

**Verified** with Playwright Chromium against `npm run build && npm run
start`: the manifest is valid (no installability errors), the worker is
registered and controls the page, and after one online visit an offline
reload of `/` shows the list with the offline notice and no page errors.
The venue card opens, and `/venues` and `/resources` load offline.

---

## Splash gate and first-visit flow

```
server HTML (/ and /es)
  → SplashScreen is rendered with data-splash-pending (first-time visitors
    see it at first paint; no <main>/map yet)
  → inline SPLASH_GATE_SCRIPT (splashGate.ts) runs before the splash is parsed;
    for returning visitors / deep links it sets data-splash-seen on <html>,
    and globals.css hides [data-splash-pending] until React unmounts it
    (full page loads only: React never executes a script it renders on a
    client-side navigation)
  → MapScreenStandIn (#730) sits beside it with data-map-standin-pending: a
    copy of the search bar and bottom nav (real SearchBar, BottomNav's
    classes from bottomNavShared.tsx), shown by globals.css only when
    data-splash-seen is set, so a returning visitor sees the map screen's
    frame at first paint instead of a blank page. Its search field is a
    plain uncontrolled <input> the visitor can type into before any script
    runs; the filters control and nav are inert and aria-hidden.
    Once the gate resolves it becomes MapWrapper's next/dynamic `loading`
    placeholder (through a context, labels from HomeShell so the i18n
    dictionary stays out of the blocking bundle) and disappears when
    MapWrapper mounts. Each takeover reads the field (readStandInSearch)
    while rendering: the loading copy keeps the text and focus, and
    MapWrapper seeds its query with the text and focuses the real field
    with the caret at the end. Its boxes match the real ones exactly, so
    nothing moves.

HomePageClient.tsx layout effect resolves the gate (shouldSkipSplash(), same
rules as the script). On client-side navigation this is the only gate: its
setState flushes before the browser paints, so no pending-splash flash
  → reads localStorage key 'pfm.splash.seen.v2'
  → if not set:  keep SplashScreen (overlay, z-9000) above the live map
  → if set:      unmount the splash, mount the interactive map
  → if ?venue=<id> or #venue=<id> in URL: skip splash, open deep-linked venue
  → if ?near=1 or ?boxes=1 (PageNav hops): skip splash, locate / filter boxes
  → if ?tour=1 (PageNav's "Learn how to use this map"): skip splash, start the tour

SplashScreen CTA "Find food near me"
  → requests geolocation
  → on grant: dismissSplash('located') → sets GATE_KEY, passes viewport='located' to MapWrapper
  → on deny/fail: dismissSplash('pueblo-center', failure) — failure is the denied/failed
    GeoState (also on the already-denied short-circuit); HomePageClient passes it to
    MapWrapper as splashLocationFailure, which shows LocationHelpCard (#739). A plain page
    load never shows the card: only a tap (splash CTA or Near me) can.

"Show welcome screen" hamburger menu item (#99)
  → re-shows splash overlay WITHOUT clearing GATE_KEY
  → user returns to map with same state on re-dismiss
```

Once the gate resolves, the map is mounted under the splash so the basemap
loads in parallel (`<main>`/MapWrapper never mount while unresolved, so
mapbox-gl's load timing is unchanged for returning visitors). While the
splash is visible, `main` receives `inert` and `aria-hidden` so keyboard and
screen-reader users cannot reach the map. `<html>` carries
`suppressHydrationWarning` (RootShell.tsx) because the script adds
`data-splash-seen` before hydration.

Returning visitors see MapScreenStandIn until the map chunk loads, and can
already type a search into it. Residual: the list and the map still arrive
with that chunk (the stand-in has no list), so the page's LCP is unchanged.

---

## Guided tour

A 15-step walkthrough (#159): welcome, search, the Filters button, the open
Filters panel, a pin, the place card, then Blessing Boxes (the Boxes button,
box pins, a sample box's check-in buttons, Add a photo, the sponsor band,
the email-alerts link), then Near me, Saved, Menu. Hand-rolled, no tour
library. With no box in the live feed when the tour starts (empty, or not
loaded yet) the five box pin/card steps are left out and it runs 10 steps.

```
Splash "Take a tour"      → HomePageClient bumps tourRequestId (gate set, no location prompt)
/?tour=1 (PageNav Menu)   → HomePageClient reads + strips it, bumps tourRequestId
Map Menu item (phone drawer or desktop side panel) → MapWrapper.startTour directly
  → MapWrapper snapshots selection + Map/List view + the visitor's own search
    and filters (cleared for the tour, no category zoom either way),
    pauses search_used analytics, closes Menu/Filters/search/event card,
    forces Map view, mounts GuidedTour (next/dynamic)
  → each step: GuidedTour asks MapWrapper to open/close the sample venue's card
    (selectVenue, so desktop opens its side panel), jumps the camera for the pin
    step, then polls the target's box per frame until it stops moving
  → demo steps: search types the locale's sample word into the real query and
    opens its results without focusing the input (no phone keyboard; whole
    word at once under reduced motion); filters holds the real FilterPanel
    open with trapFocus off; the box steps hold the Boxes view on (the same
    blessing_box category the nav button sets), open the nearest live box's
    card (BottomSheet `forceExpanded` for its lower buttons on a phone) and
    only point at its buttons. While a tour runs, the phone card
    (BottomSheet), the desktop side panel and the held-open FilterPanel are
    `inert`, so no finger, keyboard or screen-reader double-tap can press
    anything on them (the tour's full-screen layer alone only stops
    hit-tested taps): no check-in, photo, sponsor request or alert signup.
    Leaving a demo's steps undoes it.
  → end (Done / Skip / Escape): camera restored, MapWrapper restores the
    snapshot (search included) and unpauses analytics, focus returns to the
    Menu button or the map container
```

- **Cost on first load: none.** `GuidedTour.tsx` and `src/lib/guidedTour.ts`
  (steps, placement math, the EN/ES step copy) load only when a tour starts;
  only the two trigger labels live in `i18n.ts`. The demos add only small
  plumbing to the main bundle (MapWrapper's demo handlers, FilterPanel's
  `trapFocus` prop, two `data-tour` attributes).
- **Targets** are existing hooks (`data-testid` on SearchBar/BottomNav,
  `data-venue-id` on VenueMarker, `[data-sheet-surface]` / the desktop card's
  `aria-labelledby`, `data-tour` on SearchResultsPopover and FilterPanel's
  switch rows, BoxCheckinPanel's buttons, BoxCardBody's sponsor band and
  BoxAlertSignupForm's link). Every match of a step's selector is unioned
  into one highlight, so a step only names targets that sit together in
  every layout: the sponsor band and the email link are separate steps
  because the desktop card puts one first and the other last. A missing
  target falls back to a centered tooltip.
- **Escape** goes through `overlayRegistry`'s claim-once stack; `raiseOverlay`
  keeps the tour on top of the card it opened itself.
- Not built: auto-launch on a first visit (optional in the issue).

---

## Blessing Boxes

Full design: infra-kb `projects/Pueblo Food Map/Blessing Boxes Build Plan.md`.

- **Boxes are live, not published.** A box is a `venues` row with
  `category: 'blessing_box'` plus a `blessing_boxes` row. The Publish
  snapshot excludes them; the public map reads them at request time from
  `GET /api/public/blessing-boxes` (`loadLiveBoxes()`,
  `src/lib/blessingBoxes.ts`, 60s edge cache), so an admin edit shows
  without a Publish.
- **Every interaction (check-in, photo, adopt) lives in the on-map venue
  card**, never a separate page — REVIEW.md's standing rules own that rule
  (the read-only exceptions are the `/box/<id>/history` log and the
  `/blessing-boxes` list).
- **Alerts** (`src/lib/boxAlerts.ts`, roles `host`/`adopter`/`giver` in one
  `alert_subscriptions` table): empty/problem → host + adopters; empty/low →
  givers; filled → everyone subscribed. 6h cooldown per subscription, except
  filled (good news skips it, capped at 1/subscription/hour instead).
  Dispatch runs in `ctx.waitUntil`, never blocking the check-in; a Resend
  outage degrades to a console warning.

Migrations live in `migrations/`; runtime secrets are in the secrets table in
`docs/agents/secrets.md`, and the photo bucket (`pfm-box-photos`) is noted in the
AGENTS.md "Blessing Boxes" bullet.

---

## Events

One-off special events (a produce giveaway, a turkey drive), plan in issue
#156. **Slice 1 (#757) is storage, the public read and the admin screens;
slice 2 (#758) adds the map pin** (see "Map pins" below); **slice 3 (#759)
adds the event card** (see "Event card" below); **slice 4 (#760) adds the
flyer image** (see "Event flyer" below); **slice 6 (#762) adds a web page per
event** (see "Event page" below); **#883 lets the public send events in for
review** (see "Shared events" below).

- **Live, never published.** Like boxes, events are read from D1 at request
  time and are not part of the venue Publish snapshot.
- **Table `events`** (`migrations/0018_events.sql`). English text columns with
  nullable `_es` twins (Spanish falls back to English), `starts_at` / `ends_at`
  as absolute UTC ISO text (`CHECK ends_at > starts_at`), its own `lat` / `lng` /
  `address` plus an optional `venue_id` (plain TEXT, no foreign key — the
  event keeps its own coordinates), `link_url`, `flyer_key` (slice 4, see
  "Event flyer"), `status` draft / published / cancelled / archived and
  created / updated / published stamps. Nothing is deleted.
- **Venue name and button wording (#882, `migrations/0026_event_venue_and_button.sql`,
  ADD COLUMN only).** `venue_name` is the event's own copy of the place name
  (the form fills it from the linked place when empty), shown in bold above the
  address. `link_label` is what the card's action button says for `link_url`:
  `website | signup | tickets | rsvp | volunteer | donate | custom`, NULL =
  website (so events saved earlier read "Visit website"); checked by
  `adminEventValidation.ts`, not a CHECK constraint, so a new wording needs no
  table rebuild. `link_label_custom` / `_es` hold the admin's own words (25
  characters, `FIELD_LIMITS.EVENT_LINK_LABEL`), English required, and are kept
  only with `custom`. The public reads select all four, so 0026 must reach a
  database before this code (until then the feed fails soft to empty).
- **Pueblo time.** Admins type America/Denver wall-clock time; the **server**
  converts to UTC (`src/lib/eventTime.ts`, `Intl` only, DST-correct: a
  time inside the spring-forward gap is rejected, the repeated fall-back hour
  resolves to its first occurrence). The browser sends the raw
  `datetime-local` string, so its timezone never matters. This is
  deliberately unlike place hours (`src/lib/hours.ts`), which use the phone's clock.
- **Public feed** `GET /api/public/events` (`src/lib/events.ts`
  `PUBLIC_EVENTS_SQL`): `status = 'published' AND ends_at > now`, soonest first,
  explicit column list (no internal fields). 60-second `caches.default` entry
  through `respondWithEdgeCache()`, purged by every admin events write
  (`purgeEventsFeed()`, this colo only — the TTL bounds the rest). **Fails
  soft:** a missing table or any D1 error answers `{ events: [] }` with a 200
  and is never cached, because this code can reach production before the
  manual production migration does.
- **Admin** (`/admin/events`, `/admin/events/new`, `/admin/events/[id]/edit`;
  `EventsList`, `EventForm`). Same shape as the venue screens: server page
  gate → client form → route handler write. Routes: `POST /api/admin/events`
  (save draft | publish), `PATCH /api/admin/events/[id]` (save | publish |
  cancel — cancel needs a note and a published event; nothing re-opens a
  cancelled one), `POST /api/admin/events/[id]/archive`. Each is
  `getAdminDb()` → `requireAdminOrigin()` → one `db.batch()` with a
  `WHERE EXISTS`-gated `audit_log` row (entity `event`; `audit_log.action` is
  CHECK-limited, so cancel is logged as `update` with the new status in
  `after_json`) → feed purge. PATCH requires `expectedUpdatedAt`; a stale one
  is a 409 and writes no audit row. Validation is hand-rolled
  (`src/lib/adminEventValidation.ts`). The list/edit pages read events inside
  their own try/catch, so a missing table shows a "Couldn't load, Retry" panel.
  The place is a picked venue (address and coordinates copied) or a typed
  address located with the venue form's `/api/admin/geocode`.
- **Suggest Spanish** (`POST /api/admin/events/translate`,
  `src/lib/eventTranslate.ts`). The owner does not write Spanish, so the form's
  "Suggest Spanish" button sends the English values and fills **only the
  Spanish boxes that are empty** (including the Custom button words, sent only
  when "Custom" is chosen, #882). The route gates like the other event routes
  (`authorizeAdminWrite`), checks the same `FIELD_LIMITS` caps, asks Workers
  AI through the `AI` binding (declared in `wrangler.jsonc` for production and
  `env.staging`; no key, secret or npm dependency), and returns
  `{ suggestions: { name_es, … } }`. It reads and writes no row and no audit
  entry. **The text is machine-made and unreviewed**: the form says so and the
  admin edits it before saving. The model's reply is untrusted: fields not
  asked for are dropped and every value is trimmed and cut to its cap. A model
  error, bad JSON, empty answer or timeout (25 s) is a 502, a missing binding
  (local dev, tests) a 503, both with a message the form shows. The prompt asks
  for Mexican / Latin American Spanish (above) and keeps names, addresses,
  times, URLs and SNAP / WIC / EBT as written; the English is passed as JSON data,
  not instructions. Model: `@cf/meta/llama-3.3-70b-instruct-fp8-fast` (on
  Cloudflare's JSON-mode list); a four-field call measured about 33 neurons
  against the free 10,000 per day (roughly 300 clicks), and usage past that bills at Workers Paid
  rates. Only `EventForm` (admin tree) and `/api/agent/events/translate` reach this; nothing public imports it.
- **Scoped Agent Events API** (`/api/agent/events`, `/api/agent/events/[id]`,
  `/api/agent/events/[id]/archive`, `/api/agent/events/[id]/flyer`,
  `/api/agent/events/translate`, `/api/agent/geocode`; `src/lib/eventsApiAuth.ts`,
  `src/lib/eventRouteHandlers.ts`). Lets the owner's local CLI (`pfm-events`)
  manage events without direct D1 writes while keeping Better Auth untouched as
  the sole gate for `/admin` and `/api/admin/*`. Authenticates only via
  `Authorization: Bearer <token>` against the Worker runtime secret
  `EVENTS_API_TOKEN` (constant-time HMAC-SHA256 comparison via `hmacHex` +
  `timingSafeEqualHex`, fail-closed 401 when unset or `< 32` chars, never reads cookies). Shares the exact create, edit,
  archive, flyer, translate, and geocode handlers with `/api/admin/*`, ignores
  `submission_id`, and logs mutations under `actor_email = "events-api"` (no
  `@`, so `/admin/activity` groups them under "Automatic").
- **Tests** run the routes and the feed against real SQLite built from the
  migration files (`src/lib/sqliteD1.testutil.ts`).

### Map pins (#758)

- **Data path.** `MapWrapper` calls `useEventsFeed()` (`src/lib/useEvents.ts`), which
  fetches `/api/public/events` once on mount, like `useBoxesList`. A failed,
  non-OK or malformed response leaves the list `[]` and the state is never
  written for an empty list, so the map is byte-for-byte what it was before
  events. `Map.tsx` mounts `EventLayer` only when the list is non-empty, so
  "no events" also means no timer and no DOM.
- **Which events draw** (`src/lib/eventPins.ts`, pure). Going on now
  (`now >= starts_at && now < ends_at`, absolute UTC instants) or starting
  within `EVENT_PIN_WINDOW_DAYS` (7, the one constant). Everything else,
  including a malformed date, is skipped. Labels are formatted in
  America/Denver with `Intl` via `eventTime.ts`'s `TIME_ZONE` / `puebloParts`
  (shared with the admin form, not copied), so a phone set to another timezone
  reads the same label. Place hours still use the phone's clock (`hours.ts`).
- **The clock.** `EventLayer` calls `useMinuteClock()` (`src/lib/useMinuteClock.ts`):
  one `setInterval` of 60 s plus a `visibilitychange` listener that re-reads
  the time when the tab comes back (background timers are throttled); shared
  with the event card since #759 (see "Event card"). The tick
  re-renders `EventLayer` only. `Map` and the place pins are not re-rendered,
  and `EventMarker` is `memo`'d on primitive props, so a minute that changes no
  pin repaints no pin. A pin flips to NOW at its start and disappears at its end
  with no reload (up to 60 s late, by design).
- **Pin.** `EventMarker` is a DOM `<Marker>` + `<button>` (like `VenueMarker`):
  orange star pin 44 px coming up, 52 px live, inside a >= 48 px target,
  `zIndex` above place pins. Styles are `.pfm-event-*` in `globals.css` using
  the `--color-event-pin` / `--color-event-outline` tokens (DESIGN.md has the
  owner-approved orange exception). The NOW rings are one keyframe
  (`pfm-event-ring`, transform + opacity) covered by the global
  reduced-motion block; the static halo and the label remain.
- **Selection and `?event=<id>`.** `selectedEventId` lives in `useMapUI`.
  Tapping a pin selects it and centers the map on it (`EventLayer`; camera
  jumps under reduced motion); tapping it again deselects. Selecting an event
  clears the selected venue and vice versa. `MapWrapper` mirrors the id into
  the address bar with `replaceState` (`syncEventParam`, a no-op when the URL
  already agrees). A shared `/?event=<id>` is read once by `HomePageClient`
  and seeds the state; unlike `?near=`/`?boxes=` it is not stripped. Since #759
  `?event=<id>` also skips the first-visit splash (`splashGate.ts`:
  `shouldSkipSplash` and `SPLASH_GATE_SCRIPT` both test it, and `splashSsr.test`
  / `eventSplash.test` keep them in step) and loads the map eagerly, like
  `?venue=`.

### Event card (#759)

- **One body, two shells.** `EventCardBody.tsx` is the card; it is rendered in
  the phone `BottomSheet` (new optional `event` prop, `layout="sheet"`, same
  sheet, grab bar, Escape and swipe paths as the place card) and, on
  desktop, in `DesktopSidePanel` through the small `EventPanel.tsx` wrapper
  (dialog role + scroller). `DesktopVenueWindow` is the *place* card and needs
  a place, so it is not used (refactoring it is #725). Both entry points load
  the card with `next/dynamic` (`ssr: false`), so a visitor who never opens an
  event downloads none of it. The desktop event view is derived from
  `selectedEventId` (shown while `sidePanelView` is null), not a `sidePanelView`
  kind: a shared link seeds the selection before `isMobile` settles, and a
  handler-set view would miss it. Opening a place, Saved or Menu clears the
  event and vice versa; closing clears `?event=`.
- **Order** (owner-approved redesign #882, mockups in
  `docs/mockups/Event Card Redesign - Mockups.html`): the flyer (#760,
  `EventFlyer.tsx`; absent when the event has none), status badge, name,
  "Hosted by", When, About (clamped to 3 lines with "Read more"), the green
  action button, Where (venue name in bold, address, + distance when the
  visitor's real position is known), a highlighted "What to bring" box, Share
  and Add to calendar, and the orange Get directions button last. On a phone
  the first, always-visible view is badge, name, When, About and the action
  button; the rest is the "peek" section under the grab bar, as on the
  box card. Only "Read more" unclamps About, on the sheet as on desktop
  (expanding by swipe or grab bar keeps 3 lines); on a collapsed sheet it also
  expands it (`onRequestExpand`, the grab bar's action), and collapsing clamps
  it again. It shows only when the clamp actually cuts the text. About
  unclamps at once; the sheet slides to its new fully-open height when it
  re-measures (see "Phone card sheet"). On a phone the flyer sits
  at the top of the below-the-fold section, not above the badge, so nothing
  above the fold ever moves.
- **Phone card sheet** (#923, replacing #882's vaul snap points; Kyle:
  "the card slide up/slide down is still just not good"). Every phone card
  (place, box, event) sits in `ScrollSheet.tsx`, whose movement is the
  browser's own scrolling: a fixed, transparent, `pointer-events: none`
  scroll container (the track, `100dvh − 100px peek − safe area`) holds a
  spacer as tall as itself and then the sheet, so `scrollTop` is the visible
  height of the sheet. 1px markers at the detents carry `scroll-snap-align`
  (`snap-mandatory`; the collapsed one is `scroll-snap-stop: always`, so a
  flick from full rests there), and past fully open the same scroll carries
  on through the card with native momentum: one swipe grows the sheet and
  scrolls the details. It is the pure-web-bottom-sheet technique, hand-built
  (its dismiss needs the Popover API and its shadow DOM sits between our
  focus, `inert` and Escape handling and the card). `sheetDetents`
  (`src/lib/sheetSnap.ts`) turns the measurements into scrollTops: collapsed
  is "top of `#bottomsheet-detail` + its `data-peek-px`", read only while
  collapsed (expanded, "Read more" can make the first view taller than it
  will be once collapsed; reading it then left one snap point, so a flick
  down sprang back, found on the iOS simulator). It is re-read until one
  reading is taken collapsed with the detail section present: a card that
  opens expanded, or a box still showing "Loading…" (no detail section yet),
  never freezes an incomplete first view; full is the sheet's own
  height or the track's, whichever is shorter. A ResizeObserver on the track
  and the sheet re-measures, so a lazily loaded card body still counts
  (never while a finger is down). `restingAt` names the detent a settled
  scroll (150 ms with no scroll and no finger) is at, and that sets
  `expanded`, except a rest on a one-height card, which has no collapsed
  state to leave (a box's "Loading…" line resting on a slow connection would
  otherwise open the loaded box fully); a change of `expanded` from the grab bar, "Read more", the peek
  or the tour scrolls the track there. Swipe to close: a swipe from collapsed
  that snaps to 0 closes; a slow pull more than 100px down from collapsed is
  finished by a scroll to 0 (snap alone would spring back); a swipe that
  started fully open is floored at collapsed. Scrolled into the content, snap
  alignment is switched off (`data-deep`), so a layout change in the card
  can't make Safari re-snap to the sheet's top. WebKit doesn't scroll a
  `pointer-events: none` container from a touch on its `pointer-events: auto`
  child, so each part of the sheet gets a 1px sideways overflow (globals.css,
  iOS only). The track clips the sheet's shadow where their tops meet, so
  `[data-sheet-edge]`, a sibling outside the track clipped to the strip
  above it, draws that edge while `data-at-top` is set. When the measurement
  leaves one resting height (a short card, or a first view taller than the
  sheet), the card is laid out as expanded: nothing `inert`, and the grab
  bar stays drawn as the swipe handle but its button is disabled,
  `aria-hidden` and `pointer-events-none`, so a touch on it scrolls the
  track (#917 round 3: a box card's check-in fills the sheet on most phones,
  and the bar used to go invisible there). It keeps its space either way
  (removing it moved the content, which flipped the measurement back: a
  render loop). Clamped text in the sheet (About, a place's notes) is
  `pointer-events: none`: on iOS Safari a flick that starts on text whose
  overflow is clipped never scrolls (found on the simulator). The map page's
  document never scrolls. Walking-route mode (#509/#976) uses a fixed bottom
  `RouteStrip` bar (`[data-bottom-sheet][data-route-strip-sheet]`) when
  collapsed and swaps to `ScrollSheet` when the user taps "Show card" (swiping
  down or pressing Escape collapses back to the route strip instead of closing).
- **Animated close** (#882 preview feedback: the card "disappeared super
  fast"). Closing clears the selection, and `MapWrapper` used to key the
  sheet on the selected id or `"empty"`, so a close remounted it and the
  slide never ran. The key is now `sheet-<n>`, bumped only when a card
  opens (from nothing, or a different item), so switching pins still gets a
  fresh sheet and a close keeps the same one. `BottomSheet` derives `open`
  from its props but renders the last non-null venue / event / box /
  event-here line, held until the close is over (`SHEET_CLOSE_MS`), then
  dropped; while closing the content is `inert`. Swipe-down, Close and Escape
  all end in the track's smooth scroll to 0. There is no scrim to fade. While a
  walk route is active, tapping "Show card" opens `ScrollSheet` and swiping
  down / Escape collapses back to the fixed route strip; clearing the route
  returns cleanly to the normal card.
- **Action button** (#882, replaced the "More information" link).
  `eventAction()` (`src/lib/eventCard.ts`, pure) turns `link_url` +
  `link_label(_custom/_es)` into the href (only if `safeUrl()` accepts it; no
  link, no button), the label (built-in wording with its own Spanish, or the
  admin's Custom words with Spanish falling back to English), an icon key and
  the site name (the URL host without `www.`). The card, the event page (its
  plain link keeps its layout, only the wording changes) and the calendar file
  (`Sign up: <url>`) all read it, and the page and calendar also show the venue
  name.
- **Badge and the clock.** `eventBadge()` (`src/lib/eventCard.ts`, pure) turns
  `(event, nowMs)` into the stage and the countdown ("Starts in 2 days / 2
  hours / 20 min", "Happening now, ends in 40 min"; more than 7 days out reads
  "Starts Sat, Nov 21"). Minutes round up so it never says "0 min". `now`
  comes from `useMinuteClock()`, which is now ONE shared timer: the interval and
  `visibilitychange` listener are module-level, started by the first mounted
  caller (the pins, the card) and stopped with the last, so the card adds no
  second timer. The badge is plain text, deliberately not a live region, so the
  once-a-minute change is never announced.
- **Data for the card.** `useEventsFeed()` (feed + a `loaded` flag) and `useEventDetail()`
  (`src/lib/useEventDetail.ts`): the card reads the feed `MapWrapper` already
  holds; only when the feed has answered without the selected id (an ended or
  cancelled event opened from a shared link) does it make one request to the
  single-event read. A dead link resolves to "missing": no card opens and the map is as it would be without the parameter. The
  fetched event is held apart from the feed array, so an ended or cancelled
  event never reaches `pinsAt()` and gets no pin.
- **Single-event read** `GET /api/public/events/[id]`
  (`PUBLIC_EVENT_BY_ID_SQL`): `status IN ('published','cancelled')` so a
  published event stays readable after it ends and a cancelled one carries
  `cancel_note(_es)` (null on any other status). Draft, archived, unknown ids
  and a missing table all answer the same `404 { event: null }`, so the response
  never reveals that a draft exists. Same 60 s edge cache as the feed, but only
  a 200 is stored (`BestEffortResult.status`), non-200s are sent `Cache-Control: no-store` so a browser can't keep a 404 past the purge, both events routes key the cache on the bare path (`ignoreQuery`, so `?x=N` variants can't hold a stale 200 the purge misses), and every admin events write
  purges both the feed and `/api/public/events/<id>` (`purgeEventsFeed(req, id)`).
- **Ended / cancelled card.** "This event has ended" or "Cancelled" + the
  admin's note, a button that turns on the existing Open-now filter, and no Get
  directions, Share or Add to calendar.
- **Share** is `shareLink()` in `share.ts` (the native share sheet, else copy
  with a confirmation, or, with neither, the link shown as selectable text; `shareVenue` now calls it too) with `eventShareUrl()`:
  the event's page, `/event/<id>`, or `/es/event/<id>` on a Spanish page (#762;
  before that it was the map link `/?event=<id>`, which still works and is what
  the page's "Open on the map" button uses). The `.ics` `URL:` is the same link.
- **Add to calendar** is `eventIcs.ts` (no dependency): CRLF, RFC 5545 text
  escaping, 75-octet folding by bytes, `UID:event-<id>@pueblofoodmap.com`, and
  DTSTART/DTEND as absolute UTC (`...Z`), which a calendar shows correctly in
  any zone with no daylight-saving math here.
- **Event on a place's card.** `MapWrapper` finds an upcoming or live event
  (pin window) whose `venue_id` is the selected place and passes one
  `{label, onOpen}` line ("Event here Saturday", `EventHereLine.tsx`) to
  `BottomSheet` / `DesktopVenueWindow`. Blessing-box cards do not show it.
- **Text.** All event text is rendered as plain React text. The action button
  renders only if `safeUrl()` accepts the link (http/https), with
  `rel="noopener noreferrer"`. Spanish is used on a Spanish page when that
  column is non-blank, otherwise English (`eventText()`).

### Event flyer (#760)

One image per event, shown at the top of the card.

- **Storage.** R2 bucket binding `EVENT_FLYERS` (`pfm-event-flyers`; staging
  `pfm-event-flyers-staging`, declared separately because `env.staging` inherits
  no bindings). Key `<eventId>/<uuid>.jpg`, made on the server; a
  replaced flyer gets a new key and the old object is deleted. D1 keeps
  `flyer_key` (0018) plus `flyer_width`, `flyer_height`, `flyer_alt`,
  `flyer_alt_es` (migration `0019_event_flyer`, nullable ADD COLUMNs).
- **Upload** `POST /api/admin/events/[id]/flyer` (also `DELETE`, and `GET` for
  the admin preview, since a draft has no public URL). Gate: session, then
  `requireAdminOrigin`, before the body is read. The file is judged on its
  bytes (`src/lib/eventFlyers.ts`: JPEG only, because the server can strip
  metadata only from a JPEG and the form always re-encodes to JPEG; width and
  height read from the header, EXIF stripped, 200 KB hard cap, no side over
  4096 px). A stale `updated_at` is refused (409) before anything is stored.
  Order: put the new object, then one `db.batch()`
  (`UPDATE ... WHERE updated_at = ?` + the `WHERE EXISTS`-gated audit row,
  action `update`), then delete the old object. A lost `updated_at` race (409)
  or a failed batch deletes the object just uploaded. Every change purges the
  events caches. The browser shrinks to about 150 KB first
  (`shrinkFlyerToJpeg`, a size-and-quality ladder, no crop, white background).
- **Serving** `GET /api/public/events/[id]/flyer/[file]`: both segments must match
  strict patterns, the key must be the one currently stored on a `published` or
  `cancelled` event (a draft's, an archived event's or a replaced flyer 404s),
  `Content-Type` from the extension, `nosniff`, `Cache-Control: public,
  max-age=31536000, immutable` (safe because the URL changes with the picture).
  No Workers Cache layer, deliberately (see the file header).
- **Public data.** The feed and the single-event read carry
  `flyer: { src, width, height, alt, alt_es } | null`, never the raw key.
  `loadPublicEvents` / `loadPublicEventById` select the five flyer columns and
  fold them into that object; a D1 error propagates to the route's degraded answer.
- **Card.** `EventFlyer.tsx` reserves the box from the stored size (capped at
  `min(55vh, 28rem)`), `loading="lazy"`, `decoding="async"`, alt = the admin's
  text in the page language, else their English text, else the event name; a
  failed image renders nothing. It is only inside the card, so it never loads
  with the map. On the phone sheet it renders at the top of the below-the-fold
  section, collapsed or expanded (#882: the sheet slides rather than changing
  its content), so it starts loading when the card opens, mostly off screen
  until the sheet is pulled up.
- **Admin form.** `EventFlyerField.tsx`, edit mode only (a new event has no id
  yet); each action saves by itself and hands the new `updated_at` up to the form.
  "Suggest Spanish" does not cover the alt text.

### Strip, filter and list (#761)

Three ways to find an event without hunting for its pin. All three read the
same feed (`useEventsFeed`) and the same one shared minute clock; none adds a
timer. With no events (empty, failed or not-yet-loaded feed) none of them
renders anything, so the screen is exactly as before events existed.

- **Which event the strip names** (`stripAt`, `src/lib/eventPins.ts`, pure and
  clock-as-argument): candidates are events going on now plus events that start
  on today's *Pueblo* calendar day and have not started, built on `pinsAt` so
  the strip never names something the map would not pin. First live wins, else
  the first upcoming; `more` is the remaining count. "Today" is the Pueblo day
  (`denverDayKey`), never the phone's date, so an event that is tomorrow in
  Denver is not shown to a phone already on the next date, and the reverse.
- **`EventStrip.tsx`** is a navy bar with an orange star, three sibling
  buttons (open the event / "and N more" / close), each at the 48px floor. Open
  = `selectEvent`, the same call a pin tap makes. "and N more" switches to the
  list view (the events sit at the top of it); it does not turn the Events
  filter on, so the visitor's filters are untouched. It subscribes to
  `useMinuteClock` itself, so the tick re-renders the strip, never MapWrapper,
  and has no `aria-live` (a screen reader is not told every minute). MapWrapper
  mounts it only in map view after the map has loaded, while no place or
  event card is open, and while neither the search popover nor the Filters
  panel is open (the popover sits in the strip's exact spot), so it never
  coexists with the list (same z-700 rung). The search popover itself closes on
  any press outside the search area (capture-phase `pointerdown`, because a map
  pin or the Mapbox canvas never moves focus off the input) and whenever a
  place or event becomes selected, via `closeSearchPopover` in MapWrapper.
  Position and z-index: DESIGN.md "Safe zones".
- **Dismissal** (`src/lib/eventStripDismissals.ts`): localStorage
  `pfm.eventStrip.dismissed.v1`, `{ eventId: "<Pueblo day>" }`. A dismissed event
  is skipped (and not counted in "and N more") until the Pueblo day changes;
  other days' entries are dropped on every write. Unavailable storage fails
  soft: the strip's in-memory copy still hides it until reload.
- **Events filter.** `useMapFilters` gains `filterEvents`, a switch under "Show
  only" in `FilterPanel` (not a category: it is exclusive). On, `filteredVenues`
  is `[]`, which empties place pins, box pins, the search popovers and the
  list's places in one step (boxes are merged into that pool). Event pins keep
  drawing, and the 7-day pin window is lifted while it is on (`pinsAt`'s
  `windowMs` parameter, passed `Infinity` through `Map` -> `EventLayer`'s
  `allUpcoming`), so the count the row shows and the pins on the map agree.
  With it on and no event left, `EventsEmptyNotice` shows "No events coming
  up" on the map with a button that turns the filter off. It counts toward the Filters badge, "Clear all" resets it, the
  footer reads "Show N events", and it is not in the URL (no filter is). The
  row is offered only while there are events (or while it is already on, so it
  can be turned off).
- **List.** `ListView` takes `events` / `onSelectEvent` / `eventsOnly` and
  renders `EventListSection` above the places: `listOrder` = going on now first,
  then soonest, *including* events more than 7 days out (no `EVENT_PIN_WINDOW_DAYS`
  cut). Each row reuses `eventBadge` (countdown wording) and `eventWhen` (Pueblo
  hours) from `eventCard.ts`. The section has its own `useMinuteClock`
  subscription so an ended event leaves the list on the tick. With the Events
  filter on and nothing upcoming it shows "No events coming up".

### Event page (#762)

`/event/[id]` and `/es/event/[id]`: one web page per event, so search engines can
list it as an event and a shared link previews the flyer.

- **Dynamic, per request** (`export const dynamic = "force-dynamic"`, like
  `/box/[id]`; events are not in the Publish snapshot, so there is no id list to
  prerender and a cancel or edit must show without a rebuild). No Cache-Control is
  added (neither does `/box/[id]`): Next sends `private, no-cache, no-store`, so an
  edit, a cancel, and a not-found are current on the next request. The
  `generateStaticParams` + `dynamicParams = false` pairing (AGENTS.md) does not apply.
- **Thin page files over shared code.** Both `page.tsx` files call
  `src/lib/eventPageData.ts` (`loadEventForPage`, React `cache()` so metadata and
  body share one read; `eventPageMetadata(id, locale)`) and render
  `src/components/EventPage.tsx`, a plain SERVER component taking `locale` (like
  `HubPages`): full content in the server HTML, nothing fetched client-side, works with
  JavaScript off. The only client code is `EventAddToCalendar`, which calls
  `src/lib/eventCalendar.ts` (the same file builder the map card now uses).
  Directions use `googleMapsUrl`, moved to `src/lib/googleMapsUrl.ts` because a
  function imported from the "use client" `DirectionButtons` cannot be called from a
  server component; every caller imports it from there.
- **Visibility.** The read is `loadPublicEventById` (published, including ended, and
  cancelled). Draft, archived, unknown ids, a missing `events` table, a D1 error and
  a missing Cloudflare context all return `null` -> `notFound()` -> HTTP 404, so a
  draft is indistinguishable from an id that never existed. Status words
  on the page are "Coming up", "Happening now", "This event has ended", "Cancelled"
  + note: no countdown, so a cached or back-navigated copy is never wrong.
- **Metadata** goes through `buildPageMetadata` (`mirrored: true`: self-canonical,
  hreflang en / es / x-default, `og:locale` per language); the new optional `image`
  option carries the flyer as an absolute URL with width, height and alt, otherwise
  the site default. Title "Name – Sat, Nov 21", description "Sat, Nov 21, 10 AM – 2 PM
  MDT, at <address>. <about>" cut at 160 characters (`src/lib/eventSeo.ts`).
- **Indexing.** An event stays indexable until `EVENT_INDEX_GRACE_MS` (7 days) after
  its end, then the page sends `robots: noindex, follow`. Cancelled events follow the
  same clock (indexable, showing Cancelled, so a search engine learns of the
  cancellation, then dropped with the rest). Non-production hosts are noindexed by
  `custom-worker.ts` as for every page.
- **Structured data** (`buildEventJsonLd`, through `serializeJsonLd`): schema.org
  `Event` with `startDate` / `endDate` as ISO 8601 carrying the Denver offset in force
  that day (`utcIsoToPuebloOffsetIso`, `eventTime.ts`), `eventStatus`
  (`EventScheduled` / `EventCancelled`), `eventAttendanceMode` offline, `location`
  (`Place` with the venue's name when `venue_id` is a known place, else the street
  line; `PostalAddress`; `geo`), `description`, `image` (flyer), `organizer` (the host,
  else the site), `isAccessibleForFree`, a zero-price `Offer` (dropped when cancelled, so no InStock offer on a cancelled event), `inLanguage`, `url`; plus
  a `BreadcrumbList` (Map › name) matching the visible breadcrumb.
- **Crawl paths.** The sitemap (`src/app/sitemap.ts`, now `force-dynamic`) lists
  published events that have not ended, EN + `/es`, with `alternates.languages`;
  `loadSitemapEvents` is wrapped so ANY failure (no table yet, D1 down, no context)
  lists no events and the rest of the sitemap is served. Each page links to its other
  language, and the map link goes to `/?event=<id>`. There is no visible link from the
  map card (it only gains the Share target change). `robots.ts` allows
  `/api/public/events/*/flyer/` (longest match beats the `/api/` disallow) so Google
  may fetch the flyer named in the structured data and the preview.
- **404 body.** A dynamic `notFound()` ships Next's blank `__next_error__` first
  paint with a real 404 status and `noindex`, exactly like `/box/[id]`; `es/not-found.tsx`
  gives the `/es` one a Spanish body once JavaScript runs.

### Shared events (#883)

The public can send an event in; nothing reaches the map until an admin makes
it a draft and publishes it.

- **Page** `/events/share` + `/es/events/share` (`ShareEventPageContent` →
  `ShareEventForm` on `PublicForm`), indexable, in the sitemap as a mirrored
  pair, linked from the menu (under "Suggest a place") and above the map's "No
  events coming up" notice. Fields: name, host, one date with start and end
  times (Pueblo time, converted on the server), what it is, what to bring,
  place name, street address, link, button wording (the six built-ins, no
  Custom), an optional flyer, and the sender's name and email.
- **Live preview** (`ShareEventPreview`): the real `EventCardBody` in its
  `preview` mode, fed from the form. Empty fields show grey placeholders, the
  action button and Get directions are faded non-links until there is a link /
  an address, and Share / Add to calendar are left out. Desktop: beside the form
  (sticky). Phone: a Preview button beside "Send for review" opens it in a native
  `<dialog>` bottom sheet ("Preview (not on the map yet)", "Back to editing") with
  `useOverlayRegistration` and `useScrollLock` for iOS Safari. The card, the
  sheet and the address-check results carry `NO_CAPTURE_CLASS`
  (`ph-no-capture`, `src/lib/analytics.ts`): they show unsent personal text,
  which `maskAllInputs` doesn't cover, so autocapture skips them and replay
  blocks them (also listed in `REPLAY_BLOCK_SELECTOR`). Send is disabled while
  a flyer uploads, and an address edit discards any lookup still in flight.
- **Address check** (spec change 2026-11-05): leaving the address field (or
  pressing Send before it was checked) calls `GET /events/share/geocode`, the
  public twin of `/api/admin/geocode`: the same Census lookup
  (`src/lib/censusGeocode.ts`), matches outside `PUEBLO_COUNTY_BBOX` dropped,
  its own `checkFormRateLimit` name `event-geocode` with looser caps
  (30/hour per IP, 300 site-wide), address never logged.
  One match replaces the typed address and keeps its pin; several are buttons
  to pick from (a fresh "several" at Send stops that send); none or a failed
  lookup is a gentle note and the send still goes. The pin is sent as
  `lat`/`lng`; the server keeps it only if both are finite and inside the
  county box (`puebloPin`), else stores nulls.
- **Submit** `POST /events/share/submit`: `parsePublicPost` (Turnstile,
  honeypot) → `checkFormRateLimit(..., "event", ...)` → `validateEventSubmission`
  (`adminEventValidation.ts`, the admin form's caps and link rule) → one
  `event_submissions` row (required: it is the review queue) → best-effort email
  to suggestions@.
- **Table `event_submissions`** (`migrations/0027_event_submissions.sql`, new
  table because `public_submissions.kind` is CHECK-limited). `payload` JSON holds
  the validated fields with UTC times and no personal data; `submitter_name` /
  `submitter_email` are their own columns (email: never logged, never in an
  audit row, never public); `status` pending / converted / dismissed;
  `converted_event_id`; `review_token` (see Admin). `flyer_key` has a partial
  UNIQUE index: one upload belongs to one submission, so a retried send that
  reuses it is refused (409 `flyer_reused`, the form asks for the flyer again)
  and a convert can safely move its own source. Nothing is deleted.
- **Flyer** `POST /events/share/flyer`: uploaded when picked (shrunk in the
  browser first), same byte checks as the admin upload (`inspectFlyer`), its own
  per-IP and site-wide D1 counters (no Turnstile: the form's single-use token
  belongs to the submit). Stored under `pending.submissions/<uuid>.jpg` in
  `EVENT_FLYERS`; the dot in that prefix fails the public flyer route's id
  pattern, so a pending flyer has no public URL. The admin sees it through
  `GET /api/admin/event-submissions/[id]/flyer` (session only, `no-store`). An
  R2 lifecycle rule (`expire-pending-submissions`, #885) on both
  `pfm-event-flyers` and `pfm-event-flyers-staging` expires objects under
  `pending.submissions/` after 30 days, cleaning up abandoned uploads and
  dismissed submissions. Converting copies the flyer to the event's own key and
  deletes the pending object; a submission left pending past 30 days loses its
  flyer (converting then makes a draft without one), so submissions must be
  reviewed within 30 days.
- **Admin.** The Events tab lists pending submissions under "Sent in by the
  public" (`EventSubmissionsList`), each with one three-dot menu
  (`AdminRowMenu`) holding its two actions. **"Make it a draft event"**
  (`POST /api/admin/event-submissions/[id]/convert`) uses the stored pin when
  the sender picked a checked address, otherwise geocodes the address with the
  Census lookup the forms use (`src/lib/censusGeocode.ts`); with a pin or
  exactly one match `convertToDraft` (`src/lib/eventSubmissions.ts`) copies the
  flyer to the new event's own key, sets the row's status to `draft` and
  `published_at` to null itself (both are bound values, not SQL literals, so
  this one function is the guarantee), then runs one `db.batch()`: mark the
  submission converted with a fresh per-request `review_token` (only if still
  pending), insert the event gated on that token, its audit row, and the
  submission's audit row (id, name, status only) gated on the same token, so
  a second admin acting in the same millisecond writes nothing. It then opens
  the draft's edit page. With no single match nothing is written (`events.lat`
  / `lng` are NOT NULL): the admin lands on `/admin/events/new?from=<id>`,
  prefilled with the address and no pin, and saving that form
  (`POST /api/admin/events` with `submission_id`, Save draft only) converts the
  same atomic way. **"Dismiss"** is a status change with its token-gated audit row.
- Production needs `0027` applied before this code is used; until then the page
  submit fails cleanly and the admin section is simply absent.

---

## Admin panel

Original design record: `docs/admin/cloudflare-native-admin-spec.md`. Per-slice build
narratives (#253–#259, #390): infra-kb "PFM AGENTS History — Admin Auth"
and "PFM ARCHITECTURE History — 2026-09-24 Trim".

### The shape every admin surface follows

- **Auth:** Better Auth is the sole browser gate (a 6-digit email code typed on the
  sign-in page, #684, + passkey; one-email allowlist) for `/admin` and `/api/admin/*`. **`getAdminDb()` (`src/lib/adminDb.ts`) is the only way for admin code to
  reach the `ADMIN_DB` binding** and calls `requireAdminSession()` first, so
  no page or route — including a client-side navigation a layout guard would
  miss — reads admin data without a live session. (The sole non-browser
  exception is the scoped events-only agent API under `/api/agent/**`, which
  fetches `ADMIN_DB` through `authorizeEventsApi()`.) Mutating `/api/admin/*`
  routes also call `requireAdminOrigin()` (CSRF, `src/lib/adminOrigin.ts`),
  through the shared `authorizeAdminWrite()` (`adminDb.ts`: session first,
  then Origin).
  Failures map to a login redirect / 401 (no session) or 403 via
  `src/lib/adminAuthErrors.ts`, whose `adminWriteAccess()` / `adminReadAccess()`
  are the one call each route handler makes (for admin *pages* the status is 200, see
  "Admin page speed" below). Cookie, allowlist and rate-limit gotchas:
  AGENTS.md "Admin authentication".
- **Server Component page owns the gate and the reads; a Client Component
  owns the form; a route handler owns the authoritative write.** Client
  components (`AddVenueForm`, `ArchiveVenueButton`, `PublishPanel`) hold no
  auth.
- **Every mutation is one atomic `db.batch()`: the write plus its own
  `audit_log` row**, plus any dependent write (e.g. approving the
  submission that prompted it). They land together or not at all.
- **Nothing is deleted.** Archive sets `status='archived'`; the row and its
  audit history stay.
- **Risky actions confirm on the page, never with `window.confirm()`**
  (#926). `src/components/AdminConfirm.tsx` is one small box with Cancel
  first: the trigger hides (still mounted, so focus can return), the box
  opens in its place, and the request is sent only from the box's own
  action button, the same gate the browser pop-up gave. Used by Remove from
  map, Archive this venue, Publish, Approve all date-only updates, Archive
  event, Remove this flyer, Dismiss on a shared event and the forms' "Leave
  without saving?" (`useUnsavedGuard`). `useAdminStep` in the same file gives the
  change cards' reason steps and the event form's Mark event cancelled step the
  same focus handling; Escape closes a step through the step's own Cancel
  (so what was typed is cleared) and does nothing while its request runs.
  The four change cards share one reason step, `AdminRejectStep`, in the
  same file. No modal dependency.
- **A working admin button keeps keyboard focus** (#926). A button that
  stays on the page while its own request runs is marked `aria-disabled`,
  not natively disabled (`busyButtonProps` in `src/components/formClasses.ts`):
  a natively disabled button drops focus to the page body. Its presses are
  stopped in the capture phase, before its own `onClick`, and their default
  is prevented, so a busy submit button (or Enter in a field) sends nothing:
  the same double-press gate `disabled` gave. The button is not the only
  gate: every admin write handler also returns at once while its own
  request (or a sibling decision on the same card or form) is running, so
  a direct form submit, a sibling button with its own busy flag, or a
  second row's press cannot start a second write
  (`src/components/adminWriteGates.test.tsx`).
- **One set of admin UI parts** (#926). Class strings live in
  `src/lib/adminCardStyles.ts` (titles, page bodies, cards, tables,
  buttons, links, tags, chips, failure and empty states) and
  `src/components/formClasses.ts` (fields, tick boxes, the Cancel + Save
  row, `busyButtonProps`); the form buttons there are built from the same
  base as the 14-pixel buttons (`buttonClass`); the shared components are `AdminConfirm`, `AdminRowMenu` (the
  three-dot menu) and `AdminSegmented` (a two- or three-way slider of real
  radios). Three small helpers sit beside them: `src/lib/rowLinkClick.ts`
  (a click on a table row opens the row's own link), `src/lib/fieldLabels.ts`
  (the plain name of a venue field, kept out of `ProposalCard` because the
  server-rendered Activity page needs it too) and
  `src/lib/focusFirstProblem.ts` (after a refused save, focus to the first
  wrong box). Pages import them instead of typing classes, and
  `src/__tests__/touchTargets.test.tsx` holds the 48-pixel floor and the
  hover rules on them. DESIGN.md has the look.
- **Public (unauthenticated) routes that touch D1** — the suggest/report
  queue, `/api/public/**` box routes — read `getCloudflareContext().env.ADMIN_DB`
  directly, never `getAdminDb()`.
- Every page except `/admin/login` shares one header (`AdminNav`) with
  pending-count pills. Its **Activity** item is rendered only for the owner
  (`identity.isOwner`, see `/admin/activity` below).
- **Admin page speed.** Every admin page is a dynamic server render: one
  session read (`getAdminDb()`), then its D1 reads. Each D1 call is a round
  trip to the WNAM primary, so a page's reads run in one `Promise.all`, never
  one `await` after another (the venue edit page's only real dependencies are
  the venue row and the suggestion lookup). The Dashboard awaits no outside
  call before first paint (#992): its analytics come from a D1 snapshot read
  in that same `Promise.all`, and the GitHub publish-bot status streams in
  (see the Dashboard below). `admin/loading.tsx` shows the
  header (`AdminNavSkeleton`) plus bone-tinted shimmer skeleton blocks (with an
  `sr-only` "Loading…" status region) during client navigation (it also wraps
  `/admin/login`).
  Because that shell streams before the page's session check, a first
  full-page request to a guarded admin URL answers 200 (noindex) and redirects
  or renders forbidden/not-found on the client instead of a 307/403/404 (this
  includes an unknown venue id on the edit page). It carries no admin data.
- **`admin/error.tsx`** (#926) catches an admin page that throws while
  loading (a D1 read, say) and shows "This page didn't load" in the admin's
  look, never the error's text. It covers every `/admin/*` page (vinext
  applies a segment's error file to every page below it). It does not swallow
  the auth redirects: `redirect()`, `notFound()` and `forbidden()` are
  digest-tagged signals that vinext turns into their own responses on the
  server before any error page is considered, and in the browser their
  boundaries sit inside the error boundary, which re-throws them anyway (read
  in vinext 1.4.4, not run). So a signed-out visitor still lands on
  `/admin/login`. Try again is a full reload, because vinext's `reset` only
  re-renders the payload that already failed.

### Surfaces

- **`/admin/events` — Events tab** (#757). Live special events, no Publish
  step; see "Events" above for the table, routes and fail-soft behavior.

- **`/admin/activity` — Activity log, owner only** (#679). Every admin
  sign-in, failed attempt and action, newest first, grouped by day, then by
  sign-in. `getAdminDb()` sets `identity.isOwner` from the `ADMIN_OWNER_EMAIL`
  var (`src/lib/adminOwner.ts`, fails toward Kyle); anyone else gets a 404
  before anything is read. Two sources (`src/lib/activityLog.ts`):
  `auth_events` (migration `0017`) — written by Better Auth hooks in
  `src/lib/authEvents.ts` (`session.create.after` for sign-ins; a plugin's
  path hooks for sign-out, a sign-in code requested for a non-allowlisted
  email, a wrong/expired/used-up code, a failed passkey, passkey added/removed;
  never blocks a sign-in, never stores a token) — and `audit_log`, whose
  `session_id` ties each action to its sign-in. Actor without an `@`
  (`refresh-pipeline`, `refresh-pipeline-ai`, `events-api`) → an "Automatic" group; human rows from before `0017`
  → a per-person "before sign-ins were recorded" group. Filters are a GET
  form (person, activity type, date range in America/Denver, place/box
  name); paging is "Show older" (`?until=`, 300 rows per source). Both tables
  are kept permanently — the 90-day email cleanup never touches them.

- **`/admin` — Dashboard** (`src/app/(site)/admin/page.tsx`, overhauled #680). A
  greeting + a 7/30/90-day period slider (`?period=`; the page stays a
  Server Component and reads the param, and `DashboardPeriodPicker`, its one
  client piece, navigates to `/admin?period=…` keeping the other query
  values) that every period-scoped number on the page
  reads from and compares against the previous period of the same length
  (`src/lib/boxStats.ts`'s `filterByPeriod`/`filterByPreviousPeriod`;
  `src/lib/cfAnalytics.ts`'s equivalent split for Cloudflare's numbers).
  Below that: a `PublishPanel` (only when unpublished changes exist and this
  isn't staging — same "Test site" banner gate `/admin/places` uses), a
  `DashboardNeedsStrip` (four link cards: places to review, waiting to
  publish, box photos & sponsor requests, boxes empty or low; the first
  is public submissions + refresh proposals, linking to
  `/admin/places?show=review`, and the third is pending photos + sponsor
  requests, linking to `/admin/boxes?show=review`), a **Visitors** section reading
  Cloudflare's GraphQL Analytics API server-side (`cfAnalytics.ts` — the
  in-app admin dashboard's visitor total source, while PostHog uses a first-party
  anonymous cookie with `person_profiles: "never"` for funnels, retention, replay,
  errors, and logs — AGENTS.md
  "Scheduled jobs and observability", PostHog bullet), a **Blessing boxes** numbers section reusing
  `boxStats.ts` (the
  same math the public Boxes page uses), and a **Map data health** section
  (published-place counts, the count of places not checked in 90 days
  (`countStalePlaces`), the latest automated data-refresh run, and box problem-report
  counts). `KpiCard`/`BarList`/`DailyBars` render every number as plain
  SVG/CSS — no chart library. A Cloudflare API failure or missing token
  degrades ONLY the Visitors section to "unavailable right now"; every
  other section renders from D1 regardless.
  **Analytics snapshot (#992).** The Visitors and map-usage sections
  (`src/components/DashboardAnalyticsSections.tsx`) render from
  `dashboard_snapshots` (migration `0029`, one row per section and period,
  key `visitors:v1:30d` / `mapUsage:v1:30d`; the `v1` is bumped when a
  payload type changes shape), read by `src/lib/dashboardSnapshot.ts`.
  Under 1 hour old: used as is. 1 to 24 hours: shown with a quiet "Updated
  <time>" and refreshed after the response (`ctx.waitUntil`). In production
  an hourly warm job (`src/lib/scheduledTasks.ts`, the cron's minute-0 tick)
  refreshes the default `30d` period, so it is always under an hour old; the
  cron is production only, so staging relies on the 1 to 24 hour band and
  its "Updated" line. Older or missing: both sections stream in live inside Suspense behind a skeleton,
  together, because the map section's shares divide by Cloudflare's visitor
  count. A refresh stores only the sections that came back, so an outage
  never overwrites a good row. A missing table reads as no snapshot and the
  write is dropped. The GitHub publish-bot banner also streams in (Suspense,
  fallback nothing). Each render logs one `admin_dashboard_timing` line
  (period, auth and D1 ms, fresh/stale/live, snapshot age; nothing personal).
- **`/admin/places` — venue list** (`VenueListView`). All `venues` rows —
  draft, published, archived — filtered and searched entirely client-side
  (low hundreds of rows). Each row shows ONE status (#673, replacing an old
  status column + a separate, frequently-disagreeing "Unpublished changes"
  column): **Draft** / **Live** / **Live · edits waiting** / **Removed**,
  computed by `displayStatusOf()` (`src/lib/adminVenues.ts`) from the row
  plus its matching `src/data/published-venues.ts` entry (what the public
  map is actually serving) — a diff on any field EXCEPT `last_verified`
  (a "last checked" bump alone never flags a place), never true for a
  blessing box (boxes are live without publishing) or on staging (which can
  never Publish — `isProductionWorker()`, `publishVenues.ts`). A status key
  in a fold below the list explains all five tags (these four and Suggested
  new place) in plain language. Read-only itself;
  each row's NAME is the link to its edit page (#672) — an archived row's
  name stays plain text (editing an archived venue 409s). A "Live · edits
  waiting" place's edit page shows a "Waiting to publish" box: every
  differing field's on-map-now → after-publish values, and who changed it
  (`diffPublishedFields()` / `attributeFieldChange()`, same file — the
  latter reads `audit_log` since the last publish, correlating an approved
  `change_proposals` row's `applied_at` to name a Data Refresh approval
  distinctly from a plain hand-edit). On staging, a banner replaces the
  Publish panel outright ("Test site: publishing is turned off here") and no
  place can ever read "edits waiting."
- **`/admin/venues/new` and `/admin/venues/[id]/edit`** — one form,
  `AddVenueForm`, in two modes (an optional `venueId` switches create →
  edit; same fields, validation and redirect). `POST /api/admin/venues`
  inserts a `status='draft'`, `source_type='manual'`,
  `id = manual-${crypto.randomUUID()}` row; `PATCH /api/admin/venues/[id]`
  updates it; `POST /api/admin/venues/[id]/archive` ("Remove from map",
  `ArchiveVenueButton`, the one `--color-danger` action) archives it.
  - **The server re-validates every field** (`adminVenueValidation.ts`, the
    same validator for create and edit) because SQLite CHECK constraints
    cover only the enums — not lat/lng bounds, the `last_verified` date or
    the `hours_weekly` JSON shape.
  - **Edit can never change `status`** (or `source_type`, `created_*`,
    `published_*`): those columns are absent from the UPDATE — a structural
    guarantee, not a runtime check. `updated_at` is computed once in JS and
    reused for the UPDATE, the audit row and `after_json`, so all three
    agree.
  - **Optimistic concurrency (#265).** PATCH and archive bind the row's
    last-known `updated_at` into `WHERE id = ? AND updated_at = ?` (from the
    form for PATCH, read fresh in-route for archive). A second admin's
    concurrent save gets a 409 instead of a silent overwrite, and every
    dependent write in the batch is `WHERE EXISTS`-gated on that same
    precondition.
  - Archive is idempotent — archiving an archived row still succeeds and
    still writes an audit row. An archived row drops out of the next
    Publish snapshot.
  - `mapVenueRowToFormValues()` (`src/lib/adminVenueForm.ts`) turns a stored
    row into form values; it's outside the `"use client"` form file so the
    Server Component page can call it.
  - **Address → coordinates:** `GET /api/admin/geocode` calls the free US
    Census geocoder server-side (never Mapbox — no key to provision or
    leak). It only fills lat/lng in the form; the create route is unchanged.
  - `AdminVenueRow` and `publishVenues.ts`'s `VenueRow` are deliberately
    separate types (circular-import risk — see `src/types/venue.ts`).
- **Publish** (`PublishPanel` → `POST /api/admin/publish`,
  `src/lib/publishVenues.ts`). The panel shows
  `summarizePublishChanges()`'s three buckets (`newDrafts`,
  `editedSincePublish`, `archived` — `archived` counts only rows that were
  published, since archiving a never-live draft changes nothing public),
  confirms on the page (`AdminConfirm`, nothing sent before its own Publish
  press), then maps the response to one of five messages or, for a 500 or a
  lost connection, one that says it can't tell whether the map changed and
  to reload (the PR may already be open by then). The route snapshots `draft`+`published` rows, validates, commits
  `published-venues.ts` to the `publish-bot` branch, opens/reuses its
  auto-merging PR, and **only then** promotes drafts in D1 — the reverse
  order could mark rows published when the file never shipped. It refuses
  on staging (`isProductionWorker()`, #591) and returns
  `503 publish_not_configured` when `GITHUB_PUBLISH_TOKEN` is unset. The
  button is sage, not brand orange: the admin's one orange button is Add
  place (DESIGN.md Colors).
  - **"Published" means "PR open and armed," not "merged" (#598).** If that
    PR's CI then fails, D1 says published while the live site serves the old
    file until the next Publish repairs it. Waiting for the real merge was
    rejected (it would hold a request open across a multi-minute CI run for
    a rare, self-healing case). Instead the Dashboard reads the open
    `publish-bot` PR (`fetchPublishBotPrStatus`, `publishVenues.ts`) and
    shows `PublishBotStatusBanner` (in progress / stuck on a merge conflict /
    stuck on checks after 20 minutes). It reads `mergeable_state` from the
    Pulls API, not the Checks API, because a fine-grained PAT can't read
    check runs at all. It fails soft: skipped with no token (staging), and
    any GitHub error reads as "in progress".
- **Public submissions queue (#259) — folded into the Places tab by #675.**
  `/admin/submissions` now just redirects to
  `/admin/places?show=review&from=public`. The Places page reads every
  pending `public_submissions` row, newest first, groups a `closure` report
  onto its reported venue's own row (any status, including archived — a
  report against a since-removed place still shows) and a `new_venue`
  suggestion as its own "Suggested new place" row, both tagged "Public" —
  see "Refresh proposals" below for the parallel `change_proposals`
  mechanism this mirrors. Both source's items render on the venue edit
  page's "Suggestions to review" box (`SuggestionsBox`, now a discriminated
  `ReviewItem[]` — a `change_proposals` item renders `ProposalCard`, a
  `public_submissions` item renders `SubmissionCard`). A closure card's
  actions are **Mark done** (`POST /api/admin/submissions/<id>/done` — the
  admin already fixed the venue via a save or an archive elsewhere; writes
  one `audit_log` row) and Reject (its own route, no `audit_log` row — it
  changes no venue). A `new_venue` card still links to
  `/admin/venues/new?submission=<id>` (prefilled by
  `mapSubmissionPayloadToFormValues()`); the optional `submissionId` rides
  the create route's own `db.batch()` so the venue insert and the approval
  land together. A `closure` report that says the place is really gone is
  handled the same way: remove it with the edit page's plain "Remove from
  map", then **Mark done** the report. Each row's
  JSON `payload` is parsed on its own (`parseSubmissionRow`,
  `src/lib/publicSubmissions.ts`), so one bad row degrades to a
  still-rejectable "couldn't read details" card. The payload mapper's
  category fallback and notes folding are explained in
  `src/lib/adminVenueForm.ts`.
- **Refresh proposals (#390) — folded into the Places tab by #674.**
  `/admin/flags` now just redirects to `/admin/places?show=review`. See
  "Automated venue-refresh pipeline" above.
- **Review deck on Places (#992, #1004).** Under `?show=review`
  `ReviewQueue` (`src/components/ReviewQueue.tsx`) opens a full-screen
  `<dialog>` (`showModal()`) over the page: one card per pending item, in
  the filtered groups' order, drawn by `ReviewListing.tsx` as the place's
  listing with the change marked. The drag is `src/lib/useSwipeCard.ts`
  (pure `releaseOutcome` / `releaseSpeed`, unit-tested). Approve, Reject,
  Archive, Restore, Add as draft and Done never navigate: the card leaves,
  and `useReviewOutbox` (`src/lib/useReviewOutbox.ts`) sends the decisions
  as one `POST /api/admin/review/batch` (4 s after the last, at most 10 s
  after the oldest, at once on pagehide, hidden tab or unmount with
  `keepalive`; 100 per request), then calls `router.refresh()` once. The
  deck is the items minus what the outbox holds (`deckOrder`), so the
  refresh dropping a decided item changes nothing on screen; a failed item
  comes back first with its message. Skip and its Undo are client state.
  Add a reason takes a queued reject back out (`undo`) and decides it again
  with the reason. Fix link, a public new-place suggestion, and the Edit
  links in Details still open their pages, after `settle()`; X, Escape and
  the back gesture also wait for `settle()`, then leave review mode. A link
  out, the X and Back to Places first send a reject held by an open reason
  box, with its typed reason (Escape with the box open only closes the box
  and queues the plain reject). Leaving stays in the deck when that `settle()` adds a key to the
  outbox's `failedKeys()`, so the failed card is shown; a second press leaves.
- **`/admin/boxes` — Blessing Boxes tab.** `AdminBoxesMap` (a small
  dedicated `react-map-gl` component, not the public `Map.tsx`) with pins
  colored by status, "Needs help now" / "Gone quiet" lists, an 8-week
  `BoxReportsChart` (plain divs, no chart library;
  `bucketCheckinsByWeek()`), and `AllBoxesTable` (including removed boxes —
  `removed_on` is a display flag, never a query filter). It and the
  Dashboard's side panel share `loadBoxHealthEntries()`
  (`src/lib/adminBoxes.ts`) and one status function (`computeBoxHealth`,
  `src/lib/boxHealth.ts`), so they can't disagree about a box. "Places due
  for a check" is Dashboard-only.
- **Photo review and sponsor requests — folded into the Blessing Boxes tab
  by #677.** `/admin/box-photos` and `/admin/box-adopters` now just
  redirect to `/admin/boxes?show=review`. Every pending/flagged photo and
  pending sponsor request shows on its box's own row in `AllBoxesTable`'s
  "To review" column, with a `BoxesToReviewBox` summary above the table, and
  resolves from that box's own edit page (`BoxReviewBox.tsx`, using the same
  `PhotoReviewCard`/`SponsorRequestCard` components).
