import type { Map as MapboxMap } from 'mapbox-gl'

/**
 * Custom mouse gestures, replacing Mapbox's shift-drag box zoom:
 *   Shift + drag  → orbit the camera in 3D (left/right = bearing, up/down = pitch), with inertia
 *   ⌘ + drag     → box zoom to the dragged rectangle
 * Mapbox's own ctrl/right-drag rotate still works.
 */
export function installGestures(map: MapboxMap) {
  map.boxZoom.disable()

  const container = map.getContainer()
  const canvas = map.getCanvas()
  const canvasContainer = map.getCanvasContainer()

  let mode: 'orbit' | 'box' | null = null
  let start = { x: 0, y: 0 }
  let last = { x: 0, y: 0, t: 0 }
  let velocity = { bearing: 0, pitch: 0 }
  let box: HTMLDivElement | null = null

  const local = (e: MouseEvent) => {
    const r = container.getBoundingClientRect()
    return { x: e.clientX - r.left, y: e.clientY - r.top }
  }

  const onDown = (e: MouseEvent) => {
    if (e.button !== 0 || e.target !== canvas) return
    if (!e.shiftKey && !e.metaKey) return
    // Swallow the event before Mapbox's handlers (on the canvas container) see it.
    e.stopPropagation()
    e.preventDefault()
    map.stop()
    start = local(e)
    last = { ...start, t: performance.now() }
    velocity = { bearing: 0, pitch: 0 }
    if (e.metaKey) {
      mode = 'box'
      box = document.createElement('div')
      box.className = 'zoom-box'
      container.appendChild(box)
    } else {
      mode = 'orbit'
    }
    canvasContainer.classList.add(mode === 'orbit' ? 'is-orbiting' : 'is-boxing')
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
    window.addEventListener('keydown', onKey)
  }

  const onMove = (e: MouseEvent) => {
    const p = local(e)
    if (mode === 'orbit') {
      const now = performance.now()
      const dt = Math.max(1, now - last.t)
      const dBearing = (p.x - last.x) * 0.5
      const dPitch = -(p.y - last.y) * 0.4
      map.jumpTo({ bearing: map.getBearing() + dBearing, pitch: map.getPitch() + dPitch })
      // Smoothed velocity (deg/ms) for inertia on release.
      velocity = {
        bearing: velocity.bearing * 0.6 + (dBearing / dt) * 0.4,
        pitch: velocity.pitch * 0.6 + (dPitch / dt) * 0.4,
      }
      last = { ...p, t: now }
    } else if (mode === 'box' && box) {
      const x = Math.min(start.x, p.x)
      const y = Math.min(start.y, p.y)
      box.style.transform = `translate(${x}px, ${y}px)`
      box.style.width = `${Math.abs(p.x - start.x)}px`
      box.style.height = `${Math.abs(p.y - start.y)}px`
    }
  }

  const finish = (e: MouseEvent | null) => {
    window.removeEventListener('mousemove', onMove)
    window.removeEventListener('mouseup', onUp)
    window.removeEventListener('keydown', onKey)
    canvasContainer.classList.remove('is-orbiting', 'is-boxing')

    if (mode === 'orbit' && e && performance.now() - last.t < 80) {
      const speed = Math.hypot(velocity.bearing, velocity.pitch)
      if (speed > 0.02) {
        const ms = 700
        map.easeTo({
          bearing: map.getBearing() + velocity.bearing * ms * 0.5,
          pitch: map.getPitch() + velocity.pitch * ms * 0.5,
          duration: ms,
          easing: (t) => 1 - Math.pow(1 - t, 3),
        })
      }
    } else if (mode === 'box' && e) {
      const p = local(e)
      if (Math.abs(p.x - start.x) > 6 && Math.abs(p.y - start.y) > 6) {
        map.fitScreenCoordinates([start.x, start.y], [p.x, p.y], map.getBearing(), { duration: 900 })
      }
    }
    box?.remove()
    box = null
    mode = null
  }

  const onUp = (e: MouseEvent) => finish(e)
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') finish(null)
  }

  // Capture phase on the outer container runs before Mapbox's listeners on the inner canvas container.
  container.addEventListener('mousedown', onDown, true)
  return () => {
    container.removeEventListener('mousedown', onDown, true)
    finish(null)
  }
}
