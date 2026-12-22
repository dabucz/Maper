import { useEffect, useRef, useState, type ReactNode } from 'react'
import mapboxgl from 'mapbox-gl'
import { Glass, Icon } from './Glass'
import type { MapLight, MapType, SatLayers, UiTheme } from '../App'
import { staticImage, type Place } from '../places'
import { googleThumb } from '../googleTiles'

type MapTypeOption = { id: MapType; label: string; thumb: (p: Place) => string }
const thumb = (style: string) => (p: Place) => staticImage(p, { style, zoom: 13.2, pitch: 0, w: 160, h: 120 })
const MAP_TYPES: MapTypeOption[] = [
  { id: 'satellite', label: 'Satellite', thumb: thumb('mapbox/satellite-streets-v12') },
  { id: 'map', label: 'Map', thumb: thumb('mapbox/standard') },
  // Google's own imagery (see googleTiles.ts).
  { id: 'google', label: 'Google', thumb: (p: Place) => googleThumb(p.lngLat) },
]

export type Popover = 'layers' | 'account' | null

type TopProps = {
  map: mapboxgl.Map | null
  popover: Popover
  onPopover: (p: Popover) => void
  /** Initial of the signed-in user, or null when signed out. */
  avatar: string | null
  accountPanel: ReactNode
  mapType: MapType
  onMapType: (t: MapType) => void
  terrain: boolean
  onTerrain: (on: boolean) => void
  mapLight: MapLight
  onMapLight: (l: MapLight) => void
  satLayers: SatLayers
  onSatLayers: (s: SatLayers) => void
  focus: Place
  /** "Show on map" section (ShowOnMap.tsx), last in the Layers popover. */
  showOnMap?: ReactNode
}

const MAP_LIGHTS: { id: MapLight; icon: string; label: string }[] = [
  { id: 'day', icon: 'sunny', label: 'Day' },
  { id: 'night', icon: 'clear_night', label: 'Night' },
]

const SAT_LAYERS: { id: keyof SatLayers; icon: string; label: string }[] = [
  { id: 'roads', icon: 'route', label: 'Roads' },
  { id: 'labels', icon: 'match_case', label: 'Names' },
  { id: 'borders', icon: 'border_style', label: 'Borders' },
]

export function TopActions({ map, popover, onPopover, avatar, accountPanel, mapType, onMapType, terrain, onTerrain, mapLight, onMapLight, satLayers, onSatLayers, focus, showOnMap }: TopProps) {
  const [is3d, setIs3d] = useState(true)
  // Light presets and overlays belong to the Mapbox Standard styles; the Google raster tiles have neither.
  const hasLight = mapType !== 'google'
  const isSatellite = mapType === 'satellite'
  const overlays = satLayers.roads || satLayers.labels || satLayers.borders
  const layersOpen = popover === 'layers'
  const wrap = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!map) return
    const sync = () => setIs3d(map.getPitch() > 8)
    map.on('pitchend', sync)
    return () => {
      map.off('pitchend', sync)
    }
  }, [map])

  // Click outside closes the open popover (Escape is handled by App).
  useEffect(() => {
    if (!popover) return
    const close = (e: Event) => {
      if (!wrap.current?.contains(e.target as Node)) onPopover(null)
    }
    window.addEventListener('pointerdown', close)
    return () => window.removeEventListener('pointerdown', close)
  }, [popover, onPopover])

  return (
    <div className="top-actions float float--tr" ref={wrap}>
      <Glass className="pill" bezel={16} refraction={32}>
        <button
          className={`icon-btn ${is3d ? 'is-on' : ''}`}
          aria-label="Toggle 3D"
          title="3D view"
          onClick={() => map?.easeTo({ pitch: is3d ? 0 : 60, duration: 900 })}
        >
          <Icon name="view_in_ar" fill={is3d} />
        </button>
        <button
          className={`icon-btn ${layersOpen ? 'is-on' : ''}`}
          aria-label="Layers"
          aria-expanded={layersOpen}
          title="Layers"
          onClick={() => onPopover(layersOpen ? null : 'layers')}
        >
          <Icon name="layers" fill={layersOpen} />
        </button>
        <span className="divider" />
        <button
          className={`avatar ${avatar ? 'is-signed-in' : ''} ${popover === 'account' ? 'is-on' : ''}`}
          aria-label="Account"
          aria-expanded={popover === 'account'}
          title="Account"
          onClick={() => onPopover(popover === 'account' ? null : 'account')}
        >
          {avatar ? <span className="avatar-initial">{avatar}</span> : <Icon name="person" fill />}
        </button>
      </Glass>

      <Glass className={`layers ${layersOpen ? 'is-open' : ''}`} bezel={20} refraction={40} inert={!layersOpen}>
        <div className="layers-head">Map type</div>
        <div className="layers-types" style={{ ['--n' as string]: MAP_TYPES.length }}>
          {MAP_TYPES.map((t, i) => (
            <button
              key={t.id}
              className={`layer-card ${mapType === t.id ? 'is-on' : ''}`}
              style={{ ['--i' as string]: i }}
              onClick={() => onMapType(t.id)}
              aria-pressed={mapType === t.id}
            >
              <img src={t.thumb(focus)} alt="" />
              <span>{t.label}</span>
            </button>
          ))}
        </div>
        {/* The basemap's own light, independent of the UI theme. */}
        <div
          className={`light-seg ${hasLight ? '' : 'is-disabled'}`}
          role="group"
          aria-label="Map light"
          title={hasLight ? undefined : 'Not available for Google tiles'}
          inert={!hasLight}
          style={{ ['--i' as string]: mapLight === 'night' ? 1 : 0 }}
        >
          <span className="light-seg-thumb" aria-hidden="true" />
          {MAP_LIGHTS.map((l) => (
            <button key={l.id} className={l.id === mapLight ? 'is-on' : ''} onClick={() => onMapLight(l.id)} aria-pressed={l.id === mapLight} title={`${l.label} map`}>
              <Icon name={l.icon} fill={l.id === mapLight} />
              {l.label}
            </button>
          ))}
        </div>
        <button className="layer-toggle" onClick={() => onTerrain(!terrain)} aria-pressed={terrain}>
          <Icon name="landscape" fill={terrain} />
          <span className="grow">3D terrain</span>
          <span className={`switch ${terrain ? 'is-on' : ''}`}>
            <span className="switch-thumb">{terrain && <Icon name="check" />}</span>
          </span>
        </button>
        {/* Satellite only: what's drawn over the imagery. Off everywhere means clean imagery. */}
        <div className={`layer-collapse ${isSatellite ? 'is-open' : ''}`} inert={!isSatellite}>
          <div className="layer-collapse-inner">
            <button
              className="layer-toggle"
              onClick={() => onSatLayers({ roads: !overlays, labels: !overlays, borders: !overlays })}
              aria-pressed={overlays}
            >
              <Icon name={overlays ? 'label' : 'label_off'} fill={overlays} />
              <span className="grow">Labels &amp; roads</span>
              <span className={`switch ${overlays ? 'is-on' : ''}`}>
                <span className="switch-thumb">{overlays && <Icon name="check" />}</span>
              </span>
            </button>
            <div className="layer-chips">
              {SAT_LAYERS.map((l) => (
                <button
                  key={l.id}
                  className={`chip ${satLayers[l.id] ? 'is-on' : ''}`}
                  onClick={() => onSatLayers({ ...satLayers, [l.id]: !satLayers[l.id] })}
                  aria-pressed={satLayers[l.id]}
                >
                  <Icon name={satLayers[l.id] ? 'check' : l.icon} />
                  {l.label}
                </button>
              ))}
            </div>
          </div>
        </div>
        {showOnMap}
      </Glass>
      {accountPanel}
    </div>
  )
}

const THEMES: { id: UiTheme; icon: string; label: string }[] = [
  { id: 'light', icon: 'light_mode', label: 'Light theme' },
  { id: 'dark', icon: 'dark_mode', label: 'Dark theme' },
]

/** Light / dark for the app chrome only; the map's own light lives in the Layers popover. */
export function ThemeSwitch({ value, onChange }: { value: UiTheme; onChange: (v: UiTheme) => void }) {
  const index = THEMES.findIndex((p) => p.id === value)
  return (
    <Glass className="pill segmented theme-switch float float--bl" bezel={16} refraction={32} style={{ ['--i' as string]: index }} role="group" aria-label="Interface theme">
      <span className="seg-thumb" aria-hidden="true" />
      {THEMES.map((p) => (
        <button
          key={p.id}
          className={`seg ${p.id === value ? 'is-on' : ''}`}
          onClick={() => onChange(p.id)}
          aria-pressed={p.id === value}
          title={p.label}
        >
          <Icon name={p.icon} fill={p.id === value} />
        </button>
      ))}
    </Glass>
  )
}

type MapControlsProps = {
  map: mapboxgl.Map | null
  onToast: (m: string) => void
  measuring: boolean
  onMeasure: (on: boolean) => void
  inspecting: boolean
  onInspect: (on: boolean) => void
}

export function MapControls({ map, onToast, measuring, onMeasure, inspecting, onInspect }: MapControlsProps) {
  const needle = useRef<HTMLSpanElement>(null)
  const me = useRef<mapboxgl.Marker | null>(null)
  const [locating, setLocating] = useState(false)

  useEffect(() => {
    if (!map) return
    const sync = () => {
      if (needle.current) {
        needle.current.style.transform = `rotateX(${map.getPitch() * 0.6}deg) rotate(${-map.getBearing()}deg)`
      }
    }
    sync()
    map.on('rotate', sync)
    map.on('pitch', sync)
    return () => {
      map.off('rotate', sync)
      map.off('pitch', sync)
    }
  }, [map])

  const locate = () => {
    if (!map || !navigator.geolocation) return onToast('Location is not available')
    setLocating(true)
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocating(false)
        const ll: [number, number] = [pos.coords.longitude, pos.coords.latitude]
        if (!me.current) {
          const el = document.createElement('div')
          el.className = 'me-dot'
          me.current = new mapboxgl.Marker({ element: el })
        }
        me.current.setLngLat(ll).addTo(map)
        map.flyTo({ center: ll, zoom: 16, duration: 2200, essential: true })
      },
      () => {
        setLocating(false)
        onToast('Couldn’t get your location')
      },
      { enableHighAccuracy: true, timeout: 10000 },
    )
  }

  // Map tools (measure, inspect) get their own small pill: beside the controls on desktop, a row up on phones.
  return (
    <div className="map-controls float float--br">
      <Glass className="pill tools-pill" bezel={16} refraction={32} role="group" aria-label="Map tools">
        <button
          className={`icon-btn ${measuring ? 'is-on' : ''}`}
          aria-label="Measure distance"
          aria-pressed={measuring}
          title="Measure distance"
          onClick={() => onMeasure(!measuring)}
        >
          <Icon name="straighten" fill={measuring} />
        </button>
        <button
          className={`icon-btn ${inspecting ? 'is-on' : ''}`}
          aria-label="Inspect the map"
          aria-pressed={inspecting}
          title="Inspect: click anything for its name, elevation and Wikipedia article"
          onClick={() => onInspect(!inspecting)}
        >
          <Icon name="travel_explore" fill={inspecting} />
        </button>
      </Glass>
      <Glass className="pill" bezel={16} refraction={32}>
        <button className="icon-btn" aria-label="Reset north" title="Reset north" onClick={() => map?.resetNorthPitch({ duration: 900 })}>
          <span className="compass" ref={needle}>
            <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
              <path d="M12 3l3.2 9H8.8z" fill="#f2564b" />
              <path d="M12 21l-3.2-9h6.4z" fill="currentColor" opacity=".55" />
            </svg>
          </span>
        </button>
        <button className={`icon-btn ${locating ? 'is-busy' : ''}`} aria-label="My location" title="My location" onClick={locate}>
          <Icon name="my_location" />
        </button>
        <span className="divider" />
        <button className="icon-btn" aria-label="Zoom out" onClick={() => map?.zoomOut({ duration: 350 })}>
          <Icon name="remove" />
        </button>
        <button className="icon-btn" aria-label="Zoom in" onClick={() => map?.zoomIn({ duration: 350 })}>
          <Icon name="add" />
        </button>
      </Glass>
    </div>
  )
}

export function Toast({ message }: { message: string | null }) {
  const [shown, setShown] = useState<string | null>(null)
  useEffect(() => {
    if (message) setShown(message)
  }, [message])
  return (
    <div className={`toast ${message ? 'is-on' : ''}`} role="status" aria-live="polite">
      {shown}
    </div>
  )
}
