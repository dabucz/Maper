import mapboxgl, { type GeoJSONSource, type Map as MapboxMap } from 'mapbox-gl'
import { TOKEN } from './places'
import { interpolate, measureBottom, pathCoords, ring, segmentKms, type LngLat } from './measure'
import type { Trail } from './account'

/** Saved trails: length, elevation profile (from Mapbox terrain-DEM tiles) and the map layers. */

export const trailKm = (t: { points: LngLat[]; closed: boolean }) => segmentKms(ring(t.points, t.closed)).reduce((a, b) => a + b, 0)

// ───────────────────────── Elevation ─────────────────────────

export type Profile = {
  /** Distance along the trail (km) and terrain height (m) at each sample. */
  d: number[]
  h: number[]
  ascent: number
  descent: number
  min: number
  max: number
}

/** Up to this many samples per trail, at least 20 m apart. */
const MAX_SAMPLES = 240
const MIN_STEP_KM = 0.02

/** Evenly spaced points along the drawn (great-circle) path, with their distance from the start. */
export function samplePath(points: LngLat[], closed: boolean) {
  const path = ring(points, closed)
  const legs = segmentKms(path)
  const total = legs.reduce((a, b) => a + b, 0)
  const n = Math.max(2, Math.min(MAX_SAMPLES, Math.floor(total / MIN_STEP_KM) + 1))
  const d: number[] = []
  const ll: LngLat[] = []
  let leg = 0
  let start = 0
  for (let k = 0; k < n; k++) {
    const at = (total * k) / (n - 1)
    while (leg < legs.length - 1 && at > start + legs[leg]) start += legs[leg++]
    const t = legs[leg] ? Math.min(1, (at - start) / legs[leg]) : 0
    d.push(at)
    ll.push(interpolate(path[leg], path[leg + 1] ?? path[leg], t))
  }
  return { d, ll }
}

/**
 * Total climb and descent. The DEM is noisy at the scale of a few metres, so heights are lightly smoothed
 * and a change only counts once it exceeds a small threshold (the usual GPS-track hysteresis).
 */
export function climb(h: number[], threshold = 4) {
  const s = h.map((_, i) => {
    const w = h.slice(Math.max(0, i - 1), i + 2)
    return w.reduce((a, b) => a + b, 0) / w.length
  })
  let up = 0
  let down = 0
  let ref = s[0] ?? 0
  for (const v of s) {
    if (v - ref >= threshold) {
      up += v - ref
      ref = v
    } else if (ref - v >= threshold) {
      down += ref - v
      ref = v
    }
  }
  return { up, down }
}

type Tile = { size: number; h: Float32Array }
const tiles = new Map<string, Promise<Tile>>()
const MAX_TILES = 48
const DEM_ZOOM = 13

/** One terrain-RGB tile (512 px), decoded to metres: h = -10000 + (R·65536 + G·256 + B) · 0.1. */
function loadTile(z: number, x: number, y: number): Promise<Tile> {
  const key = `${z}/${x}/${y}`
  let t = tiles.get(key)
  if (!t) {
    t = (async () => {
      const res = await fetch(`https://api.mapbox.com/v4/mapbox.mapbox-terrain-dem-v1/${key}@2x.pngraw?access_token=${TOKEN}`)
      if (!res.ok) throw new Error(`DEM tile ${key}: ${res.status}`)
      const img = await createImageBitmap(await res.blob(), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' })
      const size = img.width
      const canvas = new OffscreenCanvas(size, size)
      const ctx = canvas.getContext('2d', { willReadFrequently: true })!
      ctx.drawImage(img, 0, 0)
      const px = ctx.getImageData(0, 0, size, size).data
      const h = new Float32Array(size * size)
      for (let i = 0; i < h.length; i++) h[i] = -10000 + (px[i * 4] * 65536 + px[i * 4 + 1] * 256 + px[i * 4 + 2]) * 0.1
      return { size, h }
    })()
    t.catch(() => tiles.delete(key))
    tiles.set(key, t)
    // Oldest first out (Map keeps insertion order).
    while (tiles.size > MAX_TILES) tiles.delete(tiles.keys().next().value!)
  }
  return t
}

/** Web-Mercator tile coordinates (fractional) of a point at zoom z. */
function tileXY([lng, lat]: LngLat, z: number) {
  const n = 2 ** z
  const s = Math.sin((Math.max(-85, Math.min(85, lat)) * Math.PI) / 180)
  return { x: ((lng + 180) / 360) * n, y: (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n }
}

/** Terrain heights (m) at the given points, bilinear within a tile. Uses a coarser zoom for long trails. */
export async function elevations(lls: LngLat[]): Promise<number[]> {
  let z = DEM_ZOOM
  for (; z > 4; z--) {
    const keys = new Set(lls.map((ll) => {
      const t = tileXY(ll, z)
      return `${Math.floor(t.x)}/${Math.floor(t.y)}`
    }))
    if (keys.size <= 16) break
  }
  const n = 2 ** z
  return Promise.all(
    lls.map(async (ll) => {
      const t = tileXY(ll, z)
      const tx = ((Math.floor(t.x) % n) + n) % n
      const ty = Math.min(n - 1, Math.max(0, Math.floor(t.y)))
      const tile = await loadTile(z, tx, ty)
      const S = tile.size
      // Pixel centres sit at +0.5.
      const fx = Math.min(S - 1, Math.max(0, (t.x - Math.floor(t.x)) * S - 0.5))
      const fy = Math.min(S - 1, Math.max(0, (t.y - Math.floor(t.y)) * S - 0.5))
      const x0 = Math.floor(fx)
      const y0 = Math.floor(fy)
      const x1 = Math.min(S - 1, x0 + 1)
      const y1 = Math.min(S - 1, y0 + 1)
      const ax = fx - x0
      const ay = fy - y0
      const at = (x: number, y: number) => tile.h[y * S + x]
      return (at(x0, y0) * (1 - ax) + at(x1, y0) * ax) * (1 - ay) + (at(x0, y1) * (1 - ax) + at(x1, y1) * ax) * ay
    }),
  )
}

const profiles = new Map<string, Promise<Profile>>()

/** Elevation profile of a path; cached per shape, so reopening a trail costs nothing. */
export function profileFor(points: LngLat[], closed: boolean): Promise<Profile> {
  const key = `${closed ? 1 : 0}|${points.map((p) => p.join(',')).join(';')}`
  let p = profiles.get(key)
  if (!p) {
    p = (async () => {
      const { d, ll } = samplePath(points, closed)
      const h = await elevations(ll)
      if (h.some((v) => !Number.isFinite(v))) throw new Error('Bad elevation data')
      const { up, down } = climb(h)
      return { d, h, ascent: up, descent: down, min: Math.min(...h), max: Math.max(...h) }
    })()
    p.catch(() => profiles.delete(key))
    profiles.set(key, p)
    if (profiles.size > 64) profiles.delete(profiles.keys().next().value!)
  }
  return p
}

// ───────────────────────── Map layers ─────────────────────────

const SOURCE = 'maper-trails'
const FILL = 'maper-trails-fill'
const CASING = 'maper-trails-casing'
const LINE = 'maper-trails-line'
const DASHED = 'maper-trails-shared'
const LABEL = 'maper-trails-label'
/** Layers a click can hit. */
export const TRAIL_HIT_LAYERS = [CASING, LINE, DASHED]

type Geometry = { type: 'LineString'; coordinates: LngLat[] } | { type: 'Polygon'; coordinates: LngLat[][] }

export function trailsData(trails: Trail[], selected: string | null) {
  // The selected trail last, so it draws over the others.
  const order = [...trails].sort((a, b) => Number(a.id === selected) - Number(b.id === selected))
  const features: { type: 'Feature'; properties: Record<string, string | number>; geometry: Geometry }[] = []
  for (const t of order) {
    if (t.points.length < 2) continue
    const props = { id: t.id, name: t.name, color: t.color, shared: t.mine ? 0 : 1, sel: t.id === selected ? 1 : 0 }
    const path = pathCoords(ring(t.points, t.closed))
    if (t.closed && t.points.length > 2) {
      const outline = path.slice(0, -1)
      features.push({ type: 'Feature', properties: props, geometry: { type: 'Polygon', coordinates: [[...outline, outline[0]]] } })
    }
    features.push({ type: 'Feature', properties: props, geometry: { type: 'LineString', coordinates: path } })
  }
  return { type: 'FeatureCollection' as const, features }
}

const isLine = ['==', ['geometry-type'], 'LineString']
const sel = (on: unknown, off: unknown) => ['case', ['==', ['get', 'sel'], 1], on, off]

/**
 * Adds (or refreshes) the trail source and layers, below any measurement in progress. Idempotent: also the
 * re-add after a style switch. The name label needs glyphs, which the dev-only Google style doesn't have.
 */
export function showTrails(map: MapboxMap, trails: Trail[], selected: string | null): boolean {
  const data = trailsData(trails, selected)
  try {
    const source = map.getSource(SOURCE) as GeoJSONSource | undefined
    if (source) source.setData(data)
    else map.addSource(SOURCE, { type: 'geojson', data })
    const add = (layer: mapboxgl.LayerSpecification) => {
      if (!map.getLayer(layer.id)) map.addLayer(layer, measureBottom(map))
    }
    add({
      id: FILL,
      type: 'fill',
      source: SOURCE,
      filter: ['==', ['geometry-type'], 'Polygon'],
      paint: { 'fill-color': ['get', 'color'], 'fill-opacity': sel(0.2, 0.1) as never, 'fill-emissive-strength': 1 },
    })
    add({
      id: CASING,
      type: 'line',
      source: SOURCE,
      filter: isLine as never,
      layout: { 'line-join': 'round', 'line-cap': 'round' },
      paint: {
        'line-color': sel('rgba(255, 255, 255, 0.92)', 'rgba(10, 14, 24, 0.5)') as never,
        'line-width': sel(10, 6) as never,
        'line-emissive-strength': 1,
      },
    })
    add({
      id: LINE,
      type: 'line',
      source: SOURCE,
      filter: ['all', isLine, ['==', ['get', 'shared'], 0]] as never,
      layout: { 'line-join': 'round', 'line-cap': 'round' },
      paint: { 'line-color': ['get', 'color'], 'line-width': sel(4.5, 3) as never, 'line-emissive-strength': 1 },
    })
    // Shared with me: dashed, so it's clear at a glance whose trail it is.
    add({
      id: DASHED,
      type: 'line',
      source: SOURCE,
      filter: ['all', isLine, ['==', ['get', 'shared'], 1]] as never,
      layout: { 'line-join': 'round' },
      paint: { 'line-color': ['get', 'color'], 'line-width': sel(4.5, 3) as never, 'line-dasharray': [2, 1.5], 'line-emissive-strength': 1 },
    })
    // (The Standard styles' glyphs live in their imports, so check for the glyph-less Google style instead.)
    if (!map.getSource('google-satellite') && !map.getLayer(LABEL)) {
      try {
        add({
          id: LABEL,
          type: 'symbol',
          source: SOURCE,
          minzoom: 12,
          filter: isLine as never,
          layout: {
            'symbol-placement': 'line',
            'text-field': ['get', 'name'],
            'text-font': ['DIN Pro Medium', 'Arial Unicode MS Regular'],
            'text-size': 12.5,
            'text-max-angle': 35,
            'symbol-spacing': 360,
            'text-offset': [0, -1.1],
          },
          paint: { 'text-color': '#ffffff', 'text-halo-color': 'rgba(10, 14, 24, 0.85)', 'text-halo-width': 1.6, 'text-emissive-strength': 1 },
        })
      } catch {
        /* labels are a nicety; the lines matter */
      }
    }
    return true
  } catch {
    return false
  }
}

export function hideTrails(map: MapboxMap) {
  try {
    for (const id of [LABEL, DASHED, LINE, CASING, FILL]) if (map.getLayer(id)) map.removeLayer(id)
    if (map.getSource(SOURCE)) map.removeSource(SOURCE)
  } catch {
    /* the map is being torn down */
  }
}

/** Fly so the whole trail is in view, clear of `padding` (where the card sits). */
export function flyToTrail(map: MapboxMap, points: LngLat[], padding: mapboxgl.PaddingOptions) {
  const bounds = new mapboxgl.LngLatBounds()
  points.forEach((p) => bounds.extend(p))
  // fitBounds (not cameraForBounds + flyTo): it offsets the centre for asymmetric padding.
  try {
    map.fitBounds(bounds, { padding, maxZoom: 15.5, bearing: map.getBearing(), pitch: Math.min(map.getPitch(), 45), linear: false, duration: 1800, curve: 1.3, essential: true })
  } catch {
    map.fitBounds(bounds, { padding, maxZoom: 15.5, animate: false })
  }
}
