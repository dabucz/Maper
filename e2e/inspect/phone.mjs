import { open, jump, browser, shot, errors } from './lib.mjs'
let fails = 0
const check = (c, m) => (c ? console.log('  ✓', m) : (fails++, console.log('  ✗', m)))
const page = await open({ width: 390, height: 844 }, { touch: true })
const rects = () => page.evaluate(() => {
  const r = (sel) => { const e = document.querySelector(sel); if (!e) return null; const b = e.getBoundingClientRect(); return { l: Math.round(b.left), t: Math.round(b.top), r: Math.round(b.right), b: Math.round(b.bottom) } }
  return { theme: r('.theme-switch'), tools: r('.tools-pill'), main: r('.map-controls > .pill:not(.tools-pill)'), tr: r('.top-actions > .pill'), logo: r('.mapboxgl-ctrl-logo'), attrib: r('.mapboxgl-ctrl-attrib'), bar: r('.inspect-bar'), measure: r('.measure') }
})
const overlap = (a, b) => a && b && a.l < b.r && b.l < a.r && a.t < b.b && b.t < a.b
let R = await rects()
console.log(JSON.stringify(R))
const pairs = [['theme', 'main'], ['theme', 'tools'], ['tools', 'tr'], ['tools', 'logo'], ['tools', 'main'], ['main', 'tr']]
for (const [a, b] of pairs) check(!overlap(R[a], R[b]), `${a} and ${b} don't overlap (gap ${R[a] && R[b] ? Math.min(Math.abs(R[a].r - R[b].l), Math.abs(R[b].r - R[a].l)) : '?'}px)`)
check(R.tools.r <= 390 && R.tools.l >= 0, 'tools pill on screen')
await shot(page, 'p0-phone-base')

await page.tap('[aria-label="Inspect the map"]')
await page.waitForTimeout(600)
R = await rects()
check(R.bar && !overlap(R.bar, R.tools) && !overlap(R.bar, R.tr), 'mode bar clears the pills')
await shot(page, 'p1-phone-mode')

await jump(page, [15.7399, 50.736], 13.5)
await page.waitForTimeout(800)
const p = await page.evaluate(() => window.__map.project([15.7399, 50.736]))
await page.touchscreen.tap(p.x, p.y)
await page.waitForSelector('.inspect-card.is-sheet', { timeout: 5000 })
await page.waitForFunction(() => { const c = document.querySelector('.inspect-card'); return c && !c.querySelector('.skeleton') && !c.querySelector('.is-loading') }, null, { timeout: 20000 }).catch(() => {})
await page.waitForTimeout(900)
const sheet = await page.evaluate(() => { const b = document.querySelector('.inspect-card').getBoundingClientRect(); const d = document.querySelector('.inspect-dot').getBoundingClientRect(); return { l: b.left, r: b.right, t: b.top, b: b.bottom, dotY: d.top + d.height / 2, title: document.querySelector('.inspect-title').textContent, bar: document.querySelector('.inspect-bar').classList.contains('is-covered') } })
console.log(JSON.stringify(sheet))
check(sheet.l >= 0 && sheet.r <= 390 && sheet.t >= 0 && sheet.b <= 844, 'sheet fully on screen')
check(sheet.dotY < sheet.t - 10, `dot visible above the sheet (dot ${Math.round(sheet.dotY)}, sheet top ${Math.round(sheet.t)})`)
check(sheet.title === 'Sněžka' && sheet.bar, 'Sněžka in the sheet; mode bar tucked away')
await shot(page, 'p2-phone-sheet')
// Scroll the sheet to see the bottom
await page.evaluate(() => document.querySelector('.inspect-scroll').scrollTo(0, 9999))
await page.waitForTimeout(300)
await shot(page, 'p3-phone-sheet-scrolled')
// Long-press does not open the editor
await page.tap('.inspect-close')
await page.waitForTimeout(400)
check(!(await page.$('.inspect-card')), 'close button closes the sheet')
await page.tap('[aria-label="Measure distance"]')
await page.waitForTimeout(500)
const ex = await page.evaluate(() => [document.querySelector('.map').classList.contains('is-measuring'), document.querySelector('.map').classList.contains('is-inspecting')])
check(ex[0] && !ex[1], 'measure tap turns inspect off on the phone')
R = await rects()
check(!overlap(R.measure, R.tools) && !overlap(R.measure, R.tr), 'measure readout clears the tools pill')
await shot(page, 'p4-phone-measure')
console.log('errors:', errors)
console.log(fails ? `${fails} FAILED` : 'ALL PASSED')
await browser.close()
