import { useEffect, useState } from 'react'
import type { GeoJSONSource, Map as MapboxMap } from 'mapbox-gl'
import { supabase } from './supabase'
import { measureBottom } from './measure'

/**
 * Climbing overlay: crags, boulders, areas and via ferratas from OpenStreetMap (via the openclimbing.org export,
 * imported into `external_spots` by scripts/import-climbing.ts). Signed-in only; ODbL, so the source carries the
 * OpenStreetMap credit while it's on the map.
 */

export type SpotKind = 'area' | 'crag' | 'boulder' | 'ferrata'

/** One entry of `spots_in_bbox`: a spot, or (kind 'cluster') a grid cell of `n` spots at low zoom. */
export type SpotLite = {
  id: string
  kind: SpotKind | 'cluster'
  name: string | null
  lng: number
  lat: number
  n: number
  route_count: number | null
  grade_system: string | null
  grade_min: string | null
  grade_max: string | null
}

export type Spot = Omit<SpotLite, 'n' | 'kind'> & {
  kind: SpotKind
  name_alt: string | null
  country: string | null
  parent_id: string | null
  ferrata_scale: string | null
  rock: string | null
  length_min: number | null
  length_max: number | null
  website: string | null
  wikidata: string | null
  image: string | null
  tags: Record<string, string>
  sections: { id: string; name: string | null; scale: string | null }[] | null
  updated_at: string
}

// ───────────────────────── What's shown (Layers → Show on map) ─────────────────────────

export type ShowOnMap = { mine: boolean; shared: boolean; trails: boolean; climbing: boolean; crags: boolean; boulders: boolean; ferratas: boolean }
const SHOW_KEY = 'maper.showOnMap'
const SHOW_DEFAULT: ShowOnMap = { mine: true, shared: true, trails: true, climbing: true, crags: true, boulders: true, ferratas: true }

function storedShow(): ShowOnMap {
  try {
    const v = JSON.parse(localStorage.getItem(SHOW_KEY) ?? 'null')
    if (!v || typeof v !== 'object') return SHOW_DEFAULT
    return Object.fromEntries(Object.entries(SHOW_DEFAULT).map(([k, d]) => [k, typeof v[k] === 'boolean' ? v[k] : d])) as ShowOnMap
  } catch {
    return SHOW_DEFAULT
  }
}

/** The "Show on map" toggles, persisted in localStorage. */
export function useShowOnMap() {
  const [show, setShow] = useState<ShowOnMap>(storedShow)
  useEffect(() => localStorage.setItem(SHOW_KEY, JSON.stringify(show)), [show])
  return [show, setShow] as const
}

/** Spot kinds the toggles let through (areas go with crags), or [] when climbing is off. */
export function kindsShown(show: ShowOnMap): SpotKind[] {
  if (!show.climbing) return []
  return [...(show.crags ? (['area', 'crag'] as const) : []), ...(show.boulders ? (['boulder'] as const) : []), ...(show.ferratas ? (['ferrata'] as const) : [])]
}

// ───────────────────────── Grades ─────────────────────────

const SYSTEMS: Record<string, string> = {
  saxon: 'Saxon',
  uiaa: 'UIAA',
  french: 'French',
  font: 'Font',
  fb: 'Font',
  hueco: 'V',
  yds_class: 'YDS',
  yds: 'YDS',
  british_adjectival: 'British',
  british_technical: 'British tech',
  norwegian: 'Norwegian',
  polish: 'Polish',
  ewbank: 'Ewbank',
  australian: 'Ewbank',
  brazilian: 'Brazilian',
  swedish: 'Swedish',
  finnish: 'Finnish',
  kurtyka: 'Kurtyka',
  aid: 'Aid',
  ice: 'WI',
  via_ferrata: 'Via ferrata A–F',
}

export const systemLabel = (s: string | null) => (s ? (SYSTEMS[s] ?? s.replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase())) : '')

const gradeText = (system: string | null, g: string) => (system === 'hueco' && /^\d/.test(g) ? `V${g}` : g)

/** "I–IXb", "6a", "from II" (only a minimum is tagged); null when there's no grade. */
export function gradeRange(s: Pick<SpotLite, 'grade_system' | 'grade_min' | 'grade_max'>): string | null {
  const min = s.grade_min && gradeText(s.grade_system, s.grade_min)
  const max = s.grade_max && gradeText(s.grade_system, s.grade_max)
  if (min && max) return min === max ? min : `${min}–${max}`
  if (min) return `from ${min}`
  if (max) return `up to ${max}`
  return null
}

/** The headline grade of a via ferrata (its hardest section), e.g. "D+". */
export const ferrataGrade = (s: Pick<SpotLite, 'grade_max'>) => s.grade_max

/** Map icon colour bucket for a via ferrata grade: green A/B, blue C, red D, black E/F. */
export function ferrataBucket(g: string | null): 'ab' | 'c' | 'd' | 'ef' | 'none' {
  if (!g) return 'none'
  const top = g.includes('/') ? g.split('/')[1] : g
  const letter = top === 'Easy' ? 'A' : top[0]
  return letter <= 'B' ? 'ab' : letter === 'C' ? 'c' : letter === 'D' ? 'd' : 'ef'
}

export const KIND_LABEL: Record<SpotKind, string> = { area: 'Climbing area', crag: 'Crag', boulder: 'Boulder', ferrata: 'Via ferrata' }
export const KIND_ICON: Record<SpotKind, string> = { area: 'landscape', crag: 'filter_hdr', boulder: 'circle', ferrata: 'cable' }

// ───────────────────────── Links ─────────────────────────

export function osmParts(id: string) {
  const m = id.match(/^osm:(node|way|relation)\/(\d+)$/)
  return m ? { type: m[1], ref: m[2] } : null
}
export const osmUrl = (id: string) => {
  const p = osmParts(id)
  return p ? `https://www.openstreetmap.org/${p.type}/${p.ref}` : 'https://www.openstreetmap.org'
}
export const openClimbingUrl = (id: string) => {
  const p = osmParts(id)
  return p ? `https://openclimbing.org/${p.type}/${p.ref}` : 'https://openclimbing.org'
}
/** Alpský Vůdce's own site search (its ferrata slugs can't be derived from OSM names). */
export const alpskyVudceUrl = (name: string) => `https://alpskyvudce.cz/search?q=${encodeURIComponent(name.split(':')[0].trim())}`
export function wikipediaUrl(tag: string | undefined) {
  const m = tag?.match(/^([a-z-]{2,12}):(.+)$/)
  return m ? `https://${m[1]}.wikipedia.org/wiki/${encodeURIComponent(m[2].replace(/ /g, '_'))}` : null
}
export const OSM_COPYRIGHT = 'https://www.openstreetmap.org/copyright'

/** Commons thumbnail with author and licence (each file has its own, usually CC BY-SA). */
export type Photo = { thumb: string; page: string; author: string | null; licence: string | null }
const photos = new Map<string, Promise<Photo | null>>()
export function commonsPhoto(file: string): Promise<Photo | null> {
  let p = photos.get(file)
  if (!p) {
    const title = file.startsWith('File:') ? file : `File:${file}`
    const url = `https://commons.wikimedia.org/w/api.php?action=query&format=json&origin=*&prop=imageinfo&iiprop=url|extmetadata&iiurlwidth=640&titles=${encodeURIComponent(title)}`
    const strip = (html?: string) => (html ? (new DOMParser().parseFromString(html, 'text/html').body.textContent ?? '').trim() || null : null)
    p = fetch(url)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        const page = d && (Object.values(d.query?.pages ?? {})[0] as { imageinfo?: { thumburl?: string; descriptionurl?: string; extmetadata?: Record<string, { value?: string }> }[] })
        const info = page?.imageinfo?.[0]
        if (!info?.thumburl) return null
        const meta = info.extmetadata ?? {}
        return { thumb: info.thumburl, page: info.descriptionurl ?? `https://commons.wikimedia.org/wiki/${encodeURIComponent(title)}`, author: strip(meta.Artist?.value), licence: strip(meta.LicenseShortName?.value) }
      })
      .catch(() => null)
    photos.set(file, p)
  }
  return p
}

// ───────────────────────── Data ─────────────────────────

/** Viewport query; resolves to null on error (the caller keeps what it has). */
export async function fetchSpots(bbox: [number, number, number, number], zoom: number, kinds: SpotKind[]): Promise<SpotLite[] | null> {
  if (!supabase) return null
  const [minLng, minLat, maxLng, maxLat] = bbox
  const { data, error } = await supabase.rpc('spots_in_bbox', { min_lng: minLng, min_lat: minLat, max_lng: maxLng, max_lat: maxLat, zoom, kinds })
  if (error) {
    console.warn('Climbing spots:', error.message)
    return null
  }
  // One compact JSON array (a set would be capped at PostgREST's 1000 rows).
  type Row = [string, SpotLite['kind'], string | null, number, number, number, number | null, string | null, string | null, string | null]
  return ((data ?? []) as Row[]).map(([id, kind, name, lng, lat, n, route_count, grade_system, grade_min, grade_max]) => ({ id, kind, name, lng, lat, n, route_count, grade_system, grade_min, grade_max }))
}

const details = new Map<string, Promise<Spot | null>>()
export function fetchSpot(id: string): Promise<Spot | null> {
  let p = details.get(id)
  if (!p) {
    p = (async () => {
      if (!supabase) return null
      const { data, error } = await supabase.from('external_spots').select('*').eq('id', id).maybeSingle()
      if (error) throw new Error(error.message)
      return data as Spot | null
    })()
    p.catch(() => details.delete(id))
    details.set(id, p)
    if (details.size > 200) details.delete(details.keys().next().value!)
  }
  return p
}

// ───────────────────────── Map layers ─────────────────────────

const SOURCE = 'maper-climb'
const CLUSTERS = 'maper-climb-clusters'
const SPOTS = 'maper-climb-spots'
const SELECTED = 'maper-climb-selected'
const AREA_LABELS = 'maper-climb-area-labels'
const LABELS = 'maper-climb-labels'
/** Layers a click can hit. */
export const CLIMB_HIT_LAYERS = [CLUSTERS, SPOTS]
const ALL_LAYERS = [LABELS, AREA_LABELS, SPOTS, SELECTED, CLUSTERS]

const ATTRIBUTION = `<a href="${OSM_COPYRIGHT}" target="_blank">© OpenStreetMap contributors</a> <a href="https://openclimbing.org" target="_blank">OpenClimbing</a>`

type Feature = { type: 'Feature'; id?: number; properties: Record<string, string | number | null>; geometry: { type: 'Point'; coordinates: [number, number] } }

export function toFeatures(spots: SpotLite[]): Feature[] {
  return spots.map((s) => ({
    type: 'Feature',
    properties: {
      id: s.id,
      kind: s.kind,
      name: s.name ?? '',
      n: s.n,
      routes: s.route_count ?? 0,
      icon: s.kind === 'cluster' ? '' : s.kind === 'ferrata' ? `climb-ferrata-${ferrataBucket(s.grade_max)}` : `climb-${s.kind}`,
      grade: s.kind === 'ferrata' ? (s.grade_max ?? '') : '',
    },
    geometry: { type: 'Point', coordinates: [s.lng, s.lat] },
  }))
}

const isCluster = ['any', ['has', 'point_count'], ['==', ['get', 'kind'], 'cluster']]
/** Spots per cluster: Mapbox's own clusters sum `n`, the server's grid cells carry it. */
const total = ['case', ['has', 'point_count'], ['get', 'total'], ['get', 'n']]
const clusterLabel = ['case', ['>=', total, 10000], ['concat', ['to-string', ['round', ['/', total, 1000]]], 'k'], ['>=', total, 1000], ['concat', ['to-string', ['/', ['round', ['/', total, 100]], 10]], 'k'], ['to-string', total]]

/**
 * Adds (or refreshes) the overlay. Idempotent, so it doubles as the re-add after a style switch. Icons are drawn
 * on demand (`styleimagemissing`), which also covers cluster counts on the glyph-less Google style.
 */
export function showClimbing(map: MapboxMap, features: Feature[], selected: string | null): boolean {
  const data = { type: 'FeatureCollection' as const, features }
  try {
    const source = map.getSource(SOURCE) as GeoJSONSource | undefined
    if (source) source.setData(data)
    else
      map.addSource(SOURCE, {
        type: 'geojson',
        data,
        cluster: true,
        clusterRadius: 44,
        clusterMaxZoom: 13,
        clusterProperties: { total: ['+', ['get', 'n']] },
        attribution: ATTRIBUTION,
      })
    const before = measureBottom(map)
    const add = (layer: Parameters<MapboxMap['addLayer']>[0]) => {
      if (!map.getLayer(layer.id)) map.addLayer(layer, before)
    }
    add({
      id: CLUSTERS,
      type: 'symbol',
      source: SOURCE,
      filter: isCluster as never,
      layout: {
        'icon-image': ['concat', 'climb-cluster-', clusterLabel] as never,
        'icon-allow-overlap': true,
        'icon-ignore-placement': true,
        'symbol-sort-key': total as never,
      },
      paint: { 'icon-emissive-strength': 1 } as never,
    })
    add({
      id: SELECTED,
      type: 'circle',
      source: SOURCE,
      filter: ['==', ['get', 'id'], selected ?? ''],
      paint: {
        'circle-radius': 17,
        'circle-color': 'rgba(255, 255, 255, 0.25)',
        'circle-stroke-color': '#ffffff',
        'circle-stroke-width': 2.5,
        'circle-emissive-strength': 1,
        'circle-pitch-alignment': 'map',
      },
    })
    add({
      id: SPOTS,
      type: 'symbol',
      source: SOURCE,
      filter: ['!', isCluster] as never,
      layout: {
        'icon-image': ['get', 'icon'],
        'icon-size': ['interpolate', ['linear'], ['zoom'], 8, 0.78, 13, 1],
        'icon-allow-overlap': true,
        'icon-ignore-placement': true,
        // Areas under their crags, bigger crags on top.
        'symbol-sort-key': ['+', ['case', ['==', ['get', 'kind'], 'area'], 0, 100000], ['get', 'routes']],
      },
      paint: { 'icon-emissive-strength': 1 } as never,
    })
    map.setFilter(SELECTED, ['==', ['get', 'id'], selected ?? ''])
    // Names need glyphs, which the Google raster style doesn't have (see trails.ts).
    if (!map.getSource('google-satellite')) {
      const text = (id: string, minzoom: number, filter: unknown, size: number) =>
        add({
          id,
          type: 'symbol',
          source: SOURCE,
          minzoom,
          filter: filter as never,
          layout: {
            'text-field': ['get', 'name'],
            'text-font': ['DIN Pro Medium', 'Arial Unicode MS Regular'],
            'text-size': size,
            'text-offset': [0, 1.25],
            'text-anchor': 'top',
            'text-max-width': 9,
            'text-optional': true,
          },
          paint: { 'text-color': '#ffffff', 'text-halo-color': 'rgba(10, 14, 24, 0.85)', 'text-halo-width': 1.5, 'text-emissive-strength': 1 } as never,
        })
      try {
        text(AREA_LABELS, 9, ['all', ['!', isCluster], ['==', ['get', 'kind'], 'area']], 12.5)
        text(LABELS, 13.5, ['all', ['!', isCluster], ['!=', ['get', 'kind'], 'area']], 11.5)
      } catch {
        /* labels are a nicety */
      }
    }
    return true
  } catch {
    return false
  }
}

export function hideClimbing(map: MapboxMap) {
  try {
    for (const id of ALL_LAYERS) if (map.getLayer(id)) map.removeLayer(id)
    if (map.getSource(SOURCE)) map.removeSource(SOURCE)
  } catch {
    /* the map is being torn down */
  }
}

export const climbSource = (map: MapboxMap) => map.getSource(SOURCE) as GeoJSONSource | undefined

// ───────────────────────── Icons ─────────────────────────

const KIND_COLOR = { crag: '#f4511e', boulder: '#8e24aa', area: '#f4511e' }
const FERRATA_COLOR = { ab: '#2e7d32', c: '#1565c0', d: '#c62828', ef: '#17181c', none: '#5f6368' }
export const kindColor = (kind: SpotKind, grade: string | null) => (kind === 'ferrata' ? FERRATA_COLOR[ferrataBucket(grade)] : KIND_COLOR[kind])

/** Draws a `climb-*` image the style asked for. Returns false for ids that aren't ours. */
export function drawClimbIcon(map: MapboxMap, id: string): boolean {
  if (!id.startsWith('climb-') || map.hasImage(id)) return id.startsWith('climb-')
  const ratio = 2
  const cluster = id.startsWith('climb-cluster-')
  const label = cluster ? id.slice('climb-cluster-'.length) : ''
  const size = cluster ? (label.length <= 1 ? 30 : label.length === 2 ? 34 : label.length === 3 ? 40 : 46) : id === 'climb-area' ? 30 : 26
  const c = document.createElement('canvas')
  c.width = c.height = size * ratio
  const g = c.getContext('2d')!
  g.scale(ratio, ratio)
  const mid = size / 2
  g.shadowColor = 'rgba(0, 0, 0, 0.45)'
  g.shadowBlur = 3
  g.shadowOffsetY = 1

  if (cluster) {
    // Dark glass disc, orange rim, white count: clearly not one of the user's teardrop pins.
    g.beginPath()
    g.arc(mid, mid, mid - 2.5, 0, Math.PI * 2)
    g.fillStyle = 'rgba(22, 24, 30, 0.88)'
    g.fill()
    g.shadowColor = 'transparent'
    g.lineWidth = 2.5
    g.strokeStyle = '#ff8a3d'
    g.stroke()
    g.fillStyle = '#ffffff'
    g.font = `600 ${label.length >= 4 ? 12 : 13}px system-ui, -apple-system, 'Segoe UI', sans-serif`
    g.textAlign = 'center'
    g.textBaseline = 'middle'
    g.fillText(label, mid, mid + 0.5)
  } else if (id === 'climb-area') {
    // Area: a ring with a small massif.
    g.beginPath()
    g.arc(mid, mid, mid - 3, 0, Math.PI * 2)
    g.fillStyle = 'rgba(22, 24, 30, 0.55)'
    g.fill()
    g.shadowColor = 'transparent'
    g.lineWidth = 3
    g.strokeStyle = KIND_COLOR.area
    g.stroke()
    g.lineWidth = 1.5
    g.strokeStyle = '#ffffff'
    g.beginPath()
    g.arc(mid, mid, mid - 5, 0, Math.PI * 2)
    g.stroke()
    massif(g, mid, mid + 1, 7, '#ffffff')
  } else if (id === 'climb-crag' || id === 'climb-boulder') {
    const color = id === 'climb-crag' ? KIND_COLOR.crag : KIND_COLOR.boulder
    g.beginPath()
    if (id === 'climb-crag') {
      // Crag: a rounded triangle (a rock face).
      roundedPolygon(g, [[mid, 2.5], [size - 2.5, size - 4], [2.5, size - 4]], 4)
    } else {
      g.arc(mid, mid, mid - 3, 0, Math.PI * 2)
    }
    g.fillStyle = color
    g.fill()
    g.shadowColor = 'transparent'
    g.lineWidth = 2
    g.strokeStyle = '#ffffff'
    g.stroke()
    if (id === 'climb-crag') massif(g, mid, mid + 4, 5.5, '#ffffff')
    else {
      // Boulder: a lumpy stone.
      g.beginPath()
      g.moveTo(mid - 6, mid + 4)
      g.bezierCurveTo(mid - 7, mid - 2, mid - 3, mid - 6, mid + 1, mid - 5)
      g.bezierCurveTo(mid + 6, mid - 4, mid + 7, mid, mid + 6, mid + 4)
      g.closePath()
      g.fillStyle = '#ffffff'
      g.fill()
    }
  } else if (id.startsWith('climb-ferrata-')) {
    // Via ferrata: a diamond in the grade colour with a ladder.
    const color = FERRATA_COLOR[id.slice('climb-ferrata-'.length) as keyof typeof FERRATA_COLOR] ?? FERRATA_COLOR.none
    g.beginPath()
    roundedPolygon(g, [[mid, 1.5], [size - 1.5, mid], [mid, size - 1.5], [1.5, mid]], 4)
    g.fillStyle = color
    g.fill()
    g.shadowColor = 'transparent'
    g.lineWidth = 2
    g.strokeStyle = '#ffffff'
    g.stroke()
    g.lineWidth = 1.6
    g.lineCap = 'round'
    g.beginPath()
    g.moveTo(mid - 3, mid - 6)
    g.lineTo(mid - 3, mid + 6)
    g.moveTo(mid + 3, mid - 6)
    g.lineTo(mid + 3, mid + 6)
    for (const y of [-3.5, 0, 3.5]) {
      g.moveTo(mid - 3, mid + y)
      g.lineTo(mid + 3, mid + y)
    }
    g.stroke()
  } else return true
  map.addImage(id, g.getImageData(0, 0, c.width, c.height), { pixelRatio: ratio })
  return true
}

function massif(g: CanvasRenderingContext2D, x: number, y: number, s: number, color: string) {
  g.beginPath()
  g.moveTo(x - s * 1.2, y + s * 0.55)
  g.lineTo(x - s * 0.35, y - s * 0.75)
  g.lineTo(x + 0.1 * s, y - s * 0.1)
  g.lineTo(x + s * 0.5, y - s * 0.55)
  g.lineTo(x + s * 1.2, y + s * 0.55)
  g.closePath()
  g.fillStyle = color
  g.fill()
}

function roundedPolygon(g: CanvasRenderingContext2D, pts: [number, number][], r: number) {
  const n = pts.length
  for (let i = 0; i < n; i++) {
    const p = pts[i]
    const prev = pts[(i - 1 + n) % n]
    const next = pts[(i + 1) % n]
    const a = towards(p, prev, r)
    const b = towards(p, next, r)
    if (i === 0) g.moveTo(a[0], a[1])
    else g.lineTo(a[0], a[1])
    g.quadraticCurveTo(p[0], p[1], b[0], b[1])
  }
  g.closePath()
}
function towards(p: [number, number], q: [number, number], d: number): [number, number] {
  const dx = q[0] - p[0]
  const dy = q[1] - p[1]
  const l = Math.hypot(dx, dy) || 1
  return [p[0] + (dx / l) * d, p[1] + (dy / l) * d]
}

// ───────────────────────── Viewport ─────────────────────────

export type Box = [number, number, number, number]

/** The visible area as [minLng, minLat, maxLng, maxLat] in -180..180 (minLng > maxLng across the antimeridian). */
export function viewBox(map: MapboxMap): Box {
  if (map.getZoom() < 2.5) return [-180, -85, 180, 85]
  const b = map.getBounds()
  if (!b) return [-180, -85, 180, 85]
  let w = b.getWest()
  let e = b.getEast()
  const s = Math.max(-85, b.getSouth())
  const n = Math.min(85, b.getNorth())
  if (e - w >= 360) return [-180, s, 180, n]
  const wrap = (x: number) => ((((x + 180) % 360) + 360) % 360) - 180
  w = wrap(w)
  e = wrap(e)
  return [w, s, e, n]
}

/** Grows a box by `f` of its size on each side and snaps it to `step` degrees, so small pans reuse a request. */
export function padBox([w, s, e, n]: Box, f: number, step: number): Box {
  const crosses = w > e
  const width = crosses ? e + 360 - w : e - w
  if (width >= 300) return [-180, Math.max(-85, Math.floor((s - (n - s) * f) / step) * step), 180, Math.min(85, Math.ceil((n + (n - s) * f) / step) * step)]
  const pw = width * f
  const ph = (n - s) * f
  const wrap = (x: number) => ((((x + 180) % 360) + 360) % 360) - 180
  let W = Math.floor((w - pw) / step) * step
  let E = Math.ceil((e + pw) / step) * step
  if (W < -180 || E > 180 || crosses) {
    W = wrap(W)
    E = wrap(E)
  }
  return [W, Math.max(-85, Math.floor((s - ph) / step) * step), E, Math.min(85, Math.ceil((n + ph) / step) * step)]
}

/** Whether `outer` contains `inner` (both possibly across the antimeridian). */
export function boxContains(outer: Box, inner: Box) {
  const span = (b: Box) => (b[0] <= b[2] ? [[b[0], b[2]]] : [[b[0], 180], [-180, b[2]]])
  if (inner[1] < outer[1] || inner[3] > outer[3]) return false
  const o = span(outer)
  return span(inner).every(([a, b]) => o.some(([c, d]) => a >= c && b <= d))
}
