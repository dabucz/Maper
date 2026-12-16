import { useEffect, type RefObject } from 'react'

/**
 * Real refraction for the glass surfaces. Builds a per-element SVG
 * displacement map from the element's rounded-rect shape so the rim bends the
 * map behind it. Only Chromium supports SVG filters in `backdrop-filter`;
 * other browsers keep the plain CSS frosted glass.
 */
const NS = 'http://www.w3.org/2000/svg'

const brands = (navigator as Navigator & { userAgentData?: { brands: { brand: string }[] } }).userAgentData?.brands
export const supportsRefraction = !!brands?.some((b) => /Chromium|Google Chrome|Microsoft Edge/.test(b.brand))

let svgRoot: SVGSVGElement | null = null
let uid = 0

function getRoot() {
  if (!svgRoot) {
    svgRoot = document.createElementNS(NS, 'svg')
    svgRoot.setAttribute('aria-hidden', 'true')
    svgRoot.style.cssText = 'position:absolute;width:0;height:0;overflow:hidden;pointer-events:none'
    document.body.appendChild(svgRoot)
  }
  return svgRoot
}

function displacementMap(w: number, h: number, r: number, bezel: number) {
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')!
  const img = ctx.createImageData(w, h)
  const d = img.data
  const hw = w / 2
  const hh = h / 2
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const cx = x + 0.5 - hw
      const cy = y + 0.5 - hh
      const qx = Math.abs(cx) - (hw - r)
      const qy = Math.abs(cy) - (hh - r)
      let dist: number
      let nx = 0
      let ny = 0
      if (qx > 0 && qy > 0) {
        const l = Math.hypot(qx, qy) || 1
        dist = r - l
        nx = (qx / l) * Math.sign(cx)
        ny = (qy / l) * Math.sign(cy)
      } else if (qx > qy) {
        dist = r - qx
        nx = Math.sign(cx)
      } else {
        dist = r - qy
        ny = Math.sign(cy)
      }
      let R = 128
      let G = 128
      if (dist >= 0 && dist < bezel) {
        const t = 1 - dist / bezel
        const m = t * t * t // strongest right at the rim, like a convex lens edge
        R = 128 - nx * m * 127
        G = 128 - ny * m * 127
      }
      const i = (y * w + x) * 4
      d[i] = R
      d[i + 1] = G
      d[i + 2] = 128
      d[i + 3] = 255
    }
  }
  ctx.putImageData(img, 0, 0)
  return canvas.toDataURL()
}

type Opts = { bezel?: number; scale?: number; blur?: number; saturate?: number }

export function useLiquidGlass(ref: RefObject<HTMLElement | null>, opts: Opts = {}) {
  const { bezel = 18, scale = 56, blur = 8, saturate = 1.9 } = opts
  useEffect(() => {
    const el = ref.current
    if (!el || !supportsRefraction) return
    const id = `lg-${++uid}`
    const filter = document.createElementNS(NS, 'filter')
    filter.id = id
    filter.setAttribute('filterUnits', 'userSpaceOnUse')
    filter.setAttribute('primitiveUnits', 'userSpaceOnUse')
    filter.setAttribute('color-interpolation-filters', 'sRGB')
    filter.setAttribute('x', '0')
    filter.setAttribute('y', '0')
    filter.innerHTML = `
      <feGaussianBlur in="SourceGraphic" stdDeviation="${blur}" edgeMode="duplicate" result="blur"/>
      <feImage x="0" y="0" preserveAspectRatio="none" result="map"/>
      <feDisplacementMap in="blur" in2="map" scale="${scale}" xChannelSelector="R" yChannelSelector="G" result="bent"/>
      <feColorMatrix in="bent" type="saturate" values="${saturate}"/>`
    getRoot().appendChild(filter)
    const image = filter.querySelector('feImage')!

    let last = ''
    const update = () => {
      const w = Math.round(el.offsetWidth)
      const h = Math.round(el.offsetHeight)
      if (!w || !h) return
      const css = parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0
      const r = Math.min(css, w / 2, h / 2)
      const key = `${w}x${h}r${r}`
      if (key === last) return
      last = key
      filter.setAttribute('width', String(w))
      filter.setAttribute('height', String(h))
      image.setAttribute('width', String(w))
      image.setAttribute('height', String(h))
      image.setAttribute('href', displacementMap(w, h, r, Math.min(bezel, r || bezel)))
      el.style.setProperty('backdrop-filter', `url(#${id})`)
      el.classList.add('refract')
    }
    update()
    // Surfaces that animate their size (search results unfolding) would rebuild the map every frame;
    // throttle to one rebuild per 150ms plus a trailing one when resizing settles.
    let timer: number | undefined
    let lastRun = 0
    const schedule = () => {
      const wait = 150 - (performance.now() - lastRun)
      window.clearTimeout(timer)
      if (wait <= 0) {
        lastRun = performance.now()
        update()
      }
      timer = window.setTimeout(() => {
        lastRun = performance.now()
        update()
      }, Math.max(wait, 160))
    }
    const ro = new ResizeObserver(schedule)
    ro.observe(el)
    return () => {
      window.clearTimeout(timer)
      ro.disconnect()
      filter.remove()
      el.style.removeProperty('backdrop-filter')
      el.classList.remove('refract')
    }
  }, [ref, bezel, scale, blur, saturate])
}
