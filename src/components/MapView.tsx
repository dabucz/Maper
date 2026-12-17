import { useEffect, useRef } from 'react'
import mapboxgl from 'mapbox-gl'
import 'mapbox-gl/dist/mapbox-gl.css'
import { PLACES, TOKEN, distanceKm, zoomForRange, type Place } from '../places'
import type { LightPreset, MapType } from '../App'
import { installGestures } from '../mapGestures'
import { googleStyle } from '../googleTiles'

mapboxgl.accessToken = TOKEN

export const STYLES: Record<MapType, string | mapboxgl.StyleSpecification> = {
  map: 'mapbox://styles/mapbox/standard',
  satellite: 'mapbox://styles/mapbox/standard-satellite',
  // Dev only (see googleTiles.ts). Checked inline so production builds drop the Google style entirely.
  google: import.meta.env.DEV ? googleStyle() : 'mapbox://styles/mapbox/standard-satellite',
}

/** Light presets and other config only exist on the Mapbox Standard styles. */
const hasBasemap = (t: MapType) => t !== 'google'

function basemapConfig(light: LightPreset) {
  return { basemap: { lightPreset: light, showPointOfInterestLabels: true } }
}

/** Real elevation under the map; re-applied after every style switch since setStyle drops sources. */
function applyTerrain(map: mapboxgl.Map, on: boolean) {
  if (!on) {
    map.setTerrain(null)
    return
  }
  if (!map.getSource('maper-dem')) {
    map.addSource('maper-dem', { type: 'raster-dem', url: 'mapbox://mapbox.mapbox-terrain-dem-v1', tileSize: 512, maxzoom: 14 })
  }
  map.setTerrain({ source: 'maper-dem', exaggeration: 1.25 })
}

type Props = {
  selected: Place | null
  light: LightPreset
  mapType: MapType
  terrain: boolean
  filter: string | null
  onReady: (map: mapboxgl.Map) => void
  onSelect: (place: Place | null) => void
}

/** Camera padding so the focused point sits in the middle of the visible card, not behind the panel. */
export function cameraPadding(open: boolean): mapboxgl.PaddingOptions {
  const zero = { top: 0, right: 0, bottom: 0, left: 0 }
  if (!open) return zero
  const css = getComputedStyle(document.documentElement)
  const gap = parseFloat(css.getPropertyValue('--gap')) || 16
  if (window.matchMedia('(max-width: 760px)').matches) {
    const sheet = window.innerHeight * 0.56
    return { top: gap, right: gap, bottom: sheet + gap * 2, left: gap }
  }
  const panel = parseFloat(css.getPropertyValue('--panel-w')) || 420
  return { top: gap, right: gap, bottom: gap, left: panel + gap * 2 }
}

function buildPin(place: Place) {
  const el = document.createElement('button')
  el.className = 'pin'
  el.type = 'button'
  el.setAttribute('aria-label', place.name)
  el.style.setProperty('--c', place.color)
  el.innerHTML = `
    <span class="pin-pulse"></span>
    <span class="pin-pulse pin-pulse--late"></span>
    <span class="pin-shadow"></span>
    <span class="pin-body"><span class="msr msr-fill"></span></span>
    <span class="pin-label"></span>`
  // Names come from imported data: set as text, never as HTML.
  el.querySelector('.pin-body .msr')!.textContent = place.category.icon
  el.querySelector('.pin-label')!.textContent = place.name
  return el
}

function safeCamera(map: mapboxgl.Map, move: () => void, fallback?: mapboxgl.CameraOptions) {
  try {
    move()
  } catch (err) {
    console.warn('Camera move failed, jumping instead', err)
    try {
      map.stop()
      if (fallback) map.jumpTo(fallback)
    } catch {
      /* leave the camera where it is */
    }
  }
}

/** Camera that frames every waypoint. */
function overview(map: mapboxgl.Map) {
  const bounds = new mapboxgl.LngLatBounds()
  PLACES.forEach((p) => bounds.extend(p.lngLat))
  return map.cameraForBounds(bounds, { padding: { top: 150, bottom: 110, left: 90, right: 90 }, maxZoom: 6 }) ?? { center: [0, 0], zoom: 2 }
}

export default function MapView({ selected, light, mapType, terrain, filter, onReady, onSelect }: Props) {
  const container = useRef<HTMLDivElement>(null)
  const mapRef = useRef<mapboxgl.Map | null>(null)
  const pins = useRef(new Map<string, HTMLButtonElement>())
  const handlers = useRef({ onReady, onSelect })
  handlers.current = { onReady, onSelect }
  const wasOpen = useRef(false)
  const live = useRef({ light, terrain, mapType })
  live.current = { light, terrain, mapType }
  const appliedType = useRef(mapType)

  useEffect(() => {
    const map = new mapboxgl.Map({
      container: container.current!,
      style: STYLES[mapType],
      config: hasBasemap(mapType) ? basemapConfig(light) : undefined,
      projection: 'globe',
      // Start in space over the Pacific, then swing round to frame the waypoints.
      center: [-140, 30],
      zoom: 1.4,
      pitch: 0,
      bearing: 0,
      attributionControl: false,
      antialias: true,
    })
    mapRef.current = map
    map.addControl(new mapboxgl.AttributionControl({ compact: true }), 'bottom-right')
    const removeGestures = installGestures(map)
    appliedType.current = mapType

    // Far out, pins shrink to dots and drop their labels.
    const syncFar = () => container.current?.classList.toggle('is-far', map.getZoom() < 5)
    map.on('zoom', syncFar)
    syncFar()

    // Every style load (first load and each Map/Satellite switch) needs terrain re-added.
    map.on('style.load', () => applyTerrain(map, live.current.terrain))

    map.once('style.load', () => {
      handlers.current.onReady(map)
      map.flyTo({ ...overview(map), pitch: 0, bearing: 0, duration: 4200, curve: 1.2, essential: true })
      PLACES.forEach((place, i) => {
        const el = buildPin(place)
        el.style.setProperty('--delay', `${2600 + i * 70}ms`)
        el.addEventListener('click', (e) => {
          e.stopPropagation()
          handlers.current.onSelect(place)
        })
        new mapboxgl.Marker({ element: el, anchor: 'bottom' }).setLngLat(place.lngLat).addTo(map)
        pins.current.set(place.id, el)
      })
    })

    map.on('click', (e) => {
      if ((e.originalEvent.target as HTMLElement).closest('.pin')) return
      handlers.current.onSelect(null)
    })

    return () => {
      removeGestures()
      map.remove()
      mapRef.current = null
      pins.current.clear()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Camera + pin state follow the selection.
  useEffect(() => {
    const map = mapRef.current
    if (!map) return
    pins.current.forEach((el, id) => {
      el.classList.toggle('is-selected', selected?.id === id)
      el.classList.toggle('is-dimmed', !!selected && selected.id !== id)
    })
    if (selected) {
      // Recreate the saved Earth view: its heading and distance; flat views get tilted to show terrain.
      const cam = selected.camera
      const target = {
        center: selected.lngLat,
        zoom: zoomForRange(cam.range, selected.lngLat[1]),
        pitch: cam.tilt > 5 ? Math.min(cam.tilt, 70) : 55,
        bearing: cam.heading,
        padding: cameraPadding(true),
      }
      // Explicit duration, not speed + maxDuration: when a long flight exceeds maxDuration Mapbox
      // zeroes the duration and the degenerate path throws "failed to invert matrix".
      const c = map.getCenter()
      const km = distanceKm([c.lng, c.lat], selected.lngLat)
      const duration = Math.min(5200, 1400 + Math.abs(target.zoom - map.getZoom()) * 170 + Math.log10(km + 1) * 520)
      safeCamera(map, () => map.flyTo({ ...target, duration, curve: 1.42, essential: true }), target)
      wasOpen.current = true
    } else if (wasOpen.current) {
      wasOpen.current = false
      safeCamera(map, () => map.easeTo({
        padding: cameraPadding(false),
        zoom: Math.min(map.getZoom(), 14),
        pitch: Math.max(map.getPitch() - 10, 0),
        duration: 1300,
        easing: (t) => 1 - Math.pow(1 - t, 4),
      }))
    }
  }, [selected])

  useEffect(() => {
    const map = mapRef.current
    if (!map || !map.isStyleLoaded() || !hasBasemap(live.current.mapType)) return
    map.setConfigProperty('basemap', 'lightPreset', light)
  }, [light])

  useEffect(() => {
    pins.current.forEach((el, id) => {
      const place = PLACES.find((p) => p.id === id)
      el.classList.toggle('is-filtered', !!filter && place?.category.id !== filter)
    })
  }, [filter])

  // Map ⇄ Satellite. Markers are DOM elements, so they survive the style swap.
  useEffect(() => {
    const map = mapRef.current
    if (!map || appliedType.current === mapType) return
    appliedType.current = mapType
    const config = hasBasemap(mapType) ? { config: basemapConfig(live.current.light) } : {}
    map.setStyle(STYLES[mapType], config as unknown as Parameters<mapboxgl.Map['setStyle']>[1])
  }, [mapType])

  useEffect(() => {
    const map = mapRef.current
    if (!map || !map.isStyleLoaded()) return
    applyTerrain(map, terrain)
  }, [terrain])

  // Keep the focused point centered if the window changes while a place is open.
  useEffect(() => {
    const onResize = () => {
      const map = mapRef.current
      if (map && selected) map.easeTo({ padding: cameraPadding(true), duration: 300 })
    }
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [selected])

  return <div ref={container} className="map" />
}
