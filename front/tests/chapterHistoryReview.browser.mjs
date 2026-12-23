import assert from 'node:assert/strict'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'chapter-history-review-', port: 16141, apiPort: 17141, env: {},
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const button = name => page.getByRole('button', { name, exact: true })
  const field = name => page.getByRole('textbox', { name, exact: true })
  const endpoint = studio + '/chapters/visitor'
  const read = async (path = '') => {
    const response = await page.request.get(endpoint + path)
    assert.ok(response.ok(), await response.text())
    return (await response.json()).data
  }
  const history = () => read('/history')
  const source = '林渡是客人。'
  const visitor = await page.request.post(studio + '/chapters', { data: {
    id: 'visitor', index: 99, project_id: 'canvas-project', title: '访客', raw_text: source,
    source_identities: [
      { id: 'a', name: '林渡', start: 0, end: 2, excerpt: '林渡', source: 'manual', mentioned_only: false },
      { id: 'b', name: '客人', start: 3, end: 5, excerpt: '客人', source: 'manual', mentioned_only: true },
    ],
  } })
  assert.ok(visitor.ok(), await visitor.text())
  const change = { source: 'a', target: 'b', reason: '确认是同一位访客' }
  const data = { expected_basis_version: (await read()).basis_version, identity_changes: [change] }
  const preview = await page.request.post(endpoint + '/identity-preview', { data })
  assert.ok(preview.ok(), await preview.text())
  change.confirmation = (await preview.json()).data.confirmation
  const saved = await page.request.patch(endpoint, { data })
  assert.ok(saved.ok(), await saved.text())
  const current = await read()
  const records = await history()
  assert.equal(records.length, 2)
  assert.equal(records[0].raw_text, records[1].raw_text)
  assert.equal(current.manual_decisions[0].reason, '确认是同一位访客')
  const compare = async () => {
    await button('版本历史').click()
    await button(new RegExp('比较记录 #' + records[1].id + ' ·')).click()
  }
  const analyses = []
  page.on('request', request => {
    if (request.method() === 'POST' && request.url().endsWith('/analysis/tasks')) analyses.push(request.url())
  })
  await page.goto(origin + '/projects/canvas-project?tab=chapters')
  await button(/访客 · 编辑章节/).click()
  const raw = field('章节原文')
  await raw.fill('开场。'.repeat(120) + '\n' + source + '\n散场。')
  await compare()
  assert.match(await field('当前 · 人工决定').inputValue(), /确认是同一位访客/)
  assert.deepEqual(JSON.parse(await field('记录 · 人工决定').inputValue()), [])
  await button('定位原文变化').click({ timeout: 3000 })
  await button('下一处').click()
  await page.getByText(/2 \/ 2 · .*段落/).waitFor()
  await button('返回全文').click()
  const original = field('记录 · 章节原文')
  assert.equal(await original.isEditable(), false)
  await original.focus()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.press('ControlOrMeta+c')
  await button('取消恢复').click()
  assert.deepEqual(await history(), records)
  assert.deepEqual(await read(), current)
  await raw.focus()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.press('ControlOrMeta+v')
  assert.equal(await raw.inputValue(), source)
  await compare()
  assert.match(await field('当前 · 人工决定').inputValue(), /确认是同一位访客/)
  await button('取消恢复').click()
  assert.deepEqual(await history(), records)
  await raw.fill('手写改稿')
  await raw.fill(source)
  await compare()
  assert.match(await field('当前 · 人工决定').inputValue(), /确认是同一位访客/)
  await button('取消恢复').click()
  assert.deepEqual(await history(), records)
  assert.deepEqual(await read(), current)
  const title = field('章节名称')
  await title.fill('')
  await compare()
  await button('先保存再恢复到草稿').click()
  await page.getByRole('dialog', { name: '历史版本' }).getByText('请输入章节名称').waitFor()
  await button('取消恢复').click()
  assert.equal(await title.inputValue(), '')
  assert.deepEqual(await history(), records)
  await title.fill('本机访客')
  await page.reload()
  await compare()
  assert.match(await field('当前 · 人工决定').inputValue(), /确认是同一位访客/)
  await button('取消恢复').click()
  assert.equal(await title.inputValue(), '本机访客')
  await compare()
  await page.route('**/chapters/visitor', async route => {
    if (route.request().method() !== 'PATCH') return route.continue()
    assert.ok((await route.fetch()).ok())
    await route.abort()
  })
  await button('先保存再恢复到草稿').click()
  const dialog = page.getByRole('dialog', { name: '历史版本' })
  await dialog.getByText('保存结果未知', { exact: true }).waitFor()
  assert.equal(await title.inputValue(), '本机访客')
  assert.ok(await button('放弃修改并恢复到草稿').isDisabled())
  const afterSave = await history()
  assert.deepEqual(afterSave.slice(1), records)
  assert.equal(afterSave[0].title, '本机访客')
  await dialog.getByRole('button', { name: '核实保存结果并恢复到草稿' }).click({ timeout: 3000 })
  await dialog.waitFor({ state: 'hidden' })
  await page.unroute('**/chapters/visitor')
  assert.equal(await title.inputValue(), '访客')
  await page.reload()
  await compare()
  assert.deepEqual(JSON.parse(await field('当前 · 人工决定').inputValue()), [])
  await button('取消恢复').click()
  assert.deepEqual(await history(), afterSave)
  assert.deepEqual((await read()).manual_decisions, current.manual_decisions)
  await title.fill('重新编辑')
  await button('保存').click()
  await page.getByText('章节已保存').waitFor()
  const [latest, ...older] = await history()
  assert.deepEqual(older, afterSave)
  assert.deepEqual(latest, { ...records[1], id: latest.id, saved_at: latest.saved_at, title: '重新编辑' })
  assert.deepEqual((await read()).manual_decisions, [])
  const controls = await page.request.get(api + '/test/runtime-controls')
  assert.ok(controls.ok())
  assert.deepEqual((await controls.json()).analysis_calls ?? [], [])
  assert.deepEqual(analyses, [])

  await raw.fill('只在本机的改稿')
  await button('版本历史').click()
  const old = button(new RegExp('比较记录 #' + records[1].id + ' ·'))
  await old.waitFor()
  const other = await page.request.post(studio + '/chapters', { data: {
    id: 'another', index: 100, project_id: 'canvas-project', title: '访客', raw_text: '同名的另一章',
  } })
  assert.ok(other.ok(), await other.text())
  const otherRecords = await page.request.get(studio + '/chapters/another/history')
  assert.deepEqual((await otherRecords.json()).data.map(record => record.raw_text), ['同名的另一章'])
  assert.ok((await page.request.delete(endpoint)).ok())
  assert.equal((await page.request.get(endpoint + '/history')).status(), 404)
  await old.click()
  await page.getByText('历史版本读取失败', { exact: true }).waitFor({ timeout: 3000 })
  assert.equal(await original.count(), 0)
  await page.getByRole('dialog', { name: '历史版本' }).getByRole('button', { name: '关闭', exact: true }).last().click()
  assert.equal(await raw.inputValue(), '只在本机的改稿')
} finally { await cleanup() }
