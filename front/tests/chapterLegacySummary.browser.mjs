import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'chapter-legacy-summary-', port: 19304, apiPort: 18304,
  env: { CANVAS_TEST_LEGACY_CHAPTERS: '1', CANVAS_TEST_CONTEXT: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const chapters = studio + '/chapters'
  const project = 'canvas-project'
  const button = name => page.getByRole('button', { name, exact: true })
  const search = page.getByRole('searchbox', { name: '搜索章节' })
  const snapshot = () => Promise.all([
    send(chapters + '/legacy'), send(chapters + '/legacy-analysis'),
    send(chapters + '/legacy/history'), send(chapters + '/legacy-analysis/history'),
    send(api + '/api/v1/film/tasks'), send(controls).then(state => state.source_calls),
  ])
  for (let index = 21; index <= 30; index++) {
    await send(chapters, { project_id: project, id: crypto.randomUUID(), index, title: '旧信' + index })
  }
  const other = await send(studio + '/projects', { id: crypto.randomUUID(), name: '隔壁', style: '真人都市' })
  await send(chapters, { project_id: other.id, id: crypto.randomUUID(), index: 1, title: '旧信外篇', summary: '渡口旧事' })
  const find = page => send(chapters + '?project_id=' + project + '&q=旧信&page_size=6&page=' + page)
  const first = await find(1)
  assert.deepEqual(first.pagination, { page: 1, page_size: 6, total: 10, max_page: 2 })
  assert.deepEqual(first.items.map(c => c.index), [21, 22, 23, 24, 25, 26])
  assert.deepEqual((await find(2)).items.map(c => c.index), [27, 28, 29, 30])
  const before = await snapshot()
  assert.equal(before[0].summary_from_outline, false)
  assert.equal(before[0].summary, '渡口旧事')
  assert.ok(!before[1].summary)
  await page.goto(origin + '/projects/' + project + '?tab=chapters')
  await search.fill('旧事')
  await page.getByText('共 1 章', { exact: true }).waitFor()
  const row = page.getByRole('row').filter({ has: button(/旧渡口 · 编辑章节/) })
  await row.waitFor()
  assert.match(await row.innerText(), /历史摘要.*渡口旧事/)
  assert.equal(await row.locator('.chapter-table-preview').innerText(), '林渡走来，他坐下。')
  await row.getByRole('button', { name: /编辑章节/ }).click()
  const raw = page.getByRole('textbox', { name: '章节原文', exact: true })
  assert.equal(await raw.inputValue(), '林渡走来，他坐下。')
  await button('返回').click()
  await search.fill('旧雨夜')
  const plain = page.getByRole('row').filter({ has: button(/旧雨夜 · 编辑章节/) })
  assert.equal(await plain.locator('.chapter-table-preview').innerText(), '林渡走来，他坐下。')
  assert.doesNotMatch(await plain.innerText(), /历史摘要/)
  await button(/旧雨夜 · 编辑章节/).click()
  assert.equal(await raw.inputValue(), '林渡走来，他坐下。')
  await button('返回').click()
  await search.clear()
  await button(/旧信21 · 编辑章节/).waitFor()
  await page.locator('.ant-pagination-item-2').click()
  assert.equal(await row.locator('.chapter-table-preview').innerText(), '林渡走来，他坐下。')
  assert.deepEqual(await snapshot(), before)

  await button(/旧渡口 · 编辑章节/).click()
  await button('精简结果').click()
  const dialog = page.getByRole('dialog', { name: '精简结果' })
  await dialog.getByRole('textbox', { name: '精简内容' }).fill('精简独词')
  await dialog.getByRole('button', { name: '关闭', exact: true }).last().click()
  await dialog.waitFor({ state: 'hidden' })
  const saved = page.waitForResponse(r => r.url().endsWith('/chapters/legacy') && r.request().method() === 'PATCH')
  await button(/^保\s*存$/).click()
  assert.ok((await saved).ok())
  await button('返回').click()
  await search.fill('精简独词')
  await page.getByText('没有匹配的章节').waitFor()
  await search.fill('旧事')
  assert.equal(await row.locator('.chapter-table-preview').innerText(), '林渡走来，他坐下。')
  assert.match(await row.innerText(), /历史摘要.*渡口旧事/)
  const after = await snapshot()
  assert.equal(after[0].condensed_text, '精简独词')
  assert.equal(after[0].summary, '渡口旧事')
  assert.equal(after[0].raw_text, '林渡走来，他坐下。')
  assert.deepEqual(after.slice(4), before.slice(4))
} finally { await cleanup() }
