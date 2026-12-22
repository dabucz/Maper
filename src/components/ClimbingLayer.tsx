import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { Map as MapboxMap, MapMouseEvent, Point } from 'mapbox-gl'
import { Glass, Icon } from './Glass'
import type { Account } from '../account'
import { cameraFor, type Place } from '../places'
import { isMeasuring } from '../measure'
import { isInspecting } from '../inspect'
import {
  CLIMB_HIT_LAYERS,
  KIND_ICON,
  KIND_LABEL,
  OSM_COPYRIGHT,
  alpskyVudceUrl,
  boxContains,
  climbSource,
  commonsPhoto,
  drawClimbIcon,
  fetchSpot,
  fetchSpots,
  gradeRange,
  hideClimbing,
  kindColor,
  kindsShown,
  openClimbingUrl,
  osmUrl,
  padBox,
  showClimbing,
  systemLabel,
  toFeatures,
  viewBox,
  wikipediaUrl,
  type Box,
  type Photo,
  type ShowOnMap,
  type Spot,
  type SpotKind,
  type SpotLite,
} from '../climbing'

type Props = {
  map: MapboxMap | null
  account: Account
  show: ShowOnMap
  /** False while another map mode (measuring, inspecting) owns clicks. */
  interactive: boolean
  /** True while the place panel or a trail card is open: the spot card makes way. */
  covered: boolean
  onOpenPlace: (p: Place) => void
  onToast: (m: string) => void
}

const PHONE = '(max-width: 760px)'
/** Debounce for viewport loads after the map settles. */
const DEBOUNCE = 280
/** From this zoom the server returns spots, not grid cells, so one request serves every deeper zoom. */
const POINTS_ZOOM = 9

type Open = { id: string; lite: Pick<SpotLite, 'kind' | 'name' | 'lng' | 'lat'> }

/**
 * The climbing overlay: loads spots for the viewport (debounced, cached, stale answers dropped), draws them as
 * map layers (re-added after style switches) and opens a card for the clicked spot. Signed-in only.
 */
export function ClimbingLayer({ map, account, show, interactive, covered, onOpenPlace, onToast }: Props) {
  const kinds = kindsShown(show)
  const kindsKey = kinds.join(',')
  const enabled = account.signedIn && kinds.length > 0
  const [open, setOpen] = useState<Open | null>(null)
  const live = useRef({ enabled, interactive, open, kinds })
  live.current = { enabled, interactive, open, kinds }
  /** Features on the map right now (all kinds the last answer had; filtered on toggle before the refetch lands). */
  const features = useRef<ReturnType<typeof toFeatures>>([])

  const visible = () => features.current.filter((f) => f.properties.kind === 'cluster' || live.current.kinds.includes(f.properties.kind as SpotKind))
  const draw = () => {
    if (map && live.current.enabled) showClimbing(map, visible(), live.current.open?.id ?? null)
  }

  // Layers, icons, clicks: for the map's lifetime.
  useEffect(() => {
    if (!map) return
    const restore = () => draw()
    map.on('style.load', restore)
    const onMissing = (e: { id: string }) => {
      drawClimbIcon(map, e.id)
    }
    map.on('styleimagemissing', onMissing)

    const canvas = map.getCanvas()
    const coarse = window.matchMedia('(pointer: coarse)').matches
    const usable = () => live.current.enabled && live.current.interactive && !isMeasuring(map) && !isInspecting(map)
    const hitAt = (p: Point) => {
      const layers = CLIMB_HIT_LAYERS.filter((id) => map.getLayer(id))
      if (!layers.length) return null
      const r = coarse ? 14 : 8
      const hits = map.queryRenderedFeatures(
        [
          [p.x - r, p.y - r],
          [p.x + r, p.y + r],
        ],
        { layers },
      ) as unknown as { properties: Record<string, unknown>; geometry: { coordinates: [number, number] } }[]
      // Nearest to the pointer wins.
      let best: (typeof hits)[number] | null = null
      let bestD = Infinity
      for (const h of hits) {
        const q = map.project(h.geometry.coordinates)
        const d = (q.x - p.x) ** 2 + (q.y - p.y) ** 2
        if (d < bestD) {
          best = h
          bestD = d
        }
      }
      return best
    }
    const onClick = (e: MapMouseEvent) => {
      if (!usable() || (e.originalEvent.target as HTMLElement).closest('.pin')) return
      const hit = hitAt(e.point)
      if (!hit) {
        if (live.current.open) setOpen(null)
        return
      }
      const p = hit.properties
      const at = hit.geometry.coordinates
      if (p.cluster_id != null) {
        climbSource(map)?.getClusterExpansionZoom(p.cluster_id as number, (err, z) => {
          if (!err && z != null) map.easeTo({ center: at, zoom: Math.min(z + 0.3, 16), duration: 650 })
        })
      } else if (p.kind === 'cluster') {
        map.easeTo({ center: at, zoom: Math.min(map.getZoom() + 2.2, POINTS_ZOOM + 1), duration: 700 })
      } else {
        setOpen({ id: p.id as string, lite: { kind: p.kind as SpotKind, name: (p.name as string) || null, lng: at[0], lat: at[1] } })
      }
    }
    let pointing = false
    const onHover = (e: MapMouseEvent) => {
      const over = usable() && hitAt(e.point) != null
      if (over === pointing) return
      pointing = over
      canvas.style.cursor = over ? 'pointer' : ''
    }
    map.on('click', onClick)
    map.on('mousemove', onHover)
    return () => {
      map.off('style.load', restore)
      map.off('styleimagemissing', onMissing)
      map.off('click', onClick)
      map.off('mousemove', onHover)
      if (pointing) canvas.style.cursor = ''
      hideClimbing(map)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map])

  // Viewport loading.
  const cache = useRef(new Map<string, ReturnType<typeof toFeatures>>())
  const last = useRef<{ z: number; kinds: string; box: Box } | null>(null)
  const seq = useRef(0)
  const credited = useRef(false)
  useEffect(() => {
    if (!map) return
    if (!enabled) {
      hideClimbing(map)
      features.current = []
      last.current = null
      setOpen(null)
      return
    }
    // Toggling a kind hides it at once; the refetch below brings fresh cluster counts.
    draw()
    let timer: number | undefined
    const load = async () => {
      const zoom = map.getZoom()
      const z = Math.min(Math.floor(zoom), POINTS_ZOOM)
      const view = viewBox(map)
      if (last.current && last.current.z === z && last.current.kinds === kindsKey && boxContains(last.current.box, view)) return
      // Pad by a third and snap to half a tile at this zoom, so small pans and zoom-ins need no new request.
      const box = padBox(view, 0.35, 180 / 2 ** Math.floor(zoom))
      const key = `${z}|${kindsKey}|${box.map((v) => v.toFixed(4)).join(',')}`
      const apply = (f: ReturnType<typeof toFeatures>) => {
        features.current = f
        last.current = { z, kinds: kindsKey, box }
        draw()
        creditOnce()
      }
      const hit = cache.current.get(key)
      if (hit) return apply(hit)
      const mine = ++seq.current
      const rows = await fetchSpots(box, z, live.current.kinds)
      if (!rows) return
      const f = toFeatures(rows)
      cache.current.set(key, f)
      if (cache.current.size > 40) cache.current.delete(cache.current.keys().next().value!)
      // A newer request was sent while this one was out: its answer wins.
      if (mine !== seq.current || !live.current.enabled) return
      apply(f)
    }
    // ODbL: the OpenStreetMap credit must be visible without interaction when the overlay appears, so open
    // the compact attribution once; it folds away again behind its (i) when the user pans.
    const creditOnce = () => {
      if (credited.current) return
      credited.current = true
      const attrib = map.getContainer().querySelector('.mapboxgl-ctrl-attrib.mapboxgl-compact')
      // Phones: the open attribution runs under the bottom chrome, so it stays behind its (i) (the card footer credits OSM).
      if (!attrib || window.matchMedia(PHONE).matches) return
      attrib.classList.add('mapboxgl-compact-show')
      attrib.querySelector('.mapboxgl-ctrl-attrib-button')?.setAttribute('aria-expanded', 'true')
      const fold = () => {
        attrib.classList.remove('mapboxgl-compact-show')
        attrib.querySelector('.mapboxgl-ctrl-attrib-button')?.setAttribute('aria-expanded', 'false')
      }
      window.setTimeout(() => map.once('dragstart', fold), 4000)
    }
    const onMoveEnd = () => {
      window.clearTimeout(timer)
      timer = window.setTimeout(load, DEBOUNCE)
    }
    load()
    map.on('moveend', onMoveEnd)
    return () => {
      window.clearTimeout(timer)
      map.off('moveend', onMoveEnd)
      seq.current++
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, enabled, kindsKey])

  // Highlight the open spot; drop the card when its kind is hidden, another mode takes over, or a panel opens.
  useEffect(draw, [open?.id]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (open && !kinds.includes(open.lite.kind as SpotKind)) setOpen(null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kindsKey])
  useEffect(() => {
    if (!interactive || covered) setOpen(null)
  }, [interactive, covered])
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(null)
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])

  if (!map || !open) return null
  return <SpotCard key={open.id} map={map} open={open} account={account} onClose={() => setOpen(null)} onOpen={setOpen} onOpenPlace={onOpenPlace} onToast={onToast} />
}

// ───────────────────────── Card ─────────────────────────

function usePhone() {
  const [phone, setPhone] = useState(() => window.matchMedia(PHONE).matches)
  useEffect(() => {
    const mq = window.matchMedia(PHONE)
    const sync = () => setPhone(mq.matches)
    mq.addEventListener('change', sync)
    return () => mq.removeEventListener('change', sync)
  }, [])
  return phone
}

/** OSM via_ferrata_scale as A–F ("3+" → "C+"); the import already did this for the spot's own range. */
function scaleLetter(raw: string | null) {
  if (!raw) return null
  const m = raw.trim().match(/^k?([0-6])([+-])?$/i)
  if (!m) return raw.toUpperCase()
  const n = Number(m[1])
  return (n === 0 ? 'Easy' : 'ABCDEF'[n - 1]) + (m[2] === '-' ? '−' : (m[2] ?? ''))
}

const fmtM = (m: number) => (m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${Math.round(m)} m`)
const SAVE_COLOR: Record<SpotKind, string> = { area: '#f57c00', crag: '#f57c00', boulder: '#ab47bc', ferrata: '#303f9f' }

function SpotCard({
  map,
  open,
  account,
  onClose,
  onOpen,
  onOpenPlace,
  onToast,
}: {
  map: MapboxMap
  open: Open
  account: Account
  onClose: () => void
  onOpen: (o: Open) => void
  onOpenPlace: (p: Place) => void
  onToast: (m: string) => void
}) {
  const phone = usePhone()
  const anchor = useRef<HTMLDivElement>(null)
  const [spot, setSpot] = useState<Spot | null | undefined>(undefined)
  const [parent, setParent] = useState<Spot | null>(null)
  const [photo, setPhoto] = useState<Photo | null | undefined>(undefined)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    let gone = false
    fetchSpot(open.id)
      .then((s) => {
        if (gone) return
        setSpot(s)
        if (s?.parent_id) fetchSpot(s.parent_id).then((p) => !gone && setParent(p), () => {})
        if (s?.image) commonsPhoto(s.image).then((p) => !gone && setPhoto(p))
        else setPhoto(null)
      })
      .catch(() => !gone && setSpot(null))
    return () => {
      gone = true
    }
  }, [open.id])

  // Desktop: beside the spot, kept between the top and bottom chrome, following the map (as the inspect card does).
  useLayoutEffect(() => {
    const el = anchor.current
    if (!el || phone) return
    const place = () => {
      const app = (el.offsetParent ?? document.body).getBoundingClientRect()
      const box = map.getContainer().getBoundingClientRect()
      const p = map.project([open.lite.lng, open.lite.lat])
      const x = box.left + p.x
      const y = box.top + p.y
      const top = box.top + 84
      const bottom = box.bottom - 92
      el.style.setProperty('--climb-max', `${Math.max(220, bottom - top)}px`)
      const w = el.offsetWidth
      const h = el.offsetHeight
      const gap = 22
      let left = x + gap + w <= box.right - 16 ? x + gap : x - gap - w >= box.left + 16 ? x - gap - w : Math.min(Math.max(x - w / 2, box.left + 16), box.right - 16 - w)
      let tp = y - h * 0.3
      if (left === x - w / 2) tp = y - gap - h >= top ? y - gap - h : y + gap
      left = Math.round(left - app.left)
      tp = Math.min(Math.max(tp, top), Math.max(top, bottom - h))
      el.style.transform = `translate3d(${left}px, ${Math.round(tp - app.top)}px, 0)`
    }
    place()
    map.on('move', place)
    window.addEventListener('resize', place)
    const ro = new ResizeObserver(place)
    ro.observe(el)
    return () => {
      map.off('move', place)
      window.removeEventListener('resize', place)
      ro.disconnect()
    }
  }, [map, open, phone])

  // Phone: keep the spot clear of the sheet.
  useEffect(() => {
    if (!phone) return
    const h = map.getContainer().clientHeight
    const y = map.project([open.lite.lng, open.lite.lat]).y
    const bottom = h - window.innerHeight * 0.6 - 20
    const top = 130
    if (y > bottom - 20 || y < top) map.panBy([0, y - (top + bottom) / 2], { duration: 500 })
  }, [map, open, phone])

  const kind = spot?.kind ?? (open.lite.kind as SpotKind)
  const name = spot?.name ?? open.lite.name
  const title = name || `Unnamed ${KIND_LABEL[kind].toLowerCase()}`
  const saved = useMemo(() => account.places.find((p) => p.kind === 'mine' && p.sourceId === open.id) ?? null, [account.places, open.id])
  const grade = spot ? gradeRange(spot) : null
  const isFerrata = kind === 'ferrata'
  const gradeCaption = spot?.grade_system ? (isFerrata ? 'Via ferrata, A–F' : systemLabel(spot.grade_system)) : null
  const length = spot && (spot.length_max || spot.length_min) ? (spot.length_min && spot.length_max && spot.length_min !== spot.length_max ? `${Math.round(spot.length_min)}–${fmtM(spot.length_max)}` : fmtM((spot.length_max ?? spot.length_min)!)) : null
  const wiki = wikipediaUrl(spot?.tags.wikipedia)

  const save = async () => {
    if (!spot || saving) return
    if (saved) return onOpenPlace(saved)
    setSaving(true)
    const lngLat: [number, number] = [spot.lng, spot.lat]
    const h = map.queryTerrainElevation(lngLat, { exaggerated: false })
    const lines = [
      grade && `Grade: ${isFerrata ? `${spot.grade_max} (hardest section${spot.grade_min && spot.grade_min !== spot.grade_max ? `, easiest ${spot.grade_min}` : ''}; via ferrata A–F)` : `${systemLabel(spot.grade_system)} ${grade}`}`,
      spot.route_count ? `${spot.route_count} routes mapped in OpenStreetMap` : null,
      spot.rock && `Rock: ${spot.rock}`,
      length && `${isFerrata ? 'Mapped length' : 'Length'}: ${length}`,
      parent?.name && `Area: ${parent.name}`,
      '',
      `From OpenStreetMap (© OpenStreetMap contributors, ODbL): ${osmUrl(spot.id)}`,
      `OpenClimbing: ${openClimbingUrl(spot.id)}`,
    ].filter((l): l is string => typeof l === 'string')
    const { error } = await account.savePlace({
      name: title.slice(0, 120),
      notes: lines.join('\n').slice(0, 4000),
      lngLat,
      elevation: h == null ? null : Math.round(h),
      color: SAVE_COLOR[kind],
      categoryId: 'climbing',
      camera: cameraFor(lngLat, 15.5, map.getBearing(), 55, map.getContainer().clientHeight),
      sourceId: spot.id,
    })
    setSaving(false)
    onToast(error ? `Couldn’t save: ${error}` : `Saved “${title}” to your places`)
  }

  const openParent = () => {
    if (!parent) return
    map.easeTo({ center: [parent.lng, parent.lat], zoom: Math.max(map.getZoom() - 1, 12), duration: 800 })
    onOpen({ id: parent.id, lite: { kind: parent.kind, name: parent.name, lng: parent.lng, lat: parent.lat } })
  }

  const card = (
    <Glass className={`climb-card ${phone ? 'is-sheet' : ''}`} bezel={20} refraction={40} role="dialog" aria-label={title}>
      <div className="climb-scroll">
        <header className="climb-head">
          <span className={`climb-badge climb-badge--${kind}`} style={{ ['--c' as string]: kindColor(kind, spot?.grade_max ?? null) }}>
            <Icon name={KIND_ICON[kind]} fill />
          </span>
          <div className="climb-titles">
            <div className="climb-kind">
              {KIND_LABEL[kind]}
              {spot?.country && <span className="climb-country">{spot.country.toUpperCase()}</span>}
            </div>
            <h2 className="climb-title">{title}</h2>
            {spot?.name_alt && <div className="climb-alt">{spot.name_alt}</div>}
          </div>
          <button className="icon-btn sm climb-close" onClick={onClose} aria-label="Close" title="Close (Esc)">
            <Icon name="close" />
          </button>
        </header>

        <div className="climb-stats">
          <div className={`climb-grade ${grade ? '' : 'is-empty'}`}>
            <strong>{spot === undefined ? <span className="skeleton" style={{ width: 60, height: 16 }} /> : isFerrata ? (spot?.grade_max ?? '–') : (grade ?? '–')}</strong>
            <span>{spot === undefined ? 'Grade' : (gradeCaption ?? 'No grade mapped')}</span>
            {isFerrata && spot?.grade_min && spot.grade_max && spot.grade_min !== spot.grade_max && <span className="climb-scale">Hardest section · easiest {spot.grade_min}</span>}
          </div>
          {!isFerrata && (
            <div>
              <strong>{spot === undefined ? <span className="skeleton" style={{ width: 30, height: 16 }} /> : (spot?.route_count ?? '–')}</strong>
              <span>{spot?.route_count === 1 ? 'route mapped' : 'routes mapped'}</span>
            </div>
          )}
          {(length || isFerrata) && (
            <div>
              <strong>{length ?? '–'}</strong>
              <span>{isFerrata ? 'mapped length' : 'length'}</span>
            </div>
          )}
        </div>

        {photo && (
          <a className="climb-photo" href={photo.page} target="_blank" rel="noreferrer">
            <img src={photo.thumb} alt={title} />
            <span className="climb-photo-credit">
              {[photo.author, photo.licence].filter(Boolean).join(' · ') || 'Wikimedia Commons'}
            </span>
          </a>
        )}
        {photo === undefined && spot?.image && <div className="climb-photo is-loading" aria-hidden="true" />}

        <ul className="info climb-info">
          {parent && (
            <li className="clickable" onClick={openParent} title="Open the area">
              <Icon name="landscape" />
              <span className="grow">
                Part of <strong>{parent.name ?? KIND_LABEL[parent.kind]}</strong>
                {parent.route_count ? <small> · {parent.route_count} routes</small> : null}
              </span>
              <Icon name="chevron_right" className="trail" />
            </li>
          )}
          {spot?.rock && (
            <li>
              <Icon name="texture" />
              <span>{spot.rock.replace(/,/g, ', ')}</span>
            </li>
          )}
          {spot?.sections && (
            <li className="climb-sections">
              <Icon name="linear_scale" />
              <span className="grow">
                {spot.sections.length} sections
                <span className="climb-section-list">
                  {spot.sections.slice(0, 8).map((s) => (
                    <span key={s.id}>
                      <span className="climb-section-name">{s.name?.replace(`${title}:`, '').trim() || 'Unnamed section'}</span>
                      {s.scale && <span className="climb-section-grade">{scaleLetter(s.scale)}</span>}
                    </span>
                  ))}
                  {spot.sections.length > 8 && <span className="climb-more">+{spot.sections.length - 8} more</span>}
                </span>
              </span>
            </li>
          )}
          {spot?.website && (
            <li className="clickable" onClick={() => window.open(spot.website!, '_blank', 'noreferrer')}>
              <Icon name="language" />
              <span className="grow climb-url">{spot.website.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '')}</span>
              <Icon name="open_in_new" className="trail" />
            </li>
          )}
        </ul>

        <div className="climb-links">
          {isFerrata && (
            <a className="chip climb-av" href={alpskyVudceUrl(name ?? '')} target="_blank" rel="noreferrer" title="Search for it on alpskyvudce.cz: times, length, conditions, reviews">
              <Icon name="travel_explore" /> View on Alpský vůdce
            </a>
          )}
          <a className="chip" href={openClimbingUrl(open.id)} target="_blank" rel="noreferrer">
            <Icon name="landscape" /> OpenClimbing
          </a>
          <a className="chip" href={osmUrl(open.id)} target="_blank" rel="noreferrer">
            <Icon name="public" /> OpenStreetMap
          </a>
          {wiki && (
            <a className="chip" href={wiki} target="_blank" rel="noreferrer">
              <Icon name="menu_book" /> Wikipedia
            </a>
          )}
          {spot?.wikidata && (
            <a className="chip" href={`https://www.wikidata.org/wiki/${spot.wikidata}`} target="_blank" rel="noreferrer">
              <Icon name="data_object" /> Wikidata
            </a>
          )}
        </div>

        <button className={`climb-save ${saved ? 'is-saved' : ''}`} onClick={save} disabled={!spot || saving}>
          <Icon name={saved ? 'bookmark_added' : 'bookmark_add'} fill={!!saved} />
          {saved ? 'Saved' : saving ? 'Saving…' : 'Save to my places'}
          {saved && <small>Open</small>}
        </button>

        <footer className="climb-foot">
          Data <a href={OSM_COPYRIGHT} target="_blank" rel="noreferrer">© OpenStreetMap contributors</a> (ODbL) via{' '}
          <a href="https://openclimbing.org" target="_blank" rel="noreferrer">OpenClimbing</a>. Grades and route counts are what’s mapped, not a guidebook.
        </footer>
      </div>
    </Glass>
  )
  return phone ? card : <div className="climb-anchor" ref={anchor}>{card}</div>
}
