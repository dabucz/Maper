# Maper

An online map. Mapbox GL JS (Standard style, 3D, light presets) + React + Vite, with a Google/Material 3 look and liquid-glass UI.

- Default: full-bleed map with floating glass pills (search + categories, account, light preset, map controls).
- Opening a place: the map shrinks into a rounded card and a details panel slides in from the left (bottom sheet on mobile).
- Deep link: `/?place=lake-union-park`.

## Develop

```sh
bun install
cp .env.example .env.local   # put your Mapbox public token in it
bun run dev                  # http://localhost:5180
```

## Deploy (Cloudflare Pages)

- Build command: `bun run build`
- Output directory: `dist`
- Environment variable: `VITE_MAPBOX_TOKEN` = your Mapbox public token (`pk.…`)
