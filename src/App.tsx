import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Map as MapboxMap } from 'mapbox-gl'
import MapView, { type AddAt } from './components/MapView'
import { SearchPill, type Chip } from './components/SearchPill'
import { ThemeSwitch, MapControls, Toast, TopActions, type Popover } from './components/Controls'
import { PlacePanel } from './components/PlacePanel'
import { MeasureTool } from './components/MeasureTool'
import { InspectTool } from './components/InspectTool'
import type { Target as InspectTarget } from './inspect'
import { TrailsLayer } from './components/TrailsLayer'
import { ShareTrailDialog, TrailCard, TrailEditor, type TrailDraft } from './components/Trails'
import type { LngLat } from './measure'
import { AccountMenu } from './components/AccountMenu'
import { ListDialog, ListPicker, PlaceEditor, SharePlaceDialog } from './components/Dialogs'
import { categoriesIn, PIN_COLORS, SHOWCASE, type Place } from './places'
import { useAccount } from './account'
import { useShowOnMap } from './climbing'
import { ClimbingLayer } from './components/ClimbingLayer'
import { ShowOnMap } from './components/ShowOnMap'

/** UI chrome theme (bottom-left switch). */
export type UiTheme = 'light' | 'dark'
/** Basemap `lightPreset` (Layers popover). */
export type MapLight = 'day' | 'night'
/** What the satellite basemap draws over the imagery (Layers popover, satellite only). */
export type SatLayers = { roads: boolean; labels: boolean; borders: boolean }
export type MapType = 'map' | 'satellite' | 'google'

export type Dialog =
  | { type: 'editPlace'; place?: Place; at?: AddAt }
  | { type: 'sharePlace'; placeId: string }
  | { type: 'lists'; placeId: string }
  | { type: 'list'; listId: string }
  | ({ type: 'trail' } & TrailDraft)
  | { type: 'shareTrail'; trailId: string }

function stored<T extends string>(key: string, fallback: T, allowed: readonly T[]): T {
  const v = localStorage.getItem(key) as T | null
  return v && allowed.includes(v) ? v : fallback
}

/** The old single `maper.light` preset (dawn/day/dusk/night) seeds both new settings once. */
const legacyDark = (() => {
  const v = localStorage.getItem('maper.light')
  return v ? v === 'dusk' || v === 'night' : true
})()

function storedSatLayers(): SatLayers {
  const all = { roads: true, labels: true, borders: true }
  try {
    const v = JSON.parse(localStorage.getItem('maper.satLayers') ?? 'null')
    return v && typeof v === 'object' ? { roads: v.roads !== false, labels: v.labels !== false, borders: v.borders !== false } : all
  } catch {
    return all
  }
}

/** Trails hidden from the map (Show on map): a stable empty list. */
const NO_TRAILS: never[] = []

export default function App() {
  const account = useAccount()
  const { places, lists } = account
  // Layers → Show on map: which pins, trails and climbing spots are drawn.
  const [show, setShow] = useShowOnMap()
  const [map, setMap] = useState<MapboxMap | null>(null)
  const [selected, setSelected] = useState<Place | null>(null)
  const [uiTheme, setUiTheme] = useState<UiTheme>(() => stored<UiTheme>('maper.theme', legacyDark ? 'dark' : 'light', ['light', 'dark']))
  const [mapLight, setMapLight] = useState<MapLight>(() => stored<MapLight>('maper.mapLight', legacyDark ? 'night' : 'day', ['day', 'night']))
  const [satLayers, setSatLayers] = useState<SatLayers>(storedSatLayers)
  const [filter, setFilter] = useState<string | null>(null)
  const [mapType, setMapType] = useState<MapType>(() => stored<MapType>('maper.mapType', 'satellite', ['map', 'satellite', 'google']))
  const [terrain, setTerrain] = useState(() => localStorage.getItem('maper.terrain') !== 'off')
  const [toast, setToast] = useState<string | null>(null)
  const [popover, setPopover] = useState<Popover>(null)
  const [dialog, setDialog] = useState<Dialog | null>(null)
  const [measuring, setMeasuring] = useState(false)
  // Inspect mode and the spot being inspected (cleared first by Escape, then the mode).
  const [inspecting, setInspecting] = useState(false)
  const [inspectAt, setInspectAt] = useState<InspectTarget | null>(null)
  // Trails: the open trail card (`fly` set = fly the camera to it) and a trail route being edited in measure mode.
  const [trailOpen, setTrailOpen] = useState<{ id: string; fly: number } | null>(null)
  const [routeEdit, setRouteEdit] = useState<{ key: number; id: string; name: string; points: LngLat[]; closed: boolean } | null>(null)
  const toastTimer = useRef<number | undefined>(undefined)

  const showToast = useCallback((m: string) => {
    window.clearTimeout(toastTimer.current)
    setToast(m)
    toastTimer.current = window.setTimeout(() => setToast(null), 2600)
  }, [])

  useEffect(() => localStorage.setItem('maper.mapType', mapType), [mapType])
  useEffect(() => localStorage.setItem('maper.theme', uiTheme), [uiTheme])
  useEffect(() => localStorage.setItem('maper.mapLight', mapLight), [mapLight])
  useEffect(() => localStorage.setItem('maper.satLayers', JSON.stringify(satLayers)), [satLayers])
  // Both new keys are written by now, so the legacy one has done its job.
  useEffect(() => localStorage.removeItem('maper.light'), [])
  useEffect(() => localStorage.setItem('maper.terrain', terrain ? 'on' : 'off'), [terrain])

  // Keep the open place in step with reloads (edits, shares); close it if it's gone.
  useEffect(() => {
    setSelected((s) => (s ? (places.find((p) => p.id === s.id) ?? null) : s))
  }, [places])

  // Open a just-saved place once the reload that contains it has landed.
  const [pendingOpen, setPendingOpen] = useState<string | null>(null)
  useEffect(() => {
    const p = pendingOpen && places.find((x) => x.id === pendingOpen)
    if (!p) return
    setPendingOpen(null)
    setSelected(p)
  }, [places, pendingOpen])

  // Signing in or out swaps the whole set of places and lists: reset what pointed into the old set.
  useEffect(() => {
    setFilter(null)
    setDialog(null)
    setSelected(null)
  }, [account.userId])

  // Deep link: /?place=<id> opens that place once the map and the places are ready.
  const deepLinked = useRef(false)
  useEffect(() => {
    if (!map || !account.ready || deepLinked.current) return
    deepLinked.current = true
    const id = new URLSearchParams(location.search).get('place')
    if (!id) return
    const place = places.find((p) => p.id === id)
    // Wait for the intro flight to settle, then a frame more, before starting the next flight.
    if (place) map.once('moveend', () => requestAnimationFrame(() => setSelected(place)))
    else showToast(account.signedIn ? 'That place isn’t shared with you' : 'Sign in to open that place')
  }, [map, account.ready, account.signedIn, places, showToast])

  const origin = useCallback((): [number, number] | null => {
    if (!map) return null
    const c = map.getCenter()
    return [c.lng, c.lat]
  }, [map])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      if (dialog) setDialog(null)
      else if (popover) setPopover(null)
      else if (inspectAt) setInspectAt(null)
      else if (inspecting) setInspecting(false)
      else if (measuring) setMeasuring(false)
      else if (trailOpen) setTrailOpen(null)
      else setSelected(null)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [dialog, popover, measuring, trailOpen, inspecting, inspectAt])

  // Inspect and measure are exclusive: turning one on turns the other off. Leaving inspect drops its card.
  useEffect(() => {
    if (measuring) setInspecting(false)
  }, [measuring])
  useEffect(() => {
    if (inspecting) setMeasuring(false)
    else setInspectAt(null)
  }, [inspecting])

  // A trail card shares the screen with neither a place nor measuring; leaving measure mode ends a route edit.
  const openTrail = account.trails.find((t) => t.id === trailOpen?.id) ?? null
  const showTrail = useCallback((id: string | null, fly = false) => {
    setTrailOpen(id ? { id, fly: fly ? Date.now() : 0 } : null)
    if (id) setSelected(null)
  }, [])
  useEffect(() => {
    if (selected) setTrailOpen(null)
  }, [selected])
  useEffect(() => {
    if (measuring) setTrailOpen(null)
    else setRouteEdit(null)
  }, [measuring])
  const saveAsTrail = useCallback(
    (s: { points: LngLat[]; closed: boolean }) => {
      if (!account.signedIn) {
        showToast('Sign in to save trails')
        setPopover('account')
        return
      }
      setDialog({ type: 'trail', points: s.points, closed: s.closed, trailId: routeEdit?.id })
    },
    [account.signedIn, showToast, routeEdit?.id],
  )

  // Chips: who it's from, then lists, then categories.
  const chips = useMemo<Chip[]>(() => {
    const out: Chip[] = []
    if (account.signedIn) {
      if (places.some((p) => p.kind === 'shared')) {
        out.push({ id: 'mine', label: 'Mine', icon: 'person' }, { id: 'shared', label: 'Shared with me', icon: 'group' })
      }
      for (const l of lists) out.push({ id: `list:${l.id}`, label: l.name, icon: l.mine ? l.icon : 'folder_shared', color: l.color })
    }
    for (const c of categoriesIn(places)) out.push({ id: `cat:${c.id}`, label: c.label, icon: c.icon })
    return out
  }, [account.signedIn, places, lists])

  // A filter whose list or category disappeared falls back to everything.
  const activeFilter = filter && chips.some((c) => c.id === filter) ? filter : null
  const predicate = useMemo(() => {
    if (!activeFilter) return null
    if (activeFilter === 'mine') return (p: Place) => p.kind === 'mine'
    if (activeFilter === 'shared') return (p: Place) => p.kind === 'shared'
    if (activeFilter.startsWith('list:')) {
      const ids = new Set(lists.find((l) => `list:${l.id}` === activeFilter)?.placeIds)
      return (p: Place) => ids.has(p.id)
    }
    const cat = activeFilter.slice(4)
    return (p: Place) => p.category.id === cat
  }, [activeFilter, lists])
  // Pins on the map: the chip filter, then the Show on map toggles (search still finds hidden places).
  const pinFilter = useMemo(() => {
    if (!account.signedIn || (show.mine && show.shared)) return predicate
    return (p: Place) => (p.kind === 'mine' ? show.mine : p.kind === 'shared' ? show.shared : true) && (!predicate || predicate(p))
  }, [predicate, show.mine, show.shared, account.signedIn])

  const addAt = useCallback(
    (at: AddAt) => {
      if (!account.enabled) return
      if (!account.signedIn) {
        showToast('Sign in to add your own places')
        setPopover('account')
        return
      }
      setSelected(null)
      setDialog({ type: 'editPlace', at })
    },
    [account.enabled, account.signedIn, showToast],
  )

  const draft = dialog?.type === 'editPlace' && dialog.at ? { lngLat: dialog.at.lngLat, color: PIN_COLORS[5] } : null
  const open = selected !== null
  const close = () => setDialog(null)

  return (
    <div className={`app ${open ? 'is-open' : ''} ${map ? 'is-ready' : ''}`} data-theme={uiTheme}>
      <div className="map-shell">
        <MapView
          places={places}
          placesReady={account.ready}
          overviewKey={account.userId ?? 'guest'}
          selected={selected}
          draft={draft}
          onAddAt={addAt}
          mapLight={mapLight}
          satLayers={satLayers}
          mapType={mapType}
          terrain={terrain}
          filter={pinFilter}
          onReady={setMap}
          onSelect={setSelected}
        />
      </div>
      <div className="map-frame" aria-hidden="true" />
      <SearchPill places={places} chips={chips} origin={origin} filter={activeFilter} match={predicate} onFilter={setFilter} onPick={setSelected} signedIn={account.signedIn} />
      <TopActions
        map={map}
        mapType={mapType}
        onMapType={setMapType}
        terrain={terrain}
        onTerrain={setTerrain}
        mapLight={mapLight}
        onMapLight={setMapLight}
        satLayers={satLayers}
        onSatLayers={setSatLayers}
        focus={selected ?? places[0] ?? SHOWCASE[0]}
        showOnMap={<ShowOnMap show={show} onChange={setShow} signedIn={account.signedIn} />}
        popover={popover}
        onPopover={setPopover}
        avatar={account.profile ? (account.profile.display_name || account.profile.username).slice(0, 1).toUpperCase() : null}
        accountPanel={
          <AccountMenu
            account={account}
            open={popover === 'account'}
            onToast={showToast}
            onFilter={(f) => {
              setFilter(f)
              setPopover(null)
            }}
            onDialog={(d) => {
              setPopover(null)
              setDialog(d)
            }}
            onTrail={(id) => {
              setPopover(null)
              showTrail(id, true)
            }}
          />
        }
      />
      <ThemeSwitch value={uiTheme} onChange={setUiTheme} />
      <MapControls map={map} onToast={showToast} measuring={measuring} onMeasure={setMeasuring} inspecting={inspecting} onInspect={setInspecting} />
      <InspectTool map={map} active={inspecting} target={inspectAt} onTarget={setInspectAt} onExit={() => setInspecting(false)} onToast={showToast} />
      <MeasureTool map={map} active={measuring} onExit={() => setMeasuring(false)} onSave={saveAsTrail} seed={routeEdit} editing={routeEdit?.name ?? null} />
      <TrailsLayer map={map} trails={show.trails ? account.trails : NO_TRAILS} selectedId={openTrail?.id ?? null} interactive={!measuring && !inspecting} onPick={showTrail} />
      <ClimbingLayer
        map={map}
        account={account}
        show={show}
        interactive={!measuring && !inspecting}
        covered={selected !== null || openTrail !== null}
        onOpenPlace={setSelected}
        onToast={showToast}
      />
      <TrailCard
        trail={openTrail}
        fly={trailOpen?.fly ?? 0}
        map={map}
        account={account}
        onClose={() => setTrailOpen(null)}
        onEditRoute={(t) => {
          setRouteEdit({ key: Date.now(), id: t.id, name: t.name, points: t.points, closed: t.closed })
          setMeasuring(true)
          showToast(`Editing “${t.name}”: drag, add or remove points, then save`)
        }}
        onDetails={(t) => setDialog({ type: 'trail', points: t.points, closed: t.closed, trailId: t.id })}
        onShare={(t) => setDialog({ type: 'shareTrail', trailId: t.id })}
        onToast={showToast}
      />
      <PlacePanel
        place={selected}
        places={places}
        account={account}
        onClose={() => setSelected(null)}
        onPick={setSelected}
        onToast={showToast}
        onDialog={setDialog}
        onSignIn={() => setPopover('account')}
      />

      <PlaceEditor
        open={dialog?.type === 'editPlace'}
        dialog={dialog?.type === 'editPlace' ? dialog : null}
        account={account}
        onClose={close}
        onToast={showToast}
        onSaved={(id) => {
          close()
          setPendingOpen(id)
        }}
        onDeleted={() => {
          close()
          setSelected(null)
        }}
      />
      <SharePlaceDialog open={dialog?.type === 'sharePlace'} placeId={dialog?.type === 'sharePlace' ? dialog.placeId : null} account={account} onClose={close} onToast={showToast} />
      <ListPicker open={dialog?.type === 'lists'} placeId={dialog?.type === 'lists' ? dialog.placeId : null} account={account} onClose={close} onToast={showToast} />
      <ListDialog
        open={dialog?.type === 'list'}
        listId={dialog?.type === 'list' ? dialog.listId : null}
        account={account}
        onClose={close}
        onToast={showToast}
        onShow={(id) => {
          close()
          setFilter(`list:${id}`)
        }}
      />
      <TrailEditor
        open={dialog?.type === 'trail'}
        draft={dialog?.type === 'trail' ? dialog : null}
        account={account}
        onClose={close}
        onToast={showToast}
        onSaved={(id) => {
          close()
          setMeasuring(false)
          showTrail(id)
        }}
      />
      <ShareTrailDialog open={dialog?.type === 'shareTrail'} trailId={dialog?.type === 'shareTrail' ? dialog.trailId : null} account={account} onClose={close} onToast={showToast} />
      <Toast message={toast} />
    </div>
  )
}
