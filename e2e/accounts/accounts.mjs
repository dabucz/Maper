// Drives the real Maper dev server with two browser users against the live Supabase project.
import { chromium } from 'playwright-core'
import { readFileSync } from 'node:fs'

const env = Object.fromEntries(
  readFileSync(process.argv[2], 'utf8').split('\n').filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]),
)
const OUT = process.argv[3] ?? 'e2e/shots/accounts'
const URL = 'http://localhost:5180'
const api = (path, init = {}) =>
  fetch(`${env.VITE_SUPABASE_URL}${path}`, { ...init, headers: { apikey: env.SUPABASE_SECRET_KEY, Authorization: `Bearer ${env.SUPABASE_SECRET_KEY}`, 'Content-Type': 'application/json', ...init.headers } })

const run = Math.random().toString(36).slice(2, 7)
const A = { email: `maper-e2e-${run}-a@example.com`, user: `e2e${run}a`, pw: `pw-${run}-Aaaa1` }
const B = { email: `maper-e2e-${run}-b@example.com`, user: `e2e${run}b`, pw: `pw-${run}-Bbbb1` }
const ids = []
let fails = 0
const check = (c, m) => (c ? console.log('  ✓', m) : (fails++, console.log('  ✗', m)))

const browser = await chromium.launch({
  executablePath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
})
const errors = []
async function newPage() {
  const ctx = await browser.newContext({ viewport: { width: 1360, height: 860 } })
  const page = await ctx.newPage()
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => m.type() === 'error' && !/mapbox|tiles|Failed to load resource/i.test(m.text()) && errors.push(m.text()))
  await page.goto(URL)
  await page.waitForSelector('.app.is-ready', { timeout: 30000 })
  return page
}
const shot = (page, name) => page.screenshot({ path: `${OUT}/${name}.png` })

try {
  // B exists already (created server-side, as a friend would have).
  const res = await api('/auth/v1/admin/users', { method: 'POST', body: JSON.stringify({ email: B.email, password: B.pw, email_confirm: true, user_metadata: { username: B.user } }) })
  ids.push((await res.json()).id)

  console.log('Signed out')
  const a = await newPage()
  await a.waitForTimeout(5000)
  check((await a.locator('.pin').count()) > 5, `showcase pins visible (${await a.locator('.pin').count()})`)
  await shot(a, '1-signed-out')

  console.log('Sign up through the UI')
  await a.click('.avatar')
  await a.click('text=Create account')
  await a.fill('input[type=email]', A.email)
  await a.fill('input[autocomplete=username]', A.user)
  await a.fill('input[type=password]', A.pw)
  await shot(a, '2-sign-up-form')
  await a.click('.auth .btn--filled')
  await a.waitForSelector('.top-actions .pill .avatar-initial', { timeout: 15000 })
  ids.push(await a.evaluate(() => JSON.parse(localStorage.getItem('maper.auth')).user.id))
  await a.waitForSelector('.profile-text')
  check((await a.textContent('.profile-text')).includes(`@${A.user}`), 'account menu shows the new @username')
  check((await a.locator('.pin').count()) === 0, 'new account starts with an empty map')
  await shot(a, '3-account-menu')
  await a.keyboard.press('Escape')

  console.log('Add a place by right-clicking the map')
  await a.waitForTimeout(3000)
  await a.mouse.click(900, 430, { button: 'right' })
  await a.waitForSelector('.dialog-scrim.is-open .editor', { timeout: 5000 })
  check(await a.locator('.pin--draft').count(), 'draft pin dropped where I clicked')
  await a.fill('.editor input[maxlength="120"]', 'Test crag')
  await a.fill('.editor textarea', 'Bolted, 6a–7b.\nPark by the bridge.')
  await a.locator('.swatch-btn').nth(1).click()
  await a.locator('.editor .chip', { hasText: 'Climbing' }).click()
  await shot(a, '4-new-place')
  await a.click('.editor .btn--filled')
  await a.waitForSelector('.panel.is-open h1:has-text("Test crag")', { timeout: 10000 })
  check(await a.locator('.pin .pin-label', { hasText: 'Test crag' }).count(), 'pin appears for the new place')
  check((await a.textContent('.panel .notes')).includes('Park by the bridge'), 'notes shown in the panel')

  console.log('Lists')
  await a.click('.panel .action:has-text("Add to list")')
  await a.waitForSelector('.dialog-scrim.is-open')
  await a.fill('.dialog-scrim.is-open input[placeholder="List name"]', 'Weekend')
  await a.click('.dialog-scrim.is-open .btn--filled')
  await a.waitForSelector('.dialog-scrim.is-open .checkbox.is-on', { timeout: 8000 })
  check(true, 'created list “Weekend” with the place in it')
  await a.keyboard.press('Escape')
  await a.waitForSelector('.panel .action:has-text("In lists")')
  check(await a.locator('.chip', { hasText: 'Weekend' }).count(), 'list shows up as a filter chip')

  console.log('Share with B')
  await a.click('.panel .action:has-text("Share")')
  await a.fill('.dialog-scrim.is-open input[placeholder="Email or @username"]', '@' + B.user)
  await a.click('.dialog-scrim.is-open .inline-form .btn--filled')
  await a.waitForSelector(`.dialog-scrim.is-open .people li:has-text("@${B.user}")`, { timeout: 8000 })
  check(true, `place shared with @${B.user}`)
  await a.fill('.dialog-scrim.is-open input[placeholder="Email or @username"]', 'nobody-' + run)
  await a.click('.dialog-scrim.is-open .inline-form .btn--filled')
  await a.waitForSelector('.dialog-scrim.is-open .form-error')
  check((await a.textContent('.dialog-scrim.is-open .form-error')).includes('No Maper account'), 'unknown user gives a clear error')
  await shot(a, '5-share-dialog')
  await a.keyboard.press('Escape')

  console.log('B signs in and sees it')
  const b = await newPage()
  await b.click('.avatar')
  await b.fill('input[type=email]', B.email)
  await b.fill('input[type=password]', B.pw)
  await b.click('.auth .btn--filled')
  await b.waitForSelector('.top-actions .pill .avatar-initial', { timeout: 15000 })
  await b.keyboard.press('Escape')
  await b.waitForSelector('.pin--shared .pin-label:has-text("Test crag")', { timeout: 10000 })
  check(true, 'B sees A’s place with the shared badge')
  await b.waitForTimeout(3000)
  await b.locator('.pin--shared .pin-body').click({ force: true })
  await b.waitForSelector('.panel.is-open')
  check((await b.textContent('.panel .head')).includes(`@${A.user}`), 'panel says who shared it')
  check(!(await b.locator('.panel .action:has-text("Edit")').count()), 'B gets no Edit button on A’s place')
  await b.waitForTimeout(2500)
  await shot(b, '6-b-sees-shared-place')

  console.log('A unshares')
  await a.click('.panel .action:has-text("Share")')
  await a.click(`.dialog-scrim.is-open .people li:has-text("@${B.user}") .text-btn`)
  await a.waitForSelector('.dialog-scrim.is-open .field-label:has-text("Only you")', { timeout: 8000 })
  check(true, 'A stops sharing')
  await b.reload()
  await b.waitForSelector('.app.is-ready')
  await b.waitForTimeout(4000)
  check((await b.locator('.pin .pin-label', { hasText: 'Test crag' }).count()) === 0, 'after unsharing, B no longer sees it')

  console.log('Mobile layout')
  await a.keyboard.press('Escape')
  await a.keyboard.press('Escape')
  await a.setViewportSize({ width: 390, height: 844 })
  await a.waitForTimeout(800)
  await a.click('.avatar')
  await a.waitForTimeout(700)
  await shot(a, '7-mobile-account')
  const box = await a.locator('.account-menu').boundingBox()
  check(box && box.y >= 0 && box.x >= 0 && box.x + box.width <= 390, 'account menu fits on a phone screen')
} catch (e) {
  fails++
  console.error(e)
} finally {
  for (const id of ids.filter(Boolean)) await api(`/auth/v1/admin/users/${id}`, { method: 'DELETE' })
  console.log(`\nDeleted ${ids.length} test users`)
  if (errors.length) console.log('Page errors:\n ', [...new Set(errors)].join('\n  '))
  await browser.close()
  console.log(fails ? `${fails} FAILED` : 'All browser checks passed')
  process.exit(fails ? 1 : 0)
}
