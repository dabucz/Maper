import { chromium } from 'playwright-core'
export const OUT = 'e2e/shots/inspect'
export const browser = await chromium.launch({
  executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
})
export const errors = []
export async function open(viewport = { width: 1360, height: 860 }, { touch = false, mapType = 'satellite' } = {}) {
  const ctx = await browser.newContext({ viewport, hasTouch: touch, isMobile: touch, deviceScaleFactor: touch ? 2 : 1 })
  await ctx.addInitScript((t) => localStorage.setItem('maper.mapType', t), mapType)
  const page = await ctx.newPage()
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => m.type() === 'error' && !/mapbox|tiles|Failed to load resource|google/i.test(m.text()) && errors.push(m.text()))
  await page.goto('http://localhost:5180')
  await page.waitForSelector('.app.is-ready', { timeout: 60000 })
  await page.waitForTimeout(6000)
  // Find the map through React (poll: an HMR reload from other edits can remount the app).
  await page.waitForFunction(() => {
    const el = document.querySelector('.inspect-bar')
    if (!el) return false
    let f = el[Object.keys(el).find((k) => k.startsWith('__reactFiber'))]
    // The fiber stored on the node can be the stale alternate (from before the map existed): check both.
    const mapOf = (x) => x?.memoizedProps?.map?.getSource ? x.memoizedProps.map : x?.alternate?.memoizedProps?.map?.getSource ? x.alternate.memoizedProps.map : null
    while (f && !mapOf(f)) f = f.return
    if (!f) return false
    window.__map = mapOf(f)
    return window.__map.isStyleLoaded() || true
  }, null, { timeout: 60000, polling: 500 })
  await page.waitForTimeout(1500)
  return page
}
export const jump = (page, center, zoom, extra = {}) =>
  page.evaluate(([c, z, e]) => new Promise((res) => {
    const m = window.__map
    m.stop()
    m.jumpTo({ center: c, zoom: z, pitch: 0, bearing: 0, ...e })
    const t = setTimeout(res, 15000)
    m.once('idle', () => { clearTimeout(t); res() })
  }), [center, zoom, extra])
export const shot = (page, name) => page.screenshot({ path: `${OUT}/${name}.png` })
