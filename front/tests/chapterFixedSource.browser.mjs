import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

const { origin, browser, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-fixed-source-', port: 49270, apiPort: 49271, env: {},
})
try {
  const page = await browser.newPage()
  await page.context().addInitScript(() => { window.__ENV = { BACKEND_URL: location.origin } })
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
  const patch = await page.request.patch(chapters + '/visit', { data: { expected_basis_version: (await (await page.request.get(chapters + '/visit')).json()).data.basis_version,
    source_identities: [{ id: 'a', name: '林川', start: 0, end: 2, excerpt: '来客', mentioned_only: false, source: 'manual' }],
  } })
  assert.ok(patch.ok(), await patch.text())
  await page.getByRole('button', { name: '比较最新依据' }).click()
  await page.getByText('故事身份已变化', { exact: true }).waitFor()
  await page.getByText('来客 · 林川', { exact: true }).waitFor()
  await page.getByText('原文理解一致', { exact: true }).waitFor()
  const opened = page.waitForEvent('popup')
  await page.getByRole('link', { name: '前往章节另建画布' }).click()
  const other = await opened
  other.setDefaultTimeout(10000)
  await other.getByRole('button', { name: '新建画布', exact: true }).click()
  await other.getByText('直接创建', { exact: true }).click()
  await other.waitForURL('**/chapters/visit/canvases/*')
  assert.notEqual(other.url(), page.url())
  await other.locator('[data-card-id]').first().press('Enter')
  await other.getByText('固定原文依据', { exact: true }).click()
  await other.getByText('来客 · 林川', { exact: true }).waitFor()
  await other.close()
  await page.reload()
  await page.locator(`[data-card-id="${canvas.document.cards[0].id}"]`).press('Enter')
  await page.getByText('固定原文依据', { exact: true }).click()
  await page.getByText('来客 · 林渡', { exact: true }).waitFor()
  const current = await page.request.get(origin + '/api/v1/studio/generation-canvases/' + canvas.id + '?project_id=canvas-project')
  assert.deepEqual((await current.json()).data.document, canvas.document)
} finally {
  await cleanup()
}
