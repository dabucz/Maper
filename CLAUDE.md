# Maper: notes for working on this repo

## What this app is

Maper is a personal "places worth going to" map, styled after Google Maps (Material 3 + liquid glass), running on Mapbox GL JS.
Users keep their own places (pins with notes, colour, category and a saved camera view), group them into lists, and share
a place or a whole list with other users, then unshare it. Signed-out visitors see a read-only *showcase* imported from a
Google Earth project. Live at https://map.femboyhub.me (Cloudflare Worker `maper`). See README.md for the user-facing tour.

**Start with `docs/HANDOFF.md`**: current state, infrastructure, how changes are verified (`bun run test:backend`, `bun run test:e2e`),
decisions already made with the owner (don't re-litigate them), open items, and research in `docs/research/`.

## Layout

- `src/App.tsx`: top-level state (selected place, filter chip, open popover / dialog) and wiring.
- `src/account.ts`: `useAccount()`, the only place that talks to Supabase: session, profile, places, lists, shares, and every mutation (each resolves to an error string or null, then reloads).
- `src/places.ts`: the `Place` type (`kind: 'showcase' | 'mine' | 'shared'`), showcase import, categories, camera ↔ zoom maths, URL helpers.
- `src/components/MapView.tsx`: Mapbox map, pins (diffed by id, rebuilt when `pinKey` changes), intro and re-frame flights, right-click / long-press to add, draft pin.
- `src/components/PlacePanel.tsx`: the sliding place panel; its actions depend on `place.kind`.
- `src/components/AccountMenu.tsx`: avatar popover (sign in / sign up, profile, stats, lists, sign out, delete account).
- `src/components/Dialogs.tsx`: place editor, share dialog, list picker, list settings.
- `src/measure.ts` + `src/components/MeasureTool.tsx`: ruler mode. Great-circle legs, click the first point to close a shape (spherical area), drag/remove vertices, "Save as trail".
- `src/trails.ts`, `src/components/TrailsLayer.tsx`, `src/components/Trails.tsx`: saved trails (map layers, card with an elevation profile from Mapbox terrain-DEM tiles, save/share dialogs).
- `src/inspect.ts` + `src/components/InspectTool.tsx`: magnifier mode. Click anything for its name, kind, coords, elevation, Wikipedia summary (Mapbox featuresets + Tilequery + reverse geocoding, Nominatim at ≤1 req/s, Wikidata/Wikipedia). Measure and inspect are mutually exclusive.
- `src/climbing.ts`, `src/components/ClimbingLayer.tsx`, `src/components/ShowOnMap.tsx`: the Climbing overlay (OSM data via OpenClimbing) and the Layers → "Show on map" toggles (mine / shared / trails / crags / boulders / ferratas).
- `src/googleTiles.ts`: the "Google" map type. It uses Google's unofficial tile endpoint (no key), shipped to production at the owner's request (the site is for them and a friend), so Google may block it. The official alternative is the Map Tiles API with a key.
- `supabase/migrations/`: schema + RLS. `scripts/test-backend.ts` checks the access rules against the real project.

## Backend (Supabase project `maper`, ref `ousatjpcswsuajiolmmv`)

- Tables: `profiles` (username, display_name; no email), `places`, `lists`, `list_places`, `place_shares`, `list_shares`. Everything is RLS-protected and signed-in only. `anon` sees nothing.
- Visibility rule: a place is visible to its owner, to users it's shared with, and to users a list containing it is shared with, but **only if the list owner also owns the place** (sharing a list never re-shares someone else's place). Implemented in `private.can_see_place()`.
- RLS helpers live in the `private` schema (security definer, not exposed by the Data API) to avoid policy recursion. Select policies check `owner_id = auth.uid()` inline before calling a helper: a STABLE helper can't see a row inserted in the same statement, so `insert … returning` would fail otherwise.
- `places` and `lists` reach `profiles` twice (owner FK + the share tables), so PostgREST embeds must name the FK: `owner:profiles!places_owner_id_fkey(...)`.
- `trails` + `trail_shares` (same owner/share model as places; `points` validated by `private.valid_path`).
- `external_spots`: read-only climbing spots for signed-in users (anon gets nothing; only the service-role import writes). Queried by viewport with the `spots_in_bbox` RPC (grid clusters below z9). Filled by `bun run import:climbing` (downloads the OpenClimbing SQLite export with GET only, merges ferrata segments; manual, at most weekly). OSM data is ODbL: keep the "© OpenStreetMap contributors" credit on the overlay and in the spot card.
- RPCs: `share_place(p_place, p_handle)`, `share_list(p_list, p_handle)`, `share_trail(p_trail, p_handle)` (handle = email or @username, resolved server-side so emails are never exposed), `delete_account()`.
- Auth: email + password, **email confirmation off** (Supabase's built-in mailer only delivers to the org's team members). Site URL `https://map.femboyhub.me`; `http://localhost:5180` is allowed as a redirect.
- The other Supabase project on the account ("dabucz's Project", `inckohbscorjwbgbxfcj`) belongs to the manhunt iOS app. Never touch it from here.

## Env (`.env.local`, gitignored)

`VITE_MAPBOX_TOKEN`, `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY` are bundled into the browser build.
`SUPABASE_SECRET_KEY` (backend test only) and `SUPABASE_DB_PASSWORD` (`supabase db push`) must never get a `VITE_` prefix.

## Commands

- `bun run dev`: http://localhost:5180
- `bun run build`: type-check + build
- `bun run import:climbing`: refresh `external_spots` from OpenClimbing (needs `SUPABASE_SECRET_KEY`)
- `bun run test:backend`: RLS / sharing integration test against the live project (creates and deletes throwaway users)
- `bun run test:e2e [suite]`: browser suites in `e2e/` (needs `bun run dev` running and installed Google Chrome; screenshots in `e2e/shots/`)
- `supabase db push --remote -p "$SUPABASE_DB_PASSWORD"`: apply new migrations
- Deploys: **every push to `main` deploys to production** (Cloudflare Workers Builds, trigger on branch `main`, build variables hold the three `VITE_*` values). So only push tested work. `bun run deploy` (local build + `wrangler deploy`) is the manual fallback.

## Working rules

- Test for real: after backend changes run `bun run test:backend`; after UI changes drive the app in a browser (sign up, add place, list, share, unshare) and look at it at desktop and phone widths.
- User-provided strings (place names, notes, usernames) go into the DOM as text, never as HTML (see `buildPin`).
- Keep the existing motion/visual language: Material 3 tokens and springs in `styles.css`, the `Glass` component for floating surfaces.
