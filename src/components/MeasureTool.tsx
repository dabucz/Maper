import { useEffect, useRef, useState } from 'react'
import mapboxgl from 'mapbox-gl'
import { Glass, Icon } from './Glass'
import { formatDistance } from '../places'
import { hideMeasure, interpolate, segmentKms, showMeasure, VERTICES, type LngLat } from '../measure'

type Props = {
  map: mapboxgl.Map | null
  active: boolean
  onExit: () => void
}

/** A leg's label shows only if the leg is this much longer on screen than the label is wide. */
const LABEL_ROOM_PX = 36

/**
 * Measure mode: each click (or tap) on the map adds a point; the path is drawn as a GeoJSON line with
 * vertex dots. Drag a vertex to move it, click it to remove it. MapView ignores its own click,
 * right-click and long-press handlers while this is active, and lets pin clicks through to here.
 */
export function MeasureTool({ map, active, onExit }: Props) {
  const [points, setPoints] = useState<LngLat[]>([])
  const pointsRef = useRef(points)
  pointsRef.current = points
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

    const restore = () => showMeasure(map, pointsRef.current)
    restore()
    map.on('style.load', restore)

    const vertexAt = (p: mapboxgl.Point, r: number): number | null => {
      if (!map.getLayer(VERTICES)) return null
      const hit = map.queryRenderedFeatures(
        [
          [p.x - r, p.y - r],
          [p.x + r, p.y + r],
        ],
        { layers: [VERTICES] },
      )
      // Topmost wins (the later point is drawn above the earlier one).
      // (Cast: mapbox-gl's feature type leans on @types/geojson, which isn't installed.)
      const i = hit.map((f) => Number((f as { properties?: { i?: unknown } | null }).properties?.i)).filter((n) => Number.isFinite(n))
      return i.length ? Math.max(...i) : null
    }

    let drag: { i: number; moved: boolean } | null = null
    let dragEndedAt = 0

    const onClick = (e: mapboxgl.MapMouseEvent) => {
      if (performance.now() - dragEndedAt < 400) return
      const hit = vertexAt(e.point, touch ? 14 : 8)
      if (hit != null) {
        setPoints((pts) => pts.filter((_, i) => i !== hit))
        return
      }
      // A click on a pin measures to the place itself, not to where the pin's head is drawn.
      const pin = (e.originalEvent.target as HTMLElement | null)?.closest<HTMLElement>('.pin')?.dataset.lngLat
      const ll = e.lngLat.wrap()
      const next: LngLat = pin ? (pin.split(',').map(Number) as LngLat) : [ll.lng, ll.lat]
      setPoints((pts) => {
        const last = pts[pts.length - 1]
        return last && last[0] === next[0] && last[1] === next[1] ? pts : [...pts, next]
      })
    }

    const onMove = (e: mapboxgl.MapMouseEvent | mapboxgl.MapTouchEvent) => {
      if (!drag) return
      drag.moved = true
      const ll = e.lngLat.wrap()
      const i = drag.i
      setPoints((pts) => pts.map((p, j) => (j === i ? [ll.lng, ll.lat] : p)))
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
      const i = vertexAt(e.point, 'touches' in oe ? 14 : 8)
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
      canvas.style.cursor = vertexAt(e.point, 8) != null ? 'grab' : ''
    }

    map.on('click', onClick)
    map.on('mousedown', onDown)
    map.on('touchstart', onDown)
    map.on('mousemove', onHover)

    return () => {
      onUp()
      map.off('style.load', restore)
      map.off('click', onClick)
      map.off('mousedown', onDown)
      map.off('touchstart', onDown)
      map.off('mousemove', onHover)
      map.off('mouseup', onUp)
      map.off('touchend', onUp)
      map.off('touchcancel', onUp)
      canvas.style.cursor = ''
      container.classList.remove('is-measuring')
      if (dblZoom) map.doubleClickZoom.enable()
      hideMeasure(map)
      setPoints([])
    }
  }, [map, active, touch])

  // Line + dots follow the points.
  useEffect(() => {
    if (map && active) showMeasure(map, points)
  }, [map, active, points])

  // A distance label at the middle of each leg (DOM markers: they survive style switches and need no glyphs).
  useEffect(() => {
    if (!map) return
    const legs = segmentKms(points)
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
      marker.setLngLat(interpolate(points[i], points[i + 1], 0.5)).addTo(map)
      marker.getElement().textContent = formatDistance(km)
    })
    const fit = () =>
      shown.forEach((m, i) => {
        const a = map.project(points[i])
        const b = map.project(points[i + 1])
        const el = m.getElement()
        el.classList.toggle('is-hidden', Math.hypot(a.x - b.x, a.y - b.y) < el.offsetWidth + LABEL_ROOM_PX)
      })
    fit()
    map.on('move', fit)
    return () => {
      map.off('move', fit)
    }
  }, [map, points])

  useEffect(
    () => () => {
      labels.current.forEach((m) => m.remove())
      labels.current = []
    },
    [],
  )

  const legs = segmentKms(points)
  const total = legs.reduce((a, b) => a + b, 0)
  const verb = touch ? 'Tap' : 'Click'
  let headline: string
  let detail: string
  let count = ''
  if (points.length === 0) {
    headline = 'Measure distance'
    detail = `${verb} the map to add points`
  } else if (points.length === 1) {
    headline = formatDistance(0)
    detail = `${verb} to add the next point`
  } else {
    headline = formatDistance(total)
    detail = points.length === 2 ? 'Straight-line distance' : `Last leg ${formatDistance(legs[legs.length - 1])}`
    if (points.length > 2) count = ` · ${points.length} points`
  }

  return (
    <Glass className={`measure ${active ? 'is-on' : ''}`} bezel={16} refraction={32} inert={!active} aria-hidden={!active}>
      <span className="measure-icon">
        <Icon name="straighten" />
      </span>
      <div className="measure-text" role="status" aria-live="polite">
        <div className="measure-total">{headline}</div>
        <div className="measure-detail">
          {detail}
          {count && <span className="measure-count">{count}</span>}
        </div>
      </div>
      <button
        className="icon-btn"
        aria-label="Undo last point"
        title="Undo last point"
        disabled={!points.length}
        onClick={() => setPoints((pts) => pts.slice(0, -1))}
      >
        <Icon name="undo" />
      </button>
      <button className="icon-btn" aria-label="Clear measurement" title="Clear" disabled={!points.length} onClick={() => setPoints([])}>
        <Icon name="delete" />
      </button>
      <span className="divider" />
      <button className="icon-btn" aria-label="Stop measuring" title="Stop measuring (Esc)" onClick={onExit}>
        <Icon name="close" />
      </button>
    </Glass>
  )
}
