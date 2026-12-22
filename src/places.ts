import data from './data/waypoints.json'

export type Category = { id: string; label: string; icon: string }

export type Camera = { lngLat: [number, number]; range: number; heading: number; tilt: number }

export type Owner = { id: string; username: string; display_name: string | null }

export type Place = {
  id: string
  name: string
  lngLat: [number, number]
  elevation: number | null
  color: string
  category: Category
  /** Saved view for this place (the Google Earth view for imported ones). */
  camera: Camera
  google?: { cid: string | null; kg: string | null }
  /** showcase: bundled Google Earth import, seen when signed out. mine / shared: from the account. */
  kind: 'showcase' | 'mine' | 'shared'
  notes?: string | null
  /** Category picked by the user; null means derived from the name. */
  categoryId?: string | null
  owner?: Owner
  sourceId?: string | null
}

export const SOURCE = data.source

// Earth placemarks have no category, so derive one from the name (names are mostly Czech).
const CATEGORY_RULES: [RegExp, Category][] = [
  [/geolog|ocni|oko|eye/i, { id: 'geology', label: 'Geology', icon: 'terrain' }],
  [/boulder|multi ?pitch|climb|lezen/i, { id: 'climbing', label: 'Climbing', icon: 'hiking' }],
  [/viewpoint|vyhled|výhled/i, { id: 'viewpoint', label: 'Viewpoint', icon: 'visibility' }],
  [/vesnic|village/i, { id: 'village', label: 'Village', icon: 'cottage' }],
  [/\bhora\b|alto|mount|vulkan|volcan/i, { id: 'mountain', label: 'Mountain', icon: 'filter_hdr' }],
  [/dira|díra|hole|cave|jeskyn/i, { id: 'hole', label: 'Sinkhole', icon: 'cyclone' }],
]
const DEFAULT_CATEGORY: Category = { id: 'place', label: 'Place', icon: 'location_on' }
export const CATEGORIES: Category[] = [...CATEGORY_RULES.map(([, c]) => c), DEFAULT_CATEGORY]

export function categoryFor(name: string, id?: string | null): Category {
  return (id && CATEGORIES.find((c) => c.id === id)) || CATEGORY_RULES.find(([re]) => re.test(name))?.[1] || DEFAULT_CATEGORY
}

export const SHOWCASE: Place[] = data.waypoints.map((w) => ({
  ...w,
  lngLat: w.lngLat as [number, number],
  camera: { ...w.camera, lngLat: w.camera.lngLat as [number, number] },
  category: categoryFor(w.name),
  kind: 'showcase' as const,
}))

export function categoriesIn(places: Place[]): Category[] {
  return [...new Map(places.map((p) => [p.category.id, p.category])).values()]
}

/** Pin colours offered when adding a place (Google Earth's palette, as in the import). */
export const PIN_COLORS = ['#d32f2f', '#f57c00', '#fbc02d', '#66bb6a', '#00acc1', '#42a5f5', '#303f9f', '#ab47bc', '#ec407a', '#757575']

export const TOKEN = import.meta.env.VITE_MAPBOX_TOKEN as string

export function staticImage(
  p: Place,
  opts: { style?: string; zoom?: number; bearing?: number; pitch?: number; w?: number; h?: number } = {},
) {
  const { style = 'mapbox/satellite-streets-v12', zoom = 15, bearing = 0, pitch = 55, w = 800, h = 440 } = opts
  const [lng, lat] = p.lngLat
  return `https://api.mapbox.com/styles/v1/${style}/static/${lng},${lat},${zoom},${bearing},${pitch}/${w}x${h}@2x?access_token=${TOKEN}`
}

const FOV_HALF = (17.5 * Math.PI) / 180

/** Mapbox zoom that shows roughly what the saved Earth view (camera range, 35° fov) showed. */
export function zoomForRange(range: number, lat: number, viewportH = window.innerHeight) {
  const visible = 2 * range * Math.tan(FOV_HALF)
  const z = Math.log2((156543.03 * Math.cos((lat * Math.PI) / 180) * viewportH) / visible)
  return Math.max(9, Math.min(17, z))
}

/** The inverse: an Earth-style camera for a point seen at the given zoom, bearing and pitch. */
export function cameraFor(lngLat: [number, number], zoom: number, bearing: number, pitch: number, viewportH = window.innerHeight): Camera {
  const visible = (156543.03 * Math.cos((lngLat[1] * Math.PI) / 180) * viewportH) / 2 ** zoom
  return { lngLat, range: Math.round((visible / (2 * Math.tan(FOV_HALF))) * 10) / 10, heading: Math.round(bearing * 100) / 100, tilt: Math.round(pitch) }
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

/** Google Street View at the nearest panorama to the place (Maps URLs API, no key needed). */
export function streetViewUrl(p: Place) {
  return `https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${p.lngLat[1]},${p.lngLat[0]}&heading=${Math.round(((p.camera.heading % 360) + 360) % 360)}`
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
