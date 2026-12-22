# Maper: climbing data sources (openclimbing.org, alpskyvudce.cz)

Researched 2026-12-22. No repo changes were made. Overpass and openclimbing counts below come from live queries run today. Anything marked *(unverified)* was not confirmed.

---

## TL;DR (what decides the approach)

1. **openclimbing.org is a front end to OpenStreetMap.** Crags, sectors, routes, grades, boulders and via ferratas are all OSM objects, and photos and topos live on Wikimedia Commons. The data is **ODbL**, so you can use it in Maper with attribution. The site also publishes a **ready-made SQLite dump of every climbing and via ferrata feature in the world** (about 51 MB, regenerated often, `Access-Control-Allow-Origin: *`) and a CORS-open GeoJSON tile API. You don't need to run Overpass yourself.
2. **alpskyvudce.cz is a commercial, closed database** run by HARMANEC s.r.o. Its terms say any use of its content needs the **operator's written consent**. It has no API, no export and no GPX, and robots.txt blocks AI and scraper bots. **Do not scrape it.** Use OSM for the same ferratas and link out (or ask the operator).
3. **OSM covers Alpine and Czech ferratas well enough for "where is it and how hard".** 18 of 20 sampled Dachstein ferratas are in OSM, and all 16 Děčín routes are there, with difficulty in `via_ferrata_scale` 0–6, which maps to A–F. Grades usually agree within half a grade. OSM does not have length, ascent, times, parking, ratings, condition reports or descriptions. That is the alpskyvudce value-add, so link to it.
4. **Overpass is a bad runtime backend for Maper.** The main instance's policy discourages websites that only consume data. Today overpass-api.de and z.overpass-api.de returned 502/504 "at capacity" repeatedly, and private.coffee was broken.
5. **Recommendation: (b) a periodic import into a Supabase `external_spots` table, fed from the openclimbing.org SQLite export.** Serve it as a read-only "Climbing" overlay for signed-in users, with a per-pin **"Save to my places"** action that copies one spot into `places`, using the existing `source_id` column as `osm:<type>/<id>`. Estimated effort is **2–3 days**.

---

## 1. openclimbing.org

### What it is
- An open-data climbing guide and topo app ("Open-data climbing maps and topos – OpenStreetMap + Wikimedia"). It is a volunteer project run by **jvaclavik**, "Made in Prague", funded by donations, with no ads or paywall. https://openclimbing.org/about
- Code: https://github.com/jvaclavik/openclimbing (GPL-3.0). It was **forked from zbycz/osmapp in March 2026**. osmapp (https://github.com/zbycz/osmapp, GPL-3.0) is now the general OSM app and still credits OpenClimbing as related. Pavel Zbytovský (zbycz) still maintains the import tooling (`zbycz/openclimbing-osmium-import`, `zbycz/openclimbing-minutely-replication`, `zbycz/openclimbing-db-export`).
- Data: "Crags, sectors, routes, grades, geometry and climbing metadata" come from OSM, and climbing and topo photos come from Wikimedia Commons. The project created the `wikimedia_commons:path` tag, which draws the route line on a Commons photo. It says it is "primarily an interface to open data, not the owner of the climbing database". (repo README)
- Live stats from `GET https://openclimbing.org/api/climbing-tiles/stats` (2026-12-22): **34,805 crag/area groups** (8,440 named), **60,965 routes**, 1,600 areas in 40 countries, **2,314 via ferratas in 41 countries**, 6,932 gyms, 7,824 routes with a photo topo.
- Freshness: production uses osmium plus **minutely OSM replication**. Stats showed `osmDataTimestamp 2026-12-22T15:41:51Z` against `lastRefresh 15:43`, so the data is minutes old.

### Getting the data programmatically
| Route | Details |
|---|---|
| **SQLite dump** (best for Maper) | `GET https://openclimbing.org/api/climbing-tiles/export` returns `{"fileName":"openclimbing_2026-12-22_133755.sqlite","size":51265536,...}`. Download it from `https://openclimbing.org/download/<fileName>`. CORS is `*`. **Only use GET.** POST triggers a fresh export on their server. The schema is at https://github.com/jvaclavik/openclimbing/blob/master/src/server/db/schema.sql. The main table is `climbing_features`, with columns `type` (area/crag/route/route_top/gym/ferrata), `lon,lat`, `osmType,osmId`, `name/nameRaw`, `routeCount` (recursive), `routesWithPhoto`, `gradeTxt/gradeId` (routes), `histogramCode` (packed grade histogram for crags), `parentId`, `climbingTypes`, `materials`, `lengthMin/Max`, `line` (geometry JSON), `tags` (all OSM tags, JSON), `members`, `countryCode`. Today's dump has area 1,644, crag 33,161, route 60,964, ferrata 7,105 (segments), gym 8,797, across 138 country codes. https://openclimbing.org/export |
| GeoJSON tile API (undocumented) | `GET https://openclimbing.org/api/climbing-tiles/tile?z={0,6,9,12}&x=&y=` returns a FeatureCollection with `type, name, parentId, routeCount, routesWithPhoto, hasImages, histogramCode`, plus `gradeTxt` on routes. CORS is `*` and it is Cloudflare-cached. Only zooms 0, 6, 9 and 12 exist. Ferrata features in tiles carry **no grade**. `GET /api/climbing-tiles/get?id=r4808517` returns the full feature with all tags, members, bbox and countryCode (Ostrov: 446 KB). Also `/api/climbing-tiles/crags.csv?country=cz,sk`. The README says they serve about 1,000 tile requests a day. These endpoints are internal and come with no stability promise, so ask before depending on them. https://github.com/jvaclavik/openclimbing/blob/master/src/server/climbing-tiles/README.md |
| Overpass (raw OSM) | Their own fallback query, which pulls everything worldwide (about 25 MB): `nwr[~"^climbing"~"."]; nwr["sport"="climbing"]; nwr["sport"="via_ferrata"]; nwr["highway"="via_ferrata"]; nwr["route"="via_ferrata"]; nwr["via_ferrata_scale"];` (refreshClimbingTiles.ts) |

### Overpass QL examples (Maper-sized bboxes)

Crags, areas and boulders, including Czech/Saxon sandstone towers, which are often mapped as `natural=peak` + `sport=climbing` with no `climbing=*`:
```
[out:json][timeout:60][bbox:50.765,13.99,50.81,14.10];   // Tisá + Ostrov
(
  nwr["climbing"~"^(area|crag|boulder)$"];
  node["natural"="peak"]["sport"="climbing"];
);
out tags center;          // relations (type=site) and ways get a center point
```
Via ferratas:
```
[out:json][timeout:90][bbox:47.40,13.50,47.56,13.80];    // Dachstein
(
  relation["route"="via_ferrata"];
  way["highway"="via_ferrata"];
  way["via_ferrata_scale"];          // some are highway=path + via_ferrata_scale
  nwr["sport"="via_ferrata"];
);
out tags geom;            // geom gives endpoints for a start pin; use "out tags center;" for pins only
```

**Which tags hold what:**
- **Name:** `name`, `name:cs`, `name:de`, `alt_name`.
- **Kind:** `climbing=area|crag|boulder|route|route_bottom` and `sport=climbing`. Areas and crags are often `type=site` relations whose members are the routes.
- **Grades:** `climbing:grade:<system>`, optionally with `:min`, `:max` or `:mean`. Systems seen: `uiaa`, `french`, `saxon`, `font`, `hueco`, `fb`, `yds_class`, `norwegian`, `polish`, `british_adjectival`, `aid`. Czech routes in the dump: UIAA 14,790, Saxon 4,414, French 352, Font 68.
- **Route count:** the `climbing:routes` tag exists on only 1,718 features. Otherwise count member routes, which openclimbing precomputes as `routeCount`.
- **Rock and style:** `climbing:rock`, `climbing:trad|sport|boulder=yes|<n>`, `climbing:length`.
- **Wikidata:** `wikidata`, which is rare: 281 crags/areas worldwide, and about 20–40 ferratas each in AT, IT, FR and DE.
- **Links:** `website`. Czech sandstone tags often point to db-sandsteinklettern.gipfelbuch.de.
- **Photos and topos:** `wikimedia_commons`, `wikimedia_commons:path`.
- **Ferratas:** `via_ferrata_scale`, `sac_scale`, `oneway`, `ele`, `rungs`, `safety_rope`, `website`.

`via_ferrata_scale` maps 0 = very easy, 1 = A/K1, 2 = B/K2, 3 = C/K3, 4 = D/K4, 5 = E/K5, 6 = F/K6. A `+` or `-` means the upper or lower end of the grade. Per the wiki it belongs on ways (relations are disputed) and never on nodes. https://wiki.openstreetmap.org/wiki/Key:via_ferrata_scale

### Live query results (today)
- **Tisá + Ostrov bbox** (`50.765,13.99,50.81,14.10`, broad query `nwr[climbing]` + `nwr[sport=climbing]`): 921 elements, 325 KB, OSM base 16:10Z.
  - 10 area relations (Císař, Kachna, Strážní stěna, …), 95 crag relations, 7 crag nodes, 401 `route_bottom` nodes, and 408 sandstone towers tagged `natural=peak`+`sport=climbing`+`ref`+`climbing:grade:saxon:min`.
  - Sample: `relation 19526645 {climbing=crag, name=Krteček, name:de=Kleiner Maulwurf, ref=240, climbing:grade:saxon:min=I, type=site, website=db-sandsteinklettern…, wikimedia_commons=File:Ostrov - Krteček 1.jpg}`.
  - The openclimbing dump has the same bbox as areas Ostrov (453 routes), U stěn (239), Rájec (213), Tiské stěny (202), Anglický parčík (159) and others.
  - The route counts are clearly "routes mapped in OSM", not the full guidebook. *(Unverified against the ČHS horosvaz.cz totals, but Ostrov has far more than 453 lines.)*
- **Petrohrad:** my bbox `50.10,13.38,50.16,13.48` around the village returned 0 crags. The dump shows **Kapucínské skály** (relation 14301282, 277 routes, 50.1228 N 13.3652 E, about 5 km west) with sectors Kapucín, Soví věž, Horní/Dolní masiv, Poslední skála and others. *(I assume this is the "Petrohrad" area you mean. Unverified.)*
- **Dolomites bbox** (`46.35,11.60,46.65,12.25`): 141 ferrata elements (132 ways, 6 relations, 3 nodes), 61 distinct names, 46 unnamed segments, 114 with `via_ferrata_scale`. Brigata Tridentina (3/C), Tomaselli (4+), Punta Anna (3+), Ivano Dibona (2), Marmolada west ridge (3), Lipella (2 to 3+) and Pisciadù are all present.
- **Dachstein bbox** (`47.40,13.50,47.56,13.80`): 150 elements (134 ways, 16 relations), 70 distinct names, 145 with `via_ferrata_scale`, 91 with `oneway` (direction of travel).
  - Sample: `way 37913056 {highway=via_ferrata, name=Johann-Klettersteig, via_ferrata_scale=5, sac_scale=difficult_alpine_hiking}`.
- **Děčín, Pastýřská stěna:** 22 elements (21 ways plus relation 10601614), all named, all graded.

---

## 2. alpskyvudce.cz (Alpský Vůdce)

### What it is
- It bills itself as the largest Czech via ferrata portal ("Největší český portál o via ferratách") and also covers ski touring. It claims **2,567 via ferratas in 34 countries** (AT 646, IT 477, ES 340, FR 211, CZ 112; ranges such as Dolomity 150, Dachstein 74, Labské pískovce 20) and 889 ski tours. It has iOS and Android apps and a paid **PRO tier (499 Kč/year)**. https://alpskyvudce.cz/ferratas
- Operator: **HARMANEC s.r.o.**, Příčná 1892/4, Praha 1, IČ 21328218. The same company runs alpinverse.com and the AlpinVerse app. https://alpskyvudce.cz/content/podminky-pouzivani
- Content is user-contributed plus team-curated ("Přidal(a) Alpský Vůdce … Team"). Reviews and conditions are current, with ascents logged in 2024 and later.

### Structure (from 4 pages read: home, `/ferratas`, `/ferratas/czechia/elbe-sandstone`, `/ferratas/austria/dachstein`, one detail page)
- **URL patterns:**
  - `/ferratas/{country}`
  - `/ferratas/{country}/{range}`, e.g. `/ferratas/italy/dolomiti`
  - `/ferrata/{Name_With_Underscores}`. These slugs are free text with typos (`16_-_Adrenalin_Challange`, `14_-_Rocke_Empire`), so they **cannot be derived reliably from an OSM name**.
  - `/ferratas/map?bbox=…`
  - Image paths reveal numeric IDs (`/images/ferrata/357/…`).
- **List fields:** name, grade (A–F, with values like "C/D"), elevation, rating, ferrata time, approach.
- **Detail fields** (example: `/ferrata/Via_ferrata_Děčín_-_Pastýřská_stěna`):
  - grade, approach, ferrata time and descent
  - length (150 m) and ascent (100 m)
  - rating with count (4.5 from 2,844 reviews), user condition reports (state, exposure, season)
  - long description, tags, about 1,287 photos
  - **parking and start coordinates** ("50.7809, 14.2063" / "50.7794, 14.2052") with Google Maps links
  - Webcams, detailed weather and itineraries are PRO-only.
- **No GPX/KML, no export, no public API.** The difficulty scale shown is A–F. K1–K6 is not mentioned.

### Licence and terms
- Terms of use: "Použití jakýchkoli textových nebo multimediálních materiálů (texty, obrázky, grafika, zdrojový kód nebo jakýkoli jiný obsah) ze Služby vyžaduje písemný souhlas Provozovatele." In English: **any use of any content from the Service requires the operator's written consent.** https://alpskyvudce.cz/content/podminky-pouzivani
  - Users grant the operator a non-exclusive licence to their photos.
  - The terms have no open-data licence and no clause permitting reuse.
- robots.txt (https://alpskyvudce.cz/robots.txt) disallows SEO scrapers and **AI crawlers (GPTBot, ClaudeBot, anthropic-ai, CCBot, …)**. Search engines and user-triggered fetches are allowed. robots.txt grants no reuse rights either way.
- Single facts such as a grade or a coordinate are not copyrightable. But a systematic copy of the collection would also run into the EU/Czech **sui generis database right** (Czech copyright act, database maker's right). I'm not a lawyer; the terms alone settle it for Maper.
- **Conclusion: scraping or bulk-reusing its ferrata data is not allowed without written permission.** The honest options:
  1. Use OSM `highway=via_ferrata` for the same ferratas (good coverage, see §3).
  2. Link out per ferrata. Since slugs can't be derived, the link could be a search such as `https://www.google.com/search?q=site:alpskyvudce.cz+<name>`, or the user pastes the AV URL into a place's notes or a link field.
  3. Email the operator via https://alpskyvudce.cz/contact for permission or partner access, e.g. to deep-link by ID or show grade, length and ascent.

---

## 3. Data quality: OSM vs alpskyvudce

| Check | Result |
|---|---|
| **Country-level ferrata counts** | AV: AT 646, IT 477, FR 211, ES 340, CZ 112. OSM distinct ferrata names in the openclimbing dump: AT 621, IT 408, FR 675, ES 162, CZ 98. Overall 2,314 (openclimbing grouping) vs AV's 2,567. Distinct names only approximate the true count, because named segments inflate it and unnamed ways deflate it. Coverage is comparable in AT, CZ and IT, better in FR and weaker in ES. |
| **Dachstein, 20 ferratas on AV page 1** | **18/20 found** in OSM. Missing by name: "Super-Ferrata Dachstein" and "Grimming-Nordanstieg". Grades, AV → OSM:<br>- Within half a grade: Laserer C→3, Anna D→4, Johann D/E→5, Seewand D/E→4, Rosina D→4, Hias D→3/4, Peter C/D→3, King Swing D→2–4 (segments), David B→2, Emil B/C→2/2+, Flora A→1+, Nordwand E→5, Amon C/D→3+, Gosauschmied F→6.<br>- Donnerkogel is in OSM with no grade. |
| **Děčín, 16 routes** | **All 16** in OSM, with relation 10601614. Grades match or differ by one level, e.g. Cesta do nebíčka AV C vs OSM 4 (D), Memento HTW D vs 3 (C), Pastýř D vs 5 (E). AV itself notes the builder grades about one level lower than usual. |
| **What OSM lacks** | Length and ascent, ferrata, approach and descent times, parking, ratings, condition and exposure reports, descriptions and photos (photos only sometimes, via Commons). Ferrata start points are not explicit. |
| **Czech crags** | Tisá and Ostrov are dense: areas, crags and towers with Saxon grades and Commons photos. Petrohrad is present as Kapucínské skály with sectors (277 routes). Route coverage is partial compared with horosvaz.cz *(unverified totals)*. Boulders are sparse: 1,539 `climbing=boulder` worldwide. |

**Verdict:** OSM stands in well for "which ferratas are where and how hard" in the Alps and Czechia. It does not replace a guidebook, so link out for details.

---

## 4. Licence: what ODbL means for Maper

- **Attribution** (OSMF guideline, https://osmfoundation.org/wiki/Licence/Attribution_Guidelines):
  - Credit "© OpenStreetMap contributors" (or "Overlay data from OpenStreetMap"), **linked to https://www.openstreetmap.org/copyright**.
  - It must be visible **without interaction on load**, in a map corner. It may collapse after the user pans or zooms, or after 5 s, but must stay findable, e.g. behind an (i).
  - It may share space with the Mapbox credit.
  - Maper currently uses `new mapboxgl.AttributionControl({ compact: true })` (src/components/MapView.tsx:172). Set `attribution` on the overlay's GeoJSON source so the OSM/OpenClimbing credit appears there while the layer is on. Check that compact mode starts expanded on load *(unverified for Mapbox GL v3)*.
  - Also add a footer line in the popup ("Data © OpenStreetMap contributors (ODbL) · View on OpenClimbing").
- **Photos:** each Commons image has its own licence, usually CC BY-SA, so show the author and licence if you ever display topo photos.
- **Share-alike:** only applies when a **Derivative Database is "Publicly Used"**. Showing pins is a Produced Work and needs attribution only.
  - An `external_spots` table extracted from OSM is a derivative database. If it is served publicly, offer it under ODbL. That is trivial: it is just OSM data, so point to the openclimbing export, or offer the import script plus a dump.
  - Keeping the table **signed-in-only**, like the rest of Maper, makes "public use" arguable, but still show attribution.
- **Copying a POI into a user's place:** the copied name and coordinates remain OSM-derived.
  - Under the OSMF Collective Database guideline (https://osmfoundation.org/wiki/Licence/Community_Guidelines/Collective_Database_Guideline_Guideline), adding your own attributes, such as notes, colour or lists, does not pull your other data into share-alike.
  - **Merging or deduplicating** your own POIs against OSM POIs is the case the guideline does not cover.
  - In practice: keep `source_id = 'osm:<type>/<id>'` on copied places, show "From OpenStreetMap" on them, and don't auto-merge OSM spots into users' hand-made places.

---

## 5. Integration options for Maper

| | (a) Live Overpass overlay | (b) Periodic import → `external_spots` | (c) Per-user bulk import into `places` |
|---|---|---|---|
| Runtime dependency | Overpass on every pan. The main instance policy says sites that only consume data are "strongly discouraged" and not meant for direct user interaction (https://wiki.openstreetmap.org/wiki/Overpass_API). Guidance is about 10k requests/day and 1 GB/day per user (https://dev.overpass-api.de/overpass-doc/en/preface/commons.html). **Today: repeated 502/504 "at capacity"**, private.coffee broken, maps.mail.ru intermittent. CORS is `*`, so it works technically. | None. Supabase already serves the app. | None |
| Data richness | Raw tags only: no route counts, no grade ranges unless you also fetch routes. | openclimbing dump gives precomputed `routeCount`, parent tree, country, geometry and all tags. | Same as (b) |
| Freshness | Live | Whatever the refresh cadence is (weekly or manual is fine) | Frozen at import time |
| Fit with Maper | Debouncing, caching and fallbacks across mirrors add a lot of code. | Fits: new table, RLS select for `authenticated`, one overlay layer. | Pollutes users' maps with thousands of pins and duplicates sharing logic. Licence-wise it mixes OSM into user data. |
| Effort | 2–3 d, plus ongoing flakiness | **2–3 d** | 1–2 d, but poor UX |

A variant of (a) is using **openclimbing's GeoJSON tile API** directly (CORS `*`, CDN-cached, minutely data). It is the cheapest prototype, but the API is internal to a volunteer project, only offers zooms 0, 6, 9 and 12, and carries no ferrata grades in tiles. Ask jvaclavik before shipping it.

### Recommendation: (b), plus a per-pin "Save to my places" (a single-spot version of c)

**Pipeline:** `scripts/import-climbing.ts`, run manually or monthly.
1. `GET /api/climbing-tiles/export`, then download `/download/<fileName>`.
2. Open it with `bun:sqlite`.
3. Transform the rows.
4. Upsert into Supabase with `SUPABASE_SECRET_KEY` in batches of about 1,000, then delete rows not seen in this run.

Fallback source: one Overpass query per region (e.g. CZ + Alps) via lz4.overpass-api.de or maps.mail.ru.

**Table (sketch):**
```sql
create table public.external_spots (
  id            text primary key,          -- 'osm:relation/4808517'
  kind          text not null check (kind in ('area','crag','boulder','ferrata')),
  name          text,
  name_alt      text,                      -- name:cs / name:de
  lng           double precision not null, -- pin; ferrata = start point
  lat           double precision not null,
  country       text,                      -- ISO, from dump
  parent_id     text,                      -- area this crag belongs to
  route_count   int,
  grade_system  text,                      -- 'uiaa'|'saxon'|'french'|'font'|'hueco'|...
  grade_min     text, grade_max text,      -- native strings, not converted
  ferrata_scale text,                      -- raw OSM '3+'
  rock          text, length_m real,
  line          jsonb,                     -- simplified ferrata geometry (optional)
  website       text, wikidata text, commons_image text,
  tags          jsonb,                     -- full OSM tags for later use
  osm_timestamp timestamptz,
  imported_at   timestamptz not null default now()
);
create index external_spots_lng_lat on public.external_spots (lng, lat);
alter table public.external_spots enable row level security;
create policy "read for signed-in" on public.external_spots for select to authenticated using (true);
-- no insert/update/delete policies: only the import script (secret key) writes
```
**Size:** about 35k crags and areas plus about 2.5–3k aggregated ferratas, which is small for Postgres.

**Viewport query:**
- At zoom 9 and above: `lng/lat between bounds`, `limit 3000`.
- Below zoom 9: only `kind in ('area','ferrata') and (route_count >= 20 or kind = 'ferrata')`, or let Mapbox cluster.
- Debounce `moveend` by about 300 ms and cache by tile key.

**Display:**
- Distinct icons: area ⛰, crag ▲, boulder ●, ferrata ladder/cable.
- **Ferrata colour by grade:**
  - mapping: 1 → A, 2 → B, 3 → C, 4 → D, 5 → E, 6 → F, 0 → "easy"
  - modifiers: `3+` shows as "C+", or "C/D" if you prefer AV style
  - colours: green A/B, blue C, red D, black E/F
  - Label it "A–F (Hüsler) ≈ K1–K6".
- **Crag grades in their native scale with its label.** Don't convert, because conversions are lossy, especially Saxon:
  - "Saxon I–VIIc" (Czech sandstone)
  - "UIAA 4–8"
  - "French 6a–7b"
  - "Font 6A–7B" or "V3–V8" for boulders
  - For a min/max range, take `climbing:grade:<sys>:min/max` on the crag, or compute it from child routes' `climbing:grade:<sys>` in the import. The dump's `gradeId` indexes openclimbing's GPL `GRADE_TABLE`.
  - Show "42 routes (mapped)".
- **Popup:**
  - name, kind, grade, route count, rock
  - links: "Open in OpenClimbing" (`https://openclimbing.org/<type>/<id>`) and "Search on Alpský Vůdce" for ferratas
  - footer "© OpenStreetMap contributors (ODbL)"
  - **Save to my places** button: inserts into `places` with name, lng/lat, a climbing or ferrata category, and notes prefilled with grade, routes, link and the credit. Set `source_id = 'osm:relation/…'`. The column already exists; its comment says it is for showcase copies, so reuse it with the `osm:` prefix, and use `source_id` to show a "Saved" state.

**Attribution:** add `attribution: '<a href="https://www.openstreetmap.org/copyright">© OpenStreetMap contributors</a> · <a href="https://openclimbing.org">OpenClimbing</a>'` to the GeoJSON source, and add the popup footer.

**Effort:**
- migration and RLS: about 1 h
- import script, including ferrata aggregation and grade ranges: 0.5–1 d
- overlay layer, popup and save action: about 1 d
- testing at desktop and phone widths, plus attribution: about 0.5 d

Total: **about 2–3 days**.

### Gotchas
- **Overpass:**
  - Use `out center` for relations and ways, and `out geom` for ferrata endpoints. Set `[timeout:]` and keep bboxes small.
  - 429 means a busy slot and 504 means the server is out of resources, so retry with backoff.
  - Send a real User-Agent: a default curl UA got HTTP 406 from overpass-api.de today.
  - Never use it per-pan in production.
- **Ferrata mapping:**
  - One ferrata is usually **several `highway=via_ferrata` ways** (sections, descents, variants), sometimes grouped in a `route=via_ferrata` relation (579 worldwide). Some are tagged `highway=path` + `via_ferrata_scale`, and some nodes are `sport=via_ferrata` + `via_ferrata=start`.
  - Aggregate by relation when one exists. Otherwise group same-named ways within about 1–2 km, and take the max scale as the headline grade.
  - **Start point:** if the way has `oneway=yes` (91 of 134 Dachstein ways), use its first node. Otherwise use the lower endpoint, from `ele` tags or Mapbox `map.queryTerrainElevation` on the endpoints, with the midpoint as fallback.
  - Skip names like "… – Abstieg" (descent) as separate pins.
- **Czech sandstone towers** are often `natural=peak` + `sport=climbing` with no `climbing=crag`. Include them, or you lose most of Tisá and Ostrov.
- **Duplicates and nesting:** an area relation, its crag relations and their route nodes all exist. Only import area, crag and boulder (not routes), and use `parent_id` to declutter at low zoom.
- **Names:** the dump stores `nameRaw` (no diacritics) and `name` only when different, so use `coalesce(name, nameRaw)`.
- **Signed-out showcase:** keep the overlay signed-in-only, or accept that the table is "publicly used" (then offer the ODbL data, which is easy).
- **openclimbing:** be a polite consumer. Fetch the export at most weekly, never POST `/export`, and consider telling the maintainer.

---

## Sources
- https://openclimbing.org/about · https://openclimbing.org/export · https://openclimbing.org/api/climbing-tiles/stats · https://openclimbing.org/api/climbing-tiles/export
- https://github.com/jvaclavik/openclimbing (README, `src/server/db/schema.sql`, `src/server/climbing-tiles/README.md`, `refreshClimbingTiles.ts`, `addCorsAndCache.ts`)
- https://github.com/zbycz/osmapp
- https://wiki.openstreetmap.org/wiki/Key:via_ferrata_scale · https://wiki.openstreetmap.org/wiki/Overpass_API · https://dev.overpass-api.de/overpass-doc/en/preface/commons.html
- https://osmfoundation.org/wiki/Licence/Attribution_Guidelines · https://osmfoundation.org/wiki/Licence/Community_Guidelines/Collective_Database_Guideline_Guideline · https://www.openstreetmap.org/copyright
- https://alpskyvudce.cz/ · https://alpskyvudce.cz/ferratas · https://alpskyvudce.cz/ferratas/czechia/elbe-sandstone · https://alpskyvudce.cz/ferratas/austria/dachstein · https://alpskyvudce.cz/ferrata/Via_ferrata_D%C4%9B%C4%8D%C3%ADn_-_Past%C3%BD%C5%99sk%C3%A1_st%C4%9Bna · https://alpskyvudce.cz/content/podminky-pouzivani · https://alpskyvudce.cz/robots.txt
- Live Overpass runs via maps.mail.ru and lz4.overpass-api.de (OSM base 2026-12-22T16:10Z). openclimbing dump `openclimbing_2026-12-22_133755.sqlite`.
