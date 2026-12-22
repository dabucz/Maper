import type { GeoJSONSource, Map as MapboxMap } from 'mapbox-gl'
import { distanceKm } from './places'

/** Geometry and map layers for the measure tool (UI and interaction live in MeasureTool.tsx). */

export type LngLat = [number, number]

const SOURCE = 'maper-measure'
const FILL = 'maper-measure-fill'
const CASING = 'maper-measure-casing'
const LINE = 'maper-measure-line'
export const VERTICES = 'maper-measure-vertices'

/**
 * True while measure mode is on. MeasureTool marks the map container with `is-measuring` (which also gives
 * the crosshair cursor); MapView checks it to skip selecting, deselecting and adding places.
 */
export const isMeasuring = (map: MapboxMap) => map.getContainer().classList.contains('is-measuring')

/** The points in drawing order; a closed shape repeats the first point at the end (its closing leg). */
export const ring = (points: LngLat[], closed: boolean) => (closed && points.length > 2 ? [...points, points[0]] : points)

export const segmentKms = (points: LngLat[]) => points.slice(1).map((p, i) => distanceKm(points[i], p))
export const totalKm = (points: LngLat[]) => segmentKms(points).reduce((a, b) => a + b, 0)

const rad = Math.PI / 180
/** Same sphere as `distanceKm` (mean Earth radius), so perimeter and area agree. */
const R_M = 6371e3

/**
 * Area enclosed by a polygon on the sphere, in m², with great-circle edges (the ones drawn and measured).
 * Sums, edge by edge, the signed spherical excess of the strip between the edge and the equator:
 *   tan(E/2) = tan(Δλ/2) · (tan(φ1/2) + tan(φ2/2)) / (1 + tan(φ1/2) · tan(φ2/2))
 * (Chamberlain & Duquette, "Some algorithms for polygons on a sphere", JPL 2007). Takes the smaller of the
 * two regions the ring splits the globe into; shapes around a pole aren't handled.
 */
export function areaM2(points: LngLat[]): number {
  const n = points.length
  if (n < 3) return 0
  let sum = 0
  for (let i = 0; i < n; i++) {
    const [l1, p1] = points[i]
    const [l2, p2] = points[(i + 1) % n]
    let dl = (l2 - l1) % 360
    if (dl > 180) dl -= 360
    if (dl < -180) dl += 360
    const t1 = Math.tan((p1 * rad) / 2)
    const t2 = Math.tan((p2 * rad) / 2)
    sum += 2 * Math.atan2(Math.tan((dl * rad) / 2) * (t1 + t2), 1 + t1 * t2)
  }
  let excess = Math.abs(sum)
  if (excess > 2 * Math.PI) excess = 4 * Math.PI - excess
  return excess * R_M * R_M
}

/** m² under 1 ha, then hectares, then km² ("850 m²", "12.4 ha", "3.52 km²", "3,210 km²"). */
export function formatArea(m2: number) {
  if (m2 < 1e4) return `${Math.round(m2).toLocaleString()} m²`
  if (m2 < 1e6) return `${(m2 / 1e4).toFixed(1)} ha`
  const km2 = m2 / 1e6
  if (km2 < 100) return `${km2.toFixed(km2 < 10 ? 2 : 1)} km²`
  return `${Math.round(km2).toLocaleString()} km²`
}

/** The point a fraction `t` of the way from `a` to `b` along the great circle (the path `distanceKm` measures). */
export function interpolate(a: LngLat, b: LngLat, t: number): LngLat {
  const [l1, p1, l2, p2] = [a[0] * rad, a[1] * rad, b[0] * rad, b[1] * rad]
  const d = 2 * Math.asin(Math.sqrt(Math.sin((p2 - p1) / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin((l2 - l1) / 2) ** 2))
  if (Math.sin(d) < 1e-9) return t < 0.5 ? a : b
  const A = Math.sin((1 - t) * d) / Math.sin(d)
  const B = Math.sin(t * d) / Math.sin(d)
  const x = A * Math.cos(p1) * Math.cos(l1) + B * Math.cos(p2) * Math.cos(l2)
  const y = A * Math.cos(p1) * Math.sin(l1) + B * Math.cos(p2) * Math.sin(l2)
  const z = A * Math.sin(p1) + B * Math.sin(p2)
  return [Math.atan2(y, x) / rad, Math.atan2(z, Math.hypot(x, y)) / rad]
}

/** Shift `lng` by whole turns so it sits within 180° of `ref`: keeps lines continuous across the antimeridian. */
const unwrap = (lng: number, ref: number) => lng + 360 * Math.round((ref - lng) / 360)

/**
 * The drawn path. Mapbox draws a line straight in Mercator, which for long legs isn't the great circle the
 * distance is measured along, so each leg is densified along its great circle (about one vertex per 25 km).
 */
export function pathCoords(points: LngLat[]): LngLat[] {
  if (!points.length) return []
  const out: LngLat[] = [points[0]]
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]
    const b = points[i]
    const steps = Math.min(256, Math.max(1, Math.ceil(distanceKm(a, b) / 25)))
    for (let s = 1; s <= steps; s++) {
      const p = interpolate(a, b, s / steps)
      out.push([unwrap(p[0], out[out.length - 1][0]), p[1]])
    }
  }
  return out
}

type Geometry = { type: 'LineString'; coordinates: LngLat[] } | { type: 'Point'; coordinates: LngLat } | { type: 'Polygon'; coordinates: LngLat[][] }
type Feature = { type: 'Feature'; properties: Record<string, number>; geometry: Geometry }

export function measureData(points: LngLat[], closed: boolean) {
  const features: Feature[] = []
  const n = points.length
  if (n > 1) {
    const path = pathCoords(ring(points, closed))
    features.push({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: path } })
    if (closed && n > 2) {
      const outline = path.slice(0, -1)
      features.push({ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [[...outline, outline[0]]] } })
    }
  }
  points.forEach((p, i) =>
    features.push({
      type: 'Feature',
      // `first` rings the dot that closes (or reopens) the shape; `end` marks where the next point attaches.
      properties: { i, first: i === 0 && n > 2 ? 1 : 0, end: !closed && i === n - 1 ? 1 : 0 },
      geometry: { type: 'Point', coordinates: p },
    }),
  )
  return { type: 'FeatureCollection' as const, features }
}

/**
 * Adds (or refreshes) the measure source and layers. Idempotent, so it doubles as the re-add after a style
 * switch, which drops custom sources. Returns false if the style can't take layers yet (style.load retries).
 */
export function showMeasure(map: MapboxMap, points: LngLat[], closed: boolean): boolean {
  const data = measureData(points, closed)
  try {
    const source = map.getSource(SOURCE) as GeoJSONSource | undefined
    if (source) source.setData(data)
    else map.addSource(SOURCE, { type: 'geojson', data })
    // Emissive strength 1 keeps everything bright under the Standard style's night lighting.
    if (!map.getLayer(FILL)) {
      map.addLayer(
        {
          id: FILL,
          type: 'fill',
          source: SOURCE,
          filter: ['==', ['geometry-type'], 'Polygon'],
          // Google blue: reads over imagery and over the light map, and matches the end dot.
          paint: { 'fill-color': '#4285f4', 'fill-opacity': 0.24, 'fill-emissive-strength': 1 },
        },
        map.getLayer(CASING) ? CASING : undefined,
      )
    }
    if (!map.getLayer(CASING)) {
      map.addLayer({
        id: CASING,
        type: 'line',
        source: SOURCE,
        filter: ['==', ['geometry-type'], 'LineString'],
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: { 'line-color': 'rgba(10, 14, 24, 0.55)', 'line-width': 7, 'line-emissive-strength': 1 },
      })
    }
    if (!map.getLayer(LINE)) {
      map.addLayer({
        id: LINE,
        type: 'line',
        source: SOURCE,
        filter: ['==', ['geometry-type'], 'LineString'],
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: { 'line-color': '#ffffff', 'line-width': 3, 'line-emissive-strength': 1 },
      })
    }
    if (!map.getLayer(VERTICES)) {
      map.addLayer({
        id: VERTICES,
        type: 'circle',
        source: SOURCE,
        // Circle layers would also dot every vertex of the (densified) line.
        filter: ['==', ['geometry-type'], 'Point'],
        paint: {
          'circle-radius': ['case', ['==', ['get', 'first'], 1], 7.5, ['==', ['get', 'end'], 1], 7, 5.5],
          'circle-color': ['case', ['==', ['get', 'end'], 1], '#4285f4', '#ffffff'],
          'circle-stroke-color': ['case', ['==', ['get', 'first'], 1], '#4285f4', ['==', ['get', 'end'], 1], '#ffffff', '#1b1c1f'],
          'circle-stroke-width': ['case', ['==', ['get', 'first'], 1], 3.5, 2.5],
          'circle-emissive-strength': 1,
        },
      })
    }
    return true
  } catch {
    return false
  }
}

/** The lowest measure layer on the map, if any: other overlays (trails) go below it. */
export const measureBottom = (map: MapboxMap) => [FILL, CASING, LINE, VERTICES].find((id) => map.getLayer(id))

export function hideMeasure(map: MapboxMap) {
  try {
    for (const id of [VERTICES, LINE, CASING, FILL]) if (map.getLayer(id)) map.removeLayer(id)
    if (map.getSource(SOURCE)) map.removeSource(SOURCE)
  } catch {
    /* the map is being torn down */
  }
}
