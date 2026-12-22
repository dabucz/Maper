import type { Map as MapboxMap } from 'mapbox-gl'
import { TOKEN } from './places'

/**
 * Inspect mode: what is at a clicked point, and what Wikipedia knows about it (UI in InspectTool.tsx).
 *
 * Sources, in the order they are asked:
 * 1. Mapbox Standard featuresets (`poi`, `landmark-icons`, `place-labels`), queried at click time: the label the user
 *    actually clicked. Only on the Standard styles; the Google raster type has none.
 * 2. Mapbox Tilequery on Streets v8: peaks with elevations, roads, water, land use, place labels. Works on every map type.
 * 3. Mapbox reverse geocoding v6: the "Town, Region, Country" line, plus Wikidata ids for the town, region and country.
 * 4. Nominatim (OpenStreetMap): the OSM object's `wikidata` / `wikipedia` tags, road refs, lakes and rivers
 *    (`layer=natural`). At most one request per second, cached, and only one or two per click.
 * 5. Wikidata (sitelinks, population; `wbsearchentities` for motorways by ref) and Wikipedia (REST summary, and
 *    `geosearch` as a fallback that matches nearby articles by name).
 */

export type LngLat = [number, number]

/** True while inspect mode is on: InspectTool marks the map container; MapView then skips its own click handling. */
export const isInspecting = (map: MapboxMap) => map.getContainer().classList.contains('is-inspecting')

/** A label on the rendered Standard basemap under the pointer, captured at click time. */
export type RenderedHit = { set: string; name: string; nameEn: string | null; cls: string | null; maki: string | null; group: string | null; at: LngLat }

/** Everything about the click that has to be read from the map at click time. */
export type Target = {
  id: number
  at: LngLat
  zoom: number
  center: LngLat
  hit: RenderedHit | null
  /** Terrain elevation at the point (null when terrain is off or not loaded there). */
  terrain: number | null
  touch: boolean
  /** False on the Google raster type, which has no featuresets to say what was clicked. */
  basemap: boolean
}

export type Subject = {
  kind: string
  icon: string
  /** Display name (English when known) and the other-language name if it differs. */
  name: string | null
  alt: string | null
  /** The name as it appears in OSM / on the map, used for lookups. */
  raw: string | null
  /** Road numbers, national first ("D1", "E55"). */
  refs: string[]
  at: LngLat
  summit: number | null
  population: number | null
  wikidata: string | null
  wikipedia: string | null
  osm: string | null
  cc: string | null
  /** How to look it up further. */
  lookup: 'search' | 'place' | 'road' | 'water' | 'area' | 'region' | 'none'
  cls: string | null
}

export type WikiLink = { lang: string; title: string; url: string; label: string }
export type Wiki = {
  qid: string | null
  article: WikiLink | null
  /** One more language when the main article is English: Czech if it exists (the owner reads Czech), else the local one. */
  other: WikiLink | null
  extract: string | null
  description: string | null
  thumb: string | null
  /** Set when the article is about a nearby place rather than the clicked thing itself. */
  about: string | null
}

export type Info = {
  at: LngLat
  /** Elevation at the point, and whether it came from the DEM tile rather than the live terrain. */
  elevation: number | null | undefined
  subject: Subject | null
  identifying: boolean
  region: string | null | undefined
  wiki: Wiki | null | undefined
  centerKm: number
}

/* ───────────── small helpers ───────────── */

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))
const rad = Math.PI / 180
export const metersPerPixel = (lat: number, zoom: number) => (78271.517 * Math.cos(lat * rad)) / 2 ** zoom

function km(a: LngLat, b: LngLat) {
  const h = Math.sin(((b[1] - a[1]) * rad) / 2) ** 2 + Math.cos(a[1] * rad) * Math.cos(b[1] * rad) * Math.sin(((b[0] - a[0]) * rad) / 2) ** 2
  return 2 * 6371 * Math.asin(Math.sqrt(h))
}

/** Lower-case, no accents, no parentheses or punctuation: for matching names across sources. */
export const norm = (s: string) =>
  s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\(.*?\)/g, ' ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
/** "Śnieżka / Sněžka" is two names. */
const variants = (...names: (string | null | undefined)[]) =>
  new Set(names.flatMap((n) => (n ? n.split(/\s+\/\s+|\s*;\s*/) : [])).map(norm).filter(Boolean))
const sameName = (a: string | null | undefined, b: string | null | undefined) => {
  if (!a || !b) return false
  const va = variants(a)
  return [...variants(b)].some((v) => va.has(v))
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)
const words = (s: string) => cap(s.replace(/[_:-]+/g, ' ').trim())

const regionNames = new Intl.DisplayNames(['en'], { type: 'region' })
const languageNames = new Intl.DisplayNames(['en'], { type: 'language' })
const countryName = (cc: string | null) => {
  try {
    return cc ? (regionNames.of(cc.toUpperCase()) ?? null) : null
  } catch {
    return null
  }
}

// One promise per URL for the session: repeat clicks and re-renders cost nothing.
const cache = new Map<string, Promise<unknown>>()
function getJson<T = any>(url: string, signal: AbortSignal): Promise<T | null> {
  let p = cache.get(url) as Promise<T | null> | undefined
  if (!p) {
    p = fetch(url, { signal }).then((r) => (r.ok ? (r.json() as Promise<T>) : null))
    cache.set(url, p)
    // Don't keep failures (including aborts) around.
    p.catch(() => cache.delete(url))
  }
  return p
}

const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason)
    const t = window.setTimeout(resolve, ms)
    signal.addEventListener('abort', () => (window.clearTimeout(t), reject(signal.reason)), { once: true })
  })

/* ───────────── Nominatim: one request per second, cached ───────────── */

let nominatimSlot = 0
function nominatim(path: 'reverse' | 'search', params: Record<string, string>, signal: AbortSignal): Promise<any> {
  const qs = new URLSearchParams({ format: 'jsonv2', extratags: '1', namedetails: '1', 'accept-language': 'en', ...params })
  const url = `https://nominatim.openstreetmap.org/${path}?${qs}`
  const hit = cache.get(url)
  if (hit) return hit
  const now = Date.now()
  const start = Math.max(now, nominatimSlot)
  nominatimSlot = start + 1100
  const p = sleep(start - now, signal)
    .then(() => fetch(url, { signal }))
    .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`Nominatim ${r.status}`))))
  cache.set(url, p)
  p.catch(() => cache.delete(url))
  return p
}

/* ───────────── Mapbox ───────────── */

type TQ = { layer: string; distance: number; geometry: string; at: LngLat; p: Record<string, any> }

async function tilequery(tileset: string, at: LngLat, radius: number, layers: string, signal: AbortSignal): Promise<TQ[]> {
  const url = `https://api.mapbox.com/v4/${tileset}/tilequery/${at[0].toFixed(6)},${at[1].toFixed(6)}.json?radius=${Math.round(radius)}&limit=50&dedupe=true&layers=${layers}&access_token=${TOKEN}`
  const d = await getJson<{ features?: any[] }>(url, signal)
  return (d?.features ?? []).map((f) => {
    const { tilequery: q, ...p } = f.properties
    return { layer: q.layer, distance: q.distance, geometry: q.geometry, at: f.geometry.coordinates as LngLat, p }
  })
}

type GeoContext = { name: string; wikidata_id?: string; country_code?: string }
type Geo = { line: string | null; cc: string | null; country: string | null; context: Record<string, GeoContext> }

/** Same request as `regionFor` in places.ts, keeping the context (with its Wikidata ids). */
async function reverseGeocode(at: LngLat, signal: AbortSignal): Promise<Geo> {
  const url = `https://api.mapbox.com/search/geocode/v6/reverse?longitude=${at[0].toFixed(5)}&latitude=${at[1].toFixed(5)}&types=place,locality,district,region,country&language=en&limit=1&access_token=${TOKEN}`
  const d = await getJson<{ features?: any[] }>(url, signal)
  const p = d?.features?.[0]?.properties
  if (!p) return { line: null, cc: null, country: null, context: {} }
  const context: Record<string, GeoContext> = { ...(p.context ?? {}) }
  // The feature itself (e.g. the locality) isn't in its own context.
  if (p.feature_type && !context[p.feature_type]) context[p.feature_type] = { name: p.name }
  return {
    line: p.full_address ?? p.name ?? null,
    cc: context.country?.country_code ?? null,
    country: context.country?.name ?? null,
    context,
  }
}

/** Elevation from the Mapbox Terrain-RGB tile at z14 (used when 3D terrain is off). */
async function demElevation(at: LngLat, signal: AbortSignal): Promise<number | null> {
  const z = 14
  const n = 2 ** z
  const xf = ((at[0] + 180) / 360) * n
  const yf = ((1 - Math.log(Math.tan(at[1] * rad) + 1 / Math.cos(at[1] * rad)) / Math.PI) / 2) * n
  const [x, y] = [Math.floor(xf), Math.floor(yf)]
  const r = await fetch(`https://api.mapbox.com/v4/mapbox.terrain-rgb/${z}/${x}/${y}.pngraw?access_token=${TOKEN}`, { signal })
  if (!r.ok) return null
  const bmp = await createImageBitmap(await r.blob())
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 1
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!
  const px = Math.min(bmp.width - 1, Math.floor((xf - x) * bmp.width))
  const py = Math.min(bmp.height - 1, Math.floor((yf - y) * bmp.height))
  ctx.drawImage(bmp, px, py, 1, 1, 0, 0, 1, 1)
  const [R, G, B] = ctx.getImageData(0, 0, 1, 1).data
  return Math.round(-10000 + (R * 65536 + G * 256 + B) * 0.1)
}

/* ───────────── What was clicked ───────────── */

const HIT_SETS = ['poi', 'landmark-icons', 'place-labels']

/** The basemap label under the pointer, nearest first; poi and landmark icons win over place names. */
export function renderedHit(map: MapboxMap, x: number, y: number, r: number): RenderedHit | null {
  let have: Set<string>
  try {
    have = new Set(map.getFeaturesetDescriptors('basemap').map((d) => d.featuresetId))
  } catch {
    return null
  }
  for (const set of HIT_SETS) {
    if (!have.has(set)) continue
    let feats: { properties?: Record<string, any> | null; geometry?: unknown }[]
    try {
      feats = map.queryRenderedFeatures(
        [
          [x - r, y - r],
          [x + r, y + r],
        ],
        { target: { featuresetId: set, importId: 'basemap' } },
      ) as typeof feats
    } catch {
      continue
    }
    let best: RenderedHit | null = null
    let bestD = Infinity
    for (const f of feats) {
      const p = f.properties ?? {}
      const g = f.geometry as { type?: string; coordinates?: LngLat } | undefined
      const name = (p.name as string) || (p.name_en as string)
      if (!name || g?.type !== 'Point' || !g.coordinates) continue
      const s = map.project(g.coordinates)
      const d = Math.hypot(s.x - x, s.y - y)
      if (d < bestD) {
        bestD = d
        best = { set, name, nameEn: p.name_en ?? null, cls: p.class ?? p.type ?? null, maki: p.maki ?? null, group: p.group ?? null, at: g.coordinates }
      }
    }
    if (best) return best
  }
  return null
}

/* ───────────── Kinds and icons ───────────── */

const ROADS: Record<string, [string, number]> = {
  // class: label, rank penalty (0 = major road wins over a closer minor one)
  motorway: ['Motorway', 0],
  motorway_link: ['Motorway slip road', 0.1],
  trunk: ['Trunk road', 0],
  trunk_link: ['Slip road', 0.1],
  primary: ['Primary road', 0.1],
  primary_link: ['Slip road', 0.15],
  secondary: ['Secondary road', 0.15],
  secondary_link: ['Slip road', 0.2],
  tertiary: ['Tertiary road', 0.2],
  tertiary_link: ['Slip road', 0.25],
  street: ['Street', 0.3],
  street_limited: ['Street', 0.3],
  pedestrian: ['Pedestrian street', 0.35],
  service: ['Service road', 0.5],
  track: ['Track', 0.55],
  path: ['Path', 0.55],
  major_rail: ['Railway', 0.2],
  minor_rail: ['Railway', 0.3],
  service_rail: ['Railway siding', 0.5],
  aerialway: ['Cable car', 0.3],
  ferry: ['Ferry route', 0.3],
  construction: ['Road under construction', 0.4],
}

function roadKind(cls: string, type?: string): [string, string] {
  if (cls === 'path') {
    const t: Record<string, string> = { cycleway: 'Cycleway', footway: 'Footpath', steps: 'Steps', sidewalk: 'Sidewalk', bridleway: 'Bridleway' }
    return [t[type ?? ''] ?? 'Path', type === 'cycleway' ? 'directions_bike' : 'hiking']
  }
  if (/rail/.test(cls)) return [ROADS[cls]?.[0] ?? 'Railway', 'train']
  if (cls === 'aerialway') return ['Cable car', 'gondola_lift']
  if (cls === 'ferry') return ['Ferry route', 'directions_boat']
  if (cls === 'track') return ['Track', 'agriculture']
  if (cls === 'pedestrian') return ['Pedestrian street', 'directions_walk']
  return [ROADS[cls]?.[0] ?? words(cls), 'road']
}

/** Natural features by Mapbox maki / class or OSM type. */
const NATURAL: Record<string, [string, string]> = {
  mountain: ['Peak', 'filter_hdr'],
  peak: ['Peak', 'filter_hdr'],
  volcano: ['Volcano', 'volcano'],
  hill: ['Hill', 'landscape'],
  ridge: ['Ridge', 'landscape'],
  arete: ['Arête', 'landscape'],
  saddle: ['Mountain pass', 'landscape'],
  mountain_pass: ['Mountain pass', 'landscape'],
  mountain_range: ['Mountain range', 'landscape'],
  valley: ['Valley', 'landscape'],
  gorge: ['Gorge', 'landscape'],
  cliff: ['Cliff', 'landscape'],
  rock: ['Rock', 'landscape'],
  stone: ['Rock', 'landscape'],
  cave_entrance: ['Cave', 'landscape'],
  plateau: ['Plateau', 'landscape'],
  glacier: ['Glacier', 'ac_unit'],
  island: ['Island', 'landscape'],
  islet: ['Island', 'landscape'],
  peninsula: ['Peninsula', 'landscape'],
  cape: ['Cape', 'landscape'],
  beach: ['Beach', 'beach_access'],
  wood: ['Forest', 'forest'],
  forest: ['Forest', 'forest'],
  heath: ['Heath', 'grass'],
  scrub: ['Scrub', 'grass'],
  grassland: ['Grassland', 'grass'],
  wetland: ['Wetland', 'water'],
  lake: ['Lake', 'water'],
  reservoir: ['Reservoir', 'water'],
  pond: ['Pond', 'water'],
  water: ['Water', 'water'],
  river: ['River', 'waves'],
  stream: ['Stream', 'waves'],
  canal: ['Canal', 'waves'],
  waterfall: ['Waterfall', 'waves'],
  bay: ['Bay', 'sailing'],
  strait: ['Strait', 'sailing'],
  sea: ['Sea', 'sailing'],
  ocean: ['Ocean', 'sailing'],
  spring: ['Spring', 'water_drop'],
  landform: ['Landform', 'landscape'],
}

const PLACES: Record<string, [string, string]> = {
  city: ['City', 'location_city'],
  town: ['Town', 'location_city'],
  village: ['Village', 'cottage'],
  hamlet: ['Hamlet', 'cottage'],
  isolated_dwelling: ['Hamlet', 'cottage'],
  suburb: ['District', 'apartment'],
  quarter: ['Quarter', 'apartment'],
  neighbourhood: ['Neighbourhood', 'apartment'],
  settlement_subdivision: ['District', 'apartment'],
  settlement: ['Town', 'location_city'],
  locality: ['Locality', 'location_on'],
  island: ['Island', 'landscape'],
  islet: ['Island', 'landscape'],
  country: ['Country', 'flag'],
  state: ['Region', 'map'],
  continent: ['Continent', 'public'],
}

const POI_ICONS: Record<string, string> = {
  restaurant: 'restaurant',
  'restaurant-pizza': 'local_pizza',
  'fast-food': 'fastfood',
  cafe: 'local_cafe',
  bar: 'local_bar',
  beer: 'sports_bar',
  lodging: 'hotel',
  museum: 'museum',
  castle: 'castle',
  monument: 'account_balance',
  'religious-christian': 'church',
  'religious-jewish': 'synagogue',
  'religious-muslim': 'mosque',
  attraction: 'attractions',
  viewpoint: 'visibility',
  park: 'park',
  zoo: 'pets',
  stadium: 'stadium',
  college: 'school',
  school: 'school',
  library: 'local_library',
  hospital: 'local_hospital',
  pharmacy: 'local_pharmacy',
  shop: 'storefront',
  grocery: 'local_grocery_store',
  airport: 'flight',
  airfield: 'flight',
  'rail-metro': 'subway',
  rail: 'train',
  bus: 'directions_bus',
  'rail-light': 'tram',
  information: 'info',
  theatre: 'theater_comedy',
  cinema: 'movie',
  fuel: 'local_gas_station',
  parking: 'local_parking',
  post: 'local_post_office',
  bank: 'account_balance',
  mountain: 'filter_hdr',
  volcano: 'volcano',
  marker: 'location_on',
}

const LANDUSE: Record<string, string> = {
  wood: 'Forest',
  scrub: 'Scrub',
  grass: 'Grassland',
  park: 'Park',
  pitch: 'Sports pitch',
  cemetery: 'Cemetery',
  hospital: 'Hospital grounds',
  school: 'School grounds',
  industrial: 'Industrial area',
  commercial_area: 'Commercial area',
  residential: 'Residential area',
  agriculture: 'Farmland',
  airport: 'Airport',
  glacier: 'Glacier',
  rock: 'Bare rock',
  sand: 'Sand',
  parking: 'Car park',
  national_park: 'Protected area',
  wetland: 'Wetland',
  wetland_noveg: 'Wetland',
}

/* ───────────── Picking the subject ───────────── */

function subject(partial: Partial<Subject> & Pick<Subject, 'kind' | 'icon' | 'at'>): Subject {
  return {
    name: null,
    alt: null,
    raw: null,
    refs: [],
    summit: null,
    population: null,
    wikidata: null,
    wikipedia: null,
    osm: null,
    cc: null,
    lookup: 'none',
    cls: null,
    ...partial,
  }
}

/** English name as the title, the local one as a subtitle when they differ. */
function names(local: string | null | undefined, en: string | null | undefined) {
  const name = en || local || null
  const alt = local && en && norm(local) !== norm(en) ? local : null
  return { name, alt, raw: local || en || null }
}

/** A first guess straight from the clicked label, before any request. */
export function quickSubject(t: Target): Subject | null {
  const h = t.hit
  if (!h) return null
  if (h.set === 'place-labels') {
    const [kind, icon] = PLACES[h.cls ?? ''] ?? ['Place', 'location_on']
    return subject({ kind, icon, at: h.at, ...names(h.name, h.nameEn) })
  }
  const [kind, icon] = NATURAL[h.maki ?? ''] ?? [words(h.maki && h.maki !== 'marker' ? h.maki : (h.cls ?? 'Place')), POI_ICONS[h.maki ?? ''] ?? 'location_on']
  return subject({ kind, icon, at: h.at, ...names(h.name, h.nameEn) })
}

function pickSubject(t: Target, near: TQ[], far: TQ[], atHit: TQ[], mpp: number, rNear: number): Subject {
  const cc = (near.find((f) => f.p.iso_3166_1) ?? far.find((f) => f.p.iso_3166_1))?.p.iso_3166_1 ?? null
  const h = t.hit

  if (h?.set === 'place-labels') {
    const tq = [...atHit, ...far].find((f) => f.layer === 'place_label' && sameName(f.p.name, h.name))
    const type = h.cls === 'settlement' || h.cls === 'settlement_subdivision' ? (tq?.p.type ?? h.cls) : h.cls
    const [kind, icon] = PLACES[type ?? ''] ?? ['Place', 'location_on']
    return subject({ kind, icon, at: h.at, ...names(h.name, h.nameEn ?? tq?.p.name_en), lookup: 'place', cls: h.cls, cc: tq?.p.iso_3166_1 ?? cc })
  }

  if (h) {
    // A labelled peak is often drawn as a POI ("attraction"); the natural label with the same name has its elevation.
    const nat = [...atHit, ...far].find((f) => f.layer === 'natural_label' && sameName(f.p.name, h.name))
    if (nat || h.group === 'natural-point') {
      const key = nat?.p.maki && nat.p.maki !== 'marker' ? nat.p.maki : (nat?.p.class ?? h.maki ?? h.cls ?? '')
      const [kind, icon] = NATURAL[key] ?? NATURAL[h.cls ?? ''] ?? ['Landform', 'landscape']
      return subject({ kind, icon, at: nat?.at ?? h.at, ...names(h.name, h.nameEn ?? nat?.p.name_en), summit: nat?.p.elevation_m ?? null, lookup: 'search', cc: nat?.p.iso_3166_1 ?? cc })
    }
    const poi = atHit.find((f) => f.layer === 'poi_label' && sameName(f.p.name, h.name))
    const kind = poi?.p.category_en ?? words(h.maki && h.maki !== 'marker' ? h.maki : (h.cls ?? 'Place'))
    return subject({ kind, icon: POI_ICONS[h.maki ?? ''] ?? 'location_on', at: h.at, ...names(h.name, h.nameEn ?? poi?.p.name_en), lookup: 'search', cc: poi?.p.iso_3166_1 ?? cc })
  }

  // A peak close to the click: labels sit a little off the summit, so be generous.
  const rPeak = clamp(mpp * 28, 40, 3000)
  const peak = far
    .filter((f) => f.layer === 'natural_label' && f.geometry === 'point' && (f.p.maki === 'mountain' || f.p.maki === 'volcano') && f.distance <= rPeak)
    .sort((a, b) => a.distance - b.distance)[0]
  if (peak) {
    const [kind, icon] = NATURAL[peak.p.maki]
    return subject({ kind, icon, at: peak.at, ...names(peak.p.name, peak.p.name_en), summit: peak.p.elevation_m ?? null, lookup: 'search', cc: peak.p.iso_3166_1 ?? cc })
  }
  const landform = far
    .filter((f) => t.zoom >= 13 && f.layer === 'natural_label' && f.geometry === 'point' && f.p.name && f.distance <= rNear * 1.5)
    .sort((a, b) => a.distance - b.distance)[0]
  if (landform) {
    const [kind, icon] = NATURAL[landform.p.class] ?? ['Landform', 'landscape']
    return subject({ kind, icon, at: landform.at, ...names(landform.p.name, landform.p.name_en), lookup: 'search', cc: landform.p.iso_3166_1 ?? cc })
  }

  // No featuresets on the Google tiles: Mapbox's own POIs stand in for what's under the pointer.
  const poi = !t.basemap && t.zoom >= 13 ? near.filter((f) => f.layer === 'poi_label' && f.p.name && f.distance <= rNear * 0.8).sort((a, b) => a.distance - b.distance)[0] : undefined
  if (poi) {
    return subject({ kind: poi.p.category_en ?? words(poi.p.maki ?? 'Place'), icon: POI_ICONS[poi.p.maki] ?? 'location_on', at: poi.at, ...names(poi.p.name, poi.p.name_en), lookup: 'search', cc: poi.p.iso_3166_1 ?? cc })
  }

  // Roads: the closest, but a motorway a few metres further beats a footpath. Over water only bridges and ferries
  // count, so a click on a river isn't taken for the embankment road.
  const inWater = near.some((f) => f.layer === 'water' && f.distance === 0)
  if (t.zoom >= 11) {
    const road = near
      .filter((f) => f.layer === 'road' && f.distance <= rNear && (!inWater || f.p.structure === 'bridge' || f.p.class === 'ferry'))
      .map((f) => ({ f, score: f.distance + (ROADS[f.p.class]?.[1] ?? 0.5) * rNear }))
      .sort((a, b) => a.score - b.score)[0]?.f
    if (road) {
      const [kind, icon] = roadKind(road.p.class, road.p.type)
      const ref = road.p.ref ? String(road.p.ref) : null
      return subject({ kind, icon, at: road.at, ...names(road.p.name, road.p.name_en), refs: ref ? [ref] : [], lookup: 'road', cls: road.p.class, cc: road.p.iso_3166_1 ?? cc })
    }
  }

  // Water: a polygon under the click, or a river line next to it; the river's name is on its line label.
  const waterway = near.filter((f) => f.layer === 'waterway' && f.distance <= rNear).sort((a, b) => a.distance - b.distance)[0]
  if (inWater || waterway) {
    const label = far
      .filter((f) => f.layer === 'natural_label' && f.geometry === 'linestring' && f.distance <= Math.max(rNear * 4, 150))
      .sort((a, b) => a.distance - b.distance)[0]
    const cls = waterway?.p.class ?? label?.p.class ?? 'water'
    const [kind, icon] = NATURAL[cls] ?? NATURAL.water
    return subject({ kind, icon, at: t.at, ...names(label?.p.name, label?.p.name_en), lookup: 'water', cls, cc })
  }

  // Zoomed out, a town label near the click (what the Google tiles show without featuresets), biggest first.
  if (t.zoom < 13) {
    const town = far
      .filter((f) => f.layer === 'place_label' && f.p.name && f.distance <= mpp * 24 && /settlement/.test(f.p.class ?? ''))
      .sort((a, b) => (a.p.symbolrank ?? 99) - (b.p.symbolrank ?? 99) || a.distance - b.distance)[0]
    if (town) {
      const [kind, icon] = PLACES[town.p.type ?? ''] ?? PLACES.settlement
      return subject({ kind, icon, at: town.at, ...names(town.p.name, town.p.name_en), lookup: 'place', cls: town.p.class, cc: town.p.iso_3166_1 ?? cc })
    }
  }

  if (t.zoom < 9) return subject({ kind: t.zoom < 6 ? 'Country' : 'Region', icon: t.zoom < 6 ? 'flag' : 'map', at: t.at, lookup: 'region', cc })

  const overlay = near.find((f) => f.layer === 'landuse_overlay' && f.distance === 0)
  const landuse = near.find((f) => f.layer === 'landuse' && f.distance === 0)
  const cls = overlay?.p.class ?? landuse?.p.class ?? null
  const kind = cls ? (LANDUSE[cls] ?? words(cls)) : 'Location'
  const icon = cls === 'wood' ? 'forest' : cls === 'park' || cls === 'national_park' ? 'park' : cls === 'agriculture' ? 'agriculture' : 'location_on'
  return subject({ kind, icon, at: t.at, ...names(overlay?.p.name, overlay?.p.name_en), lookup: 'area', cls, cc })
}

/* ───────────── Looking it up ───────────── */

type Nom = {
  category?: string
  type?: string
  name?: string
  lat?: string
  lon?: string
  osm_type?: string
  osm_id?: number
  boundingbox?: string[]
  extratags?: Record<string, string> | null
  namedetails?: Record<string, string> | null
  error?: string
}

/** Fold what Nominatim knows (OSM tags) into the subject. */
function withOsm(s: Subject, n: Nom): Subject {
  const nd = n.namedetails ?? {}
  const x = n.extratags ?? {}
  const local = nd.name ?? n.name ?? s.raw
  const en = nd['name:en'] ?? (s.name !== s.raw ? s.name : null)
  const pop = Number(x.population)
  const ele = parseFloat(x.ele)
  return {
    ...s,
    ...(local ? names(local, en) : {}),
    wikidata: s.wikidata ?? (/^Q\d+$/.test(x.wikidata ?? '') ? x.wikidata : null),
    wikipedia: s.wikipedia ?? x.wikipedia ?? null,
    population: s.population ?? (Number.isFinite(pop) && pop > 0 ? pop : null),
    summit: s.summit ?? (Number.isFinite(ele) && /peak|volcano|hill/.test(n.type ?? '') ? Math.round(ele) : null),
    osm: n.osm_type && n.osm_id ? `https://www.openstreetmap.org/${n.osm_type}/${n.osm_id}` : s.osm,
  }
}

const nomAt = (n: Nom): LngLat | null => (n.lat && n.lon ? [Number(n.lon), Number(n.lat)] : null)
const nomContains = (n: Nom, at: LngLat) => {
  const b = n.boundingbox?.map(Number)
  return !!b && at[1] >= b[0] && at[1] <= b[1] && at[0] >= b[2] && at[0] <= b[3]
}

/** Find the OSM object of a named feature near a point. */
async function searchNamed(s: Subject, signal: AbortSignal, box = 0.03): Promise<Nom | null> {
  if (!s.raw) return null
  const dLng = box / Math.max(0.2, Math.cos(s.at[1] * rad))
  const viewbox = [s.at[0] - dLng, s.at[1] + box, s.at[0] + dLng, s.at[1] - box].map((v) => v.toFixed(4)).join(',')
  const list: Nom[] = (await nominatim('search', { q: s.raw, viewbox, bounded: '1', limit: '10' }, signal)) ?? []
  const match = list.filter((n) => sameName(n.namedetails?.name ?? n.name, s.raw) || sameName(n.name, s.name))
  const dist = (n: Nom) => (nomAt(n) ? km(nomAt(n)!, s.at) : 99)
  return match.sort((a, b) => Number(!!b.extratags?.wikidata) - Number(!!a.extratags?.wikidata) || dist(a) - dist(b))[0] ?? null
}

/** Motorways and E-roads by number, via Wikidata search ("D1" → "D1 motorway · motorway in the Czech Republic"). */
async function roadWikidata(refs: string[], countries: string[], signal: AbortSignal): Promise<string | null> {
  for (const ref of refs) {
    const e = /^E\s?(\d+)$/i.exec(ref)
    const q = e ? `European route E${e[1]}` : ref
    const d = await getJson<{ search?: { id: string; label?: string; description?: string }[] }>(
      `https://www.wikidata.org/w/api.php?action=wbsearchentities&search=${encodeURIComponent(q)}&language=en&uselang=en&type=item&limit=20&format=json&origin=*`,
      signal,
    )
    for (const r of d?.search ?? []) {
      const label = r.label ?? ''
      const desc = r.description ?? ''
      if (e) {
        if (label === q) return r.id
        continue
      }
      if (!label.split(/[\s()]+/).includes(ref)) continue
      if (!/motorway|highway|road|expressway|freeway|route|autobahn|autoroute|autostrada|autopista|dálnice/i.test(`${label} ${desc}`)) continue
      if (countries.length && !countries.some((c) => desc.includes(c))) continue
      return r.id
    }
  }
  return null
}

async function refine(s: Subject, t: Target, geo: Geo | null, rFar: number, signal: AbortSignal, update: (s: Subject) => void): Promise<Subject> {
  const ctx = geo?.context ?? {}
  switch (s.lookup) {
    case 'place': {
      const key = s.cls === 'country' ? ['country'] : s.cls === 'state' ? ['region'] : ['place', 'locality', 'district', 'region']
      const c = key.map((k) => ctx[k]).find((c) => c && (sameName(c.name, s.name) || sameName(c.name, s.raw) || sameName(c.name, s.alt)))
      if (c?.wikidata_id) return { ...s, wikidata: c.wikidata_id, ...(s.raw ? names(s.raw, s.name !== s.raw ? s.name : c.name) : {}) }
      const n = await searchNamed(s, signal, s.cls === 'country' || s.cls === 'state' ? 3 : 0.15).catch(() => null)
      return n ? withOsm(s, n) : s
    }
    case 'search': {
      const n = await searchNamed(s, signal).catch(() => null)
      return n ? withOsm(s, n) : s
    }
    case 'road': {
      // Nominatim at the snapped point on the road: the proper ref ("D1", Mapbox has "1"), E-numbers, any wikidata tag.
      const n: Nom | null = await nominatim('reverse', { lat: s.at[1].toFixed(6), lon: s.at[0].toFixed(6), zoom: '17' }, signal).catch(() => null)
      let next = s
      if (n && n.category === 'highway' && !n.error) {
        const nd = n.namedetails ?? {}
        const x = n.extratags ?? {}
        const refs = [nd.ref, nd.int_ref]
          .filter((r): r is string => !!r)
          .flatMap((r) => r.split(/\s*;\s*/))
          .map((r) => r.replace(/^E\s+(\d)/, 'E$1'))
        const local = nd.name && nd.name !== nd.ref ? nd.name : null
        // Only trust it if it's the same road Mapbox found.
        const same = s.raw ? sameName(local ?? n.name, s.raw) : !s.refs.length || refs.some((r) => r.endsWith(s.refs[0]))
        if (same) {
          next = {
            ...s,
            ...(local ? names(local, nd['name:en']) : {}),
            refs: refs.length ? refs : s.refs,
            wikidata: /^Q\d+$/.test(x.wikidata ?? '') ? x.wikidata : null,
            wikipedia: x.wikipedia ?? null,
            osm: n.osm_type && n.osm_id ? `https://www.openstreetmap.org/${n.osm_type}/${n.osm_id}` : null,
          }
          update(next)
        }
      }
      if (!next.wikidata && next.refs.length && /^(motorway|trunk|primary)/.test(s.cls ?? '')) {
        const countries = [geo?.country, countryName(s.cc ?? geo?.cc ?? null)].filter((c): c is string => !!c)
        const qid = await roadWikidata(next.refs, countries, signal).catch(() => null)
        if (qid) next = { ...next, wikidata: qid }
      }
      return next
    }
    case 'water':
    case 'area': {
      // Nominatim's natural layer knows lakes, rivers, ridges, valleys and forests by name.
      const zoom = s.lookup === 'water' ? 14 : clamp(Math.round(t.zoom) + 1, 10, 17)
      const n: Nom | null = await nominatim('reverse', { lat: t.at[1].toFixed(5), lon: t.at[0].toFixed(5), zoom: String(zoom), layer: 'natural' }, signal).catch(() => null)
      // On land, its nearest stream or lake isn't what was clicked (and a river's box can span half the Alps).
      const fits = n && (s.lookup === 'water' || !/^(waterway|water)$/.test(n.category ?? ''))
      const close = fits && n && !n.error && n.name && (nomContains(n, t.at) || (nomAt(n) && km(nomAt(n)!, t.at) * 1000 <= Math.max(rFar, 500)))
      // A river label right by the click beats whatever stream Nominatim found nearby.
      const keep = s.raw && n && !sameName(n.namedetails?.name ?? n.name, s.raw) && !nomContains(n, t.at)
      let next = s
      if (close && n && !keep) {
        const [kind, icon] = NATURAL[n.type ?? ''] ?? NATURAL[n.category ?? ''] ?? [words(n.type ?? 'Place'), s.icon]
        next = withOsm({ ...s, kind, icon, name: null, alt: null, raw: null }, n)
      } else if (s.lookup === 'water' && !s.raw && !geo?.line) {
        // Water with no address anywhere near it is open sea.
        return { ...s, kind: 'Open water', icon: 'sailing' }
      }
      if (!next.wikidata && next.raw && (s.lookup === 'water' || n?.category === 'waterway')) {
        // A river's stretch rarely carries the tag; the whole river (a relation) does.
        update(next)
        const cc = (s.cc ?? geo?.cc ?? '').toLowerCase()
        const list: Nom[] = (await nominatim('search', { q: next.raw, limit: '8', ...(cc ? { countrycodes: cc } : {}) }, signal).catch(() => null)) ?? []
        const raw = next.raw
        const r = list.find((x) => /^(waterway|water|natural)$/.test(x.category ?? '') && x.extratags?.wikidata && sameName(x.namedetails?.name ?? x.name, raw))
        if (r) next = withOsm(next, r)
      }
      return next
    }
    case 'region': {
      const c = t.zoom < 6 ? ctx.country : (ctx.region ?? ctx.country)
      if (!c) return { ...s, kind: 'Open water', icon: 'sailing' }
      const kind = c === ctx.country ? 'Country' : 'Region'
      return { ...s, kind, icon: kind === 'Country' ? 'flag' : 'map', name: c.name, raw: c.name, wikidata: c.wikidata_id ?? null, cls: kind === 'Country' ? 'country' : 'state' }
    }
  }
  return s
}

/* ───────────── Wikipedia ───────────── */

/** The extra Wikipedia language offered next to English whenever that article exists. */
const PREFERRED_LANG = 'cs'

/** Wikipedia language for the country, for a second link next to English. */
const COUNTRY_LANG: Record<string, string> = {
  cz: 'cs', sk: 'sk', pl: 'pl', de: 'de', at: 'de', ch: 'de', li: 'de', fr: 'fr', be: 'fr', lu: 'fr', mc: 'fr', it: 'it', sm: 'it', va: 'it',
  es: 'es', mx: 'es', ar: 'es', cl: 'es', co: 'es', pe: 'es', ve: 'es', pt: 'pt', br: 'pt', nl: 'nl', hu: 'hu', ro: 'ro', md: 'ro', hr: 'hr',
  si: 'sl', rs: 'sr', ba: 'bs', me: 'sr', mk: 'mk', bg: 'bg', gr: 'el', cy: 'el', tr: 'tr', ua: 'uk', by: 'be', ru: 'ru', lt: 'lt', lv: 'lv',
  ee: 'et', fi: 'fi', se: 'sv', no: 'no', dk: 'da', is: 'is', jp: 'ja', cn: 'zh', tw: 'zh', kr: 'ko', vn: 'vi', th: 'th', id: 'id', il: 'he',
  ir: 'fa', sa: 'ar', eg: 'ar', ma: 'ar', dz: 'ar', ge: 'ka', am: 'hy', al: 'sq', in: 'hi',
}

const wikiLink = (lang: string, title: string): WikiLink => ({
  lang,
  title,
  url: `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(title.replace(/ /g, '_'))}`,
  label: lang === 'en' ? 'English' : cap(languageNames.of(lang) ?? lang),
})

type Summary = { title: string; extract?: string; description?: string; thumbnail?: { source: string }; wikibase_item?: string; type?: string; content_urls?: { desktop?: { page?: string } } }
const summary = (lang: string, title: string, signal: AbortSignal) =>
  getJson<Summary>(`https://${lang}.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title.replace(/ /g, '_'))}`, signal)

/** A nearby article whose title is one of the subject's names. */
async function geoArticle(s: Subject, lang: string, signal: AbortSignal): Promise<{ title: string; qid: string | null } | null> {
  const want = variants(s.name, s.alt, s.raw)
  if (!want.size) return null
  const d = await getJson<{ query?: { pages?: Record<string, { title: string; pageprops?: { wikibase_item?: string } }> } }>(
    `https://${lang}.wikipedia.org/w/api.php?action=query&generator=geosearch&ggscoord=${s.at[1].toFixed(5)}|${s.at[0].toFixed(5)}&ggsradius=10000&ggslimit=50&prop=pageprops&ppprop=wikibase_item&format=json&origin=*`,
    signal,
  )
  const page = Object.values(d?.query?.pages ?? {}).find((p) => want.has(norm(p.title)))
  return page ? { title: page.title, qid: page.pageprops?.wikibase_item ?? null } : null
}

async function population(qid: string, signal: AbortSignal): Promise<number | null> {
  const d = await getJson<{ claims?: { P1082?: any[] } }>(`https://www.wikidata.org/w/api.php?action=wbgetclaims&entity=${qid}&property=P1082&format=json&origin=*`, signal)
  const claims = (d?.claims?.P1082 ?? []).filter((c) => c.mainsnak?.datavalue)
  const preferred = claims.filter((c) => c.rank === 'preferred')
  const pool = preferred.length ? preferred : claims.filter((c) => c.rank !== 'deprecated')
  const when = (c: any) => String(c.qualifiers?.P585?.[0]?.datavalue?.value?.time ?? '')
  const best = pool.sort((a, b) => when(b).localeCompare(when(a)))[0]
  const n = Number(best?.mainsnak.datavalue.value.amount)
  return Number.isFinite(n) && n > 0 ? n : null
}

/**
 * The Wikipedia article (English first, else the local language) and its summary. Also returns the subject with an
 * English name (the Wikidata label) and population filled in where they were missing.
 */
async function resolveWiki(s: Subject, t: Target, geo: Geo | null, signal: AbortSignal): Promise<{ wiki: Wiki | null; subject: Subject }> {
  const cc = (s.cc ?? geo?.cc ?? '').toLowerCase()
  const local = COUNTRY_LANG[cc] ?? null
  let qid = s.wikidata
  const m = s.wikipedia ? /^([a-z-]+):(.+)$/.exec(s.wikipedia) : null
  let tag: [string, string] | null = m ? [m[1], m[2]] : null
  let about: string | null = null

  // Nothing tagged: look for a nearby article with the same name, English first.
  if (!qid && !tag && s.raw && s.lookup !== 'region') {
    for (const lang of ['en', ...(local ? [local] : [])]) {
      const a = await geoArticle(s, lang, signal).catch(() => null)
      if (!a) continue
      qid = a.qid
      if (!qid) tag = [lang, a.title]
      break
    }
  }
  // An unnamed spot: the article about the town it's in or near.
  if (!qid && !tag && !s.raw && t.zoom >= 9 && (s.lookup === 'area' || s.lookup === 'road')) {
    const c = geo?.context.place ?? geo?.context.locality
    if (c?.wikidata_id) {
      qid = c.wikidata_id
      about = c.name
    }
  }
  if (!qid && tag) {
    const sm = await summary(tag[0], tag[1], signal).catch(() => null)
    qid = sm?.wikibase_item ?? null
    if (!qid && sm) {
      const wiki = { qid: null, article: wikiLink(tag[0], sm.title), other: null, extract: sm.type === 'standard' ? (sm.extract ?? null) : null, description: sm.description ?? null, thumb: sm.thumbnail?.source ?? null, about }
      return { wiki, subject: s }
    }
  }
  if (!qid) return { wiki: null, subject: s }

  const ent = await getJson<{ entities?: Record<string, { sitelinks?: Record<string, { title: string }>; labels?: { en?: { value: string } } }> }>(
    `https://www.wikidata.org/w/api.php?action=wbgetentities&ids=${qid}&props=sitelinks|labels&languages=en&format=json&origin=*`,
    signal,
  )
  const e = ent?.entities?.[qid]
  const links = e?.sitelinks ?? {}
  const site = (lang: string) => links[`${lang.replace(/-/g, '_')}wiki`]?.title
  let lang = ['en', ...(local ? [local] : []), ...(tag ? [tag[0]] : [])].find((l) => site(l))
  if (!lang) {
    const any = Object.keys(links).find((k) => /^[a-z_]+wiki$/.test(k) && !/^(commons|species|meta|wikidata|mediawiki|sources|outreach|wikimania)wiki$/.test(k))
    lang = any?.replace(/wiki$/, '').replace(/_/g, '-')
  }

  const needsPop = !about && !s.population && (s.lookup === 'place' || s.lookup === 'region')
  const [sm, pop] = await Promise.all([
    lang ? summary(lang, site(lang)!, signal).catch(() => null) : null,
    needsPop ? population(qid, signal).catch(() => null) : null,
  ])

  let subject = s
  // The English label is a fair English name when OSM had none (roads keep their numbers).
  const enLabel = e?.labels?.en?.value
  if (!about && enLabel && s.raw && s.name === s.raw && norm(enLabel) !== norm(s.raw) && s.lookup !== 'road') subject = { ...subject, name: enLabel, alt: s.raw }
  if (pop) subject = { ...subject, population: pop }
  if (!about && !subject.wikidata) subject = { ...subject, wikidata: qid }

  // Czech first for the owner, then the country's own language.
  const otherLang = lang === 'en' ? [PREFERRED_LANG, local].find((l) => l && l !== 'en' && site(l)) : undefined
  const other = otherLang ? wikiLink(otherLang, site(otherLang)!) : null
  const wiki: Wiki = {
    qid,
    article: lang ? wikiLink(lang, site(lang)!) : null,
    other,
    extract: sm && sm.type !== 'disambiguation' ? (sm.extract ?? null) : null,
    description: sm?.description ?? null,
    thumb: sm?.thumbnail?.source ?? null,
    about,
  }
  return { wiki, subject }
}

/* ───────────── The whole run ───────────── */

/**
 * Identify the target and enrich it, reporting each step through `update` as it lands. Every request takes `signal`,
 * so a new click (which aborts the old run) never lets a stale answer through.
 */
export async function inspect(t: Target, update: (patch: Partial<Info>) => void, signal: AbortSignal): Promise<void> {
  const live = (fn: () => void) => !signal.aborted && fn()
  const mpp = metersPerPixel(t.at[1], t.zoom)
  const rNear = clamp(mpp * (t.touch ? 16 : 10), 6, 400)
  const rFar = clamp(mpp * 36, 60, 5000)

  const geoP = reverseGeocode(t.at, signal).catch(() => null)
  geoP.then((g) => live(() => update({ region: g?.line ?? null })))
  if (t.terrain == null) demElevation(t.at, signal).then((e) => live(() => update({ elevation: e })), () => live(() => update({ elevation: null })))

  const streets = 'mapbox.mapbox-streets-v8'
  const [near, far, atHit] = await Promise.all([
    tilequery(streets, t.at, rNear, 'road,poi_label,water,waterway,landuse,landuse_overlay', signal).catch(() => []),
    tilequery(streets, t.at, rFar, 'natural_label,place_label', signal).catch(() => []),
    // Right at the clicked label: its POI category, or a town label's type and English name.
    t.hit ? tilequery(streets, t.hit.at, 50, t.hit.set === 'place-labels' ? 'place_label' : 'poi_label,natural_label', signal).catch(() => []) : Promise.resolve([] as TQ[]),
  ])
  if (signal.aborted) return
  let s = pickSubject(t, near, far, atHit, mpp, rNear)
  update({ subject: s })

  const geo = await geoP
  if (signal.aborted) return
  const push = (next: Subject) => live(() => update({ subject: (s = next) }))
  s = await refine(s, t, geo, rFar, signal, push)
  if (signal.aborted) return
  update({ subject: s, identifying: false })

  try {
    const r = await resolveWiki(s, t, geo, signal)
    live(() => update({ wiki: r.wiki, subject: r.subject }))
  } catch (err) {
    live(() => (console.warn('Inspect: Wikipedia lookup failed', err), update({ wiki: null })))
  }
}

export const googleMapsUrl = ([lng, lat]: LngLat) => `https://www.google.com/maps/search/?api=1&query=${lat.toFixed(6)},${lng.toFixed(6)}`
/** Street View at the nearest panorama (the Maps URLs API, as `streetViewUrl` in places.ts). */
export const streetViewAt = ([lng, lat]: LngLat) => `https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${lat.toFixed(6)},${lng.toFixed(6)}`

/** True when the style has the Standard basemap's featuresets (not on the Google raster type). */
export function hasFeaturesets(map: MapboxMap) {
  try {
    return map.getFeaturesetDescriptors('basemap').length > 0
  } catch {
    return false
  }
}

export const distanceFromKm = km
