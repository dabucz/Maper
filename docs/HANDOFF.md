# Maper: handoff notes

The state of the project, the decisions behind it, and what's left, for whoever (human or agent) works on it next.
Read README.md (what the app does) and CLAUDE.md (architecture, backend rules, commands) first. This file covers
the rest. Last updated 2026-12-22.

## What exists today

Maper is a private-ish personal map, used by the owner and a friend, live at https://map.femboyhub.me. Features, roughly in the order they were built:

- **Map:** Mapbox GL JS globe with Satellite / Map (Mapbox Standard styles) / Google (unofficial tile endpoint, shipped to production at the owner's request), 3D terrain, Day/Night map light, and satellite toggles for roads / names / borders. The bottom-left switch is light/dark for the **UI only**.
- **Accounts** (Supabase): email + password, no email confirmation.
  - Your own places (right-click or long-press the map to add; notes, colour, category, saved camera view).
  - Lists, shown as filter chips. Sharing and unsharing places, lists and trails by email or @username.
  - Signed-out visitors see the 14-place Google Earth showcase (`src/data/waypoints.json`), read-only. The "import the showcase into my account" button was removed on purpose; both real accounts already have those places.
- **Measure** (ruler): great-circle distances. Click the first point to close a shape, which shows its area and perimeter. Drag or remove vertices.
- **Trails:** save a measured route as a trail. Coloured lines on the map, a card with length, ascent/descent and an elevation profile (terrain-DEM tiles), edit route, share and unshare.
- **Inspect** (magnifier): click anything for its name, kind, coords, elevation, a Wikipedia summary (Czech link preferred as the second language) and links. Measure and inspect are mutually exclusive.
- **Climbing overlay:** about 35.7k OSM climbing spots (crags, boulders, areas, via ferratas) from the OpenClimbing export, in Supabase `external_spots`. Clustered, with spot cards (grades in their own scale, ferratas A–F, photos, "View on Alpský vůdce" search link) and "Save to my places". Layers → "Show on map" toggles mine / shared / trails / crags / boulders / ferratas.
- **Street View:** an "Open in Street View" link on every place (Google Maps URL, no key).

## Infrastructure

| Thing | Where |
|---|---|
| Code | https://github.com/dabucz/Maper. The repo is **public**, so never commit secrets. GitGuardian watches it. |
| Hosting | Cloudflare Worker `maper` (static assets), custom domain `map.femboyhub.me` |
| Deploys | **Every push to `main` deploys to production** (Workers Builds: `bun run build`, then `npx wrangler deploy`). The three `VITE_*` values are build variables in the Worker's Settings → Build. Manual fallback: `bun run deploy`. |
| Database / auth | Supabase project **`maper`**, ref `ousatjpcswsuajiolmmv`, eu-central-1. Migrations in `supabase/migrations/`, applied with `supabase db push --remote -p "$SUPABASE_DB_PASSWORD"`. **It's production**: migrations must be additive or carefully reviewed. |
| Other Supabase project | "dabucz's Project" (`inckohbscorjwbgbxfcj`) belongs to a different app (the manhunt / Chased iOS app). **Never touch it from here.** |
| CLIs | `supabase` CLI and `wrangler` are logged in on the owner's Mac. The Cloudflare API is also reachable through the cloudflare MCP. It **can't create API tokens**; build tokens are made in the dashboard. |

**Secrets** live only in `.env.local` (gitignored):
- `VITE_MAPBOX_TOKEN`, `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`: public by design; bundled into the browser build.
- `SUPABASE_SECRET_KEY`: service role. Used by the tests and the climbing import. **Never** give it a `VITE_` prefix or let it reach the client.
- `SUPABASE_DB_PASSWORD`: for `supabase db push`.

Before every push, grep `dist/` and the changed files for the secret key and the DB password.

**Real users:** two accounts (the owner and a friend). Test suites only create throwaway users (`*@example.com`) and delete them. Never delete or modify real users' data while testing.

## Testing (how "done" is verified here)

The owner expects every change to be **tested for real**, not just type-checked, before it ships:

```sh
npx tsc --noEmit && bun run build
bun run test:backend          # RLS / sharing / trails / climbing access, against the live DB, with throwaway users
bun run dev                   # in another terminal, then:
bun run test:e2e              # all browser suites (or: bun run test:e2e trails)
```

- The browser suites are in `e2e/` and use `playwright-core` with the **installed Google Chrome** (`/Applications/Google Chrome.app`). The cached Playwright Chromium on this Mac is broken. Screenshots go to `e2e/shots/` (gitignored). **Look at them**; several layout bugs were only caught that way.
- Run suites **one at a time**, and not right after restarting the dev server: Vite's dependency re-bundling reloads the page and causes false timeouts (this happened, and both suites passed when run again).
- When a suite fails, check whether the test or the app is wrong. Two "failures" on 2026-12-22 were outdated selectors (a renamed placeholder; a hidden `.avatar-initial` inside a closed dialog).

## Decisions and preferences (don't re-litigate without asking)

- **The owner likes parallel subagents** for independent features. They share the working tree, so brief them with file ownership ("targeted edits only, re-Read before editing, own CSS section at the end of styles.css") and tell them **not to commit or push**. The main agent reviews, runs every suite, then commits and pushes.
- **Google tiles in production:** the owner accepts the risk (personal site). The official alternative, if Google blocks them, is the Map Tiles API with a key.
- **The site isn't actually private:** anyone with the URL can open it. Cloudflare Access (free, email login) was suggested but **not set up**; ask before doing it.
- **Alpský vůdce (alpskyvudce.cz):** its terms forbid reusing content without the operator's written consent. **Don't scrape or copy its ferrata data.** We use OSM ferratas plus a search link to their site. Importing their data would need written permission (the owner may email them).
- **T.REX maps (maps.trex-arms.com):** their tiles are self-built and origin-locked. **Don't proxy or spoof them.** The same look is possible from open data; see `docs/research/trex-tiles.md`.
- **More base layers** (Mapbox Outdoors, ČÚZK ZTM, OpenTopoMap, contours, Mapterhorn terrain): researched, **skipped for now** at the owner's request.
- **Street View:** link-out only. Mapillary or embedded Google Street View is deferred.
- **Email:** confirmation is off and there is no password-reset email, because Supabase's built-in mailer only delivers to team members. Fixing it needs a custom SMTP provider in Supabase Auth settings.

## Open items / ideas backlog

- **Climbing decisions to confirm with the owner:**
  - The overlay is **on by default** when signed in.
  - On phones the OSM credit stays folded behind (i); the card footer still credits OSM.
  - Refresh is **manual** (`bun run import:climbing`, at most weekly). It could become a scheduled job, e.g. a Cloudflare cron Worker or a GitHub Action holding the secret.
  - The import uses the free Open-Meteo elevation API for ferrata start points; the owner may prefer to avoid that third party.
- **The old GitGuardian alert** on commit 38fe18c is a false positive (a templated test password, since replaced). Resolve it in GitGuardian as a false positive.
- **Bundle size:** the main chunk is over 500 kB (Vite warns). Code-split mapbox-gl and the feature panels if load time matters.
- **Known limitations:**
  - Trail ascent/descent follows the straight drawn legs, not real paths.
  - The area calculation doesn't handle shapes enclosing a pole.
  - Inspect relies on Nominatim (≤1 req/s per visitor) and heuristics for motorway Wikipedia matches.
  - Clicks right next to existing measure vertices remove them rather than adding a point.
  - The 390 px phone layout is tight at the bottom (the tools pill, theme switch and zoom pill all fit, but with only a few px between them).
- **Possible next features** (researched, not started): T.REX-style topo map from open data, Mapillary street view, Cloudflare Access, custom SMTP for password reset, lists containing trails.

## Research reports

- `docs/research/climbing-sources.md`: openclimbing.org / OSM climbing tagging, the OpenClimbing export, Overpass reliability, the Alpský vůdce terms, and the integration options compared.
- `docs/research/trex-tiles.md`: how maps.trex-arms.com builds its map (MapLibre + self-hosted PMTiles from OSM + Mapterhorn DEM), and the legitimate equivalents with effort estimates.
