import { useEffect, useRef, useState } from 'react'
import mapboxgl from 'mapbox-gl'
import { Glass, Icon } from './Glass'
import type { LightPreset, MapType } from '../App'
import { staticImage, type Place } from '../places'
import { googleThumb } from '../googleTiles'

type MapTypeOption = { id: MapType; label: string; thumb: (p: Place) => string; local?: boolean }
const thumb = (style: string) => (p: Place) => staticImage(p, { style, zoom: 13.2, pitch: 0, w: 160, h: 120 })
const MAP_TYPES: MapTypeOption[] = [
  { id: 'satellite', label: 'Satellite', thumb: thumb('mapbox/satellite-streets-v12') },
  { id: 'map', label: 'Map', thumb: thumb('mapbox/standard') },
  // Local dev only (see googleTiles.ts); filtered out of production builds.
  ...(import.meta.env.DEV ? [{ id: 'google' as const, label: 'Google', thumb: (p: Place) => googleThumb(p.lngLat), local: true }] : []),
]

type TopProps = {
  map: mapboxgl.Map | null
  onToast: (m: string) => void
  mapType: MapType
  onMapType: (t: MapType) => void
  terrain: boolean
  onTerrain: (on: boolean) => void
  focus: Place
}

export function TopActions({ map, onToast, mapType, onMapType, terrain, onTerrain, focus }: TopProps) {
  const [is3d, setIs3d] = useState(true)
  const [layersOpen, setLayersOpen] = useState(false)
  const wrap = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!map) return
    const sync = () => setIs3d(map.getPitch() > 8)
    map.on('pitchend', sync)
    return () => {
      map.off('pitchend', sync)
    }
  }, [map])

  useEffect(() => {
    if (!layersOpen) return
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !wrap.current?.contains(e.target as Node)) setLayersOpen(false)
    }
    window.addEventListener('pointerdown', close)
    window.addEventListener('keydown', close)
    return () => {
      window.removeEventListener('pointerdown', close)
      window.removeEventListener('keydown', close)
    }
  }, [layersOpen])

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
          onClick={() => setLayersOpen((v) => !v)}
        >
          <Icon name="layers" fill={layersOpen} />
        </button>
        <span className="divider" />
        <button className="avatar" aria-label="Account" title="Account" onClick={() => onToast('Accounts are coming soon')}>
          <Icon name="person" fill />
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
              <span>
                {t.label}
                {t.local && <em className="local-tag">local</em>}
              </span>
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
      </Glass>
    </div>
  )
}

const PRESETS: { id: LightPreset; icon: string; label: string }[] = [
  { id: 'dawn', icon: 'wb_twilight', label: 'Dawn' },
  { id: 'day', icon: 'light_mode', label: 'Day' },
  { id: 'dusk', icon: 'routine', label: 'Dusk' },
  { id: 'night', icon: 'dark_mode', label: 'Night' },
]

export function LightSwitch({ value, onChange }: { value: LightPreset; onChange: (v: LightPreset) => void }) {
  const index = PRESETS.findIndex((p) => p.id === value)
  return (
    <Glass className="pill segmented float float--bl" bezel={16} refraction={32} style={{ ['--i' as string]: index }}>
      <span className="seg-thumb" aria-hidden="true" />
      {PRESETS.map((p) => (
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

export function MapControls({ map, onToast }: { map: mapboxgl.Map | null; onToast: (m: string) => void }) {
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

  return (
    <Glass className="pill float float--br" bezel={16} refraction={32}>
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
