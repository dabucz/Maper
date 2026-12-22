import { open, jump, browser, shot, errors } from './lib.mjs'
import { inspectAt, card } from './helpers.mjs'
let fails = 0
const check = (c, m) => (c ? console.log('  ✓', m) : (fails++, console.log('  ✗', m)))
const state = (page) => page.evaluate(() => ({
  inspecting: document.querySelector('.map').classList.contains('is-inspecting'),
  measuring: document.querySelector('.map').classList.contains('is-measuring'),
  card: !!document.querySelector('.inspect-card'),
  dot: document.querySelectorAll('.inspect-dot').length,
  bar: document.querySelector('.inspect-bar')?.classList.contains('is-on'),
  measureBar: document.querySelector('.measure')?.classList.contains('is-on'),
  panel: !!document.querySelector('.panel.is-open'),
  dialog: !!document.querySelector('.dialog-scrim.is-open, .dialog.is-open'),
  popover: !!document.querySelector('.account-menu.is-open, .layers.is-open'),
  inspectBtn: document.querySelector('[aria-label="Inspect the map"]').getAttribute('aria-pressed'),
  measureBtn: document.querySelector('[aria-label="Measure distance"]').getAttribute('aria-pressed'),
  cursor: getComputedStyle(document.querySelector('.mapboxgl-canvas-container')).cursor.slice(0, 40),
}))
const page = await open()

console.log('1. Toggle on, cursor, bar')
await page.click('[aria-label="Inspect the map"]')
await page.waitForTimeout(500)
let s = await state(page)
check(s.inspecting && s.bar && s.inspectBtn === 'true', 'mode on: class, bar, pressed button')
check(/url\(/.test(s.cursor), `magnifier cursor (${s.cursor})`)

console.log('2. Inspect, then switch style with the card open')
await jump(page, [15.7399, 50.736], 14)
let r = await inspectAt(page, [15.7399, 50.736])
check(r.title === 'Sněžka', `Sněžka on satellite (${r.title})`)
await page.click('[aria-label="Layers"]')
await page.waitForTimeout(500)
await page.click('.layer-card:nth-child(2)')
await page.waitForTimeout(800)
await page.keyboard.press('Escape') // closes the layers popover first
await page.waitForTimeout(4000)
s = await state(page)
check(s.card && s.dot === 1 && s.inspecting, 'card, dot and mode survive the style switch')
check(!s.popover, 'Escape closed the popover first, card still open: ' + s.card)
r = await inspectAt(page, [15.7399, 50.736])
check(r.title === 'Sněžka' && r.wiki, `inspects again on Map style (${r.title}, ${r.wiki})`)
await shot(page, 'b-after-style-switch')

console.log('3. Escape: card first, then the mode')
await page.keyboard.press('Escape')
await page.waitForTimeout(300)
s = await state(page)
check(!s.card && s.dot === 0 && s.inspecting, 'first Escape closes the card, mode stays')
await page.keyboard.press('Escape')
await page.waitForTimeout(300)
s = await state(page)
check(!s.inspecting && !s.bar, 'second Escape leaves the mode')

console.log('4. Mutual exclusion with measure')
await page.click('[aria-label="Inspect the map"]')
await page.waitForTimeout(300)
await inspectAt(page, [15.7399, 50.736])
await page.click('[aria-label="Measure distance"]')
await page.waitForTimeout(500)
s = await state(page)
check(s.measuring && !s.inspecting && !s.card && s.dot === 0, 'measure on turns inspect off and drops card + dot')
await page.click('[aria-label="Inspect the map"]')
await page.waitForTimeout(500)
s = await state(page)
check(s.inspecting && !s.measuring && s.measureBtn === 'false', 'inspect on turns measure off')

console.log('5. Clicks do not open/close places; right-click does not open the editor')
// Open a showcase place via the search pill, then turn inspect on and click the map.
await page.click('[aria-label="Inspect the map"]') // off
await page.waitForTimeout(300)
await jump(page, [15, 30], 2)
const pin = await page.$('.pin')
if (pin) {
  await pin.click({ force: true })
  await page.waitForTimeout(3500)
}
s = await state(page)
check(s.panel, 'a place panel is open (pin click with inspect off)')
await page.click('[aria-label="Inspect the map"]')
await page.waitForTimeout(400)
const box = await page.evaluate(() => { const r = document.querySelector('.map-frame').getBoundingClientRect(); return { x: r.left + r.width * 0.5, y: r.top + r.height * 0.45 } })
await page.mouse.click(box.x, box.y)
await page.waitForTimeout(2500)
s = await state(page)
check(s.panel && s.card, 'inspect click shows the card and keeps the place panel open')
await shot(page, 'b-panel-open')
await page.mouse.click(box.x + 40, box.y + 30, { button: 'right' })
await page.waitForTimeout(800)
s = await state(page)
check(!s.popover && !s.dialog, 'right-click does not start adding a place')
// Pin click while inspecting inspects the pin's spot rather than switching place.
const pinSel = await page.evaluate(() => {
  const pins = [...document.querySelectorAll('.pin:not(.is-selected)')].filter((p) => { const r = p.getBoundingClientRect(); return r.width && r.left > 450 && r.top > 100 && r.bottom < innerHeight - 100 })
  if (!pins.length) return null
  const r = pins[0].getBoundingClientRect()
  return { x: r.left + r.width / 2, y: r.top + r.height / 2, ll: pins[0].dataset.lngLat, name: pins[0].getAttribute('aria-label') }
})
if (pinSel) {
  const before = await page.evaluate(() => document.querySelector('.panel h1')?.textContent)
  await page.mouse.click(pinSel.x, pinSel.y)
  await page.waitForTimeout(2500)
  const after = await page.evaluate(() => document.querySelector('.panel h1')?.textContent)
  const c = await card(page)
  check(before === after, `pin click keeps the open place (${before})`)
  check(!!c, `pin click inspects its spot ${pinSel.ll} → ${c?.title} / ${c?.info?.[0]}`)
} else console.log('  (no other pin on screen to test)')
await page.keyboard.press('Escape')
await page.keyboard.press('Escape')
await page.waitForTimeout(300)
s = await state(page)
check(!s.inspecting && s.panel, 'Escape twice: card, then mode; place panel still open')

console.log('6. Stale responses: two quick clicks, the card shows the second')
await page.keyboard.press('Escape') // close panel
await page.waitForTimeout(1500)
await page.click('[aria-label="Inspect the map"]')
await jump(page, [14.4213, 50.0875], 12)
const p1 = await page.evaluate(() => { const p = window.__map.project([14.47, 50.0875]); return p })
const p2 = await page.evaluate(() => { const p = window.__map.project([14.4213, 50.0875]); return p })
await page.mouse.click(p1.x, p1.y)
await page.waitForTimeout(150)
await page.mouse.click(p2.x, p2.y)
await page.waitForTimeout(6000)
const c2 = await card(page)
check(c2?.info?.[0]?.startsWith('50.0875'), `card shows the second click (${c2?.info?.[0]}, ${c2?.title})`)
console.log('7. Pin click while inspecting (no panel open) inspects the pin spot')
await page.keyboard.press('Escape')
await page.waitForTimeout(300)
const target = await page.evaluate(() => document.querySelector('.pin')?.dataset.lngLat)
await jump(page, target.split(',').map(Number), 12)
await page.waitForTimeout(1500)
const pr = await page.evaluate((ll) => { const el = [...document.querySelectorAll('.pin')].find((p) => p.dataset.lngLat === ll); const r = el.querySelector('.pin-body').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 } }, target)
await page.mouse.click(pr.x, pr.y)
await page.waitForTimeout(3000)
s = await state(page)
const c3 = await card(page)
const [plng, plat] = target.split(',').map(Number)
check(!s.panel && !!c3, 'pin click opens the inspect card, not the place panel')
check(c3?.info?.[0]?.startsWith(Math.abs(plat).toFixed(5)), `card is at the pin's spot (${c3?.info?.[0]} vs ${plat.toFixed(5)})`)
await shot(page, 'b-pin')
console.log('errors:', errors)
console.log(fails ? `${fails} FAILED` : 'ALL PASSED')
await browser.close()
