import { useCallback, useEffect, useRef, useState } from 'react'
import type { Map as MapboxMap } from 'mapbox-gl'
import MapView from './components/MapView'
import { SearchPill } from './components/SearchPill'
import { LightSwitch, MapControls, Toast, TopActions } from './components/Controls'
import { PlacePanel } from './components/PlacePanel'
import { PLACES, type Place } from './places'

export type LightPreset = 'dawn' | 'day' | 'dusk' | 'night'

export default function App() {
  const [map, setMap] = useState<MapboxMap | null>(null)
  const [selected, setSelected] = useState<Place | null>(null)
  const [light, setLight] = useState<LightPreset>('night')
  const [toast, setToast] = useState<string | null>(null)
  const toastTimer = useRef<number | undefined>(undefined)

  const showToast = useCallback((m: string) => {
    window.clearTimeout(toastTimer.current)
    setToast(m)
    toastTimer.current = window.setTimeout(() => setToast(null), 2600)
  }, [])

  // Deep link: /?place=<id> opens that place once the map is ready.
  useEffect(() => {
    if (!map) return
    const id = new URLSearchParams(location.search).get('place')
    const place = PLACES.find((p) => p.id === id)
    if (place) setTimeout(() => setSelected(place), 1200)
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
        <MapView selected={selected} light={light} onReady={setMap} onSelect={setSelected} />
      </div>
      <div className="map-frame" aria-hidden="true" />
      <SearchPill places={PLACES} onPick={setSelected} />
      <TopActions map={map} onToast={showToast} />
      <LightSwitch value={light} onChange={setLight} />
      <MapControls map={map} onToast={showToast} />
      <PlacePanel place={selected} onClose={() => setSelected(null)} onToast={showToast} />
      <Toast message={toast} />
    </div>
  )
}
