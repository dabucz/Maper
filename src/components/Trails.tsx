import { useEffect, useLayoutEffect, useRef, useState, type FormEvent, type PointerEvent as ReactPointerEvent } from 'react'
import mapboxgl from 'mapbox-gl'
import { Glass, Icon } from './Glass'
import { Dialog, ShareWith, friendly, useLast } from './Dialogs'
import type { Account, Trail } from '../account'
import { PIN_COLORS, formatDistance } from '../places'
import type { LngLat } from '../measure'
import { flyToTrail, profileFor, samplePath, trailKm, type Profile } from '../trails'

const metres = (m: number) => `${Math.round(m).toLocaleString()} m`

/** Elevation profile for a shape: undefined while loading, null if the terrain data couldn't be read. */
export function useProfile(points: LngLat[] | undefined, closed: boolean) {
  const [state, setState] = useState<{ key: string; profile: Profile | null } | null>(null)
  const key = points ? `${closed}|${points.join(';')}` : ''
  useEffect(() => {
    if (!points || points.length < 2) return
    let live = true
    profileFor(points, closed).then(
      (profile) => live && setState({ key, profile }),
      (err) => {
        console.warn('Elevation profile failed', err)
        if (live) setState({ key, profile: null })
      },
    )
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
  return state?.key === key ? state.profile : undefined
}

/** Length · ascent · descent. */
function TrailStats({ km, profile }: { km: number; profile: Profile | null | undefined }) {
  const climb = (v: number | undefined, icon: string, label: string) => (
    <div>
      <strong className={profile === undefined ? 'is-loading' : ''}>
        <Icon name={icon} />
        {profile ? metres(v!) : profile === null ? '—' : '…'}
      </strong>
      <span>{label}</span>
    </div>
  )
  return (
    <div className="trail-stats">
      <div>
        <strong>{formatDistance(km)}</strong>
        <span>Length</span>
      </div>
      {climb(profile?.ascent, 'north_east', 'Ascent')}
      {climb(profile?.descent, 'south_east', 'Descent')}
    </div>
  )
}

// ───────────────────────── Elevation profile chart ─────────────────────────

/** Round tick step giving at most `n` intervals over `range`. */
function niceStep(range: number, n: number) {
  const raw = range / n
  const mag = 10 ** Math.floor(Math.log10(raw || 1))
  return ([1, 2, 2.5, 5, 10].find((m) => m * mag >= raw) ?? 10) * mag
}

/**
 * One series, so no legend: a 2px line in the trail's colour over a ~10% wash, hairline grid, axis text in
 * text tokens. A crosshair follows the pointer; the tooltip leads with the height, and the point is shown on the map.
 */
function ElevationChart({ profile, color, onHover }: { profile: Profile; color: string; onHover: (i: number | null) => void }) {
  const wrap = useRef<HTMLDivElement>(null)
  const [w, setW] = useState(320)
  const [hover, setHover] = useState<number | null>(null)
  useLayoutEffect(() => {
    const el = wrap.current!
    const ro = new ResizeObserver(() => setW(el.clientWidth))
    ro.observe(el)
    setW(el.clientWidth)
    return () => ro.disconnect()
  }, [])

  const H = 112
  const pad = { l: 40, r: 8, t: 10, b: 20 }
  const { d, h } = profile
  const total = d[d.length - 1] || 1
  const yStep = niceStep(Math.max(profile.max - profile.min, 20), 3)
  const y0 = Math.floor(profile.min / yStep) * yStep
  const y1 = Math.max(y0 + yStep, Math.ceil(profile.max / yStep) * yStep)
  const xStep = niceStep(total, 4)
  const X = (km: number) => pad.l + (km / total) * (w - pad.l - pad.r)
  const Y = (m: number) => pad.t + (1 - (m - y0) / (y1 - y0)) * (H - pad.t - pad.b)
  const line = d.map((km, i) => `${i ? 'L' : 'M'}${X(km).toFixed(1)},${Y(h[i]).toFixed(1)}`).join('')
  const area = `${line}L${X(total).toFixed(1)},${H - pad.b}L${pad.l},${H - pad.b}Z`
  const yTicks: number[] = []
  for (let v = y0; v <= y1 + 1e-6; v += yStep) yTicks.push(v)
  const xTicks: number[] = []
  for (let v = 0; v <= total + 1e-9; v += xStep) xTicks.push(v)
  const kmLabel = (v: number) => (xStep < 1 ? `${Math.round(v * 1000)} m` : `${+v.toFixed(1)} km`)

  const move = (e: ReactPointerEvent) => {
    const r = e.currentTarget.getBoundingClientRect()
    const km = ((e.clientX - r.left - pad.l) / (w - pad.l - pad.r)) * total
    let best = 0
    for (let i = 1; i < d.length; i++) if (Math.abs(d[i] - km) < Math.abs(d[best] - km)) best = i
    setHover(best)
    onHover(best)
  }
  const leave = () => {
    setHover(null)
    onHover(null)
  }

  return (
    <div className="trail-chart" ref={wrap}>
      <svg
        width={w}
        height={H}
        role="img"
        aria-label={`Elevation profile: ${metres(h[0])} at the start, ${metres(h[h.length - 1])} at the end, lowest ${metres(profile.min)}, highest ${metres(profile.max)}`}
        onPointerMove={move}
        onPointerDown={move}
        onPointerLeave={leave}
        onPointerCancel={leave}
      >
        {yTicks.map((v) => (
          <g key={`y${v}`}>
            <line className="trail-chart-grid" x1={pad.l} x2={w - pad.r} y1={Y(v)} y2={Y(v)} />
            <text className="trail-chart-axis" x={pad.l - 6} y={Y(v)} dy="0.32em" textAnchor="end">
              {v.toLocaleString()}
            </text>
          </g>
        ))}
        {xTicks.map((v, i) => (
          <text key={`x${v}`} className="trail-chart-axis" x={X(v)} y={H - 5} textAnchor={i === 0 ? 'start' : 'middle'}>
            {kmLabel(v)}
          </text>
        ))}
        <path d={area} fill={color} fillOpacity={0.12} />
        <path d={line} fill="none" stroke={color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
        {hover != null && (
          <g>
            <line className="trail-chart-cross" x1={X(d[hover])} x2={X(d[hover])} y1={pad.t} y2={H - pad.b} />
            <circle cx={X(d[hover])} cy={Y(h[hover])} r={4.5} fill={color} className="trail-chart-dot" />
          </g>
        )}
      </svg>
      {hover != null && (
        <div className="trail-chart-tip" style={{ left: Math.min(Math.max(X(d[hover]), 50), w - 50) }}>
          <strong>{metres(h[hover])}</strong>
          <span>{formatDistance(d[hover])}</span>
        </div>
      )}
    </div>
  )
}

// ───────────────────────── Trail card ─────────────────────────

type CardProps = {
  trail: Trail | null
  /** Bumped to fly the camera to the open trail. */
  fly: number
  map: mapboxgl.Map | null
  account: Account
  onClose: () => void
  onEditRoute: (t: Trail) => void
  onDetails: (t: Trail) => void
  onShare: (t: Trail) => void
  onToast: (m: string) => void
}

export function TrailCard({ trail, fly, map, account, onClose, onEditRoute, onDetails, onShare, onToast }: CardProps) {
  const t = useLast(trail)
  const open = !!trail
  /** The card's header; its parent is the card itself (Glass keeps its own ref). */
  const head = useRef<HTMLElement>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const profile = useProfile(t?.points, t?.closed ?? false)
  const marker = useRef<mapboxgl.Marker | null>(null)

  useEffect(() => setConfirmDelete(false), [trail?.id])

  const flyTo = () => {
    const el = head.current?.parentElement
    if (!map || !t || !el) return
    // Layout box, not getBoundingClientRect: the card may still be sliding in.
    const top = el.offsetTop
    const right = el.offsetLeft + el.offsetWidth
    const phone = window.matchMedia('(max-width: 760px)').matches
    const pad = 48
    flew.current = true
    flyToTrail(
      map,
      t.points,
      phone
        ? { top: 130, left: pad, right: pad, bottom: map.getContainer().clientHeight - top + 24 }
        : { top: pad + 40, bottom: pad + 40, right: pad + 40, left: right + pad },
    )
  }
  // Fly once the card has its final size (the profile adds to it), so the trail lands clear of it.
  const pendingFly = useRef(false)
  const flew = useRef(false)
  useEffect(() => {
    if (fly && open) pendingFly.current = true
  }, [fly, open])
  useEffect(() => {
    if (!pendingFly.current || !open || profile === undefined) return
    pendingFly.current = false
    const id = requestAnimationFrame(flyTo)
    return () => cancelAnimationFrame(id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fly, open, profile])
  // The flight leaves the card's padding on the camera; give it back when the card closes.
  useEffect(() => {
    if (open || !flew.current || !map) return
    flew.current = false
    // Unless another flight just started (opening a place sets its own padding).
    if (!map.isMoving()) map.easeTo({ padding: { top: 0, right: 0, bottom: 0, left: 0 }, duration: 900 })
  }, [open, map])

  // The hovered point of the profile, on the map.
  const hoverAt = (i: number | null) => {
    if (!map || !profile) return
    if (i == null) {
      marker.current?.remove()
      return
    }
    if (!marker.current) {
      const el = document.createElement('div')
      el.className = 'trail-hover-dot'
      marker.current = new mapboxgl.Marker({ element: el })
    }
    const ll = samplePath(t!.points, t!.closed).ll[i]
    if (ll) marker.current.setLngLat(ll).addTo(map)
  }
  useEffect(() => {
    if (!open) marker.current?.remove()
  }, [open])

  if (!t) return <Glass className="trail-card" inert aria-hidden />
  const km = trailKm(t)
  const people = account.trailShares[t.id] ?? []
  const sub = t.mine ? (people.length ? `Shared with ${people.length}` : 'Only you can see this') : `Shared with you by @${t.owner.username}`

  return (
    <Glass className={`trail-card ${open ? 'is-open' : ''}`} bezel={22} refraction={44} inert={!open} aria-hidden={!open} role="dialog" aria-label={`Trail ${t.name}`}>
      <header className="trail-head" ref={head}>
        <span className="suggest-icon" style={{ ['--c' as string]: t.color }}>
          <Icon name={t.closed ? 'cycle' : 'route'} />
        </span>
        <div className="trail-title">
          <h2>{t.name}</h2>
          <small>
            {t.closed && <span className="trail-tag">Loop</span>}
            {!t.mine && <Icon name="group" className="inline" />}
            {sub}
          </small>
        </div>
        <button className="icon-btn sm" onClick={onClose} aria-label="Close trail">
          <Icon name="close" />
        </button>
      </header>

      <TrailStats km={km} profile={profile} />
      {profile ? (
        <ElevationChart profile={profile} color={t.color} onHover={hoverAt} />
      ) : (
        <div className={`trail-chart trail-chart--empty ${profile === undefined ? 'is-loading' : ''}`}>
          {profile === null ? 'Elevation isn’t available for this trail' : ''}
        </div>
      )}
      {profile && <p className="trail-range">Lowest {metres(profile.min)} · highest {metres(profile.max)} · approximate, from terrain data along the drawn line</p>}
      {t.notes && <p className="trail-notes">{t.notes}</p>}

      <div className="actions trail-actions">
        <button className="action primary" onClick={flyTo}>
          <span className="action-icon"><Icon name="zoom_in_map" /></span>
          Fly to
        </button>
        {t.mine ? (
          <>
            <button className="action" onClick={() => onEditRoute(t)}>
              <span className="action-icon"><Icon name="edit_road" /></span>
              Edit route
            </button>
            <button className="action" onClick={() => onDetails(t)}>
              <span className="action-icon"><Icon name="edit" /></span>
              Details
            </button>
            <button className={`action ${people.length ? 'is-saved' : ''}`} onClick={() => onShare(t)}>
              <span className="action-icon"><Icon name="person_add" /></span>
              Share
            </button>
          </>
        ) : (
          <button
            className="action"
            onClick={async () => {
              const err = await account.unshareTrail(t.id, account.userId!)
              onToast(err ?? 'Trail removed from your map')
              if (!err) onClose()
            }}
          >
            <span className="action-icon"><Icon name="visibility_off" /></span>
            Remove from my map
          </button>
        )}
      </div>
      {t.mine && (
        <div className="trail-foot">
          <button
            className={`text-btn danger ${confirmDelete ? 'is-armed' : ''}`}
            onClick={async () => {
              if (!confirmDelete) return setConfirmDelete(true)
              const err = await account.deleteTrail(t.id)
              onToast(err ?? 'Trail deleted')
              if (!err) onClose()
            }}
          >
            <Icon name="delete" /> {confirmDelete ? 'Click again to delete the trail' : 'Delete trail'}
          </button>
        </div>
      )}
    </Glass>
  )
}

// ───────────────────────── Save / edit details ─────────────────────────

export type TrailDraft = { points: LngLat[]; closed: boolean; trailId?: string }

export function TrailEditor({
  open,
  draft,
  account,
  onClose,
  onToast,
  onSaved,
}: {
  open: boolean
  draft: TrailDraft | null
  account: Account
  onClose: () => void
  onToast: (m: string) => void
  onSaved: (id: string) => void
}) {
  const d = useLast(draft)
  const existing = d?.trailId ? account.trails.find((x) => x.id === d.trailId) : undefined
  const [name, setName] = useState('')
  const [notes, setNotes] = useState('')
  const [color, setColor] = useState(PIN_COLORS[1])
  const [busy, setBusy] = useState(false)
  const nameInput = useRef<HTMLInputElement>(null)
  const profile = useProfile(open ? d?.points : undefined, d?.closed ?? false)

  useEffect(() => {
    if (!open || !draft) return
    const t = draft.trailId ? account.trails.find((x) => x.id === draft.trailId) : undefined
    setName(t?.name ?? '')
    setNotes(t?.notes ?? '')
    setColor(t?.color ?? PIN_COLORS[1])
    const id = window.setTimeout(() => nameInput.current?.focus(), 120)
    return () => window.clearTimeout(id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, draft])

  if (!d) return <Dialog open={false} title="" onClose={onClose}>{null}</Dialog>
  const routeChanged = !!existing && (existing.closed !== d.closed || existing.points.join(';') !== d.points.join(';'))

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (!name.trim()) return
    setBusy(true)
    const { id, error } = await account.saveTrail({ name, notes, color, points: d.points, closed: d.closed }, d.trailId)
    setBusy(false)
    if (error) return onToast(friendly(error))
    onToast(existing ? 'Trail updated' : 'Trail saved')
    onSaved(id!)
  }

  return (
    <Dialog open={open} title={existing ? (routeChanged ? 'Save route' : 'Edit trail') : 'Save as trail'} icon={existing ? 'edit_road' : 'add_road'} onClose={onClose}>
      <form className="editor" onSubmit={submit}>
        <TrailStats km={trailKm(d)} profile={profile} />
        <p className="muted small">
          {d.points.length} points{d.closed ? ' · loop' : ''}
          {routeChanged && ' · new route'}
        </p>
        <label className="field">
          <Icon name="label" />
          <input ref={nameInput} required maxLength={120} placeholder="Trail name" value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <label className="field field--area">
          <Icon name="notes" />
          <textarea maxLength={4000} rows={3} placeholder="Notes (optional)" value={notes} onChange={(e) => setNotes(e.target.value)} />
        </label>
        <div className="field-label">Colour</div>
        <div className="swatches" role="radiogroup" aria-label="Trail colour">
          {PIN_COLORS.map((c) => (
            <button key={c} type="button" role="radio" aria-checked={color === c} className={`swatch-btn ${color === c ? 'is-on' : ''}`} style={{ background: c }} onClick={() => setColor(c)}>
              {color === c && <Icon name="check" />}
            </button>
          ))}
        </div>
        <div className="dialog-actions">
          <span className="grow" />
          <button type="button" className="btn btn--text" onClick={onClose}>Cancel</button>
          <button className="btn btn--filled" disabled={busy || !name.trim()}>
            {busy ? <Icon name="progress_activity" className="spin" /> : existing ? 'Save' : 'Save trail'}
          </button>
        </div>
      </form>
    </Dialog>
  )
}

// ───────────────────────── Sharing ─────────────────────────

export function ShareTrailDialog({ open, trailId, account, onClose, onToast }: { open: boolean; trailId: string | null; account: Account; onClose: () => void; onToast: (m: string) => void }) {
  const id = useLast(trailId)
  const t = account.trails.find((x) => x.id === id && x.mine)
  if (!t) return <Dialog open={false} title="" onClose={onClose}>{null}</Dialog>
  return (
    <Dialog open={open} title={<>Share “{t.name}”</>} icon="share" onClose={onClose}>
      <ShareWith
        what="trail"
        people={account.trailShares[t.id] ?? []}
        onShare={async (h) => {
          const err = await account.shareTrail(t.id, h)
          if (!err) onToast(`Shared with ${h.trim()}`)
          return err
        }}
        onUnshare={async (u) => onToast((await account.unshareTrail(t.id, u.id)) ?? `Stopped sharing with @${u.username}`)}
      />
      <p className="menu-note small">They see it on their map as a dashed line and can fly to it, but can’t change it.</p>
    </Dialog>
  )
}
