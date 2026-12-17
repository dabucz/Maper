import { useCallback, useEffect, useRef, useState } from 'react'
import type { Map as MapboxMap } from 'mapbox-gl'
import MapView from './components/MapView'
import { SearchPill } from './components/SearchPill'
import { LightSwitch, MapControls, Toast, TopActions } from './components/Controls'
import { PlacePanel } from './components/PlacePanel'
import { PLACES, type Place } from './places'

export type LightPreset = 'dawn' | 'day' | 'dusk' | 'night'
export type MapType = 'map' | 'satellite' | 'google'

function stored<T extends string>(key: string, fallback: T, allowed: readonly T[]): T {
  const v = localStorage.getItem(key) as T | null
  return v && allowed.includes(v) ? v : fallback
}

export default function App() {
  const [map, setMap] = useState<MapboxMap | null>(null)
  const [selected, setSelected] = useState<Place | null>(null)
  const [light, setLight] = useState<LightPreset>(() => stored('maper.light', 'night', ['dawn', 'day', 'dusk', 'night']))
  const [filter, setFilter] = useState<string | null>(null)
  const [mapType, setMapType] = useState<MapType>(() => stored<MapType>('maper.mapType', 'satellite', import.meta.env.DEV ? ['map', 'satellite', 'google'] : ['map', 'satellite']))
  const [terrain, setTerrain] = useState(() => localStorage.getItem('maper.terrain') !== 'off')
  const [toast, setToast] = useState<string | null>(null)
  const toastTimer = useRef<number | undefined>(undefined)

  const showToast = useCallback((m: string) => {
    window.clearTimeout(toastTimer.current)
    setToast(m)
    toastTimer.current = window.setTimeout(() => setToast(null), 2600)
  }, [])

  useEffect(() => localStorage.setItem('maper.mapType', mapType), [mapType])
  useEffect(() => localStorage.setItem('maper.light', light), [light])
  useEffect(() => localStorage.setItem('maper.terrain', terrain ? 'on' : 'off'), [terrain])

  // Deep link: /?place=<id> opens that place once the map is ready.
  useEffect(() => {
    if (!map) return
    const id = new URLSearchParams(location.search).get('place')
    const place = PLACES.find((p) => p.id === id)
    // Wait for the intro flight to settle, then a frame more, before starting the next flight.
    if (place) map.once('moveend', () => requestAnimationFrame(() => setSelected(place)))
  }, [map])

  const origin = useCallback((): [number, number] | null => {
    if (!map) return null
    const c = map.getCenter()
    return [c.lng, c.lat]
  }, [map])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSelected(null)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const theme = light === 'day' || light === 'dawn' ? 'light' : 'dark'
  const open = selected !== null

  return (
    <div className={`app ${open ? 'is-open' : ''} ${map ? 'is-ready' : ''}`} data-theme={theme}>
      <div className="map-shell">
        <MapView selected={selected} light={light} mapType={mapType} terrain={terrain} filter={filter} onReady={setMap} onSelect={setSelected} />
      </div>
      <div className="map-frame" aria-hidden="true" />
      <SearchPill places={PLACES} origin={origin} filter={filter} onFilter={setFilter} onPick={setSelected} />
      <TopActions
        map={map}
        onToast={showToast}
        mapType={mapType}
        onMapType={setMapType}
        terrain={terrain}
        onTerrain={setTerrain}
        focus={selected ?? PLACES[0]}
      />
      <LightSwitch value={light} onChange={setLight} />
      <MapControls map={map} onToast={showToast} />
      <PlacePanel place={selected} onClose={() => setSelected(null)} onPick={setSelected} onToast={showToast} />
      <Toast message={toast} />
    </div>
  )
}
