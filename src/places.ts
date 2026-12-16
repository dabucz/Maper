import data from './data/waypoints.json'

export type Category = { id: string; label: string; icon: string }

export type Place = {
  id: string
  name: string
  lngLat: [number, number]
  elevation: number | null
  color: string
  category: Category
  /** Saved Google Earth view for this placemark. */
  camera: { lngLat: [number, number]; range: number; heading: number; tilt: number }
  google?: { cid: string | null; kg: string | null }
}

export const SOURCE = data.source

// Earth placemarks have no category, so derive one from the name (names are mostly Czech).
const CATEGORIES: [RegExp, Category][] = [
  [/geolog|ocni|oko|eye/i, { id: 'geology', label: 'Geology', icon: 'terrain' }],
  [/boulder|multi ?pitch|climb|lezen/i, { id: 'climbing', label: 'Climbing', icon: 'hiking' }],
  [/viewpoint|vyhled|výhled/i, { id: 'viewpoint', label: 'Viewpoint', icon: 'visibility' }],
  [/vesnic|village/i, { id: 'village', label: 'Village', icon: 'cottage' }],
  [/\bhora\b|alto|mount|vulkan|volcan/i, { id: 'mountain', label: 'Mountain', icon: 'filter_hdr' }],
  [/dira|díra|hole|cave|jeskyn/i, { id: 'hole', label: 'Sinkhole', icon: 'cyclone' }],
]
const DEFAULT_CATEGORY: Category = { id: 'place', label: 'Place', icon: 'location_on' }

export const PLACES: Place[] = data.waypoints.map((w) => ({
  ...w,
  lngLat: w.lngLat as [number, number],
  camera: { ...w.camera, lngLat: w.camera.lngLat as [number, number] },
  category: CATEGORIES.find(([re]) => re.test(w.name))?.[1] ?? DEFAULT_CATEGORY,
}))

export const CATEGORY_LIST: Category[] = [...new Map(PLACES.map((p) => [p.category.id, p.category])).values()]

export const TOKEN = import.meta.env.VITE_MAPBOX_TOKEN as string

export function staticImage(
  p: Place,
  opts: { style?: string; zoom?: number; bearing?: number; pitch?: number; w?: number; h?: number } = {},
) {
  const { style = 'mapbox/satellite-streets-v12', zoom = 15, bearing = 0, pitch = 55, w = 800, h = 440 } = opts
  const [lng, lat] = p.lngLat
  return `https://api.mapbox.com/styles/v1/${style}/static/${lng},${lat},${zoom},${bearing},${pitch}/${w}x${h}@2x?access_token=${TOKEN}`
}

/** Mapbox zoom that shows roughly what the saved Earth view (camera range, 35° fov) showed. */
export function zoomForRange(range: number, lat: number, viewportH = window.innerHeight) {
  const visible = 2 * range * Math.tan((17.5 * Math.PI) / 180)
  const z = Math.log2((156543.03 * Math.cos((lat * Math.PI) / 180) * viewportH) / visible)
  return Math.max(9, Math.min(17, z))
}

export function distanceKm(a: [number, number], b: [number, number]) {
  const rad = Math.PI / 180
  const dLat = (b[1] - a[1]) * rad
  const dLng = (b[0] - a[0]) * rad
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[1] * rad) * Math.cos(b[1] * rad) * Math.sin(dLng / 2) ** 2
  return 2 * 6371 * Math.asin(Math.sqrt(h))
}

export function formatDistance(km: number) {
  if (km < 1) return `${Math.round(km * 1000)} m`
  if (km < 100) return `${km.toFixed(1)} km`
  return `${Math.round(km).toLocaleString()} km`
}

export function formatCoords([lng, lat]: [number, number]) {
  return `${Math.abs(lat).toFixed(5)}° ${lat >= 0 ? 'N' : 'S'}, ${Math.abs(lng).toFixed(5)}° ${lng >= 0 ? 'E' : 'W'}`
}

export function earthUrl(p: Place) {
  const { lngLat, range, heading, tilt } = p.camera
  return `https://earth.google.com/web/@${lngLat[1]},${lngLat[0]},${p.elevation ?? 0}a,${range}d,35y,${heading}h,${tilt}t,0r`
}

export function directionsUrl(p: Place) {
  return `https://www.google.com/maps/dir/?api=1&destination=${p.lngLat[1]},${p.lngLat[0]}`
}

// Reverse geocode for a "region, country" line, cached per place.
const regionCache = new Map<string, Promise<string | null>>()
export function regionFor(p: Place): Promise<string | null> {
  if (!regionCache.has(p.id)) {
    const [lng, lat] = p.lngLat
    const url = `https://api.mapbox.com/search/geocode/v6/reverse?longitude=${lng}&latitude=${lat}&types=place,locality,region,country&language=en&limit=1&access_token=${TOKEN}`
    regionCache.set(
      p.id,
      fetch(url)
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => d?.features?.[0]?.properties?.full_address ?? d?.features?.[0]?.properties?.name ?? null)
        .catch(() => null),
    )
  }
  return regionCache.get(p.id)!
}
