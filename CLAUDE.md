# Maper: notes for working on this repo

## What this app is

Maper is a personal "places worth going to" map, styled after Google Maps (Material 3 + liquid glass), running on Mapbox GL JS.
Users keep their own places (pins with notes, colour, category and a saved camera view), group them into lists, and share
a place or a whole list with other users, then unshare it. Signed-out visitors see a read-only *showcase* imported from a
Google Earth project. Live at https://map.femboyhub.me (Cloudflare Worker `maper`). See README.md for the user-facing tour.

## Layout

- `src/App.tsx`: top-level state (selected place, filter chip, open popover / dialog) and wiring.
- `src/account.ts`: `useAccount()`, the only place that talks to Supabase: session, profile, places, lists, shares, and every mutation (each resolves to an error string or null, then reloads).
- `src/places.ts`: the `Place` type (`kind: 'showcase' | 'mine' | 'shared'`), showcase import, categories, camera ↔ zoom maths, URL helpers.
- `src/components/MapView.tsx`: Mapbox map, pins (diffed by id, rebuilt when `pinKey` changes), intro and re-frame flights, right-click / long-press to add, draft pin.
- `src/components/PlacePanel.tsx`: the sliding place panel; its actions depend on `place.kind`.
- `src/components/AccountMenu.tsx`: avatar popover (sign in / sign up, profile, stats, lists, sign out, delete account).
- `src/components/Dialogs.tsx`: place editor, share dialog, list picker, list settings.
- `src/googleTiles.ts`: the "Google" map type. It uses Google's unofficial tile endpoint (no key), shipped to production at the owner's request (the site is for them and a friend), so Google may block it. The official alternative is the Map Tiles API with a key.
- `supabase/migrations/`: schema + RLS. `scripts/test-backend.ts` checks the access rules against the real project.

## Backend (Supabase project `maper`, ref `ousatjpcswsuajiolmmv`)

- Tables: `profiles` (username, display_name; no email), `places`, `lists`, `list_places`, `place_shares`, `list_shares`. Everything is RLS-protected and signed-in only. `anon` sees nothing.
- Visibility rule: a place is visible to its owner, to users it's shared with, and to users a list containing it is shared with, but **only if the list owner also owns the place** (sharing a list never re-shares someone else's place). Implemented in `private.can_see_place()`.
- RLS helpers live in the `private` schema (security definer, not exposed by the Data API) to avoid policy recursion. Select policies check `owner_id = auth.uid()` inline before calling a helper: a STABLE helper can't see a row inserted in the same statement, so `insert … returning` would fail otherwise.
- `places` and `lists` reach `profiles` twice (owner FK + the share tables), so PostgREST embeds must name the FK: `owner:profiles!places_owner_id_fkey(...)`.
- RPCs: `share_place(p_place, p_handle)`, `share_list(p_list, p_handle)` (handle = email or @username, resolved server-side so emails are never exposed), `delete_account()`.
- Auth: email + password, **email confirmation off** (Supabase's built-in mailer only delivers to the org's team members). Site URL `https://map.femboyhub.me`; `http://localhost:5180` is allowed as a redirect.
- The other Supabase project on the account ("dabucz's Project", `inckohbscorjwbgbxfcj`) belongs to the manhunt iOS app. Never touch it from here.

## Env (`.env.local`, gitignored)

`VITE_MAPBOX_TOKEN`, `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY` are bundled into the browser build.
`SUPABASE_SECRET_KEY` (backend test only) and `SUPABASE_DB_PASSWORD` (`supabase db push`) must never get a `VITE_` prefix.

## Commands

- `bun run dev`: http://localhost:5180
- `bun run build`: type-check + build
- `bun run test:backend`: RLS / sharing integration test against the live project (creates and deletes throwaway users)
- `supabase db push --remote -p "$SUPABASE_DB_PASSWORD"`: apply new migrations
- `bun run deploy`: build + `wrangler deploy` (wrangler is logged in via OAuth)

## Working rules

- Test for real: after backend changes run `bun run test:backend`; after UI changes drive the app in a browser (sign up, add place, list, share, unshare) and look at it at desktop and phone widths.
- User-provided strings (place names, notes, usernames) go into the DOM as text, never as HTML (see `buildPin`).
- Keep the existing motion/visual language: Material 3 tokens and springs in `styles.css`, the `Glass` component for floating surfaces.
