// Drives the Maper dev server (signed out) to check the UI theme switch, map Day/Night and satellite overlays.
import { chromium } from 'playwright-core'

const OUT = 'e2e/shots/theme'
const URL = 'http://localhost:5180'
let fails = 0
const check = (c, m) => (c ? console.log('  ✓', m) : (fails++, console.log('  ✗', m)))

const browser = await chromium.launch({
  executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
})
const errors = []

// Prototype hook: the first time any map method that runs every frame is called, keep the instance.
async function grabMap(page) {
  return page.evaluate(async () => {
    const url = performance.getEntriesByType('resource').map((e) => e.name).find((n) => n.includes('/.vite/deps/mapbox-gl.js'))
    const mod = await import(url)
    const M = (mod.default ?? mod).Map
    for (const name of ['triggerRepaint', '_render', 'getZoom', 'getCenter', 'getPitch', 'resize']) {
      const orig = M.prototype[name]
      if (typeof orig !== 'function') continue
      M.prototype[name] = function () {
        window.__map = this
        return orig.apply(this, arguments)
      }
    }
    window.dispatchEvent(new Event('resize'))
    for (let i = 0; i < 50 && !window.__map; i++) await new Promise((r) => setTimeout(r, 100))
    return !!window.__map || url
  })
}

async function open(viewport, seed) {
  const ctx = await browser.newContext({ viewport })
  if (seed) {
    await ctx.addInitScript((seed) => {
      if (sessionStorage.getItem('seeded')) return
      sessionStorage.setItem('seeded', '1')
      localStorage.clear()
      for (const [k, v] of Object.entries(seed)) localStorage.setItem(k, v)
    }, seed)
  }
  const page = await ctx.newPage()
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => m.type() === 'error' && !/Failed to load resource|tiles/i.test(m.text()) && errors.push(m.text()))
  await page.goto(URL)
  await page.waitForSelector('.app.is-ready', { timeout: 30000 })
  // Let the intro flight finish (pins fly in at ~2.6 s, flight 4.2 s).
  await page.waitForTimeout(5500)
  const got = await grabMap(page)
  if (got !== true) throw new Error('map not reached: ' + got)
  if (!got) throw new Error('could not reach the map')
  return page
}

const cfg = (page, keys) =>
  page.evaluate((keys) => Object.fromEntries(keys.map((k) => [k, window.__map.getConfigProperty('basemap', k)])), keys)
const theme = (page) => page.getAttribute('.app', 'data-theme')
const store = (page) => page.evaluate(() => ({ ...localStorage }))
const idle = (page) => page.evaluate(() => new Promise((r) => { window.__map.once('idle', r); window.__map.triggerRepaint() }))
const shot = (page, name) => page.screenshot({ path: `${OUT}/${name}.png` })
const SAT_KEYS = ['showRoadsAndTransit', 'showPlaceLabels', 'showRoadLabels', 'showTransitLabels', 'showPointOfInterestLabels', 'showAdminBoundaries']
const openLayers = async (page) => {
  if (!(await page.locator('.layers.is-open:not(.account-menu)').count())) await page.click('[aria-label="Layers"]')
  await page.waitForTimeout(600)
}
const closeLayers = async (page) => {
  await page.keyboard.press('Escape')
  await page.waitForTimeout(400)
}
const pickType = async (page, label) => {
  await openLayers(page)
  await page.evaluate(() => { window.__loaded = false; window.__map.once('style.load', () => (window.__loaded = true)) })
  await page.click(`.layer-card:has-text("${label}")`)
  await page.waitForFunction(() => window.__loaded, null, { timeout: 20000 })
  await page.waitForTimeout(500)
}

try {
  console.log('Migration: maper.light=dawn → light UI, day map')
  let page = await open({ width: 1360, height: 860 }, { 'maper.light': 'dawn', 'maper.mapType': 'satellite' })
  check((await theme(page)) === 'light', 'UI theme migrated to light')
  check((await cfg(page, ['lightPreset'])).lightPreset === 'day', 'map light migrated to day')
  let s = await store(page)
  check(s['maper.light'] === undefined && s['maper.theme'] === 'light' && s['maper.mapLight'] === 'day', `legacy key removed, new keys written (${JSON.stringify(s)})`)
  await shot(page, '01-migrated-dawn')

  console.log('Bottom-left switch changes only the chrome')
  await page.click('.theme-switch button[title="Dark theme"]')
  await page.waitForTimeout(700)
  check((await theme(page)) === 'dark', 'data-theme is dark')
  check((await cfg(page, ['lightPreset'])).lightPreset === 'day', 'map stays day')
  await shot(page, '02-dark-ui-day-map')

  console.log('Map light changes only the map')
  await page.click('.theme-switch button[title="Light theme"]')
  await openLayers(page)
  await page.click('.light-seg button:has-text("Night")')
  await page.waitForTimeout(1200)
  check((await cfg(page, ['lightPreset'])).lightPreset === 'night', 'lightPreset is night')
  check((await theme(page)) === 'light', 'UI stays light')
  await shot(page, '03-light-ui-night-map-layers')

  console.log('Satellite overlays')
  await closeLayers(page)
  await page.evaluate(() => window.__map.jumpTo({ center: [14.4205, 50.0875], zoom: 14.5, pitch: 0, bearing: 0 }))
  await openLayers(page)
  await page.click('.light-seg button:has-text("Day")')
  await closeLayers(page)
  await idle(page)
  await page.waitForTimeout(1500)
  let c = await cfg(page, SAT_KEYS)
  check(Object.values(c).every((v) => v === true), `all overlays on by default ${JSON.stringify(c)}`)
  await shot(page, '04-prague-overlays-on')
  await openLayers(page)
  await page.click('.layer-collapse .layer-toggle')
  await page.waitForTimeout(300)
  c = await cfg(page, SAT_KEYS)
  check(Object.values(c).every((v) => v === false), `master off clears everything ${JSON.stringify(c)}`)
  await shot(page, '05-layers-overlays-off')
  await closeLayers(page)
  await idle(page)
  await page.waitForTimeout(1500)
  await shot(page, '06-prague-overlays-off')

  await openLayers(page)
  await page.click('.layer-chips .chip:has-text("Roads")')
  await page.waitForTimeout(300)
  c = await cfg(page, SAT_KEYS)
  check(c.showRoadsAndTransit === true && c.showPlaceLabels === false && c.showAdminBoundaries === false, `Roads chip alone ${JSON.stringify(c)}`)
  check((await page.getAttribute('.layer-collapse .layer-toggle', 'aria-pressed')) === 'true', 'master shows on when any chip is on')
  await closeLayers(page)
  await idle(page)
  await page.waitForTimeout(1200)
  await shot(page, '07-prague-roads-only')

  console.log('Survives Map ⇄ Satellite')
  await pickType(page, 'Map')
  c = await cfg(page, ['lightPreset', 'showPointOfInterestLabels', 'showPlaceLabels'])
  check(c.lightPreset === 'day' && c.showPointOfInterestLabels === true && c.showPlaceLabels === true, `Map style: day, labels on ${JSON.stringify(c)}`)
  check(!(await page.locator('.layer-collapse.is-open').count()), 'satellite toggles hidden on Map')
  await shot(page, '08-map-type-layers')
  await openLayers(page)
  await page.click('.light-seg button:has-text("Night")')
  await page.waitForTimeout(400)
  check((await cfg(page, ['lightPreset'])).lightPreset === 'night', 'night on Map style')
  await pickType(page, 'Satellite')
  c = await cfg(page, ['lightPreset', ...SAT_KEYS])
  check(c.lightPreset === 'night' && c.showRoadsAndTransit === true && c.showPlaceLabels === false && c.showAdminBoundaries === false, `back on Satellite: night + roads only ${JSON.stringify(c)}`)
  await closeLayers(page)
  await idle(page)
  await page.waitForTimeout(1200)
  await shot(page, '09-satellite-night-roads-only')

  console.log('Change while the style is loading')
  await openLayers(page)
  await page.click('.layer-card:has-text("Map")')
  await page.evaluate(() => { window.__loaded = false; window.__map.once('style.load', () => (window.__loaded = true)) })
  await page.click('.layer-card:has-text("Satellite")')
  await page.click('.light-seg button:has-text("Day")')
  await page.waitForFunction(() => window.__loaded, null, { timeout: 20000 })
  await page.waitForTimeout(800)
  c = await cfg(page, ['lightPreset', 'showRoadsAndTransit'])
  check(c.lightPreset === 'day' && c.showRoadsAndTransit === true, `fast switching keeps settings ${JSON.stringify(c)}`)

  console.log('Google dev type')
  const before = errors.length
  await pickType(page, 'Google')
  check(await page.evaluate(() => !!window.__map.getTerrain()), 'terrain re-applied on Google')
  check(await page.locator('.light-seg.is-disabled').count(), 'map light disabled on Google')
  check(!(await page.locator('.layer-collapse.is-open').count()), 'satellite toggles hidden on Google')
  await closeLayers(page)
  await page.click('.theme-switch button[title="Dark theme"]')
  await page.waitForTimeout(800)
  check((await theme(page)) === 'dark', 'UI theme still switches on Google')
  await openLayers(page)
  await shot(page, '10-google-layers')
  check(errors.length === before, `no errors on Google (${errors.slice(before).join(' | ')})`)
  await pickType(page, 'Satellite')
  c = await cfg(page, ['lightPreset', ...SAT_KEYS])
  check(c.lightPreset === 'day' && c.showRoadsAndTransit === true && c.showPlaceLabels === false, `Satellite after Google keeps settings ${JSON.stringify(c)}`)

  console.log('Persistence across reload')
  await page.reload()
  await page.waitForSelector('.app.is-ready', { timeout: 30000 })
  await page.waitForTimeout(5500)
  await grabMap(page)
  c = await cfg(page, ['lightPreset', ...SAT_KEYS])
  check((await theme(page)) === 'dark', 'UI theme persisted (dark)')
  check(c.lightPreset === 'day' && c.showRoadsAndTransit === true && c.showPlaceLabels === false && c.showAdminBoundaries === false, `map light + overlays persisted ${JSON.stringify(c)}`)
  s = await store(page)
  console.log('   storage', JSON.stringify(s))
  await page.context().close()

  console.log('Migration: maper.light=dusk → dark UI, night map')
  page = await open({ width: 1360, height: 860 }, { 'maper.light': 'dusk', 'maper.mapType': 'map' })
  check((await theme(page)) === 'dark', 'UI theme migrated to dark')
  check((await cfg(page, ['lightPreset'])).lightPreset === 'night', 'map light migrated to night')
  await page.context().close()

  console.log('Phone layout')
  page = await open({ width: 390, height: 844 }, { 'maper.theme': 'light', 'maper.mapLight': 'night', 'maper.mapType': 'satellite' })
  await shot(page, '11-phone-closed')
  await openLayers(page)
  await shot(page, '12-phone-layers-satellite')
  await closeLayers(page)
  await page.click('.theme-switch button[title="Dark theme"]')
  await openLayers(page)
  await page.waitForTimeout(500)
  await shot(page, '13-phone-layers-dark')
  await page.context().close()
} catch (e) {
  fails++
  console.error(e)
} finally {
  console.log(errors.length ? `Errors:\n  ${errors.join('\n  ')}` : 'No page errors')
  console.log(fails ? `${fails} FAILED` : 'ALL OK')
  await browser.close()
}
