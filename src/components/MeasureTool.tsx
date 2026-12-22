import { useEffect, useRef, useState } from 'react'
import mapboxgl from 'mapbox-gl'
import { Glass, Icon } from './Glass'
import { formatDistance } from '../places'
import { areaM2, formatArea, hideMeasure, interpolate, ring, segmentKms, showMeasure, VERTICES, type LngLat } from '../measure'

type Props = {
  map: mapboxgl.Map | null
  active: boolean
  onExit: () => void
  /** Save the current path or shape as a trail (offered with 2+ points). */
  onSave?: (shape: { points: LngLat[]; closed: boolean }) => void
  /** A shape to load, e.g. a trail's route to edit; a new `key` loads it again. */
  seed?: { key: number; points: LngLat[]; closed: boolean } | null
  /** Name of the trail whose route is being edited. */
  editing?: string | null
}

/** A path, or a closed shape (only ever with 3+ points). */
type Shape = { points: LngLat[]; closed: boolean }
const EMPTY: Shape = { points: [], closed: false }
const shape = (points: LngLat[], closed: boolean): Shape => ({ points, closed: closed && points.length > 2 })

/** A leg's label shows only if the leg is this much longer on screen than the label is wide. */
const LABEL_ROOM_PX = 36

/**
 * Measure mode: each click (or tap) on the map adds a point; the path is drawn as a GeoJSON line with
 * vertex dots. Drag a vertex to move it, click it to remove it. With 3+ points, clicking the first point
 * closes the shape (perimeter + area); clicking it again, or Undo, reopens it. Clicking the map while
 * closed starts a new measurement. MapView ignores its own click, right-click and long-press handlers
 * while this is active, and lets pin clicks through to here.
 */
export function MeasureTool({ map, active, onExit, onSave, seed, editing }: Props) {
  const [{ points, closed }, setShape] = useState<Shape>(EMPTY)
  const live = useRef({ points, closed })
  live.current = { points, closed }
  const labels = useRef<mapboxgl.Marker[]>([])
  const touch = typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches

  // Interaction, for as long as the mode is on.
  useEffect(() => {
    if (!map || !active) return
    const container = map.getContainer()
    const canvas = map.getCanvas()
    container.classList.add('is-measuring')
    // Quick successive clicks are points, not a zoom.
    const dblZoom = map.doubleClickZoom.isEnabled()
    map.doubleClickZoom.disable()

    const restore = () => showMeasure(map, live.current.points, live.current.closed)
    restore()
    map.on('style.load', restore)

    // "Click to close" hint over the first dot (desktop hover).
    const tipEl = document.createElement('div')
    tipEl.className = 'measure-tip'
    const tip = new mapboxgl.Marker({ element: tipEl, anchor: 'bottom', offset: [0, -14] })
    let tipShown = false
    const showTip = (on: boolean) => {
      if (on) {
        tipEl.textContent = live.current.closed ? 'Click to reopen' : 'Click to close'
        tip.setLngLat(live.current.points[0])
        if (!tipShown) tip.addTo(map)
      } else if (tipShown) tip.remove()
      tipShown = on
    }

    /** The dot nearest the pointer, within `r` px. */
    const vertexAt = (p: mapboxgl.Point, r: number): number | null => {
      if (!map.getLayer(VERTICES)) return null
      const hit = map.queryRenderedFeatures(
        [
          [p.x - r, p.y - r],
          [p.x + r, p.y + r],
        ],
        { layers: [VERTICES] },
      )
      // (Cast: mapbox-gl's feature type leans on @types/geojson, which isn't installed.)
      const ids = hit.map((f) => Number((f as { properties?: { i?: unknown } | null }).properties?.i)).filter((n) => live.current.points[n])
      let best: number | null = null
      let bestD = Infinity
      for (const i of ids) {
        const q = map.project(live.current.points[i])
        const d = Math.hypot(q.x - p.x, q.y - p.y)
        if (d < bestD) [best, bestD] = [i, d]
      }
      return best
    }
    const radius = (e: mapboxgl.MapMouseEvent | mapboxgl.MapTouchEvent) => ('touches' in e.originalEvent || touch ? 14 : 8)

    let drag: { i: number; moved: boolean } | null = null
    let dragEndedAt = 0

    const onClick = (e: mapboxgl.MapMouseEvent) => {
      if (performance.now() - dragEndedAt < 400) return
      const hit = vertexAt(e.point, radius(e))
      if (hit != null) {
        // The first dot of a 3+ point path closes the shape, or reopens it; any other dot is removed.
        setShape(({ points: pts, closed: c }) => (hit === 0 && pts.length > 2 ? shape(pts, !c) : shape(pts.filter((_, i) => i !== hit), c)))
        showTip(false)
        return
      }
      // A click on a pin measures to the place itself, not to where the pin's head is drawn.
      const pin = (e.originalEvent.target as HTMLElement | null)?.closest<HTMLElement>('.pin')?.dataset.lngLat
      const ll = e.lngLat.wrap()
      const next: LngLat = pin ? (pin.split(',').map(Number) as LngLat) : [ll.lng, ll.lat]
      setShape(({ points: pts, closed: c }) => {
        // A finished shape stays as it is until the next click, which starts a new measurement.
        if (c) return shape([next], false)
        const last = pts[pts.length - 1]
        return last && last[0] === next[0] && last[1] === next[1] ? shape(pts, c) : shape([...pts, next], c)
      })
    }

    const onMove = (e: mapboxgl.MapMouseEvent | mapboxgl.MapTouchEvent) => {
      if (!drag) return
      drag.moved = true
      showTip(false)
      const ll = e.lngLat.wrap()
      const i = drag.i
      setShape(({ points: pts, closed: c }) => shape(pts.map((p, j) => (j === i ? [ll.lng, ll.lat] : p)), c))
    }
    const onUp = () => {
      if (!drag) return
      if (drag.moved) dragEndedAt = performance.now()
      drag = null
      canvas.style.cursor = ''
      map.off('mousemove', onMove)
      map.off('touchmove', onMove)
    }
    const onDown = (e: mapboxgl.MapMouseEvent | mapboxgl.MapTouchEvent) => {
      const oe = e.originalEvent
      if ('touches' in oe ? oe.touches.length !== 1 : oe.button !== 0 || oe.shiftKey || oe.metaKey) return
      const i = vertexAt(e.point, radius(e))
      if (i == null) return
      // Stops the map panning: this gesture moves the point instead.
      e.preventDefault()
      drag = { i, moved: false }
      canvas.style.cursor = 'grabbing'
      map.on('mousemove', onMove)
      map.on('touchmove', onMove)
      map.once('mouseup', onUp)
      map.once('touchend', onUp)
      map.once('touchcancel', onUp)
    }
    const onHover = (e: mapboxgl.MapMouseEvent) => {
      if (drag) return
      const i = vertexAt(e.point, 8)
      const closer = i === 0 && live.current.points.length > 2
      canvas.style.cursor = closer ? 'pointer' : i != null ? 'grab' : ''
      showTip(closer)
    }
    const onLeave = () => {
      if (!drag) showTip(false)
    }

    map.on('click', onClick)
    map.on('mousedown', onDown)
    map.on('touchstart', onDown)
    map.on('mousemove', onHover)
    map.on('mouseout', onLeave)

    return () => {
      onUp()
      showTip(false)
      map.off('style.load', restore)
      map.off('click', onClick)
      map.off('mousedown', onDown)
      map.off('touchstart', onDown)
      map.off('mousemove', onHover)
      map.off('mouseout', onLeave)
      map.off('mouseup', onUp)
      map.off('touchend', onUp)
      map.off('touchcancel', onUp)
      canvas.style.cursor = ''
      container.classList.remove('is-measuring')
      if (dblZoom) map.doubleClickZoom.enable()
      hideMeasure(map)
      setShape(EMPTY)
    }
  }, [map, active, touch])

  // Load a seeded shape (after the interaction effect above, which starts each session empty).
  useEffect(() => {
    if (active && seed) setShape(shape(seed.points, seed.closed))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, seed?.key])

  // Line, fill and dots follow the shape.
  useEffect(() => {
    if (map && active) showMeasure(map, points, closed)
  }, [map, active, points, closed])

  // A distance label at the middle of each leg, the closing one included
  // (DOM markers: they survive style switches and need no glyphs).
  useEffect(() => {
    if (!map) return
    const path = ring(points, closed)
    const legs = segmentKms(path)
    const shown = labels.current
    while (shown.length > legs.length) shown.pop()!.remove()
    legs.forEach((km, i) => {
      let marker = shown[i]
      if (!marker) {
        const el = document.createElement('div')
        el.className = 'measure-label'
        marker = new mapboxgl.Marker({ element: el, anchor: 'center' })
        shown[i] = marker
      }
      marker.setLngLat(interpolate(path[i], path[i + 1], 0.5)).addTo(map)
      marker.getElement().textContent = formatDistance(km)
    })
    const fit = () =>
      shown.forEach((m, i) => {
        const a = map.project(path[i])
        const b = map.project(path[i + 1])
        const el = m.getElement()
        el.classList.toggle('is-hidden', Math.hypot(a.x - b.x, a.y - b.y) < el.offsetWidth + LABEL_ROOM_PX)
      })
    fit()
    map.on('move', fit)
    return () => {
      map.off('move', fit)
    }
  }, [map, points, closed])

  useEffect(
    () => () => {
      labels.current.forEach((m) => m.remove())
      labels.current = []
    },
    [],
  )

  const legs = segmentKms(ring(points, closed))
  const total = legs.reduce((a, b) => a + b, 0)
  const verb = touch ? 'Tap' : 'Click'
  let headline: string
  let detail: string
  let key = ''
  let count = ''
  if (closed) {
    key = 'Area'
    headline = formatArea(areaM2(points))
    detail = `Perimeter ${formatDistance(total)}`
    count = ` · ${points.length} points`
  } else if (points.length === 0) {
    headline = 'Measure distance'
    detail = `${verb} the map to add points`
  } else if (points.length === 1) {
    headline = formatDistance(0)
    detail = `${verb} to add the next point`
  } else {
    headline = formatDistance(total)
    if (points.length === 2) detail = 'Straight-line distance'
    else if (points.length === 3) detail = `${verb} the first point to close`
    else {
      detail = `Last leg ${formatDistance(legs[legs.length - 1])}`
      count = ` · ${points.length} points`
    }
  }

  return (
    <Glass className={`measure ${active ? 'is-on' : ''} ${closed ? 'is-closed' : ''}`} bezel={16} refraction={32} inert={!active} aria-hidden={!active}>
      <span className="measure-icon">
        <Icon name={editing ? 'edit_road' : closed ? 'pentagon' : 'straighten'} />
      </span>
      <div className="measure-text" role="status" aria-live="polite">
        <div className="measure-total">
          {key && <span className="measure-key">{key}</span>}
          {headline}
        </div>
        <div className="measure-detail">
          {detail}
          {count && <span className="measure-count">{count}</span>}
        </div>
      </div>
      <button
        className="icon-btn"
        aria-label={closed ? 'Reopen shape' : 'Undo last point'}
        title={closed ? 'Reopen shape' : 'Undo last point'}
        disabled={!points.length}
        onClick={() => setShape(({ points: pts, closed: c }) => (c ? shape(pts, false) : shape(pts.slice(0, -1), false)))}
      >
        <Icon name="undo" />
      </button>
      <button className="icon-btn" aria-label="Clear measurement" title="Clear" disabled={!points.length} onClick={() => setShape(EMPTY)}>
        <Icon name="delete" />
      </button>
      {onSave && (
        <button
          className="icon-btn measure-save"
          aria-label={editing ? `Save route of ${editing}` : 'Save as trail'}
          title={editing ? `Save route of “${editing}”` : 'Save as trail'}
          disabled={points.length < 2}
          onClick={() => onSave({ points, closed })}
        >
          <Icon name={editing ? 'save' : 'add_road'} />
        </button>
      )}
      <span className="divider" />
      <button className="icon-btn" aria-label="Stop measuring" title="Stop measuring (Esc)" onClick={onExit}>
        <Icon name="close" />
      </button>
    </Glass>
  )
}
