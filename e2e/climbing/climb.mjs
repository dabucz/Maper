// Climbing overlay end to end against the dev server and the live Supabase project, with two throwaway users.
// Usage: node climb.mjs /path/to/.env.local
import { chromium } from 'playwright-core'
import { readFileSync, mkdirSync } from 'node:fs'

const env = Object.fromEntries(
  readFileSync(process.argv[2], 'utf8').split('\n').filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]),
)
const OUT = 'e2e/shots/climbing'
mkdirSync(OUT, { recursive: true })
const URL = process.env.APP_URL ?? 'http://localhost:5180'
const api = (path, init = {}) =>
  fetch(`${env.VITE_SUPABASE_URL}${path}`, { ...init, headers: { apikey: env.SUPABASE_SECRET_KEY, Authorization: `Bearer ${env.SUPABASE_SECRET_KEY}`, 'Content-Type': 'application/json', Prefer: 'return=representation', ...init.headers } })
let fails = 0
const check = (c, m) => (c ? console.log('  ✓', m) : (fails++, console.log('  ✗', m)))

const run = Math.random().toString(36).slice(2, 7)
const A = { email: `maper-climb-${run}-a@example.com`, user: `cl${run}a`, pw: crypto.randomUUID() }
const B = { email: `maper-climb-${run}-b@example.com`, user: `cl${run}b`, pw: crypto.randomUUID() }
const ids = []

const browser = await chromium.launch({
  executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
})
const errors = []
let rpcCount = 0
async function open(viewport = { width: 1360, height: 860 }, touch = false, storage) {
  const ctx = await browser.newContext({ viewport, hasTouch: touch, isMobile: touch, deviceScaleFactor: touch ? 2 : 1, storageState: storage })
  const page = await ctx.newPage()
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => m.type() === 'error' && !/mapbox|tiles|Failed to load resource|google|wikimedia/i.test(m.text()) && errors.push(m.text()))
  page.on('request', (r) => r.url().includes('/rpc/spots_in_bbox') && rpcCount++)
  await page.goto(URL)
  await ready(page)
  return page
}
async function ready(page) {
  await page.waitForSelector('.app.is-ready', { timeout: 60000 })
  await page.waitForTimeout(5000)
  await page.evaluate(() => {
    const el = document.querySelector('.measure')
    let f = el[Object.keys(el).find((k) => k.startsWith('__reactFiber'))]
    while (f && !f.memoizedProps?.map?.getSource) f = f.return
    window.__map = f.memoizedProps.map
  })
}
async function signIn(page, u) {
  if (!(await page.locator('.account-menu.is-open').count())) await page.click('.avatar')
  await page.waitForTimeout(400)
  await page.fill('.auth input[type=email]', u.email)
  await page.fill('.auth input[type=password]', u.pw)
  await page.click('.auth .btn--filled')
  await page.waitForSelector('.top-actions .avatar.is-signed-in', { timeout: 20000 })
  await page.waitForTimeout(800)
  await page.keyboard.press('Escape')
}
const shot = (page, name) => page.screenshot({ path: `${OUT}/${name}.png` })
const idle = (page) => page.evaluate(() => new Promise((res) => (window.__map.loaded() ? res() : window.__map.once('idle', res))))
const settle = async (page) => {
  await page.waitForTimeout(700)
  await page.waitForLoadState('networkidle').catch(() => {})
  await idle(page)
  await page.waitForTimeout(500)
}
const jump = async (page, o) => {
  await page.evaluate((o) => window.__map.jumpTo({ pitch: 0, bearing: 0, ...o }), o)
  await settle(page)
}
const sourceData = (page) =>
  page.evaluate(() => {
    const s = window.__map.getSource('maper-climb')
    return s ? s.serialize().data.features.map((f) => ({ ...f.properties, c: f.geometry.coordinates })) : null
  })
const rendered = (page, layer) => page.evaluate((l) => (window.__map.getLayer(l) ? window.__map.queryRenderedFeatures({ layers: [l] }).map((f) => ({ ...f.properties, c: f.geometry.coordinates })) : null), layer)
const clickSpot = async (page, id) => {
  const xy = await page.evaluate((id) => {
    const f = window.__map.queryRenderedFeatures({ layers: ['maper-climb-spots'] }).find((f) => f.properties.id === id)
    if (!f) return null
    const p = window.__map.project(f.geometry.coordinates)
    return [Math.round(p.x), Math.round(p.y)]
  }, id)
  if (!xy) return false
  await page.mouse.click(...xy)
  await page.waitForSelector('.climb-card', { timeout: 8000 })
  await page.waitForFunction(() => !document.querySelector('.climb-card .climb-stats .skeleton'), null, { timeout: 8000 })
  await page.waitForTimeout(600)
  return true
}
const openLayers = async (page) => {
  if (!(await page.locator('.layers.is-open:not(.account-menu)').count())) await page.click('[aria-label="Layers"]')
  await page.waitForTimeout(700)
}
const chip = (page, label) => page.locator('.show-on-map .chip', { hasText: label })
const spot = async (id) => (await (await api(`/rest/v1/external_spots?id=eq.${encodeURIComponent(id)}&select=id,name,kind,lng,lat,grade_system,grade_min,grade_max`)).json())[0]
const spotByName = async (q) => (await (await api(`/rest/v1/external_spots?${q}&select=id,name,kind,lng,lat,grade_system,grade_min,grade_max&limit=1`)).json())[0]

try {
  for (const u of [A, B]) {
    const res = await api('/auth/v1/admin/users', { method: 'POST', body: JSON.stringify({ email: u.email, password: u.pw, email_confirm: true, user_metadata: { username: u.user } }) })
    const j = await res.json()
    ids.push(j.id)
    u.id = j.id
    check(!!j.id, `created throwaway user @${u.user}`)
  }
  // A owns a place and a trail near Ostrov; B shares a place with A.
  const [pa] = await (await api('/rest/v1/places', { method: 'POST', body: JSON.stringify({ owner_id: A.id, name: `A own ${run}`, lng: 14.06, lat: 50.80, color: '#d32f2f' }) })).json()
  const [pb] = await (await api('/rest/v1/places', { method: 'POST', body: JSON.stringify({ owner_id: B.id, name: `B shared ${run}`, lng: 14.03, lat: 50.79, color: '#66bb6a' }) })).json()
  await api('/rest/v1/place_shares', { method: 'POST', body: JSON.stringify({ place_id: pb.id, user_id: A.id }) })
  await api('/rest/v1/trails', { method: 'POST', body: JSON.stringify({ owner_id: A.id, name: `A trail ${run}`, points: [[14.04, 50.78], [14.06, 50.79], [14.07, 50.80]] }) })
  check(pa?.id && pb?.id, 'seeded A’s own place, B’s shared place and A’s trail')

  const ostrov = await spot('osm:relation/4808517')
  const tisa = await spot('osm:relation/4801081')
  const johann = await spotByName('name=eq.Johann-Klettersteig&kind=eq.ferrata&lat=gt.47.4&lat=lt.47.56')
  const pastyr = await spot('osm:relation/10601614')
  check(ostrov && tisa && johann && pastyr, `spot-check rows exist (${[ostrov, tisa, johann, pastyr].map((s) => s?.name).join(', ')})`)

  console.log('Signed out')
  const a = await open()
  check((await sourceData(a)) === null, 'no climbing source signed out')
  await openLayers(a)
  const txt = await a.textContent('.show-on-map')
  check(/Sign in to see climbing spots/.test(txt), 'hint: “Sign in to see climbing spots”')
  check((await a.locator('.climb-toggle[aria-disabled="true"]').count()) === 1 && (await a.locator('.show-chips[inert]').count()) === 1, 'toggles disabled')
  await shot(a, 'c01-signed-out-layers')
  await a.keyboard.press('Escape')

  console.log('Sign in → clusters at low zoom')
  await signIn(a, A)
  await jump(a, { center: [12, 48], zoom: 4.2 })
  let data = await sourceData(a)
  const clusters = data?.filter((f) => f.kind === 'cluster') ?? []
  check(clusters.length > 20 && clusters.some((c) => c.n > 50), `server grid clusters at zoom 4 (${clusters.length} cells, biggest ${Math.max(...clusters.map((c) => c.n))})`)
  check(((await rendered(a, 'maper-climb-clusters')) ?? []).length > 10, 'clusters rendered')
  const attrib = await a.evaluate(() => {
    const el = document.querySelector('.mapboxgl-ctrl-attrib')
    const r = el.getBoundingClientRect()
    return { text: el.textContent, shown: el.classList.contains('mapboxgl-compact-show') || !el.classList.contains('mapboxgl-compact'), w: r.width, href: [...el.querySelectorAll('a')].map((x) => x.href) }
  })
  check(/OpenStreetMap contributors/.test(attrib.text) && attrib.shown && attrib.w > 150 && attrib.href.includes('https://www.openstreetmap.org/copyright'), `OSM attribution visible on the map (${attrib.w | 0}px wide)`)
  await shot(a, 'c02-clusters-europe')
  await jump(a, { center: [14.2, 50.75], zoom: 8.3 })
  await shot(a, 'c03-clusters-saxony')

  console.log('Tisá / Ostrov: crags with Saxon grades')
  await jump(a, { center: [ostrov.lng, ostrov.lat], zoom: 14.3 })
  data = await sourceData(a)
  check(data.length > 50 && data.every((f) => f.kind !== 'cluster'), `points from zoom 9 (${data.length} in the loaded box)`)
  const crags = (await rendered(a, 'maper-climb-spots')).filter((f) => f.kind === 'crag')
  check(crags.length > 10, `crags rendered around Ostrov (${crags.length})`)
  // A crag with a Saxon grade range.
  const ids2 = crags.map((c) => c.id)
  const rows = await (await api(`/rest/v1/external_spots?id=in.(${ids2.map((i) => `"${i}"`).join(',')})&grade_system=eq.saxon&grade_max=not.is.null&select=id,name,grade_min,grade_max&order=route_count.desc.nullslast&limit=1`)).json()
  const sax = rows[0]
  check(!!sax && (await clickSpot(a, sax.id)), `clicked crag ${sax?.name}`)
  let card = await a.textContent('.climb-card')
  check(/Saxon/.test(card) && card.includes(sax.grade_max), `card shows Saxon grade (${sax.grade_min}–${sax.grade_max})`)
  check(/OpenStreetMap contributors/.test(await a.textContent('.climb-foot')) && (await a.locator('.climb-foot a[href="https://www.openstreetmap.org/copyright"]').count()) === 1, 'card footer credits OSM with the copyright link')
  check((await a.locator('.climb-links a[href^="https://www.openstreetmap.org/"]').count()) === 1 && (await a.locator('.climb-links a[href^="https://openclimbing.org/"]').count()) === 1, 'OSM + OpenClimbing links')
  await a.waitForTimeout(1200)
  await shot(a, 'c04-ostrov-crag-card')
  await a.keyboard.press('Escape')
  await jump(a, { center: [tisa.lng, tisa.lat], zoom: 14.6 })
  const tisaSpots = (await rendered(a, 'maper-climb-spots')).filter((f) => f.kind === 'crag' || f.kind === 'area')
  check(tisaSpots.length > 5, `Tisá spots rendered (${tisaSpots.length})`)
  if (await clickSpot(a, tisa.id).catch(() => false)) {
    card = await a.textContent('.climb-card')
    check(/Saxon/.test(card) && /Tiské stěny/.test(card), `Tisá area card: ${card.match(/(I[^ ]*–[^ ]+)/)?.[1] ?? ''} Saxon`)
    await shot(a, 'c05-tisa-area-card')
    await a.keyboard.press('Escape')
  } else {
    const anyCrag = tisaSpots.find((f) => f.kind === 'crag')
    await clickSpot(a, anyCrag.id)
    card = await a.textContent('.climb-card')
    check(/Saxon/.test(card), `a Tisá crag card shows a Saxon grade (${anyCrag.name})`)
    await shot(a, 'c05-tisa-crag-card')
    await a.keyboard.press('Escape')
  }

  console.log('Dachstein ferrata: A–F grade and Alpský vůdce')
  await jump(a, { center: [johann.lng, johann.lat], zoom: 14.5 })
  check(await clickSpot(a, johann.id), 'clicked Johann-Klettersteig')
  card = await a.textContent('.climb-card')
  check(/Via ferrata/.test(card) && /A–F/.test(card) && /\bE\b/.test(await a.textContent('.climb-grade strong')), `grade ${await a.textContent('.climb-grade strong')} on the A–F scale`)
  const av = await a.getAttribute('.climb-links a.climb-av', 'href')
  check(av?.startsWith('https://alpskyvudce.cz/search?q=') && /View on Alpský vůdce/.test(card), `Alpský vůdce link (${av})`)
  await a.waitForTimeout(800)
  await shot(a, 'c06-dachstein-ferrata-card')
  await a.keyboard.press('Escape')
  await jump(a, { center: [pastyr.lng, pastyr.lat], zoom: 15 })
  if (await clickSpot(a, pastyr.id).catch(() => false)) {
    card = await a.textContent('.climb-card')
    check(/sections/.test(card) && /\bE\b/.test(await a.textContent('.climb-grade strong')), `Děčín Pastýřská stěna: merged sections, hardest E`)
    await shot(a, 'c07-decin-ferrata-sections')
    await a.keyboard.press('Escape')
  }

  console.log('Save to my places')
  await jump(a, { center: [ostrov.lng, ostrov.lat], zoom: 14.3 })
  await clickSpot(a, sax.id)
  await a.click('.climb-save')
  await a.waitForSelector('.climb-save.is-saved', { timeout: 10000 })
  const [saved] = await (await api(`/rest/v1/places?owner_id=eq.${A.id}&source_id=eq.${encodeURIComponent(sax.id)}&select=id,name,category,notes,source_id`)).json()
  check(saved && saved.category === 'climbing' && /Saxon/.test(saved.notes) && saved.name === sax.name, `place created: “${saved?.name}”, category ${saved?.category}, notes “${saved?.notes?.split('\n')[0]}”`)
  check(/Saved/.test(await a.textContent('.climb-save')), 'button now says Saved')
  await shot(a, 'c08-saved')
  await a.click('.climb-save')
  await a.waitForTimeout(1500)
  check((await a.locator('.panel h1, .panel h2').first().textContent().catch(() => ''))?.includes(sax.name) || (await a.locator('.app.is-open').count()) === 1, 'Saved → opens the place panel')
  await api(`/rest/v1/places?id=eq.${saved.id}`, { method: 'DELETE' })
  const [gone] = await (await api(`/rest/v1/places?id=eq.${saved.id}&select=id`)).json()
  check(!gone, 'deleted the saved place again')
  await a.keyboard.press('Escape')
  await a.waitForTimeout(1500)

  console.log('Kind toggles hide/show and persist')
  await jump(a, { center: [13.62, 47.47], zoom: 11.5 })
  const kindsIn = async () => new Set((await sourceData(a)).map((f) => f.kind))
  check((await kindsIn()).has('ferrata'), 'ferratas shown around Dachstein')
  await openLayers(a)
  await shot(a, 'c09-layers-popover')
  await chip(a, 'Ferratas').click()
  await settle(a)
  check(!(await kindsIn()).has('ferrata'), 'Ferratas off → none in the source')
  await chip(a, 'Crags').click()
  await settle(a)
  let k = await kindsIn()
  check(!k.has('crag') && !k.has('area'), 'Crags off → no crags or areas')
  await a.reload()
  await ready(a)
  await jump(a, { center: [13.62, 47.47], zoom: 11.5 })
  k = await kindsIn()
  check(!k.has('ferrata') && !k.has('crag'), `after reload still hidden (kinds now: ${[...k].join(',') || 'none'})`)
  await openLayers(a)
  check((await chip(a, 'Ferratas').getAttribute('aria-pressed')) === 'false' && (await chip(a, 'Crags').getAttribute('aria-pressed')) === 'false', 'chips remember their state')
  await chip(a, 'Ferratas').click()
  await chip(a, 'Crags').click()
  await chip(a, 'Boulders').click()
  await settle(a)
  k = await kindsIn()
  check(k.has('ferrata') && k.has('crag') && !k.has('boulder'), 'Boulders off, others back on')
  await chip(a, 'Boulders').click()
  await a.click('.climb-toggle')
  await settle(a)
  check((await sourceData(a)) === null, 'Climbing master switch off → overlay removed')
  await a.click('.climb-toggle')
  await settle(a)
  check(((await sourceData(a)) ?? []).length > 0, 'and back on')

  console.log('My places / Shared / Trails')
  await jump(a, { center: [14.05, 50.79], zoom: 12.5 })
  const pinState = () => a.evaluate(() => ({
    // Hidden = class set AND actually invisible (computed opacity, after the 0.4 s fade).
    mine: [...document.querySelectorAll('.pin--mine')].map((p) => p.classList.contains('is-filtered') && getComputedStyle(p).opacity === '0'),
    shared: [...document.querySelectorAll('.pin--shared')].map((p) => p.classList.contains('is-filtered') && getComputedStyle(p).opacity === '0'),
  }))
  const trailCount = () => a.evaluate(() => (window.__map.getSource('maper-trails')?.serialize().data.features ?? []).length)
  let ps = await pinState()
  check(ps.mine.length === 1 && ps.shared.length === 1 && !ps.mine[0] && !ps.shared[0], 'own + shared pins visible')
  check((await trailCount()) > 0, 'trail drawn')
  await openLayers(a)
  await chip(a, 'Mine').click()
  await chip(a, 'Shared').click()
  await chip(a, 'Trails').click()
  await a.waitForTimeout(600)
  ps = await pinState()
  check(ps.mine[0] && ps.shared[0], 'Mine / Shared off → pins hidden')
  check((await trailCount()) === 0, 'Trails off → trail hidden')
  await shot(a, 'c10-account-layers-off')
  await a.reload()
  await ready(a)
  await a.waitForTimeout(1000)
  ps = await pinState()
  check(ps.mine[0] && ps.shared[0] && (await trailCount()) === 0, 'still hidden after reload')
  await openLayers(a)
  await chip(a, 'Mine').click()
  await chip(a, 'Shared').click()
  await chip(a, 'Trails').click()
  await a.waitForTimeout(600)
  ps = await pinState()
  check(!ps.mine[0] && !ps.shared[0] && (await trailCount()) > 0, 'back on')

  console.log('Map ⇄ Satellite ⇄ Google')
  await jump(a, { center: [ostrov.lng, ostrov.lat], zoom: 13 })
  for (const t of ['Map', 'Google', 'Satellite', 'Map']) {
    await openLayers(a)
    await a.locator('.layer-card', { hasText: t }).click()
    await a.waitForTimeout(2500)
    await settle(a)
    const r = (await rendered(a, 'maper-climb-spots')) ?? []
    const c = (await rendered(a, 'maper-climb-clusters')) ?? []
    check(r.length + c.length > 5, `${t}: overlay still drawn (${r.length} spots, ${c.length} clusters)`)
    if (t === 'Google') await shot(a, 'c11-google')
    if (t === 'Map') await shot(a, 'c12-map')
  }
  await openLayers(a)
  await a.locator('.layer-card', { hasText: 'Satellite' }).click()
  await a.waitForTimeout(2500)
  await a.keyboard.press('Escape')

  console.log('Performance: debounced, few requests')
  await jump(a, { center: [11.3, 47.3], zoom: 10 })
  const before = rpcCount
  for (let i = 0; i < 12; i++) {
    await a.evaluate(() => window.__map.panBy([60, 25], { duration: 120 }))
    await a.waitForTimeout(150)
  }
  await settle(a)
  const pan = rpcCount - before
  check(pan <= 3, `12 quick pans → ${pan} request(s)`)
  const b2 = rpcCount
  for (const z of [11, 12, 13]) await a.evaluate((z) => window.__map.easeTo({ zoom: z, duration: 200 }), z), await a.waitForTimeout(450)
  await settle(a)
  check(rpcCount - b2 === 0, `zooming in from 10 to 13 → ${rpcCount - b2} new requests (the zoom-9+ box covers it)`)
  const t0 = Date.now()
  const timing = await a.evaluate(async () => {
    const { supabase } = await import('/src/supabase.ts')
    const t = performance.now()
    const { data } = await supabase.rpc('spots_in_bbox', { min_lng: -180, min_lat: -85, max_lng: 180, max_lat: 85, zoom: 2 })
    const t2 = performance.now()
    const r2 = await supabase.rpc('spots_in_bbox', { min_lng: 5, min_lat: 45, max_lng: 17, max_lat: 51, zoom: 9 })
    return { world: Math.round(t2 - t), worldRows: data.length, alps: Math.round(performance.now() - t2), alpsRows: r2.data.length }
  })
  console.log(`    world z2: ${timing.worldRows} rows in ${timing.world} ms; Alps box z9: ${timing.alpsRows} rows in ${timing.alps} ms (${Date.now() - t0} ms total)`)
  check(timing.world < 2500 && timing.alps < 4000, 'RPC latency sane')

  console.log('Inspect mode still works over the layer')
  await jump(a, { center: [ostrov.lng, ostrov.lat], zoom: 14.3 })
  await a.click('[aria-label="Inspect the map"]')
  const xy = await a.evaluate((id) => {
    const f = window.__map.queryRenderedFeatures({ layers: ['maper-climb-spots'] }).find((f) => f.properties.id === id)
    const p = window.__map.project(f.geometry.coordinates)
    return [Math.round(p.x), Math.round(p.y)]
  }, sax.id)
  await a.mouse.click(...xy)
  await a.waitForTimeout(1500)
  check((await a.locator('.inspect-card').count()) === 1 && (await a.locator('.climb-card').count()) === 0, 'inspect card opens, no climbing card')
  await shot(a, 'c13-inspect-over-climbing')
  await a.keyboard.press('Escape')
  await a.keyboard.press('Escape')

  const storage = await a.context().storageState()
  await a.context().close()

  console.log('Phone 390×844')
  const p = await open({ width: 390, height: 844 }, true, storage)
  await jump(p, { center: [johann.lng, johann.lat], zoom: 14.5 })
  await p.click('[aria-label="Layers"]')
  await p.waitForTimeout(900)
  const box = await p.evaluate(() => {
    const r = document.querySelector('.layers.is-open').getBoundingClientRect()
    const el = document.querySelector('.layers.is-open')
    return { top: r.top, bottom: r.bottom, h: r.height, scroll: el.scrollHeight > el.clientHeight }
  })
  check(box.top >= 0 && box.bottom <= 844, `layers popover fits (${Math.round(box.top)}–${Math.round(box.bottom)}px${box.scroll ? ', scrolls' : ''})`)
  await shot(p, 'c14-phone-layers')
  await p.evaluate(() => document.querySelector('.layers.is-open').scrollTo(0, 9999))
  await p.waitForTimeout(300)
  await shot(p, 'c15-phone-layers-scrolled')
  await p.click('[aria-label="Layers"]')
  await p.waitForTimeout(500)
  const fxy = await p.evaluate((id) => {
    const f = window.__map.queryRenderedFeatures({ layers: ['maper-climb-spots'] }).find((f) => f.properties.id === id)
    if (!f) return null
    const q = window.__map.project(f.geometry.coordinates)
    return [Math.round(q.x), Math.round(q.y)]
  }, johann.id)
  if (fxy) {
    await p.touchscreen.tap(...fxy)
    await p.waitForSelector('.climb-card.is-sheet', { timeout: 8000 })
    await p.waitForTimeout(1500)
    const sheet = await p.evaluate(() => {
      const r = document.querySelector('.climb-card.is-sheet').getBoundingClientRect()
      return { top: r.top, bottom: r.bottom, left: r.left, right: r.right }
    })
    check(sheet.left >= 0 && sheet.right <= 390 && sheet.bottom <= 844 && sheet.top > 200, `spot sheet on screen (${Math.round(sheet.top)}–${Math.round(sheet.bottom)})`)
    await shot(p, 'c16-phone-sheet')
  } else check(false, 'Johann visible on phone')
  await p.context().close()
} finally {
  for (const id of ids.filter(Boolean)) await api(`/auth/v1/admin/users/${id}`, { method: 'DELETE' })
  const left = await (await api(`/rest/v1/profiles?username=like.cl${run}*&select=id`)).json()
  console.log(`\nCleaned up throwaway users (${left.length} left).`)
  await browser.close()
}
if (errors.length) console.log('Page errors:\n  ' + [...new Set(errors)].join('\n  '))
console.log(fails ? `\n${fails} check(s) FAILED` : '\nAll checks passed')
process.exit(fails ? 1 : 0)
