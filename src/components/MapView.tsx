import { useEffect, useRef, useState } from 'react'
import mapboxgl from 'mapbox-gl'
import 'mapbox-gl/dist/mapbox-gl.css'
import { TOKEN, cameraFor, distanceKm, zoomForRange, type Camera, type Place } from '../places'
import type { MapLight, MapType, SatLayers } from '../App'
import { installGestures } from '../mapGestures'
import { isMeasuring } from '../measure'
import { isInspecting } from '../inspect'
import { googleStyle } from '../googleTiles'

mapboxgl.accessToken = TOKEN

export const STYLES: Record<MapType, string | mapboxgl.StyleSpecification> = {
  map: 'mapbox://styles/mapbox/standard',
  satellite: 'mapbox://styles/mapbox/standard-satellite',
  // Plain raster style (see googleTiles.ts): no Standard basemap, so no light preset or overlays.
  google: googleStyle(),
}

/** Light presets and other config only exist on the Mapbox Standard styles. */
const hasBasemap = (t: MapType) => t !== 'google'

/**
 * Config for the Standard style's `basemap` import. Standard Satellite can also drop what it draws
 * over the imagery; plain Standard has no road switch, so it keeps its labels as before.
 */
function basemapConfig(type: MapType, light: MapLight, sat: SatLayers): Record<string, string | boolean> {
  if (type !== 'satellite') return { lightPreset: light, showPointOfInterestLabels: true }
  return {
    lightPreset: light,
    showRoadsAndTransit: sat.roads,
    showPlaceLabels: sat.labels,
    showRoadLabels: sat.labels,
    showTransitLabels: sat.labels,
    showPointOfInterestLabels: sat.labels,
    showAdminBoundaries: sat.borders,
  }
}

/** Brings the live basemap in line with the settings, touching only what differs. */
function applyBasemap(map: mapboxgl.Map, type: MapType, light: MapLight, sat: SatLayers) {
  if (!hasBasemap(type)) return
  for (const [key, value] of Object.entries(basemapConfig(type, light, sat))) {
    if (map.getConfigProperty('basemap', key) !== value) map.setConfigProperty('basemap', key, value)
  }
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

export type AddAt = { lngLat: [number, number]; elevation: number | null; camera: Camera }

type Props = {
  places: Place[]
  /** False until the account's places are known; the intro flight waits for it. */
  placesReady: boolean
  /** Changes when the set of places changes wholesale (sign in / out): the camera re-frames them. */
  overviewKey: string
  selected: Place | null
  /** Location being added (shown as a pin until the editor closes). */
  draft: { lngLat: [number, number]; color: string } | null
  onAddAt: (at: AddAt) => void
  mapLight: MapLight
  satLayers: SatLayers
  mapType: MapType
  terrain: boolean
  /** Pins failing this are hidden. */
  filter: ((p: Place) => boolean) | null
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

function buildPin(place: Pick<Place, 'name' | 'color' | 'category' | 'kind'>) {
  const el = document.createElement('button')
  el.className = `pin pin--${place.kind}`
  el.type = 'button'
  el.setAttribute('aria-label', place.name)
  el.style.setProperty('--c', place.color)
  el.innerHTML = `
    <span class="pin-pulse"></span>
    <span class="pin-pulse pin-pulse--late"></span>
    <span class="pin-shadow"></span>
    <span class="pin-body"><span class="msr msr-fill"></span></span>
    <span class="pin-label"></span>`
  // Names come from users and imported data: set as text, never as HTML.
  el.querySelector('.pin-body .msr')!.textContent = place.category.icon
  el.querySelector('.pin-label')!.textContent = place.name
  return el
}

/** What a pin shows; a pin is rebuilt when this changes. */
const pinKey = (p: Place) => `${p.name}|${p.color}|${p.category.icon}|${p.kind}|${p.lngLat.join(',')}`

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

/** Camera that frames every place (or a slow globe view when there are none). */
function overview(map: mapboxgl.Map, places: Place[]): mapboxgl.CameraOptions {
  if (!places.length) return { center: [15, 30], zoom: 1.6 }
  const bounds = new mapboxgl.LngLatBounds()
  places.forEach((p) => bounds.extend(p.lngLat))
  return map.cameraForBounds(bounds, { padding: { top: 150, bottom: 110, left: 90, right: 90 }, maxZoom: places.length === 1 ? 11 : 6 }) ?? { center: [0, 0], zoom: 2 }
}

type Pin = { el: HTMLButtonElement; marker: mapboxgl.Marker; key: string }

export default function MapView({ places, placesReady, overviewKey, selected, draft, onAddAt, mapLight, satLayers, mapType, terrain, filter, onReady, onSelect }: Props) {
  const container = useRef<HTMLDivElement>(null)
  const mapRef = useRef<mapboxgl.Map | null>(null)
  const [loaded, setLoaded] = useState(false)
  const pins = useRef(new Map<string, Pin>())
  const handlers = useRef({ onReady, onSelect, onAddAt })
  handlers.current = { onReady, onSelect, onAddAt }
  const placesRef = useRef(places)
  placesRef.current = places
  const wasOpen = useRef(false)
  const live = useRef({ mapLight, satLayers, terrain, mapType })
  live.current = { mapLight, satLayers, terrain, mapType }
  /** True between a style's `style.load` and the next setStyle (isStyleLoaded also waits on tiles). */
  const styleReady = useRef(false)
  const appliedType = useRef(mapType)

  useEffect(() => {
    const map = new mapboxgl.Map({
      container: container.current!,
      style: STYLES[mapType],
      config: hasBasemap(mapType) ? { basemap: basemapConfig(mapType, mapLight, satLayers) } : undefined,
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

    // Every style load (first load and each Map/Satellite switch) needs terrain re-added, and the
    // basemap config re-applied in case a setting changed while the new style was loading.
    map.on('style.load', () => {
      styleReady.current = true
      applyTerrain(map, live.current.terrain)
      const { mapType: type, mapLight: light, satLayers: sat } = live.current
      applyBasemap(map, type, light, sat)
    })

    map.once('style.load', () => {
      handlers.current.onReady(map)
      setLoaded(true)
    })

    map.on('click', (e) => {
      // While measuring or inspecting, clicks belong to that tool (and must not close the open place).
      if (isMeasuring(map) || isInspecting(map) || (e.originalEvent.target as HTMLElement).closest('.pin')) return
      handlers.current.onSelect(null)
    })

    // Add a place: right-click, or long-press on touch screens.
    const addAt = (ll: mapboxgl.LngLat) => {
      const lngLat: [number, number] = [ll.lng, ll.lat]
      const h = map.queryTerrainElevation(ll, { exaggerated: false })
      handlers.current.onAddAt({
        lngLat,
        elevation: h == null ? null : Math.round(h),
        camera: cameraFor(lngLat, map.getZoom(), map.getBearing(), map.getPitch(), map.getContainer().clientHeight),
      })
    }
    map.on('contextmenu', (e) => {
      if (isMeasuring(map) || isInspecting(map) || (e.originalEvent.target as HTMLElement).closest('.pin')) return
      e.preventDefault()
      addAt(e.lngLat)
    })
    let press: number | undefined
    const cancelPress = () => window.clearTimeout(press)
    map.on('touchstart', (e) => {
      cancelPress()
      if (isMeasuring(map) || isInspecting(map) || e.points.length !== 1 || (e.originalEvent.target as HTMLElement).closest('.pin')) return
      press = window.setTimeout(() => addAt(e.lngLat), 550)
    })
    map.on('touchend', cancelPress)
    map.on('touchcancel', cancelPress)
    map.on('dragstart', cancelPress)
    map.on('zoomstart', cancelPress)

    return () => {
      cancelPress()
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
    pins.current.forEach(({ el }, id) => {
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
    // Keyed on the id: a refreshed copy of the same place (after an edit or a reload) must not re-fly.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected?.id, loaded])

  // Pins follow the places: add new ones, rebuild changed ones, drop removed ones.
  const introDone = useRef(false)
  useEffect(() => {
    const map = mapRef.current
    if (!map || !loaded || !placesReady) return
    const first = !introDone.current
    const seen = new Set<string>()
    places.forEach((place, i) => {
      seen.add(place.id)
      const key = pinKey(place)
      const old = pins.current.get(place.id)
      if (old?.key === key) return
      old?.marker.remove()
      const el = buildPin(place)
      el.style.setProperty('--delay', first ? `${2600 + i * 70}ms` : '0ms')
      // While measuring or inspecting, a pin click goes on to the map, where the tool uses this place's spot.
      el.dataset.lngLat = place.lngLat.join(',')
      el.addEventListener('click', (e) => {
        if (isMeasuring(map) || isInspecting(map)) return
        e.stopPropagation()
        const fresh = placesRef.current.find((p) => p.id === place.id)
        if (fresh) handlers.current.onSelect(fresh)
      })
      const marker = new mapboxgl.Marker({ element: el, anchor: 'bottom' }).setLngLat(place.lngLat).addTo(map)
      pins.current.set(place.id, { el, marker, key })
    })
    pins.current.forEach((pin, id) => {
      if (seen.has(id)) return
      pin.marker.remove()
      pins.current.delete(id)
    })
    syncPinState()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [places, placesReady, loaded])

  // Intro flight once the places are known, and a re-frame whenever the account changes.
  const framedKey = useRef<string | null>(null)
  useEffect(() => {
    const map = mapRef.current
    if (!map || !loaded || !placesReady || framedKey.current === overviewKey) return
    const first = framedKey.current === null
    framedKey.current = overviewKey
    introDone.current = true
    safeCamera(map, () => map.flyTo({ ...overview(map, placesRef.current), pitch: 0, bearing: 0, duration: first ? 4200 : 2600, curve: 1.2, essential: true }))
  }, [loaded, placesReady, overviewKey])

  // Temporary pin for a place being added.
  useEffect(() => {
    const map = mapRef.current
    if (!map || !loaded || !draft) return
    const el = buildPin({ name: '', color: draft.color, category: { id: 'new', label: 'New', icon: 'add_location' }, kind: 'mine' })
    el.classList.add('pin--draft')
    const marker = new mapboxgl.Marker({ element: el, anchor: 'bottom' }).setLngLat(draft.lngLat).addTo(map)
    return () => {
      marker.remove()
    }
  }, [draft, loaded])

  // Day / Night and the satellite overlays; a style still loading picks them up on style.load.
  useEffect(() => {
    const map = mapRef.current
    if (!map || !styleReady.current) return
    applyBasemap(map, live.current.mapType, mapLight, satLayers)
  }, [mapLight, satLayers])

  function syncPinState() {
    pins.current.forEach(({ el }, id) => {
      el.classList.toggle('is-filtered', !!filter && !filter(placesRef.current.find((p) => p.id === id)!))
      el.classList.toggle('is-selected', selected?.id === id)
      el.classList.toggle('is-dimmed', !!selected && selected.id !== id)
    })
  }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(syncPinState, [filter])

  // Map ⇄ Satellite. Markers are DOM elements, so they survive the style swap.
  useEffect(() => {
    const map = mapRef.current
    if (!map || appliedType.current === mapType) return
    appliedType.current = mapType
    styleReady.current = false
    const config = hasBasemap(mapType) ? { config: { basemap: basemapConfig(mapType, live.current.mapLight, live.current.satLayers) } } : {}
    // No diffing: a diffed swap (e.g. into the Google raster style) never fires style.load, which
    // would skip the terrain and basemap re-apply above.
    map.setStyle(STYLES[mapType], { diff: false, ...config } as unknown as Parameters<mapboxgl.Map['setStyle']>[1])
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
