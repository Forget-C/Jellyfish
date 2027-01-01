// Run against the local Worker only. See site/analytics/README.md.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
const { chromium } = createRequire(new URL('../../front/package.json', import.meta.url))('playwright')
const origin = 'http://127.0.0.1:8799'
const key = 'local-fixture-not-a-production-key-00001'
const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL })
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 960 } })
  page.setDefaultTimeout(6000)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error' && !m.text().includes('Failed to load resource')) errors.push(m.text())
  })
  const api = page.request
  const report = origin + '/api/report'
  assert.equal((await api.get(report)).status(), 401)
  assert.equal(
    (
      await api.post(origin + '/api/login', { headers: { Origin: 'https://example.org' }, data: key })
    ).status(),
    403,
  )
  await page.goto(origin)
  const preview = process.env.DASHBOARD_PREVIEW
  const capture = async (name) => {
    if (preview) await page.screenshot({ path: preview + '-' + name + '.png', fullPage: true })
  }
  await page.locator('#key').fill('incorrect')
  await page.locator('form button').click()
  await page.getByText(/访问密钥不正确/).waitFor()
  await page.locator('#key').fill(key)
  await page.locator('form button').click()
  await page.locator('#app').waitFor()
  assert.equal((await api.get(report + '?days=0')).status(), 400)
  const resp = await api.get(report)
  assert.equal(resp.status(), 200)
  assert.match(resp.headers()['cache-control'], /no-store/)
  const session = (await page.context().cookies()).find((c) => c.name === '__Host-jf_session')
  assert.ok(session.httpOnly && session.secure && session.sameSite === 'Strict')
  const altered = session.value.slice(0, -1) + (session.value.endsWith('0') ? '1' : '0')
  const forged = await fetch(report, { headers: { cookie: session.name + '=' + altered } })
  assert.equal(forged.status, 401)
  await page.locator('[data-days="30"]').click()
  await page.locator('[data-days="30"][aria-pressed=true]').waitFor()
  await page.locator('[data-days="14"]').click()
  await page.locator('[data-days="14"][aria-pressed=true]').waitFor()
  const real = await resp.json()
  if (real.traffic.length) {
    const chart = page.locator('.graph svg').first()
    await chart.locator('path').first().waitFor({state:'attached'})
    await chart.focus()
    await chart.press('ArrowLeft')
    await page.locator('.tip').first().waitFor()
    await chart.press('Escape')
    await chart.blur()
  }
  await capture('overview')
  const base = { ...real, events: [], pages: [] }
  const ad = {
    channel: 'site',
    language: 'zh',
    placement: 'HOME-SPONSOR',
    advertiser: 'A&B',
    campaign: '=test',
    creative: 'logo',
  }
  const fixture = {
    ...base,
    events: [
      { ...ad, day: base.start, impressions: 500, clicks: 4 },
      { ...ad, day: base.end, impressions: 1000, clicks: 26 },
      {
        ...ad,
        channel: 'readme',
        placement: 'README-SPONSOR',
        language: 'ja',
        day: base.end,
        impressions: null,
        clicks: 40,
      },
      { ...ad, advertiser: 'second', day: base.end, impressions: 50, clicks: 1 },
    ],
    pages: [{ day: base.end, section: 'docs', views: 21, clicks: 6 }],
  }
  await page.route(report + '*', (route) => route.fulfill({ json: fixture }))
  await page.locator('#reload').click()
  await page.getByText('A&B · 官网', { exact: true }).first().waitFor()
  const visit = async (name) => page.locator('[data-view=' + name + ']').click()
  await visit('ads')
  await page.getByLabel('广告商', { exact: true }).selectOption('A&B')
  assert.deepEqual(await page.locator('.stat strong').allTextContents(), ['1,500', '30', '2.00%', '40'])
  await page.locator('#download').click()
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: '投放汇总' }).click()
  const contents = readFileSync(await (await download).path(), 'utf8')
  assert.ok(contents.includes("'=test") && !contents.includes('second') && contents.includes('2.00%'))
  await visit('readme')
  await page.getByLabel('语言').selectOption('ja')
  assert.equal(await page.locator('.stat strong').first().textContent(), '40')
  await visit('site')
  assert.equal(await page.locator('.stat strong').first().textContent(), '21')
  for (const width of [1440, 768, 375, 320]) {
    await page.setViewportSize({ width, height: 844 })
    for (const tab of ['github', 'site', 'readme', 'ads', 'overview']) {
      await visit(tab)
      assert.ok(
        await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
        tab + ' overflow at ' + width,
      )
      if (width === 375 && tab === 'overview') await capture('mobile')
    }
  }
  await page.unroute(report + '*')
  await page.locator('#logout').click()
  await page.locator('#login').waitFor()
  assert.equal((await api.get(report)).status(), 401)
  await capture('login')
  assert.deepEqual(errors, [])
  console.log('Verified admin login, cookies, ranges, reports, export, viewport widths and logout.')
} finally {
  await browser.close()
}
