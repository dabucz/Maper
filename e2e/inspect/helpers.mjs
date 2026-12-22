export async function inspectAt(page, lngLat, { usePlaceLabel = null, timeout = 20000 } = {}) {
  const pt = await page.evaluate(([ll, label]) => {
    const m = window.__map
    if (label) {
      const f = m.queryRenderedFeatures({ target: { featuresetId: 'place-labels', importId: 'basemap' } }).find((x) => x.properties.name === label)
      if (f) ll = f.geometry.coordinates
    }
    const p = m.project(ll)
    const r = m.getContainer().getBoundingClientRect()
    return { x: p.x + r.left, y: p.y + r.top }
  }, [lngLat, usePlaceLabel])
  // Close the previous card so we only ever read the new one.
  if (await page.$('.inspect-card')) await page.keyboard.press('Escape')
  await page.waitForFunction(() => !document.querySelector('.inspect-card'), null, { timeout: 3000 })
  await page.mouse.click(pt.x, pt.y)
  const t0 = Date.now()
  await page.waitForSelector('.inspect-card', { timeout: 5000 })
  // Done when nothing is loading any more.
  await page.waitForFunction(() => {
    const c = document.querySelector('.inspect-card')
    return c && !c.querySelector('.skeleton') && !c.querySelector('.inspect-wiki.is-loading')
  }, null, { timeout }).catch(() => console.log('   (still loading after timeout)'))
  const ms = Date.now() - t0
  await page.waitForTimeout(300)
  return { ms, ...(await card(page)) }
}
export const card = (page) => page.evaluate(() => {
  const c = document.querySelector('.inspect-card')
  if (!c) return null
  const q = (s) => c.querySelector(s)?.textContent?.trim() ?? null
  return {
    kind: q('.inspect-kind'),
    title: q('.inspect-title'),
    alt: q('.inspect-alt'),
    wiki: c.querySelector('a.inspect-wiki')?.href ?? null,
    desc: q('.inspect-wiki-desc'),
    about: q('.inspect-wiki-about'),
    extract: q('.inspect-wiki-extract')?.slice(0, 90) ?? null,
    info: [...c.querySelectorAll('.inspect-info li')].map((l) => l.textContent.replace(/content_copy|my_location|elevation|groups|location_on|straighten/g, '').trim()),
    links: [...c.querySelectorAll('.inspect-links a')].map((a) => a.textContent.replace(/^\S+\s/, '').trim() + ' ' + a.href.slice(0, 60)),
    sheet: c.classList.contains('is-sheet'),
  }
})
export async function check200(url) {
  if (!url) return 'no url'
  const r = await fetch(url, { headers: { 'user-agent': 'maper-dev-test/0.1' }, redirect: 'follow' })
  return r.status
}
