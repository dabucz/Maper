import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import mapboxgl from 'mapbox-gl'
import { Glass, Icon } from './Glass'
import { formatCoords, formatDistance } from '../places'
import { distanceFromKm, googleMapsUrl, hasFeaturesets, inspect, quickSubject, renderedHit, streetViewAt, type Info, type LngLat, type Target } from '../inspect'

type Props = {
  map: mapboxgl.Map | null
  active: boolean
  /** The inspected spot (App owns it so Escape can close the card before leaving the mode). */
  target: Target | null
  onTarget: (t: Target | null) => void
  onExit: () => void
  onToast: (m: string) => void
}

const PHONE = '(max-width: 760px)'
/** Room kept clear for the floating chrome above and below the desktop card, and the gap to the dot. */
const CHROME_TOP = 84
const CHROME_BOTTOM = 92
const DOT_GAP = 20
/** Highest the phone sheet gets (keep in step with `.inspect-card.is-sheet` max-height). */
const SHEET_VH = 0.62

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

/**
 * Inspect mode: a click (or tap) on the map says what's there: name and kind, coordinates, elevation, the place it's
 * in, and the Wikipedia article when there is one. Desktop shows a glass card beside the point (kept on screen between
 * the top and bottom chrome); phones get a bottom sheet. MapView skips its own click, right-click and long-press handling while this is on.
 */
export function InspectTool({ map, active, target, onTarget, onExit, onToast }: Props) {
  const phone = usePhone()
  const touch = typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches
  const [info, setInfo] = useState<Info | null>(null)
  const ids = useRef(0)
  const onTargetRef = useRef(onTarget)
  onTargetRef.current = onTarget
  const anchor = useRef<HTMLDivElement>(null)

  // Interaction, for as long as the mode is on.
  useEffect(() => {
    if (!map || !active) return
    const container = map.getContainer()
    container.classList.add('is-inspecting')
    // Quick successive clicks inspect, they don't zoom.
    const dblZoom = map.doubleClickZoom.isEnabled()
    map.doubleClickZoom.disable()

    const onClick = (e: mapboxgl.MapMouseEvent) => {
      // A pin inspects the spot it marks, not where its head is drawn.
      const pin = (e.originalEvent.target as HTMLElement | null)?.closest<HTMLElement>('.pin')?.dataset.lngLat
      const ll = e.lngLat.wrap()
      const at: LngLat = pin ? (pin.split(',').map(Number) as LngLat) : [ll.lng, ll.lat]
      const h = map.queryTerrainElevation(at, { exaggerated: false })
      const c = map.getCenter()
      onTargetRef.current({
        id: ++ids.current,
        at,
        zoom: map.getZoom(),
        center: [c.lng, c.lat],
        hit: pin ? null : renderedHit(map, e.point.x, e.point.y, touch ? 12 : 6),
        terrain: h == null ? null : Math.round(h),
        touch,
        basemap: hasFeaturesets(map),
      })
    }
    map.on('click', onClick)
    return () => {
      map.off('click', onClick)
      container.classList.remove('is-inspecting')
      if (dblZoom) map.doubleClickZoom.enable()
    }
  }, [map, active, touch])

  // Identify and enrich; a new target aborts the old run so a slow answer can't land on the wrong card.
  useEffect(() => {
    if (!target) {
      setInfo(null)
      return
    }
    const ac = new AbortController()
    setInfo({
      at: target.at,
      elevation: target.terrain ?? undefined,
      subject: quickSubject(target),
      identifying: true,
      region: undefined,
      wiki: undefined,
      centerKm: distanceFromKm(target.center, target.at),
    })
    inspect(target, (patch) => setInfo((i) => (i ? { ...i, ...patch } : i)), ac.signal).catch((err) => {
      if (!ac.signal.aborted) console.warn('Inspect failed', err)
    })
    return () => ac.abort()
  }, [target])

  // A dot on the spot (a DOM marker: survives style switches).
  useEffect(() => {
    if (!map || !target) return
    const el = document.createElement('div')
    el.className = 'inspect-dot'
    const marker = new mapboxgl.Marker({ element: el }).setLngLat(target.at).addTo(map)
    return () => {
      marker.remove()
    }
  }, [map, target])

  // Desktop: the card sits beside the dot (right, else left, else above or below), clamped to the visible map
  // between the top and bottom chrome, and follows the map as it moves.
  useLayoutEffect(() => {
    const el = anchor.current
    if (!map || !target || phone || !el) return
    const place = () => {
      const app = (el.offsetParent ?? document.body).getBoundingClientRect()
      const mapBox = map.getContainer().getBoundingClientRect()
      // With a place open the visible map is the inset card, which the frame outlines.
      const open = el.closest('.app')?.classList.contains('is-open')
      const vis = (open && document.querySelector('.map-frame')?.getBoundingClientRect()) || mapBox
      const p = map.project(target.at)
      const x = mapBox.left + p.x
      const y = mapBox.top + p.y
      const top = vis.top + CHROME_TOP
      // Stay clear of the mode bar too (it rides higher while a place is open).
      const bar = document.querySelector('.inspect-bar.is-on')?.getBoundingClientRect()
      const bottom = Math.min(vis.bottom - CHROME_BOTTOM, bar && bar.height ? bar.top - 12 : Infinity)
      el.style.setProperty('--inspect-max', `${Math.max(200, bottom - top)}px`)
      const w = el.offsetWidth
      const h = el.offsetHeight
      const edge = 16
      let left: number
      let tp: number
      if (x + DOT_GAP + w <= vis.right - edge) left = x + DOT_GAP
      else if (x - DOT_GAP - w >= vis.left + edge) left = x - DOT_GAP - w
      else left = NaN
      if (Number.isNaN(left)) {
        left = Math.min(Math.max(x - w / 2, vis.left + edge), vis.right - edge - w)
        tp = y - DOT_GAP - h >= top ? y - DOT_GAP - h : y + DOT_GAP
      } else {
        // The dot level with the card's upper third.
        tp = y - h * 0.3
      }
      tp = Math.min(Math.max(tp, top), Math.max(top, bottom - h))
      el.style.transform = `translate3d(${Math.round(left - app.left)}px, ${Math.round(tp - app.top)}px, 0)`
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
  }, [map, target, phone, info !== null])

  // Phone: if the sheet or the search pill would cover the spot, slide the map so it sits between them.
  useEffect(() => {
    if (!map || !target || !phone) return
    const h = map.getContainer().clientHeight
    const top = (document.querySelector('.float--tl')?.getBoundingClientRect().bottom ?? 120) + 10
    const bottom = h - window.innerHeight * SHEET_VH - 20
    const y = map.project(target.at).y
    if (y > bottom - 30 || y < top) map.panBy([0, y - (top + bottom) / 2], { duration: 500 })
  }, [map, target, phone])

  const close = () => onTarget(null)
  const card = info && <InspectCard info={info} sheet={phone} onClose={close} onToast={onToast} />
  const verb = touch ? 'Tap' : 'Click'

  return (
    <>
      <Glass className={`inspect-bar ${active ? 'is-on' : ''} ${phone && target ? 'is-covered' : ''}`} bezel={16} refraction={32} inert={!active} aria-hidden={!active}>
        <span className="inspect-bar-icon">
          <Icon name="travel_explore" />
        </span>
        <div className="inspect-bar-text" role="status" aria-live="polite">
          <div className="inspect-bar-title">Inspect</div>
          <div className="inspect-bar-detail">{verb} a peak, town, road or lake</div>
        </div>
        <button className="icon-btn" aria-label="Stop inspecting" title="Stop inspecting (Esc)" onClick={onExit}>
          <Icon name="close" />
        </button>
      </Glass>
      {card && (phone ? card : <div className="inspect-anchor" ref={anchor}>{card}</div>)}
    </>
  )
}

const fmt = (n: number) => n.toLocaleString()

function InspectCard({ info, sheet, onClose, onToast }: { info: Info; sheet: boolean; onClose: () => void; onToast: (m: string) => void }) {
  const s = info.subject
  const near = info.region ? info.region.split(',')[0] : null
  const unnamedTitle = s?.kind === 'Open water' ? 'Open water' : near ? `Near ${near}` : s ? s.kind : null
  const title = s?.name ?? s?.refs[0] ?? (info.identifying && !s ? null : unnamedTitle)
  // Kind line: "Motorway · E55 · E65" for a numbered road, else the kind itself.
  const refs = s ? (s.name ? s.refs : s.refs.slice(1)) : []
  const kind = s ? (title === s.kind ? (s.kind === 'Open water' ? 'Sea or ocean' : 'Unnamed') : s.kind) : null
  const [lng, lat] = info.at
  const wiki = info.wiki
  const water = s && /water|sea|ocean|lake|reservoir|river|bay/i.test(s.kind)

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(`${lat.toFixed(6)}, ${lng.toFixed(6)}`)
      onToast('Coordinates copied')
    } catch {
      onToast('Couldn’t copy')
    }
  }

  return (
    <Glass className={`inspect-card ${sheet ? 'is-sheet' : ''}`} bezel={20} refraction={40} role="dialog" aria-label={title ?? 'Inspect'}>
      <div className="inspect-scroll">
        <header className="inspect-head">
          <span className="inspect-badge">
            <Icon name={s?.icon ?? 'travel_explore'} fill />
          </span>
          <div className="inspect-titles">
            <div className="inspect-kind">
              {kind ?? <span className="skeleton" style={{ width: 70 }} />}
              {refs.map((r) => (
                <span key={r} className="inspect-ref">
                  {r}
                </span>
              ))}
            </div>
            <h2 className="inspect-title">{title ?? <span className="skeleton" style={{ width: 150, height: 18 }} />}</h2>
            {s?.alt && <div className="inspect-alt">{s.alt}</div>}
          </div>
          <button className="icon-btn sm inspect-close" onClick={onClose} aria-label="Close" title="Close (Esc)">
            <Icon name="close" />
          </button>
        </header>

        {wiki === undefined && (info.identifying || s?.lookup !== 'none') && (
          <div className="inspect-wiki is-loading" aria-hidden="true">
            <span className="inspect-wiki-thumb" />
            <span className="inspect-wiki-text">
              <span className="skeleton" style={{ width: '80%' }} />
              <span className="skeleton" style={{ width: '95%' }} />
              <span className="skeleton" style={{ width: '60%' }} />
            </span>
          </div>
        )}
        {wiki?.article && (
          <a className="inspect-wiki" href={wiki.article.url} target="_blank" rel="noreferrer">
            {wiki.thumb && <img className="inspect-wiki-thumb" src={wiki.thumb} alt="" loading="lazy" />}
            <span className="inspect-wiki-text">
              {wiki.about && <span className="inspect-wiki-about">About {wiki.about}</span>}
              {wiki.description && <span className="inspect-wiki-desc">{wiki.description}</span>}
              {wiki.extract && <span className="inspect-wiki-extract">{wiki.extract}</span>}
              <span className="inspect-wiki-src">
                <Icon name="menu_book" /> Wikipedia{wiki.article.lang !== 'en' ? ` · ${wiki.article.label}` : ''}
                <Icon name="open_in_new" className="inspect-ext" />
              </span>
            </span>
          </a>
        )}

        <ul className="info inspect-info">
          <li className="clickable" onClick={copy} title="Copy coordinates">
            <Icon name="my_location" />
            <span className="grow">{formatCoords(info.at)}</span>
            <Icon name="content_copy" className="trail" />
          </li>
          {(info.elevation !== null || s?.summit != null) && (
            <li>
              <Icon name="elevation" />
              <span>
                {info.elevation === undefined ? (
                  <span className="skeleton" style={{ width: 90 }} />
                ) : info.elevation === null ? null : water && info.elevation < 2 ? (
                  // The DEM has no bathymetry (open sea reads a flat -16 m).
                  'At sea level'
                ) : info.elevation < 0 ? (
                  `${fmt(-info.elevation)} m below sea level`
                ) : (
                  `${fmt(info.elevation)} m here`
                )}
                {s?.summit != null && (
                  <>
                    {info.elevation != null && ' · '}
                    <strong>summit {fmt(s.summit)} m</strong>
                  </>
                )}
              </span>
            </li>
          )}
          {s?.population != null && (
            <li>
              <Icon name="groups" />
              <span>Population {fmt(s.population)}</span>
            </li>
          )}
          {info.region !== null && (
            <li>
              <Icon name="location_on" />
              <span>{info.region === undefined ? <span className="skeleton" style={{ width: 180 }} /> : info.region}</span>
            </li>
          )}
          {info.centerKm >= 0.05 && (
            <li>
              <Icon name="straighten" />
              <span>{formatDistance(info.centerKm)} from the map centre</span>
            </li>
          )}
        </ul>

        <div className="inspect-links">
          {wiki?.other && (
            <a className="chip" href={wiki.other.url} target="_blank" rel="noreferrer" title={`${wiki.other.label} Wikipedia: ${wiki.other.title}`}>
              <Icon name="translate" /> {wiki.other.label}
            </a>
          )}
          {wiki?.qid && (
            <a className="chip" href={`https://www.wikidata.org/wiki/${wiki.qid}`} target="_blank" rel="noreferrer" title="Wikidata">
              <Icon name="data_object" /> Wikidata
            </a>
          )}
          <a className="chip" href={googleMapsUrl(s?.at ?? info.at)} target="_blank" rel="noreferrer">
            <Icon name="map" /> Google Maps
          </a>
          <a className="chip" href={streetViewAt(info.at)} target="_blank" rel="noreferrer">
            <Icon name="streetview" /> Street View
          </a>
          {s?.osm && (
            <a className="chip" href={s.osm} target="_blank" rel="noreferrer" title="OpenStreetMap">
              <Icon name="public" /> OSM
            </a>
          )}
        </div>
      </div>
    </Glass>
  )
}
