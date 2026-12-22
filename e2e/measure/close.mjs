// Closing a measurement into a shape: perimeter + geodesic area, reopen, drag, style switch, phone.
import { chromium } from 'playwright-core'

const OUT = 'e2e/shots/measure'
let fails = 0
const check = (c, m) => (c ? console.log('  ✓', m) : (fails++, console.log('  ✗', m)))
const R = 6371
const r = Math.PI / 180
const hav = (a, b) => 2 * R * Math.asin(Math.sqrt(Math.sin(((b[1] - a[1]) * r) / 2) ** 2 + Math.cos(a[1] * r) * Math.cos(b[1] * r) * Math.sin(((b[0] - a[0]) * r) / 2) ** 2))
const perim = (pts) => pts.reduce((s, p, i) => s + hav(p, pts[(i + 1) % pts.length]), 0)
// Independent check: fan of spherical triangles from vertex 0, each by L'Huilier's theorem, signed by orientation.
const vec = ([lng, lat]) => [Math.cos(lat * r) * Math.cos(lng * r), Math.cos(lat * r) * Math.sin(lng * r), Math.sin(lat * r)]
const arc = (u, v) => Math.acos(Math.min(1, Math.max(-1, u[0] * v[0] + u[1] * v[1] + u[2] * v[2])))
const det = (a, b, c) => a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])
function lhuilierKm2(pts) {
  const v = pts.map(vec)
  let sum = 0
  for (let i = 1; i < v.length - 1; i++) {
    const [A, B, C] = [v[0], v[i], v[i + 1]]
    const a = arc(B, C), b = arc(A, C), c = arc(A, B), s = (a + b + c) / 2
    const E = 4 * Math.atan(Math.sqrt(Math.max(0, Math.tan(s / 2) * Math.tan((s - a) / 2) * Math.tan((s - b) / 2) * Math.tan((s - c) / 2))))
    sum += Math.sign(det(A, B, C)) * E
  }
  return Math.abs(sum) * R * R
}
const parseArea = (t) => {
  const n = parseFloat(t.replace(/[^\d.]/g, ''))
  return /km²/.test(t) ? n : /ha/.test(t) ? n / 100 : n / 1e6
}
const parseKm = (t) => parseFloat(t.replace(/[^\d.]/g, '')) / (/\bkm\b/.test(t) ? 1 : 1000)
const rel = (a, b) => Math.abs(a - b) / b

const BOX = [[0, 0], [1, 0], [1, 1], [0, 1]]
const CENTRAL_PARK = [[-73.973, 40.7644], [-73.9819, 40.7681], [-73.9582, 40.8006], [-73.9493, 40.7969]] // 5th/59th, CPW/59th, CPW/110th, 5th/110th
const WYOMING = [[-111.05, 41], [-104.05, 41], [-104.05, 45], [-111.05, 45]]

const browser = await chromium.launch({
  executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
})
const errors = []
async function open(viewport, touch = false) {
  const ctx = await browser.newContext({ viewport, hasTouch: touch, isMobile: touch, deviceScaleFactor: touch ? 2 : 1 })
  const page = await ctx.newPage()
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => m.type() === 'error' && !/mapbox|tiles|Failed to load resource|google/i.test(m.text()) && errors.push(m.text()))
  await page.goto('http://localhost:5180')
  await page.waitForSelector('.app.is-ready', { timeout: 60000 })
  await page.waitForTimeout(6500)
  await page.evaluate(() => {
    const el = document.querySelector('.measure')
    let f = el[Object.keys(el).find((k) => k.startsWith('__reactFiber'))]
    while (f && !f.memoizedProps?.map?.getSource) f = f.return
    window.__map = f.memoizedProps.map
  })
  return page
}
const shot = (page, name) => page.screenshot({ path: `${OUT}/${name}.png` })
const state = (page) =>
  page.evaluate(() => {
    const m = window.__map
    const src = m.getSource('maper-measure')
    const feats = src ? src.serialize().data.features : []
    const order = m.getStyle().layers.map((l) => l.id)
    return {
      on: !!document.querySelector('.measure.is-on'),
      closed: !!document.querySelector('.measure.is-closed'),
      polygon: feats.some((f) => f.geometry.type === 'Polygon'),
      pts: feats.filter((f) => f.geometry.type === 'Point').map((f) => f.geometry.coordinates),
      fill: !!m.getLayer('maper-measure-fill'),
      order: ['maper-measure-fill', 'maper-measure-casing', 'maper-measure-line', 'maper-measure-vertices'].map((id) => order.indexOf(id)),
      total: document.querySelector('.measure-total')?.textContent,
      detail: document.querySelector('.measure-detail')?.textContent,
      labels: document.querySelectorAll('.measure-label').length,
      tip: document.querySelector('.measure-tip')?.textContent ?? null,
      cursor: m.getCanvas().style.cursor,
      panel: !!document.querySelector('.panel.is-open'),
    }
  })
const jump = async (page, opts) => {
  await page.evaluate((o) => window.__map.jumpTo({ pitch: 0, bearing: 0, ...o }), opts)
  await page.evaluate(() => new Promise((res) => (window.__map.loaded() ? res() : window.__map.once('idle', res))))
  await page.waitForTimeout(800)
}
const px = (page, ll) => page.evaluate((ll) => window.__map.project(ll), ll).then((p) => [Math.round(p.x), Math.round(p.y)])
const unproject = (page, xy) => page.evaluate(([x, y]) => window.__map.unproject([x, y]).wrap().toArray(), xy)

try {
  console.log('Area function (the app module itself, imported through Vite)')
  const fn = await (async () => {
    const p = await open({ width: 1360, height: 860 })
    const res = await p.evaluate(
      async ([box, cp, wy]) => {
        const m = await import('/src/measure.ts')
        return {
          box: m.areaM2(box) / 1e6,
          boxRev: m.areaM2([...box].reverse()) / 1e6,
          cp: m.areaM2(cp) / 1e6,
          wy: m.areaM2(wy) / 1e6,
          fmt: [50, 9999, 12000, 124000, 999000, 1.2e6, 3.21e9].map(m.formatArea),
          tri: m.areaM2([[0, 0], [1, 0], [0, 1]]) / 1e6,
        }
      },
      [BOX, CENTRAL_PARK, WYOMING],
    )
    console.log(`    1°x1° equator box: ${res.box.toFixed(2)} km² (reversed ${res.boxRev.toFixed(2)}), L'Huilier ${lhuilierKm2(BOX).toFixed(2)}, expected ≈ 12,364`)
    console.log(`    Central Park: ${res.cp.toFixed(4)} km² (L'Huilier ${lhuilierKm2(CENTRAL_PARK).toFixed(4)}), official 3.41 km²`)
    console.log(`    Wyoming box: ${res.wy.toFixed(0)} km² (L'Huilier ${lhuilierKm2(WYOMING).toFixed(0)}), official 253,348 km²`)
    console.log(`    formatArea: ${res.fmt.join(' | ')}`)
    check(rel(res.box, 12364) < 0.005 && Math.abs(res.box - res.boxRev) < 1e-6, '1°x1° box within 0.5% of 12,364 km², orientation-independent')
    check(rel(res.box, lhuilierKm2(BOX)) < 1e-6 && rel(res.cp, lhuilierKm2(CENTRAL_PARK)) < 1e-4 && rel(res.wy, lhuilierKm2(WYOMING)) < 1e-6, "matches an independent L'Huilier triangle-fan computation")
    check(rel(res.tri, lhuilierKm2([[0, 0], [1, 0], [0, 1]])) < 1e-6, 'triangle matches too')
    check(rel(res.cp, 3.41) < 0.04, 'Central Park within 4% of 3.41 km² (street-corner coords include the bordering sidewalks, so a little high)')
    check(rel(res.wy, 253348) < 0.005, 'Wyoming within 0.5% of its official area')
    check(res.fmt.join('|') === '50 m²|9,999 m²|1.2 ha|12.4 ha|99.9 ha|1.20 km²|3,210 km²', 'formatArea m² → ha → km²')
    return p
  })()
  const p = fn

  console.log('Desktop: close the 1°x1° box by clicking the first point')
  await p.click('[aria-label="Measure distance"]')
  await jump(p, { center: [0.5, 0.5], zoom: 7.6 })
  const corners = []
  for (const ll of BOX) {
    const xy = await px(p, ll)
    corners.push({ xy, ll: await unproject(p, xy) })
    await p.mouse.click(...xy)
    await p.waitForTimeout(250)
  }
  let s = await state(p)
  check(s.pts.length === 4 && !s.closed, '4 points, still open')
  await p.mouse.move(corners[0].xy[0], corners[0].xy[1])
  await p.waitForTimeout(250)
  s = await state(p)
  check(s.tip === 'Click to close' && s.cursor === 'pointer', `hovering the first dot shows "${s.tip}" and a pointer cursor`)
  await shot(p, 'c0-hover-close')
  await p.mouse.click(...corners[0].xy)
  await p.waitForTimeout(400)
  s = await state(p)
  const clicked = corners.map((c) => c.ll)
  const want = lhuilierKm2(clicked)
  console.log(`    readout "${s.total}" / "${s.detail}"; clicked-corner area (L'Huilier) ${want.toFixed(1)} km², perimeter (haversine) ${perim(clicked).toFixed(2)} km`)
  check(s.closed && s.polygon && s.fill && s.pts.length === 4, 'clicking the first point closes the shape (polygon + fill), keeps 4 points')
  check(s.order.every((v, i) => v >= 0 && (i === 0 || v > s.order[i - 1])), `fill sits under casing, line and dots (${s.order})`)
  check(/^Area/.test(s.total) && rel(parseArea(s.total), want) < 0.001, 'area matches the clicked corners')
  check(rel(parseArea(s.total), 12364) < 0.005, 'and is within 0.5% of 12,364 km²')
  check(/^Perimeter/.test(s.detail) && Math.abs(parseKm(s.detail.match(/Perimeter ([\d.,]+ k?m)/)[1]) - perim(clicked)) <= 0.5, 'perimeter includes the closing leg')
  check(s.labels === 4, 'four leg labels, closing leg included')
  await shot(p, 'c1-closed-satellite')

  console.log('Reopen / close again')
  await p.mouse.move(corners[0].xy[0], corners[0].xy[1])
  await p.waitForTimeout(200)
  check((await state(p)).tip === 'Click to reopen', 'hover tip says reopen while closed')
  await p.click('.measure [aria-label="Reopen shape"]')
  await p.waitForTimeout(300)
  s = await state(p)
  check(!s.closed && !s.polygon && s.pts.length === 4 && s.labels === 3, 'Undo while closed reopens (drops the closing leg, keeps the points)')
  await p.mouse.click(...corners[0].xy)
  await p.waitForTimeout(300)
  check((await state(p)).closed, 'first point closes again')
  await p.mouse.click(...corners[0].xy)
  await p.waitForTimeout(300)
  s = await state(p)
  check(!s.closed && s.pts.length === 4, 'clicking the first point while closed reopens it')
  await p.mouse.click(...corners[0].xy)
  await p.waitForTimeout(300)

  console.log('Drag a vertex while closed')
  const before = parseArea((await state(p)).total)
  const v2 = corners[2].xy
  await p.mouse.move(...v2)
  await p.mouse.down()
  for (let i = 1; i <= 8; i++) await p.mouse.move(v2[0] + i * 12, v2[1] - i * 8)
  await p.mouse.up()
  await p.waitForTimeout(500)
  s = await state(p)
  check(s.closed && s.pts.length === 4, 'still closed with 4 points after the drag')
  check(Math.abs(parseArea(s.total) - before) > 50 && rel(parseArea(s.total), lhuilierKm2(s.pts)) < 0.001, `area updated to ${s.total} (L'Huilier of new points ${lhuilierKm2(s.pts).toFixed(1)} km²)`)
  await shot(p, 'c2-dragged')

  console.log('Style switch while closed')
  for (const t of [/^Map$/, /^Satellite$/]) {
    await p.click('[aria-label="Layers"]')
    await p.waitForTimeout(500)
    await p.locator('.layer-card', { hasText: t }).click()
    await p.waitForTimeout(4500)
    await p.keyboard.press('Escape')
    await p.waitForTimeout(300)
    s = await state(p)
    check(s.on && s.closed && s.polygon && s.fill && s.pts.length === 4 && s.order.every((v, i) => v >= 0 && (i === 0 || v > s.order[i - 1])), `survives switch to ${t.source.replace(/[\^$]/g, '')} (fill re-added under the line)`)
    if (t.source.includes('Map')) await shot(p, 'c3-closed-map')
  }

  console.log('Removing vertices while closed')
  let pts = s.pts
  await p.mouse.click(...(await px(p, pts[1])))
  await p.waitForTimeout(300)
  s = await state(p)
  check(s.closed && s.pts.length === 3, 'removing a non-first vertex keeps a 3-point shape closed')
  await p.mouse.click(...(await px(p, s.pts[1])))
  await p.waitForTimeout(300)
  s = await state(p)
  check(!s.closed && s.pts.length === 2 && !s.polygon, 'dropping below 3 points reopens')

  console.log('Map click while closed starts a new measurement')
  pts = s.pts
  const far = [200, 200]
  await p.mouse.click(...far)
  await p.waitForTimeout(250)
  s = await state(p)
  const p3 = s.pts[2]
  await p.mouse.click(...(await px(p, pts[0])))
  await p.waitForTimeout(300)
  check((await state(p)).closed, 'closed a 3-point triangle')
  await p.mouse.click(700, 650)
  await p.waitForTimeout(300)
  s = await state(p)
  check(!s.closed && s.pts.length === 1 && !s.panel, 'next map click starts a new path with that point')
  void p3

  await p.keyboard.press('Escape')
  await p.waitForTimeout(400)
  s = await state(p)
  check(!s.on && !s.fill && s.labels === 0, 'Escape exits and removes everything')
  await p.context().close()

  console.log('Phone 390x844 (touch): Central Park')
  const m = await open({ width: 390, height: 844 }, true)
  await m.tap('[aria-label="Measure distance"]')
  await jump(m, { center: [-73.9656, 40.7825], zoom: 12.5, bearing: 29, padding: { top: 120, bottom: 220, left: 0, right: 0 } })
  const taps = []
  for (const ll of CENTRAL_PARK) {
    const xy = await px(m, ll)
    taps.push({ xy, ll: await unproject(m, xy) })
    await m.touchscreen.tap(...xy)
    await m.waitForTimeout(350)
  }
  s = await state(m)
  check(s.pts.length === 4 && /first point to close|Last leg/.test(s.detail), `4 taps placed (${s.detail})`)
  await m.touchscreen.tap(...taps[0].xy)
  await m.waitForTimeout(500)
  s = await state(m)
  const cpWant = lhuilierKm2(taps.map((t) => t.ll))
  console.log(`    readout "${s.total}" / "${s.detail}"; tapped-corner area ${(cpWant * 100).toFixed(1)} ha, official 341 ha`)
  check(s.closed && Math.abs(parseArea(s.total) - cpWant) <= 0.005 + 1e-9, 'tapping the first point closes; area matches the tapped corners')
  check(rel(parseArea(s.total), 3.41) < 0.04, 'Central Park area close to the official 341 ha')
  const fit = await m.evaluate(() => {
    const ro = document.querySelector('.measure').getBoundingClientRect()
    const t = document.querySelector('.measure-total'), d = document.querySelector('.measure-detail')
    const others = [...document.querySelectorAll('.float')].filter((e) => {
      const o = e.getBoundingClientRect()
      return !(o.right <= ro.left || o.left >= ro.right || o.bottom <= ro.top || o.top >= ro.bottom)
    })
    return { ro: ro.toJSON(), clipped: t.scrollWidth > t.clientWidth || d.scrollWidth > d.clientWidth, overlaps: others.length }
  })
  console.log('    readout rect', JSON.stringify(fit.ro))
  check(fit.ro.left >= 0 && fit.ro.right <= 390 && !fit.clipped && !fit.overlaps, 'readout fits at 390px with both numbers, nothing clipped or overlapping')
  await shot(m, 'c4-phone-closed')
  await m.tap('.measure [aria-label="Reopen shape"]')
  await m.waitForTimeout(300)
  check(!(await state(m)).closed, 'Reopen tappable on phone')
} catch (e) {
  fails++
  console.log('  ✗ threw', e)
} finally {
  console.log(errors.length ? `page errors:\n  ${errors.join('\n  ')}` : 'no page errors')
  console.log(fails ? `${fails} FAILED` : 'ALL PASSED')
  await browser.close()
  process.exit(fails ? 1 : 0)
}
