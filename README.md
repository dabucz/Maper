# Maper

**Maper is a personal map of places worth going to**, like a crag, a viewpoint, a sinkhole or a village, that you can share with friends.
You drop pins on a 3D globe, keep notes on them, sort them into lists, and share a single place or a whole list with other Maper users.
It looks and moves like Google Maps (Material 3, liquid-glass UI) and runs on Mapbox GL JS.

Live at **https://map.femboyhub.me**.

## What you can do

- **Browse without an account.** Signed out, you see the *showcase*: 14 places imported from a Google Earth project (`src/data/waypoints.json`), each opening at its saved Earth camera view.
- **Create an account** (email + password, from the avatar in the top-right). Each account has its own map.
- **Add places.** Right-click the map, or long-press on a phone. A new place gets a name, notes, a pin colour and a category, and the camera you were looking through is saved as its view. Edit or delete it from the place panel.
- **Lists.** Group places into lists ("Climbing", "Summer trip"). Lists appear as filter chips under the search bar.
- **Share and unshare.** Share a place, or a whole list, with someone's email or `@username`. They see it on their map with a people badge, and "Shared with you by @you" on the place. You can unshare any time, and they can remove it from their map. Sharing a list only shares *your* places in it; places others shared with you are never passed on.
- **Map tools.** In the Layers button: Satellite / Map / Google imagery, Day or Night map light, 3D terrain, and (on satellite) toggles to hide roads, names and borders. Bottom-left switches the interface between light and dark. Also: ⌘K search, Shift+drag to orbit, ⌘+drag to box-zoom, deep links (`/?place=<id>`), and "Open in Street View" on every place.

## Stack

| Part | What |
| --- | --- |
| Frontend | React 19 + Vite 8 + TypeScript, Mapbox GL JS 3 (Standard / Standard Satellite styles, globe, terrain) |
| Accounts & data | Supabase project **`maper`** (`ousatjpcswsuajiolmmv`, eu-central-1): Auth + Postgres with Row-Level Security. The browser calls it directly with the publishable key. |
| Hosting | Cloudflare Worker `maper` serving the static build on `map.femboyhub.me` |

## Develop

```sh
bun install
cp .env.example .env.local   # Mapbox public token + Supabase URL and publishable key
bun run dev                  # http://localhost:5180
```

Without the Supabase variables the app still runs, signed-out only, on the showcase places.

## Database

Schema and RLS live in `supabase/migrations/`. Apply new migrations to the hosted project with:

```sh
supabase db push --remote -p "$SUPABASE_DB_PASSWORD"   # password is in .env.local
```

Then check the access rules end to end against the real project. The test creates throwaway users, exercises every sharing rule, then deletes them:

```sh
bun run test:backend   # needs SUPABASE_SECRET_KEY in .env.local
```

## Deploy

```sh
bun run deploy   # builds with .env.local, then wrangler deploy
```

Only `VITE_*` variables reach the browser bundle. `SUPABASE_SECRET_KEY` and `SUPABASE_DB_PASSWORD` stay local.
