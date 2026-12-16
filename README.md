# Maper

An online map. Mapbox GL JS (Standard style, 3D, light presets) + React + Vite, with a Google/Material 3 look and liquid-glass UI.

- Default: full-bleed map with floating glass pills (search + categories, account, light preset, map controls).
- Opening a place: the map shrinks into a rounded card and a details panel slides in from the left (bottom sheet on mobile).
- Places come from a Google Earth project (`src/data/waypoints.json`): name, position, elevation, pin colour and the saved Earth camera view, which Maper recreates when you open a place.
- Map / Satellite (globe + 3D terrain) via the Layers button; dawn/day/dusk/night light presets.
- Gestures: Shift+drag orbits in 3D, ⌘+drag box-zooms.
- Deep link: `/?place=<id>`.

## Develop

```sh
bun install
cp .env.example .env.local   # put your Mapbox public token in it
bun run dev                  # http://localhost:5180
```

## Deploy

Runs as the Cloudflare Worker `maper` (static assets) on https://map.femboyhub.me.

```sh
bun run deploy   # builds with the token from .env.local, then wrangler deploy
```
