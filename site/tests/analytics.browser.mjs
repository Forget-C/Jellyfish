// Use a production build with HUGO_UMAMI_ID=test and HUGO_ANALYTICS_URL=https://metrics.example.org
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
const { chromium } = createRequire(new URL('../../front/package.json', import.meta.url))('playwright')
const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL })
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 600 } })
  const events = []
  await page.route('https://cloud.umami.is/**', route => route.fulfill({
    contentType: 'application/javascript', body: 'window.umami={track:name=>window.lastEvent=name}',
  }))
  await page.route('https://metrics.example.org/**', route => {
    events.push(new URL(route.request().url()).pathname)
    return route.fulfill({ status: 204, headers: { 'Access-Control-Allow-Origin': '*' } })
  })
  await page.goto(process.env.SITE_BASE_URL || 'http://127.0.0.1:1317/Jellyfish/')
  const slot = page.locator('[data-slot=contact]')
  await slot.scrollIntoViewIfNeeded()
  await page.waitForTimeout(350)
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }))
  await page.waitForTimeout(1100)
  assert.deepEqual(events, ['/web/view/home'])
  await slot.scrollIntoViewIfNeeded()
  await page.waitForTimeout(1300)
  const sponsor = page.locator('[data-slot=apimart] a')
  assert.equal(await sponsor.count(), 2)
  await sponsor.last().evaluate(el => {
    el.addEventListener('click', e => e.preventDefault())
    el.click()
  })
  await slot.evaluate(el => {
    el.addEventListener('click', e => e.preventDefault())
    el.click()
    el.click()
    window.scrollTo({ top: 0, behavior: 'instant' })
  })
  await page.waitForTimeout(150)
  await slot.scrollIntoViewIfNeeded()
  await page.waitForTimeout(1200)
  assert.deepEqual(events.sort(), [
    '/e/click/apimart', '/e/click/contact', '/e/impression/apimart', '/e/impression/contact', '/web/view/home',
  ])
  const click = page.waitForRequest('https://metrics.example.org/web/click/home')
  await page.locator('main footer a').first().evaluate(el => {
    el.addEventListener('click', e => e.preventDefault())
    el.click()
  })
  await click
  assert.equal(await page.evaluate(() => window.lastEvent), 'link_click')
} finally {
  await browser.close()
}
