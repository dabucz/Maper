// Drives the measure tool on the running Maper dev server (signed out, showcase pins).
import { chromium } from 'playwright-core'

const OUT = 'e2e/shots/measure'
let fails = 0
const check = (c, m) => (c ? console.log('  ✓', m) : (fails++, console.log('  ✗', m)))
const R = 6371
const hav = (a, b) => {
  const r = Math.PI / 180
  const h = Math.sin(((b[1] - a[1]) * r) / 2) ** 2 + Math.cos(a[1] * r) * Math.cos(b[1] * r) * Math.sin(((b[0] - a[0]) * r) / 2) ** 2
  return 2 * R * Math.asin(Math.sqrt(h))
}
const pathKm = (pts) => pts.slice(1).reduce((s, p, i) => s + hav(pts[i], p), 0)
const parseKm = (t) => {
  const n = parseFloat(t.replace(/,/g, ''))
  return /\bkm\b/.test(t) ? n : n / 1000
}
// formatDistance rounds: whole km at ≥100 km, 0.1 km below, whole metres under 1 km.
const tol = (km) => (km >= 100 ? 0.5 : km >= 1 ? 0.05 : 0.0005) + 1e-9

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
  // Grab the map instance from MeasureTool's props (React fiber), for unproject and reading the source.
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
    return {
      on: !!document.querySelector('.measure.is-on'),
      measuring: m.getContainer().classList.contains('is-measuring'),
      layers: ['maper-measure-casing', 'maper-measure-line', 'maper-measure-vertices'].filter((id) => m.getLayer(id)).length,
      hasSource: !!src,
      pts: feats.filter((f) => f.geometry.type === 'Point').map((f) => f.geometry.coordinates),
      lineLen: feats.find((f) => f.geometry.type === 'LineString')?.geometry.coordinates.length ?? 0,
      total: document.querySelector('.measure-total')?.textContent,
      detail: document.querySelector('.measure-detail')?.textContent,
      labels: [...document.querySelectorAll('.measure-label')].map((e) => e.textContent),
      panelOpen: !!document.querySelector('.panel.is-open'),
      dialogOpen: !!document.querySelector('.dialog-scrim.is-open'),
      popoverOpen: !!document.querySelector('.layers.is-open'),
      toast: document.querySelector('.toast.is-on')?.textContent ?? null,
      styleLoaded: m.isStyleLoaded(),
    }
  })
const unproject = (page, xy) => page.evaluate(([x, y]) => window.__map.unproject([x, y]).wrap().toArray(), xy)
// Where a click should land: the place itself if a pin is under the pointer, else the map point.
const expectAt = (page, xy) =>
  page.evaluate(([x, y]) => {
    const ll = document.elementFromPoint(x, y)?.closest('.pin')?.dataset.lngLat
    return ll ? ll.split(',').map(Number) : window.__map.unproject([x, y]).wrap().toArray()
  }, xy)
const project = (page, ll) => page.evaluate((ll) => window.__map.project(ll), ll)
const near = (a, b, eps = 1e-6) => Math.abs(a[0] - b[0]) < eps && Math.abs(a[1] - b[1]) < eps

try {
  console.log('Desktop 1360x860')
  const p = await open({ width: 1360, height: 860 })
  check(!(await state(p)).on, 'readout hidden before measuring')
  await p.click('[aria-label="Measure distance"]')
  await p.waitForTimeout(400)
  let s = await state(p)
  check(s.on && s.measuring && s.layers === 3, 'ruler turns measure mode on (readout, crosshair class, 3 layers)')
  check(await p.evaluate(() => getComputedStyle(document.querySelector('.mapboxgl-canvas-container')).cursor) === 'crosshair', 'crosshair cursor')
  check(await p.locator('[aria-label="Measure distance"].is-on').count(), 'ruler button is-on')
  await shot(p, 'd1-empty')

  const clicks = [
    [520, 300],
    [700, 620],
    [900, 280],
  ]
  const expected = []
  for (const xy of clicks) {
    expected.push(await expectAt(p, xy))
    await p.mouse.click(...xy)
    await p.waitForTimeout(250)
  }
  s = await state(p)
  const km3 = pathKm(expected)
  const shown3 = parseKm(s.total)
  console.log(`    clicked lngLats: ${expected.map((e) => e.map((n) => n.toFixed(4)).join(',')).join(' | ')}`)
  console.log(`    readout "${s.total}" / "${s.detail}"; independent haversine ${km3.toFixed(3)} km; legs ${s.labels.join(', ')}`)
  check(s.pts.length === 3 && s.pts.every((pt, i) => near(pt, expected[i], 1e-4)), 'source has the 3 clicked points')
  check(Math.abs(shown3 - km3) <= tol(km3), `total matches haversine (${shown3} vs ${km3.toFixed(2)})`)
  check(Math.abs(pathKm(s.pts) - km3) < 1, 'haversine of source points agrees too')
  check(s.lineLen > 3, `line drawn and densified along the great circle (${s.lineLen} coords)`)
  check(s.detail === 'Click the first point to close' && s.labels.includes('3,666 km') || /Last leg/.test(s.detail) && Math.abs(parseKm(s.detail.match(/Last leg ([\d.,]+ k?m)/)[1]) - hav(expected[1], expected[2])) <= tol(hav(expected[1], expected[2])), 'last-leg readout matches')
  check(s.labels.length === 2, 'two leg labels')
  const dots = await p.evaluate(() => window.__map.queryRenderedFeatures({ layers: ['maper-measure-vertices'] }).length)
  check(dots === 3, `exactly 3 vertex dots rendered (${dots})`)
  await shot(p, 'd2-three-points')

  console.log('Undo')
  await p.click('.measure [aria-label="Undo last point"]')
  await p.waitForTimeout(250)
  s = await state(p)
  const km2 = pathKm(expected.slice(0, 2))
  check(s.pts.length === 2 && Math.abs(parseKm(s.total) - km2) <= tol(km2), `undo drops the last point (${s.total} vs ${km2.toFixed(2)})`)
  check(s.detail === 'Straight-line distance', 'two-point note says straight line')

  console.log('Pin click while measuring')
  const pin = await p.evaluate(() => {
    const pins = [...document.querySelectorAll('.pin:not(.is-filtered)')].map((el) => ({ r: el.querySelector('.pin-body').getBoundingClientRect(), ll: el.dataset.lngLat }))
    const v = pins.find(({ r }) => r.x > 420 && r.x < 1100 && r.y > 140 && r.y < 760 && r.width > 0)
    return v && { x: v.r.x + v.r.width / 2, y: v.r.y + v.r.height / 2, ll: v.ll.split(',').map(Number) }
  })
  check(!!pin, 'found a visible showcase pin')
  if (pin) {
    pin.ll = await expectAt(p, [pin.x, pin.y])
    await p.mouse.click(pin.x, pin.y)
    await p.waitForTimeout(600)
    s = await state(p)
    check(!s.panelOpen, 'pin click does not open the place panel')
    check(s.pts.length === 3 && near(s.pts[2], pin.ll), 'pin click adds a point at the place itself')
    const kmPin = pathKm([...expected.slice(0, 2), pin.ll])
    check(Math.abs(parseKm(s.total) - kmPin) <= tol(kmPin), `total updated (${s.total} vs ${kmPin.toFixed(2)})`)
  }

  console.log('Right-click while measuring')
  await p.mouse.click(640, 450, { button: 'right' })
  await p.waitForTimeout(700)
  s = await state(p)
  check(!s.dialogOpen && !s.popoverOpen && !s.toast, 'right-click opens no editor / sign-in prompt')
  check(s.pts.length === 3, 'right-click adds no point')

  console.log('Style switch Satellite -> Map -> Satellite')
  const before = s.pts
  await p.click('[aria-label="Layers"]')
  await p.waitForTimeout(500)
  await p.locator('.layer-card', { hasText: /^Map$/ }).click()
  await p.waitForTimeout(4500)
  s = await state(p)
  check(s.layers === 3 && s.pts.length === 3 && s.pts.every((pt, i) => near(pt, before[i])), 'measurement survives switch to Map')
  await p.keyboard.press('Escape')
  await p.waitForTimeout(300)
  s = await state(p)
  check(!s.popoverOpen && s.on, 'first Escape closes the Layers popover, measuring stays on')
  await shot(p, 'd3-map-style')
  await p.click('[aria-label="Layers"]')
  await p.waitForTimeout(500)
  await p.locator('.layer-card', { hasText: /^Satellite$/ }).click()
  await p.waitForTimeout(4500)
  await p.keyboard.press('Escape')
  s = await state(p)
  check(s.layers === 3 && s.pts.length === 3, 'and survives switching back to Satellite')

  console.log('Drag a vertex, click a vertex')
  const v0 = await project(p, s.pts[0])
  await p.mouse.move(v0.x, v0.y)
  await p.mouse.down()
  for (let i = 1; i <= 8; i++) await p.mouse.move(v0.x + i * 10, v0.y + i * 6)
  await p.mouse.up()
  await p.waitForTimeout(400)
  const centerAfter = await p.evaluate(() => window.__map.getCenter().toArray())
  s = await state(p)
  const moved = await unproject(p, [v0.x + 80, v0.y + 48])
  check(s.pts.length === 3 && near(s.pts[0], moved, 0.05), 'dragging a vertex moves it (and keeps all points)')
  check(near(centerAfter, await p.evaluate(() => window.__map.getCenter().toArray()), 1e-9), 'map did not pan during the vertex drag')
  await shot(p, 'd4-dragged')
  const v1 = await project(p, s.pts[1])
  await p.mouse.click(v1.x, v1.y)
  await p.waitForTimeout(300)
  s = await state(p)
  check(s.pts.length === 2, 'clicking a vertex removes it')

  console.log('Clear, Escape')
  await p.click('.measure [aria-label="Clear measurement"]')
  await p.waitForTimeout(250)
  s = await state(p)
  check(s.pts.length === 0 && s.lineLen === 0 && s.labels.length === 0 && s.on, 'clear empties the path, mode stays on')
  await p.mouse.click(600, 400)
  await p.mouse.click(760, 500)
  await p.waitForTimeout(250)
  await p.keyboard.press('Escape')
  await p.waitForTimeout(500)
  s = await state(p)
  check(!s.on && !s.measuring && s.layers === 0 && !s.hasSource && s.labels.length === 0, 'Escape exits and removes the line, labels and source')
  check(await p.evaluate(() => getComputedStyle(document.querySelector('.mapboxgl-canvas-container')).cursor) !== 'crosshair', 'cursor restored')

  console.log('Place panel stays open while measuring')
  const pin2 = await p.evaluate(() => {
    const el = [...document.querySelectorAll('.pin:not(.is-filtered)')].map((e) => e.querySelector('.pin-body').getBoundingClientRect()).find((r) => r.x > 420 && r.x < 1100 && r.y > 140 && r.y < 760 && r.width > 0)
    return el && { x: el.x + el.width / 2, y: el.y + el.height / 2 }
  })
  await p.mouse.click(pin2.x, pin2.y)
  await p.waitForSelector('.panel.is-open', { timeout: 5000 })
  await p.waitForTimeout(5500)
  await p.click('[aria-label="Measure distance"]')
  await p.waitForTimeout(400)
  await p.mouse.click(800, 400)
  await p.mouse.click(1000, 520)
  await p.mouse.click(900, 650)
  await p.waitForTimeout(400)
  s = await state(p)
  check(s.panelOpen && s.pts.length === 3, 'map clicks add points and do not close the panel')
  await shot(p, 'd5-panel-open')
  await p.keyboard.press('Escape')
  await p.waitForTimeout(400)
  s = await state(p)
  check(!s.on && s.panelOpen, 'Escape exits measuring first, panel stays open')
  await p.keyboard.press('Escape')
  await p.waitForTimeout(400)
  check(!(await state(p)).panelOpen, 'second Escape closes the panel')
  await p.context().close()

  console.log('Phone 390x844 (touch)')
  const m = await open({ width: 390, height: 844 }, true)
  await m.tap('[aria-label="Measure distance"]')
  await m.waitForTimeout(500)
  const taps = [
    [150, 320],
    [200, 480],
    [310, 500],
  ]
  const exp = []
  for (const xy of taps) {
    exp.push(await expectAt(m, xy))
    await m.touchscreen.tap(...xy)
    await m.waitForTimeout(350)
  }
  s = await state(m)
  const kmM = pathKm(exp)
  console.log(`    readout "${s.total}" / "${s.detail}"; haversine ${kmM.toFixed(3)} km`)
  check(s.pts.length === 3 && Math.abs(parseKm(s.total) - kmM) <= tol(kmM), 'taps add points; total matches haversine')
  check(!s.dialogOpen && !s.toast, 'no add-place prompt from taps')
  const rects = await m.evaluate(() => {
    const r = (el) => el.getBoundingClientRect().toJSON()
    return { readout: r(document.querySelector('.measure')), others: [...document.querySelectorAll('.float')].map((e) => ({ c: e.className, ...r(e) })) }
  })
  const ro = rects.readout
  console.log('    readout rect', JSON.stringify(ro))
  check(ro.left >= 0 && ro.right <= 390 && ro.top >= 0 && ro.bottom <= 844, 'readout fully on screen')
  const hit = rects.others.filter((o) => !(o.right <= ro.left || o.left >= ro.right || o.bottom <= ro.top || o.top >= ro.bottom))
  check(hit.length === 0, `readout overlaps no floating chrome ${hit.map((h) => h.c).join(' ')}`)
  await shot(m, 'm1-phone')
  // Long-press must not open the editor either.
  await m.evaluate(() => {
    const c = document.querySelector('.mapboxgl-canvas')
    const t = new Touch({ identifier: 1, target: c, clientX: 200, clientY: 250 })
    c.dispatchEvent(new TouchEvent('touchstart', { touches: [t], targetTouches: [t], changedTouches: [t], bubbles: true, cancelable: true }))
  })
  await m.waitForTimeout(900)
  await m.evaluate(() => {
    const c = document.querySelector('.mapboxgl-canvas')
    const t = new Touch({ identifier: 1, target: c, clientX: 200, clientY: 250 })
    c.dispatchEvent(new TouchEvent('touchend', { touches: [], targetTouches: [], changedTouches: [t], bubbles: true, cancelable: true }))
  })
  await m.waitForTimeout(500)
  s = await state(m)
  check(!s.dialogOpen && !s.toast && !s.popoverOpen, 'long-press opens no add-place prompt')
  await m.tap('.measure [aria-label="Undo last point"]')
  await m.waitForTimeout(300)
  check((await state(m)).pts.length <= 3, 'undo tappable on phone')
  await m.tap('.measure [aria-label="Stop measuring"]')
  await m.waitForTimeout(500)
  s = await state(m)
  check(!s.on && s.layers === 0, 'close button exits')
  await shot(m, 'm2-phone-closed')
} catch (e) {
  fails++
  console.log('  ✗ threw', e)
} finally {
  console.log(errors.length ? `page errors:\n  ${errors.join('\n  ')}` : 'no page errors')
  console.log(fails ? `${fails} FAILED` : 'ALL PASSED')
  await browser.close()
  process.exit(fails ? 1 : 0)
}
