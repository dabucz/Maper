import { useEffect, useRef } from 'react'
import mapboxgl from 'mapbox-gl'
import 'mapbox-gl/dist/mapbox-gl.css'
import { PLACES, TOKEN, type Place } from '../places'
import type { LightPreset } from '../App'
import { installGestures } from '../mapGestures'

mapboxgl.accessToken = TOKEN

type Props = {
  selected: Place | null
  light: LightPreset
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
  el.innerHTML = `
    <span class="pin-pulse"></span>
    <span class="pin-pulse pin-pulse--late"></span>
    <span class="pin-shadow"></span>
    <span class="pin-body"><span class="msr msr-fill">${place.icon}</span></span>
    <span class="pin-label">${place.name}</span>`
  return el
}

export default function MapView({ selected, light, onReady, onSelect }: Props) {
  const container = useRef<HTMLDivElement>(null)
  const mapRef = useRef<mapboxgl.Map | null>(null)
  const pins = useRef(new Map<string, HTMLButtonElement>())
  const handlers = useRef({ onReady, onSelect })
  handlers.current = { onReady, onSelect }
  const wasOpen = useRef(false)

  useEffect(() => {
    const focus = PLACES[0]
    const map = new mapboxgl.Map({
      container: container.current!,
      style: 'mapbox://styles/mapbox/standard',
      config: { basemap: { lightPreset: light, showPointOfInterestLabels: true } },
      center: [focus.lngLat[0] + 0.012, focus.lngLat[1] - 0.006],
      zoom: 13.4,
      pitch: 0,
      bearing: 0,
      attributionControl: false,
      antialias: true,
    })
    mapRef.current = map
    map.addControl(new mapboxgl.AttributionControl({ compact: true }), 'bottom-right')
    const removeGestures = installGestures(map)

    map.on('style.load', () => {
      handlers.current.onReady(map)
      // Cinematic intro: tilt into the city.
      map.easeTo({
        center: focus.lngLat,
        zoom: 15.6,
        pitch: 58,
        bearing: -18,
        duration: 3200,
        easing: (t) => 1 - Math.pow(1 - t, 3),
      })
      PLACES.forEach((place, i) => {
        const el = buildPin(place)
        el.style.setProperty('--delay', `${900 + i * 120}ms`)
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
      map.flyTo({
        center: selected.lngLat,
        zoom: 17.1,
        pitch: 64,
        bearing: map.getBearing() - 28,
        padding: cameraPadding(true),
        duration: 2000,
        curve: 1.3,
        essential: true,
      })
      wasOpen.current = true
    } else if (wasOpen.current) {
      wasOpen.current = false
      map.easeTo({
        padding: cameraPadding(false),
        zoom: Math.min(map.getZoom(), 16),
        pitch: 56,
        bearing: map.getBearing() + 14,
        duration: 1300,
        easing: (t) => 1 - Math.pow(1 - t, 4),
      })
    }
  }, [selected])

  useEffect(() => {
    const map = mapRef.current
    if (!map || !map.isStyleLoaded()) return
    map.setConfigProperty('basemap', 'lightPreset', light)
  }, [light])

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
