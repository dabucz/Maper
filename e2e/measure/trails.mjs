// Trails end to end against the dev server and the live Supabase project, with two throwaway users.
// Usage: node trails.mjs /path/to/.env.local
import { chromium } from 'playwright-core'
import { readFileSync } from 'node:fs'

const env = Object.fromEntries(
  readFileSync(process.argv[2], 'utf8').split('\n').filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]),
)
const OUT = 'e2e/shots/measure'
const URL = 'http://localhost:5180'
const api = (path, init = {}) =>
  fetch(`${env.VITE_SUPABASE_URL}${path}`, { ...init, headers: { apikey: env.SUPABASE_SECRET_KEY, Authorization: `Bearer ${env.SUPABASE_SECRET_KEY}`, 'Content-Type': 'application/json', ...init.headers } })
let fails = 0
const check = (c, m) => (c ? console.log('  ✓', m) : (fails++, console.log('  ✗', m)))
const r = Math.PI / 180
const hav = (a, b) => 2 * 6371 * Math.asin(Math.sqrt(Math.sin(((b[1] - a[1]) * r) / 2) ** 2 + Math.cos(a[1] * r) * Math.cos(b[1] * r) * Math.sin(((b[0] - a[0]) * r) / 2) ** 2))
const pathKm = (pts) => pts.slice(1).reduce((s, p, i) => s + hav(pts[i], p), 0)
const num = (t) => parseFloat(String(t).replace(/[^\d.]/g, ''))
const kmOf = (t) => num(t) / (/\bkm\b/.test(t) ? 1 : 1000)

const run = Math.random().toString(36).slice(2, 7)
const A = { email: `maper-trail-${run}-a@example.com`, user: `tr${run}a`, pw: `pw-${run}-Aaaa1` }
const B = { email: `maper-trail-${run}-b@example.com`, user: `tr${run}b`, pw: `pw-${run}-Bbbb1` }
const ids = []
// Pec pod Sněžkou → up the valley → Sněžka summit (1,603 m).
const ROUTE = [[15.7336, 50.6929], [15.731, 50.708], [15.733, 50.723], [15.7399, 50.736]]
const NAME = `E2E Sněžka ${run}`

const browser = await chromium.launch({
  executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
})
const errors = []
async function open(viewport = { width: 1360, height: 860 }, touch = false) {
  const ctx = await browser.newContext({ viewport, hasTouch: touch, isMobile: touch, deviceScaleFactor: touch ? 2 : 1 })
  const page = await ctx.newPage()
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => m.type() === 'error' && !/mapbox|tiles|Failed to load resource|google/i.test(m.text()) && errors.push(m.text()))
  await page.goto(URL)
  await ready(page)
  return page
}
async function ready(page) {
  await page.waitForSelector('.app.is-ready', { timeout: 60000 })
  await page.waitForTimeout(5500)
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
  await page.waitForSelector('.avatar-initial', { timeout: 15000 })
  await page.waitForTimeout(800)
  await page.keyboard.press('Escape')
}
const shot = (page, name) => page.screenshot({ path: `${OUT}/${name}.png` })
const jump = async (page, o) => {
  await page.evaluate((o) => window.__map.jumpTo({ pitch: 0, bearing: 0, ...o }), o)
  await page.evaluate(() => new Promise((res) => (window.__map.loaded() ? res() : window.__map.once('idle', res))))
  await page.waitForTimeout(900)
}
const px = (page, ll) => page.evaluate((ll) => window.__map.project(ll), ll).then((p) => [Math.round(p.x), Math.round(p.y)])
const unproject = (page, xy) => page.evaluate(([x, y]) => window.__map.unproject([x, y]).wrap().toArray(), xy)
const trailFeatures = (page) =>
  page.evaluate(() => {
    const s = window.__map.getSource('maper-trails')
    return s ? s.serialize().data.features.filter((f) => f.geometry.type === 'LineString').map((f) => f.properties) : null
  })
const rendered = (page, layer) => page.evaluate((l) => (window.__map.getLayer(l) ? window.__map.queryRenderedFeatures({ layers: [l] }).length : -1), layer)
const cardStats = (page) =>
  page.evaluate(() => [...document.querySelectorAll('.trail-card.is-open .trail-stats strong')].map((s) => s.lastChild?.textContent ?? ''))
const waitClimb = (page, sel = '.trail-card.is-open') =>
  page.waitForFunction((sel) => {
    const s = [...document.querySelectorAll(`${sel} .trail-stats strong`)]
    return s.length === 3 && !s[1].lastChild.textContent.includes('…')
  }, sel, { timeout: 20000 })

try {
  for (const u of [A, B]) {
    const res = await api('/auth/v1/admin/users', { method: 'POST', body: JSON.stringify({ email: u.email, password: u.pw, email_confirm: true, user_metadata: { username: u.user } }) })
    const j = await res.json()
    ids.push(j.id)
    check(!!j.id, `created throwaway user @${u.user}`)
  }

  console.log('Signed out: Save as trail asks you to sign in')
  const a = await open()
  await jump(a, { center: [15.735, 50.714], zoom: 12.4 })
  await a.click('[aria-label="Measure distance"]')
  await a.mouse.click(600, 400)
  await a.mouse.click(700, 450)
  await a.click('[aria-label="Save as trail"]')
  await a.waitForTimeout(500)
  check(/Sign in to save trails/.test((await a.textContent('.toast')) ?? '') && (await a.locator('.account-menu.is-open').count()) === 1, 'toast + account popover')

  console.log('Sign in as A, draw Pec → Sněžka, save it')
  await signIn(a, A)
  await a.keyboard.press('Escape') // leaves measure mode
  await a.waitForTimeout(300)
  const elev = await a.evaluate(async (pts) => (await import('/src/trails.ts')).elevations(pts), [ROUTE[0], ROUTE[3]])
  console.log(`    DEM: Pec start ${elev[0].toFixed(0)} m, Sněžka summit ${elev[1].toFixed(0)} m (official 1,603 m)`)
  check(Math.abs(elev[1] - 1603) < 25, 'terrain-DEM decode gives Sněžka within 25 m of 1,603 m')
  await jump(a, { center: [15.735, 50.714], zoom: 12.4 })
  await a.click('[aria-label="Measure distance"]')
  const clicked = []
  for (const ll of ROUTE) {
    const xy = await px(a, ll)
    clicked.push(await unproject(a, xy))
    await a.mouse.click(...xy)
    await a.waitForTimeout(250)
  }
  await a.click('[aria-label="Save as trail"]')
  await a.waitForSelector('.dialog-scrim.is-open .editor input[placeholder="Trail name"]')
  await waitClimb(a, '.dialog-scrim.is-open')
  await a.fill('.dialog-scrim.is-open input[placeholder="Trail name"]', NAME)
  await a.fill('.dialog-scrim.is-open textarea', 'Up the valley to the summit.\nApproximate.')
  await a.locator('.dialog-scrim.is-open .swatch-btn').nth(8).click()
  await shot(a, 't1-save-dialog')
  await a.click('.dialog-scrim.is-open .btn--filled')
  await a.waitForSelector('.trail-card.is-open', { timeout: 10000 })
  check((await a.textContent('.trail-card.is-open h2')) === NAME, 'saved: card opens with the name')
  check(!(await a.locator('.measure.is-on').count()), 'measure mode ended after saving')
  await waitClimb(a)
  let st = await cardStats(a)
  const want = pathKm(clicked)
  console.log(`    card: length ${st[0]}, ascent ${st[1]}, descent ${st[2]}; haversine of clicked points ${want.toFixed(3)} km`)
  check(Math.abs(kmOf(st[0]) - want) <= 0.05 + 1e-9, 'length matches haversine')
  const up = num(st[1])
  check(up > elev[1] - elev[0] - 30 && up < (elev[1] - elev[0]) * 1.5 + 50, `ascent ${up} m plausible for a ${(elev[1] - elev[0]).toFixed(0)} m height gain`)
  check(num(st[2]) < up / 2, 'descent small on a mostly-uphill route')
  check(await a.locator('.trail-card.is-open .trail-chart svg path').count() === 2, 'elevation profile drawn')
  await a.evaluate(() => window.__map.jumpTo({ center: [16.5, 50.2], zoom: 9 }))
  await a.locator('.trail-card.is-open .action', { hasText: 'Fly to' }).click()
  await a.waitForTimeout(2600)
  const deskVis = await a.evaluate((pts) => {
    const right = document.querySelector('.trail-card').getBoundingClientRect().right
    return pts.every((ll) => { const p = window.__map.project(ll); return p.x > right && p.x < innerWidth && p.y > 0 && p.y < innerHeight })
  }, ROUTE)
  check(deskVis, 'Fly to frames the whole trail to the right of the card')
  const box = await a.locator('.trail-card.is-open .trail-chart svg').boundingBox()
  await a.mouse.move(box.x + box.width * 0.6, box.y + box.height / 2)
  await a.waitForTimeout(200)
  check(/\d m/.test((await a.textContent('.trail-chart-tip')) ?? '') && (await a.locator('.trail-hover-dot').count()) === 1, 'hovering the profile shows a tooltip and the point on the map')
  await shot(a, 't2-card')

  console.log('Reload: the trail renders')
  await a.reload()
  await ready(a)
  let tf = await trailFeatures(a)
  check(tf?.some((f) => f.name === NAME && f.shared === 0), 'trail in the map source after reload')
  await jump(a, { center: [15.735, 50.714], zoom: 12.4 })
  check((await rendered(a, 'maper-trails-line')) > 0, 'trail line is rendered')
  await shot(a, 't3-reloaded')

  console.log('Click the trail on the map')
  const mid = [(ROUTE[1][0] + ROUTE[2][0]) / 2, (ROUTE[1][1] + ROUTE[2][1]) / 2]
  await a.mouse.click(...(await px(a, mid)))
  await a.waitForSelector('.trail-card.is-open', { timeout: 5000 })
  check((await a.textContent('.trail-card.is-open h2')) === NAME, 'clicking the line opens its card')
  tf = await trailFeatures(a)
  check(tf.find((f) => f.name === NAME).sel === 1, 'selected trail is highlighted')
  await a.mouse.click(300, 700)
  await a.waitForTimeout(400)
  check(!(await a.locator('.trail-card.is-open').count()), 'clicking empty map closes the card')
  await a.mouse.click(...(await px(a, mid)))
  await a.waitForSelector('.trail-card.is-open')

  console.log('Map ⇄ Satellite')
  for (const t of [/^Map$/, /^Satellite$/]) {
    await a.click('[aria-label="Layers"]')
    await a.waitForTimeout(400)
    await a.locator('.layer-card', { hasText: t }).click()
    await a.waitForTimeout(4500)
    await a.keyboard.press('Escape')
    await a.waitForTimeout(300)
    tf = await trailFeatures(a)
    check(tf?.some((f) => f.name === NAME) && (await rendered(a, 'maper-trails-line')) > 0, `trail survives switch to ${t.source.replace(/[\^$]/g, '')}`)
    if (t.source.includes('Map')) await shot(a, 't4-map-style')
  }
  // The first Escape above closed the popover; the card should still be open.
  if (!(await a.locator('.trail-card.is-open').count())) await a.mouse.click(...(await px(a, mid)))

  console.log('Edit route')
  await a.locator('.trail-card.is-open .action', { hasText: 'Edit route' }).click()
  await a.waitForTimeout(500)
  const loaded = await a.evaluate(() => window.__map.getSource('maper-measure').serialize().data.features.filter((f) => f.geometry.type === 'Point').length)
  check(loaded === 4 && (await a.locator('.measure.is-on').count()) === 1, 'route loaded into measure mode (4 points)')
  const extraLL = await unproject(a, (await px(a, ROUTE[3])).map((v, i) => v + (i ? -60 : 70)))
  await a.mouse.click(...(await px(a, extraLL)))
  await a.waitForTimeout(300)
  await a.click(`[aria-label="Save route of ${NAME}"]`)
  await a.waitForSelector('.dialog-scrim.is-open .editor')
  await a.waitForTimeout(400)
  const dlg = [await a.textContent('.dialog-scrim.is-open h2'), await a.inputValue('.dialog-scrim.is-open input[placeholder="Trail name"]')]
  check(dlg[0] === 'Save route' && dlg[1] === NAME, `dialog prefilled, titled “Save route” (${dlg.join(' / ')})`)
  await a.click('.dialog-scrim.is-open .btn--filled')
  await a.waitForSelector('.trail-card.is-open')
  await a.waitForTimeout(500)
  await waitClimb(a)
  st = await cardStats(a)
  const want2 = pathKm([...clicked, extraLL])
  check(Math.abs(kmOf(st[0]) - want2) <= 0.05 + 1e-9, `same trail updated: length ${st[0]} vs ${want2.toFixed(3)} km`)
  tf = await trailFeatures(a)
  check(tf.filter((f) => f.name === NAME).length === 1, 'still one trail (updated, not duplicated)')

  console.log('Share with B')
  await a.locator('.trail-card.is-open .action', { hasText: 'Share' }).click()
  await a.fill('.dialog-scrim.is-open input[placeholder="Email or @username"]', `@${B.user}`)
  await a.click('.dialog-scrim.is-open .inline-form .btn--filled')
  await a.waitForSelector(`.dialog-scrim.is-open .people li:has-text("@${B.user}")`, { timeout: 10000 })
  check(true, 'B listed under “Shared with 1”')
  await a.keyboard.press('Escape')
  await a.waitForTimeout(300)
  check(/Shared with 1/.test(await a.textContent('.trail-card.is-open .trail-title small')), 'card says “Shared with 1”')

  const b = await open()
  await signIn(b, B)
  await jump(b, { center: [15.735, 50.714], zoom: 12.4 })
  tf = await trailFeatures(b)
  check(tf?.some((f) => f.name === NAME && f.shared === 1), 'B has the trail, marked shared')
  check((await rendered(b, 'maper-trails-shared')) > 0 && (await rendered(b, 'maper-trails-line')) === 0, 'B sees it dashed (shared layer only)')
  await b.mouse.click(...(await px(b, mid)))
  await b.waitForSelector('.trail-card.is-open', { timeout: 5000 })
  check((await b.textContent('.trail-card.is-open .trail-title small')).includes(`Shared with you by @${A.user}`), 'B’s card: “Shared with you by @A”')
  check((await b.locator('.trail-card.is-open .action', { hasText: 'Remove from my map' }).count()) === 1 && !(await b.locator('.trail-card.is-open .action', { hasText: 'Edit route' }).count()), 'B gets Fly to + Remove, no editing')
  await shot(b, 't5-shared-dashed')
  await b.click('.avatar')
  await b.waitForTimeout(500)
  check((await b.textContent('.account-menu')).includes(NAME) && (await b.textContent('.account-menu')).includes(`from @${A.user}`), 'B’s account menu lists the trail “from @A”')
  await b.keyboard.press('Escape')

  console.log('A unshares; B loses it')
  await a.locator('.trail-card.is-open .action', { hasText: 'Share' }).click()
  await a.click(`.dialog-scrim.is-open .people li:has-text("@${B.user}") .text-btn`)
  await a.waitForTimeout(1500)
  await a.keyboard.press('Escape')
  await b.reload()
  await ready(b)
  tf = await trailFeatures(b)
  check(tf && !tf.some((f) => f.name === NAME), 'after unsharing, B no longer has the trail')

  console.log('Phone 390x844: open from the account menu')
  const m = await open({ width: 390, height: 844 }, true)
  await signIn(m, A)
  await m.tap('.avatar')
  await m.waitForTimeout(500)
  await m.locator('.account-menu .list-row', { hasText: NAME }).tap()
  await m.waitForSelector('.trail-card.is-open', { timeout: 5000 })
  await m.waitForTimeout(2500)
  await waitClimb(m)
  const cr = await m.evaluate(() => document.querySelector('.trail-card').getBoundingClientRect().toJSON())
  console.log('    card rect', JSON.stringify(cr))
  check(cr.left >= 0 && cr.right <= 390 && cr.bottom <= 844 && cr.top > 200, 'card is a bottom sheet within the screen')
  const vis = await m.evaluate((pts) => pts.every((ll) => {
    const p = window.__map.project(ll)
    return p.x > 0 && p.x < 390 && p.y > 0 && p.y < document.querySelector('.trail-card').getBoundingClientRect().top
  }), [...ROUTE])
  if (!vis) console.log('    debug', JSON.stringify(await m.evaluate((pts) => ({ cam: [window.__map.getCenter(), window.__map.getZoom(), window.__map.getPitch(), window.__map.getPadding()], px: pts.map((ll) => window.__map.project(ll)) }), [...ROUTE])))
  check(vis, 'flew so the whole trail is visible above the sheet')
  await shot(m, 't6-phone-card')
  await m.context().close()

  console.log('Delete')
  await a.locator('.trail-card.is-open .trail-foot .text-btn').click()
  check((await a.textContent('.trail-card.is-open .trail-foot .text-btn')).includes('Click again'), 'two-step delete')
  await a.locator('.trail-card.is-open .trail-foot .text-btn').click()
  await a.waitForTimeout(1500)
  tf = await trailFeatures(a)
  check(!(await a.locator('.trail-card.is-open').count()) && tf && !tf.some((f) => f.name === NAME), 'deleted: card closed, line gone')
} catch (e) {
  fails++
  console.log('  ✗ threw', e)
} finally {
  for (const id of ids.filter(Boolean)) await api(`/auth/v1/admin/users/${id}`, { method: 'DELETE' })
  console.log(`deleted ${ids.filter(Boolean).length} throwaway users`)
  console.log(errors.length ? `page errors:\n  ${errors.join('\n  ')}` : 'no page errors')
  console.log(fails ? `${fails} FAILED` : 'ALL PASSED')
  await browser.close()
  process.exit(fails ? 1 : 0)
}
