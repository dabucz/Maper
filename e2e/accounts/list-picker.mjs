import { chromium } from 'playwright-core'
import { readFileSync } from 'node:fs'
const env = Object.fromEntries(readFileSync(process.argv[2], 'utf8').split('\n').filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]))
const U = env.VITE_SUPABASE_URL, SK = env.SUPABASE_SECRET_KEY, PK = env.VITE_SUPABASE_PUBLISHABLE_KEY
const email = `maper-picker-${Date.now()}@example.com`, password = crypto.randomUUID()
const j = (r) => r.json()
const user = await fetch(`${U}/auth/v1/admin/users`, { method: 'POST', headers: { apikey: SK, Authorization: `Bearer ${SK}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password, email_confirm: true, user_metadata: { username: 'pickertest' } }) }).then(j)
try {
  const tok = (await fetch(`${U}/auth/v1/token?grant_type=password`, { method: 'POST', headers: { apikey: PK, 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }) }).then(j)).access_token
  const H = { apikey: PK, Authorization: `Bearer ${tok}`, 'Content-Type': 'application/json', Prefer: 'return=representation' }
  const [place] = await fetch(`${U}/rest/v1/places`, { method: 'POST', headers: H, body: JSON.stringify({ name: 'hora', lng: 15.7399, lat: 50.736, color: '#f57c00', category: 'mountain' }) }).then(j)
  const lists = await fetch(`${U}/rest/v1/lists`, { method: 'POST', headers: H, body: JSON.stringify([{ name: 'sad', color: '#a8c7fa' }, { name: 'Summer trip', color: '#6dd58c' }]) }).then(j)
  await fetch(`${U}/rest/v1/list_places`, { method: 'POST', headers: H, body: JSON.stringify({ list_id: lists[0].id, place_id: place.id }) })

  const b = await chromium.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] })
  const p = await (await b.newContext({ viewport: { width: 1360, height: 860 }, deviceScaleFactor: 2 })).newPage()
  await p.goto(`http://localhost:5180/?place=${place.id}`); await p.waitForSelector('.app.is-ready')
  await p.click('.avatar'); await p.fill('input[type=email]', email); await p.fill('input[type=password]', password); await p.click('.auth .btn--filled')
  await p.waitForSelector('.avatar-initial'); await p.keyboard.press('Escape')
  await p.locator('.pin .pin-body').first().click({ force: true }); await p.waitForSelector('.panel.is-open')
  await p.click('.panel .action:has-text("In lists")'); await p.waitForTimeout(900)
  await p.locator('.dialog-scrim.is-open .dialog').screenshot({ path: 'e2e/shots/accounts/picker.png' })
  await p.keyboard.press('Tab'); await p.keyboard.press('Tab'); await p.waitForTimeout(300)
  await p.locator('.dialog-scrim.is-open .dialog').screenshot({ path: 'e2e/shots/accounts/picker-focus.png' })
  await p.setViewportSize({ width: 390, height: 844 }); await p.waitForTimeout(700)
  await p.screenshot({ path: 'e2e/shots/accounts/picker-phone.png' })
  await b.close()
  console.log('ok')
} finally {
  await fetch(`${U}/auth/v1/admin/users/${user.id}`, { method: 'DELETE', headers: { apikey: SK, Authorization: `Bearer ${SK}` } })
  console.log('test user deleted')
}
