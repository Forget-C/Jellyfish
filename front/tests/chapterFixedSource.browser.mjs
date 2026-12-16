import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

const { origin, browser, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-fixed-source-', port: 49270, apiPort: 49271, env: {},
})
try {
  const page = await browser.newPage()
  await page.addInitScript(() => { window.__ENV = { BACKEND_URL: location.origin } })
  page.setDefaultTimeout(10000)
  const chapters = origin + '/api/v1/studio/chapters'
  const post = async (url, data) => {
    const response = await page.request.post(url, { data })
    assert.ok(response.ok(), await response.text())
    return (await response.json()).data
  }
  await post(chapters, { id: 'visit', project_id: 'canvas-project', index: 0, title: '访客', raw_text: '来客到。',
    source_identities: [{ id: 'a', name: '林渡', start: 0, end: 2, excerpt: '来客', mentioned_only: false, source: 'manual' }] })
  const canvas = await post(chapters + '/visit/canvases?project_id=canvas-project&request_id=' + randomUUID())
  await page.goto(origin + '/projects/canvas-project/chapters/visit/canvases/' + canvas.id)
  await page.locator(`[data-card-id="${canvas.document.cards[0].id}"]`).press('Enter')
  await page.getByText('固定原文依据', { exact: true }).click()
  await page.getByText('来客 · 林渡', { exact: true }).waitFor()
} finally {
  await cleanup()
}
