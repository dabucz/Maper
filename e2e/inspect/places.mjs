import { open, jump, browser, shot, errors } from './lib.mjs'
import { inspectAt, check200 } from './helpers.mjs'
const type = process.argv[2] ?? 'satellite'
const page = await open(undefined, { mapType: type })
await page.click('[aria-label="Inspect the map"]')
await page.waitForTimeout(400)
console.log('inspecting class:', await page.evaluate(() => document.querySelector('.map').classList.contains('is-inspecting')))
const cases = [
  ['snezka', [15.7399, 50.736], 14],
  ['matterhorn', [7.6586, 45.9763], 13],
  ['prague', [14.4213, 50.0875], 10, 'Praha'],
  ['d1', [14.5945278, 49.9893667], 15],
  ['vltava', [14.415, 50.065], 14],
  ['geneva', [6.55, 46.45], 10],
  ['sea', [3.0, 54.5], 6],
  ['field', [15.2, 49.6], 13],
  ['atlantic', [-30, 40], 5],
]
for (const [name, c, z, label] of cases) {
  await jump(page, c, z)
  await page.waitForTimeout(800)
  const r = await inspectAt(page, c, { usePlaceLabel: label })
  r.wikiStatus = await check200(r.wiki)
  console.log(`\n[${type}] ${name}:`, JSON.stringify(r, null, 1))
  await shot(page, `${type}-${name}`)
}
console.log('errors:', errors)
await browser.close()
