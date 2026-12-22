import { useEffect, useRef } from 'react'
import type { Map as MapboxMap, MapMouseEvent, Point } from 'mapbox-gl'
import type { Trail } from '../account'
import { isMeasuring } from '../measure'
import { hideTrails, showTrails, TRAIL_HIT_LAYERS } from '../trails'

type Props = {
  map: MapboxMap | null
  trails: Trail[]
  selectedId: string | null
  /** False while another map mode (measuring, inspecting) owns clicks. */
  interactive: boolean
  /** A trail was clicked (or, with a trail open, empty map: null). */
  onPick: (id: string | null) => void
}

/** Draws the saved trails and opens one when it's clicked. Renders nothing itself. */
export function TrailsLayer({ map, trails, selectedId, interactive, onPick }: Props) {
  const live = useRef({ trails, selectedId, interactive, onPick })
  live.current = { trails, selectedId, interactive, onPick }

  useEffect(() => {
    if (!map) return
    const restore = () => showTrails(map, live.current.trails, live.current.selectedId)
    restore()
    // Map ⇄ Satellite drops custom sources and layers.
    map.on('style.load', restore)

    const canvas = map.getCanvas()
    const coarse = window.matchMedia('(pointer: coarse)').matches
    const enabled = () => live.current.interactive && !isMeasuring(map)
    const trailAt = (p: Point): string | null => {
      const layers = TRAIL_HIT_LAYERS.filter((id) => map.getLayer(id))
      if (!layers.length) return null
      const r = coarse ? 12 : 6
      const hit = map.queryRenderedFeatures(
        [
          [p.x - r, p.y - r],
          [p.x + r, p.y + r],
        ],
        { layers },
      )
      // (Cast: mapbox-gl's feature type leans on @types/geojson, which isn't installed.)
      const id = (hit[0] as { properties?: { id?: unknown } | null } | undefined)?.properties?.id
      return typeof id === 'string' ? id : null
    }

    const onClick = (e: MapMouseEvent) => {
      if (!enabled() || (e.originalEvent.target as HTMLElement).closest('.pin')) return
      const id = trailAt(e.point)
      if (id) live.current.onPick(id)
      else if (live.current.selectedId) live.current.onPick(null)
    }
    let pointing = false
    const onHover = (e: MapMouseEvent) => {
      const over = enabled() && trailAt(e.point) != null
      if (over === pointing) return
      pointing = over
      canvas.style.cursor = over ? 'pointer' : ''
    }

    map.on('click', onClick)
    map.on('mousemove', onHover)
    return () => {
      map.off('style.load', restore)
      map.off('click', onClick)
      map.off('mousemove', onHover)
      if (pointing) canvas.style.cursor = ''
      hideTrails(map)
    }
  }, [map])

  // Signed out, `trails` is a fresh [] on every render: don't re-upload an empty source each time.
  const data = trails.length ? trails : null
  useEffect(() => {
    if (map) showTrails(map, data ?? [], selectedId)
  }, [map, data, selectedId])

  return null
}
