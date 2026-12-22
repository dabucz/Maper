# Where the T.REX Arms map gets its tiles, and how Maper can get the same look

Researched 2026-12-22 by looking at public traffic only, with about 40 requests to their hosts in total.

## TL;DR

- **The URL is wrong.** `map.trex-arms.com` does not exist (NXDOMAIN from 1.1.1.1 and 8.8.8.8). The site is **https://maps.trex-arms.com**, titled "T.REX Map Server | Free Printable Topographic Maps". It is a tool for designing printable topo sheets and exporting them to Garmin or ATAK.
- **They use no tile provider at all.** No Mapbox, MapTiler, Google, Esri, Stadia or Thunderforest. Everything is **self-built PMTiles**, served from `https://tiles.trex-arms.com/maps/...` behind Cloudflare. The bytes look like an R2 bucket (S3 multipart-style ETags); that part is a guess. They built the archives themselves with tippecanoe and tile-join from open data: OSM/OpenMapTiles, US federal data, national lidar DEMs and so on.
- **No API key or token** appears anywhere in the page or bundle. The only third-party IDs are Google Analytics and Google Ads tags, which have nothing to do with the map.
- **Maper cannot reuse their tiles.** They are a private product. CORS only allows `Access-Control-Allow-Origin: https://maps.trex-arms.com`, and nothing grants anyone else a right to reuse them. The archives are also huge: `na_hillshade.pmtiles` is 644 GB and `eu_elevation.pmtiles` is 580 GB.
- **Maper can get an equivalent look** from the same open data or from topo providers. Ranked by effort:
  1. **Mapbox Outdoors** (`mapbox://styles/mapbox/outdoors-v12`): uses Maper's existing token, about 15 minutes of work.
  2. **OpenTopoMap** (free, worldwide) and **ČÚZK ZTM** (free, Czech national topo map, closest to a printed 1:25k sheet in CZ): raster sources that copy `googleStyle()`, about 30 minutes each.
  3. **Thunderforest Outdoors**, **Mapy.com outdoor** or **MapTiler Outdoor/Topo**: need a free key.
  4. **Build it like T.REX does**: Protomaps or Planetiler PMTiles plus Mapterhorn DEM on Maper's own Cloudflare R2. This takes days.

Screenshots of their map:
- `/tmp/maper-research-trex-default.png`: the default view (Tennessee), colour, sharp hillshade.
- `/tmp/maper-research-trex-snezka-zoomed.png`: Sněžka (Krkonoše) at z14, with contours, trails and UTM grid.
- `/tmp/maper-research-trex-snezka-3d.png`: the same place in their 3D mode (MapLibre terrain from their DEM).

---

## 1. Map library and how the app is built

| Item | Evidence |
|---|---|
| **MapLibre GL JS v6.12.0** | The bundle `https://maps.trex-arms.com/assets/index-BSJGcWxJ.js` (1.8 MB) contains "maplibre" 445 times and the string `maplibre/maplibre-gl-js/blob/v6.12.0/LICENSE.txt`. |
| **PMTiles JS** (protomaps) | `addProtocol` with the custom schemes `pmtiles://` and `pmtiles-dem://`, plus `getHeader`, `getMetadata` and range requests (HTTP 206). |
| Vite app with build-time variables | `VITE_WEB:"https://tiles.trex-arms.com/maps/web/2026-11-17"`, `VITE_ZONES:"https://tiles.trex-arms.com/maps/zones.json"`, `VITE_GEO:"https://tiles.trex-arms.com/maps/search/2026-10-21"` |
| Contours drawn in the browser | `new Worker(new URL("/assets/contours.worker-CiVwBAXX.js"))`. The worker draws contour lines from the DEM tiles. It is their own code, not `maplibre-contour`. |
| 3D | MapLibre `setTerrain` on a `raster-dem` source: `pmtiles-dem://…elevation…`, `encoding:"terrarium"`, `tileSize:512`, maxzoom 12 |
| In-UI credits | "Data: OpenStreetMap contributors, OpenMapTiles, USGS, FEMA, FAA, FCC, NOAA, NRCan and others — credited on every page. Obstacle data is not for air navigation; flood zones are not an official FEMA determination." |

## 2. Endpoints

No keys are involved; everything is public, but CORS-locked to their own origin.

| Purpose | Endpoint pattern | Format |
|---|---|---|
| Archive index | `https://tiles.trex-arms.com/maps/zones.json` | JSON listing the archives for world, as, sa, af, eu and na, each with `features`, `hillshade` and `elevation` |
| Style | `https://tiles.trex-arms.com/maps/web/2026-11-17/styles/print-25k.json` (also other scales, e.g. `print-*.json`) | MapLibre style v8 named "Topo print 25k", 222 layers. Source URLs are `http://localhost:8790/...` placeholders that the app rewrites to the zone archives at runtime. |
| Vector features | `https://tiles.trex-arms.com/maps/{zone}/{date}/{zone}_features.pmtiles`, e.g. `na/2026-12-19/na_features.pmtiles` (32 GB, z0–14), `eu/2026-12-19/eu_features.pmtiles` (45 GB, z9–14), `world/2026-10-22/world_features.pmtiles` (616 MB, z0–8) | MVT in PMTiles v3 |
| Hillshade (pre-rendered) | `…/{zone}_hillshade.pmtiles`, e.g. `na/2026-10-31/na_hillshade.pmtiles` (644 GB, z9–15), `eu/2026-12-03/eu_hillshade.pmtiles` (483 GB), `world/…/world_hillshade.pmtiles` (z0–8) | 512 px WebP raster, metadata `"topo:relief": "multiscale-v1"` |
| Elevation / DEM | `…/{zone}_elevation.pmtiles`, e.g. `eu/2026-12-03/eu_elevation.pmtiles` (580 GB, z9–15), `na/2026-10-25/na_elevation.pmtiles` (52 GB, z9–12), `world/…/world_elevation.pmtiles` (3.6 GB, z0–8) | **Terrarium** RGB, lossless WebP, 512 px |
| Glyphs | `https://tiles.trex-arms.com/maps/glyphs/2026-11-10/{fontstack}/{range}.pbf` | Roboto Condensed (Regular, Medium, Bold, Italic), Roboto Slab, Atkinson Hyperlegible Mono and Next |
| UI web fonts | `https://tiles.trex-arms.com/maps/fonts/2026-11-11/…` | Atkinson Hyperlegible Next (OFL), and **Protipo / Protipo Wide** (a commercial Typotheque typeface: do not copy) |
| Sprite | `https://tiles.trex-arms.com/maps/web/2026-11-17/sprites/topo-print.png` | Their own icon set |
| Search | `https://tiles.trex-arms.com/maps/search/2026-10-21/...` | Their own geocoder data |

**Hosting.** Response headers show `server: cloudflare`, `cf-cache-status: DYNAMIC`, `cache-control: public, max-age=31536000, immutable`, and multipart ETags such as `"5bdb28cb…-9905"`. `access-control-allow-origin` only ever echoes `https://maps.trex-arms.com`: a request with `Origin: http://localhost:5173` gets no ACAO header. **Guess:** the files are a Cloudflare R2 bucket on a custom domain. The front page sits behind a Cloudflare JS challenge, which a normal browser passes.

**Build provenance**, from the PMTiles metadata: `"generator": "tile-join v2.80.0"`, plus tippecanoe command lines that mention paths such as `/mnt/d/mapproject-data/intermediate/vector_z13/...`. It is a home-built pipeline.

## 3. Each layer: what it is made of and how Maper gets an equivalent

### 3.1 Base topographic vectors: roads, water, landcover, buildings, labels, POIs
- **Source data**, from the PMTiles `attribution` field:
  - `na_features`: "© OpenStreetMap contributors | © OpenMapTiles | Meta, WRI; imagery © Vantor | Copernicus | Microsoft building heights | NRCan | INEGI | CNIGS / OpenTopography | OpenGeoHub | hearham, BrandMeister, dstarinfo"
  - `eu_features`: "© OpenStreetMap contributors | © OpenMapTiles | Meta, WRI; imagery © Vantor | Copernicus | Microsoft | OpenGeoHub | GEBCO"
  - `world_features` also credits "Hansen/UMD/Google/USGS/NASA", the Global Forest Change data.
- **Layers.** The archives use the **OpenMapTiles schema**: `transportation`, `transportation_name`, `water`, `waterway`, `landcover`, `landuse`, `boundary`, `place`, `poi`, `mountain_peak`, `park`, `aeroway`, `housenumber`, `water_name`, `aerodrome_label`. On top of that come many custom layers built from:
  - USGS GNIS (`gnis_names`, `hilltops`) and USGS PAD-US (`padus*`);
  - FEMA flood data (`flood_zones`, `flood_floodway`, `flood_sfha_edge`);
  - FAA obstacle and runway data (`obstructions`, `towers`, `registry_runways`, `aerodromes`);
  - FCC towers;
  - NOAA nautical charts (`soundings`, `wrecks`, `lights`, `beacons_buoys`, `depth_contours`, `area_label` with S-57 attributes such as `OBJNAM` and `CATOBS`);
  - OSM extras (`osm_barriers`, `osm_cutlines`, `osm_power_plants`, `power_transmission`, `pipeline_corridors`, `survey_marks`);
  - Meta/WRI canopy height for `tree_cover` (deciduous and conifer);
  - ham radio repeaters (`repeaters`).
- **Licence:** OSM data is ODbL (attribution required, share-alike on the database). OpenMapTiles schema/style is BSD/CC-BY. US federal data is mostly public domain. Meta/WRI canopy data is CC-BY 4.0. Their compiled tiles are their own; there is no public licence for them.
- **How Maper gets an equivalent:**
  - **Hosted, easiest:** Mapbox Outdoors (section 4A) already contains OSM-derived roads, paths, landcover and POIs.
  - **DIY, the same open data:**
    - Option 1: a **Protomaps basemap** daily build (ODbL). Extract a region with `pmtiles extract https://build.protomaps.com/<YYYYMMDD>.pmtiles cz.pmtiles --bbox=12.0,48.5,19.0,51.1`. The Protomaps schema differs from OpenMapTiles.
    - Option 2: **Planetiler** with the OpenMapTiles profile, which is what T.REX's schema is. Run `java -jar planetiler.jar --area=czech-republic --output=cz.pmtiles` on a Geofabrik extract.
    - Either way, upload the PMTiles to R2 next to Maper's Worker. **Mapbox GL JS 3.21 and later reads vector `.pmtiles` URLs natively** (Maper is on ^3.37.1): `{ type: 'vector', url: 'https://<your-r2-domain>/cz.pmtiles' }`.
  - **No free equivalent** of the US-specific FAA, FEMA and NOAA layers exists outside the US. Most of those are only relevant there anyway.

### 3.2 Hillshade
- **What it is:** pre-rendered WebP hillshade rasters ("multiscale-v1", z9–15 in NA and EU, z0–8 world). At low zoom the app also draws a MapLibre `hillshade` layer (`relief-*`) on the DEM. The UI offers OFF / SOFT / SHARP.
- **Source:** the same DEMs as section 3.3; attribution is identical.
- **How Maper gets an equivalent.** Mapbox GL JS can draw hillshade from any `raster-dem` source: Mapbox's own `mapbox://mapbox.mapbox-terrain-dem-v1`, already used for Maper's 3D terrain, or Mapterhorn (section 3.3).
  ```js
  map.addLayer({ id: 'hillshade', type: 'hillshade', source: 'mapbox-dem',
    paint: { 'hillshade-exaggeration': 0.6, 'hillshade-shadow-color': '#3d3d3d' } }) // on Standard, add slot: 'bottom'
  ```
  Mapbox Outdoors and OpenTopoMap already include hillshade.

### 3.3 Elevation (3D terrain, contours, client-side relief)
- **What it is:** Terrarium-encoded, 512 px lossless WebP DEM tiles in PMTiles.
- **Source data:**
  - World: "ETOPO 2022 15in" (NOAA), from the `world_elevation` metadata description.
  - Europe: a long list of national lidar and DTM producers: swisstopo, GUGiK, ČÚZK, IGN, Kartverket, Lantmäteriet, BEV, AHN, every German state survey, and others, plus EMODnet, IBCAO and GEBCO for bathymetry.
  - North America: NRCan, INEGI, CNIGS / OpenTopography, OpenGeoHub, GEBCO.
- **Guess, but a strong one:** the EU source list and the tile format (Terrarium, lossless WebP, 512 px, PMTiles) match the open **Mapterhorn** project exactly. Mapterhorn's `attribution.json` lists the same producers, e.g. `cz` = "DMR 4G 5 m" and `debayern` = "DGM1". T.REX's DEM is very likely built from Mapterhorn or from the same national sources.
- **Licence:** the national DEMs are mostly CC-BY 4.0 or the Datenlizenz Deutschland; ETOPO and GEBCO are public domain or free with attribution.
- **How Maper gets it.** Mapterhorn serves it directly. I checked the endpoint: HTTP 200, `image/webp`, `access-control-allow-origin: *`.
  ```js
  // TileJSON: https://tiles.mapterhorn.com/tilejson.json  (encoding terrarium, tileSize 512, attribution "© Mapterhorn")
  map.addSource('mapterhorn-dem', {
    type: 'raster-dem',
    tiles: ['https://tiles.mapterhorn.com/{z}/{x}/{y}.webp'],
    tileSize: 512, encoding: 'terrarium', maxzoom: 12, // planet archive is z0-12; regional archives reach z17 where lidar exists
    attribution: '<a href="https://mapterhorn.com/attribution">© Mapterhorn</a>',
  })
  map.setTerrain({ source: 'mapterhorn-dem', exaggeration: 1 })
  ```
  - Mapbox GL JS supports `encoding: 'terrarium'`, so this plugs in directly.
  - Mapterhorn publishes no rate limits; it is hosted on Cloudflare and funded through Open Collective. If traffic grows, the polite option is to `pmtiles extract` a region and host it yourself. Raster PMTiles in Mapbox GL then needs the `mapbox-pmtiles` plugin or a Worker that serves tiles as `/z/x/y`.
  - Maper already gets 3D terrain from Mapbox DEM, so this only matters for higher lidar detail in Europe.
- **Effort:** about 1 hour to try it as an alternative terrain source in `MapView.tsx`, where terrain is re-added on every `style.load`.

### 3.4 Contours
- **What it is:** contour lines computed **in the browser** from the DEM by their contour worker. The UI badge reads "CONTOURS 40 M, AS PRINTED" or "ZOOM IN FOR CONTOURS". The style's `contours` vector source points at a `localhost:8790/data/contours.pmtiles` placeholder from their build tooling. Contour colour is `#b07a3c`, labels `#8d5a24`.
- **How Maper gets them:**
  - **Easiest:** Mapbox's own contour tileset with the existing token. Source `mapbox://mapbox.mapbox-terrain-v2`, source-layer `contour`, fields `ele` and `index` (index 5 and 10 mark index lines). Intervals are 50 m at z12, 20 m at z13 and 10 m at z14 and above; full coverage starts at z12.
    ```js
    map.addSource('contours', { type: 'vector', url: 'mapbox://mapbox.mapbox-terrain-v2' })
    map.addLayer({ id: 'contour', type: 'line', source: 'contours', 'source-layer': 'contour', slot: 'middle',
      paint: { 'line-color': '#b07a3c', 'line-opacity': 0.7,
               'line-width': ['match', ['get', 'index'], [5, 10], 1.1, 0.5] } })
    ```
  - **`maplibre-contour` (onthegomap) does not work in Mapbox GL JS.** It relies on MapLibre's `addProtocol`. For DIY contours, pre-generate them instead: `gdal_contour -i 10 dem.tif contours.gpkg`, then `tippecanoe … -o contours.pmtiles`, and serve the result as a vector PMTiles source.
  - Mapbox Outdoors and OpenTopoMap already draw contours.

### 3.5 Glyphs, fonts and sprite: the look
- The look comes from their **custom print-oriented MapLibre style**, all their own work:
  - a white paper background;
  - translucent green tree cover (`#7aa23a` deciduous, `#2e7a62` conifer, opacity 0.35);
  - grey-blue water (`#7a97b2`) with blue shorelines (`#2c6fbb`);
  - red-brown contours;
  - Roboto Condensed and Roboto Slab labels, mono elevation labels in Atkinson Hyperlegible Mono;
  - a UTM/MGRS grid, UTM zone lines and magnetic declination;
  - a sharp multi-scale hillshade.
- Roboto (Apache-2.0) and Atkinson Hyperlegible (OFL) are free to use. Get them from Google Fonts or the openmaptiles/fonts glyph repo, or use Mapbox's hosted glyphs; do not hot-link theirs. **Protipo** is commercial. Their style JSON and sprite carry no licence, so don't copy them wholesale. Recreate the palette in your own style instead; colours and design ideas are fine to imitate.

## 4. Options for Maper

The pattern is the same as `googleStyle()` in `src/googleTiles.ts`: add a `MapType` key, then add it to `STYLES` in `src/components/MapView.tsx`. Any style without a Standard basemap must also return `false` from `hasBasemap`, as `google` does, because light presets and the satellite toggles only exist on Standard. Then add a thumbnail and label in the Layers menu (`Controls.tsx`).

| # | Option | Key / signup | Free tier | Plugs into Mapbox GL JS | Licence (short) | Effort |
|---|---|---|---|---|---|---|
| A | **Mapbox Outdoors v12**: `mapbox://styles/mapbox/outdoors-v12` | Existing `VITE_MAPBOX_TOKEN` | 50k web map loads per month, shared with Maper's current usage | Yes, a Classic style. Set `hasBasemap` to false: no `basemap` config or light presets. | Mapbox ToS, © Mapbox © OSM | about 15 min |
| B | **OpenTopoMap** raster: `https://{a,b,c}.tile.opentopomap.org/{z}/{x}/{y}.png`, maxzoom 17 | None | Free with fair use: no bulk downloading or heavy traffic. Fine for a personal site. | Yes, raster. I checked: 200, `access-control-allow-origin: *`. | Map CC-BY-SA, data © OSM (ODbL), SRTM | about 30 min (copy `googleStyle`) |
| C | **ČÚZK ZTM** (Czech national topo map, Web Mercator): `https://ags.cuzk.gov.cz/arcgis1/rest/services/ZTM_WM/MapServer/tile/{z}/{y}/{x}` (**note `{y}` before `{x}`**) | None | Free state service; CZ coverage only | Yes, raster 256 px. I checked: a Sněžka z14 tile returns 200, and CORS echoes Maper's origin. | ČÚZK data is open under CC BY 4.0 since 2023-07-01. The service is governed by "Zásady užívání dat a služeb ZÚ". Attribution "© ČÚZK". | about 30 min |
| D | **Thunderforest Outdoors / Landscape**: `https://tile.thunderforest.com/outdoors/{z}/{x}/{y}@2x.png?apikey=YOUR_KEY` | Sign up at thunderforest.com, "Hobby Project" plan | 150k tiles per month; no hard cutoff, they email you | Yes, raster | © Thunderforest © OSM; no caching proxy allowed | about 30 min + signup |
| E | **Mapy.com outdoor**: `https://api.mapy.com/v1/maptiles/outdoor/256/{z}/{x}/{y}?apikey=YOUR_KEY` (also `outdoor/256@2x`, plus `winter` and `aerial`) | Register at developer.mapy.com | "Basic" tariff: 250k credits per month free. The exact credits per tile is unconfirmed: check the price calculator. | Yes, raster. The Mapy.com logo and attribution must be shown. | No caching or storing of tiles | about 45 min + signup |
| F | **MapTiler Outdoor / Topo** vector: `https://api.maptiler.com/maps/outdoor-v2/style.json?key=YOUR_KEY` (also `topo-v2`, `winter-v2`) | Sign up at maptiler.com | Free plan: 100k requests per month, **non-commercial only**, logo required | Mostly. It is a MapLibre-flavoured style JSON; load it with `setStyle(url)`. Possible tweaks: drop or replace MapLibre-only spec keys if the console complains, use MapTiler's `terrain-rgb-v2` as Maper's DEM or keep Mapbox DEM, and set `hasBasemap` to false. **Guess:** works with little or no change, but test it. | MapTiler ToS, © MapTiler © OSM | about 1 h + signup |
| G | **DIY like T.REX**: Planetiler (OpenMapTiles) or a Protomaps extract, a Mapterhorn DEM, contours from gdal_contour and tippecanoe, all PMTiles on R2 next to Maper's Worker, styled with your own "print" style | None (your own R2) | R2: 10 GB storage free, no egress fees | Vector PMTiles natively (GL JS ≥ 3.21). Raster or DEM PMTiles need the `mapbox-pmtiles` plugin or a Worker serving `/z/x/y`. Protomaps and OpenMapTiles styles are MapLibre styles and need small edits: glyph URL, sprite, removing MapLibre-only properties. | ODbL (OSM) + CC-BY (DEMs) | days; a CZ-only extract keeps it small |

The **closest match** to T.REX's look in Czechia, without building anything: **C (ČÚZK ZTM)**, which is a real 1:10k/1:25k-style national topo sheet, or **B (OpenTopoMap)** for worldwide coverage. **A (Mapbox Outdoors)** is the closest that needs no new provider at all. To get T.REX's *style*, that is the white paper look, translucent canopy and red-brown contours, Maper would have to do **G**, or use Mapbox Studio to restyle Outdoors with the palette in section 3.5 and load it as `mapbox://styles/<user>/<id>`.

### Example: an OpenTopoMap or ČÚZK map type, modelled on `googleStyle()`
```ts
// src/topoTiles.ts (sketch)
import type { StyleSpecification } from 'mapbox-gl'
export const openTopoStyle = (): StyleSpecification => ({
  version: 8,
  sources: { otm: { type: 'raster', tileSize: 256, maxzoom: 17,
    tiles: ['a', 'b', 'c'].map(s => `https://${s}.tile.opentopomap.org/{z}/{x}/{y}.png`),
    attribution: 'Map data © OpenStreetMap contributors, SRTM | Style © OpenTopoMap (CC-BY-SA)' } },
  layers: [{ id: 'otm', type: 'raster', source: 'otm' }],
})
export const cuzkStyle = (): StyleSpecification => ({
  version: 8,
  sources: { ztm: { type: 'raster', tileSize: 256, maxzoom: 19, bounds: [12.0, 48.5, 18.9, 51.1],
    tiles: ['https://ags.cuzk.gov.cz/arcgis1/rest/services/ZTM_WM/MapServer/tile/{z}/{y}/{x}'],
    attribution: '© ČÚZK' } },
  layers: [{ id: 'ztm', type: 'raster', source: 'ztm' }],
})
```
In `MapView.tsx`, add `topo: openTopoStyle()` to `STYLES` and make `hasBasemap` return false for the new type. Maper's existing terrain re-add on `style.load` keeps 3D working. The `fog` block can be copied from `googleStyle`.

## 5. Notes and caveats
- I did not reuse or probe any credentials, because there were none. I did not hot-link their tiles or style. To read archive headers and attribution I made about 10 small byte-range requests to their PMTiles (header plus metadata); everything else was what the browser loads normally.
- "R2 bucket" and "built on Mapterhorn or the same sources" are inferences, marked as guesses above.
- The free-tier numbers for MapTiler, Thunderforest and Mapy.com come from their pricing pages as of late 2026 (partly via third-party summaries). Check them at signup.
- Scratch files (style JSON, bundle, request logs) are in `/tmp/trex-dl/`. The scripts are in `/tmp/trex-scripts/`.
