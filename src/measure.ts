import type { GeoJSONSource, Map as MapboxMap } from 'mapbox-gl'
import { distanceKm } from './places'

/** Geometry and map layers for the measure tool (UI and interaction live in MeasureTool.tsx). */

export type LngLat = [number, number]

const SOURCE = 'maper-measure'
const CASING = 'maper-measure-casing'
const LINE = 'maper-measure-line'
export const VERTICES = 'maper-measure-vertices'

/**
 * True while measure mode is on. MeasureTool marks the map container with `is-measuring` (which also gives
 * the crosshair cursor); MapView checks it to skip selecting, deselecting and adding places.
 */
export const isMeasuring = (map: MapboxMap) => map.getContainer().classList.contains('is-measuring')

export const segmentKms =(points: LngLat[]) => points.slice(1).map((p, i) => distanceKm(points[i], p))
export const totalKm = (points: LngLat[]) => segmentKms(points).reduce((a, b) => a + b, 0)

const rad = Math.PI / 180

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
function pathCoords(points: LngLat[]): LngLat[] {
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

type Feature = { type: 'Feature'; properties: Record<string, number>; geometry: { type: 'LineString'; coordinates: LngLat[] } | { type: 'Point'; coordinates: LngLat } }

export function measureData(points: LngLat[]) {
  const features: Feature[] = []
  if (points.length > 1) features.push({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: pathCoords(points) } })
  points.forEach((p, i) =>
    features.push({ type: 'Feature', properties: { i, end: i === points.length - 1 ? 1 : 0 }, geometry: { type: 'Point', coordinates: p } }),
  )
  return { type: 'FeatureCollection' as const, features }
}

/**
 * Adds (or refreshes) the measure source and layers. Idempotent, so it doubles as the re-add after a style
 * switch, which drops custom sources. Returns false if the style can't take layers yet (style.load retries).
 */
export function showMeasure(map: MapboxMap, points: LngLat[]): boolean {
  const data = measureData(points)
  try {
    const source = map.getSource(SOURCE) as GeoJSONSource | undefined
    if (source) source.setData(data)
    else map.addSource(SOURCE, { type: 'geojson', data })
    // Emissive strength 1 keeps the line bright under the Standard style's night lighting.
    if (!map.getLayer(CASING)) {
      map.addLayer({
        id: CASING,
        type: 'line',
        source: SOURCE,
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: { 'line-color': 'rgba(10, 14, 24, 0.55)', 'line-width': 7, 'line-emissive-strength': 1 },
      })
    }
    if (!map.getLayer(LINE)) {
      map.addLayer({
        id: LINE,
        type: 'line',
        source: SOURCE,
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
          'circle-radius': ['case', ['==', ['get', 'end'], 1], 7, 5.5],
          'circle-color': ['case', ['==', ['get', 'end'], 1], '#4285f4', '#ffffff'],
          'circle-stroke-color': ['case', ['==', ['get', 'end'], 1], '#ffffff', '#1b1c1f'],
          'circle-stroke-width': 2.5,
          'circle-emissive-strength': 1,
        },
      })
    }
    return true
  } catch {
    return false
  }
}

export function hideMeasure(map: MapboxMap) {
  try {
    for (const id of [VERTICES, LINE, CASING]) if (map.getLayer(id)) map.removeLayer(id)
    if (map.getSource(SOURCE)) map.removeSource(SOURCE)
  } catch {
    /* the map is being torn down */
  }
}
