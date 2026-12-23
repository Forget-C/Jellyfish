import assert from 'node:assert/strict'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-csu39-', port: 4939, apiPort: 8939,
  env: { CANVAS_BROWSER_ANALYSIS: JSON.stringify({ classifications: [
    { excerpt: '林渡走来，他坐下。', category: '剧情正文', keep: ['故事身份'],
      mentions: [{ excerpt: '林渡', kind: '姓名', name: '林渡' }],
      references: [{ excerpt: '他', role: '动作主体', targets: [1], certainty: '已确定',
        evidence: ['林渡走来'], reason: '动作延续' }] },
  ] }) },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const button = name => page.getByRole('button', { name, exact: true })
  const endpoint = studio + '/chapters/history-analysis'
  const read = async (path = '') => (await (await page.request.get(endpoint + path)).json()).data
  const created = await page.request.post(studio + '/chapters', { data: {
    id: 'history-analysis', index: 98, project_id: 'canvas-project', title: '夜景', summary: '旧摘要', condensed_text: '夜里坐下。', raw_text: '林渡走来，他坐下。',
  } })
  assert.ok(created.ok(), await created.text())
  const open = async () => {
    await page.goto(origin + '/projects/canvas-project?tab=chapters')
    await button(/夜景 · 编辑章节/).click()
  }
  await open()
  const initial = await read('/history')
  await button('分析原文').click()
  await page.getByText('待核对 0', { exact: true }).waitFor()
  assert.deepEqual(await read('/history'), initial)
  await button('保存').click()
  await page.getByText('章节已保存').waitFor()
  const [record] = await read('/history')
  assert.equal(record.understanding.references[0].reason, '动作延续')
  const canvasQuery = '/canvases?project_id=canvas-project'
  const canvas = await page.request.post(endpoint + canvasQuery + '&request_id=' + crypto.randomUUID(), { data: {} })
  assert.ok(canvas.ok(), await canvas.text())
  const accepted = await read()
  assert.equal(accepted.summary, '旧摘要')
  assert.equal(accepted.condensed_text, '夜里坐下。')
  assert.equal(accepted.understanding.references[0].reason, '动作延续')
  const canvases = await read(canvasQuery)
  assert.equal(canvases.items.length, 1)
  const readCanvas = async () => {
    const response = await page.request.get(studio + '/generation-canvases/' + canvases.items[0].id + '?project_id=canvas-project')
    assert.ok(response.ok(), await response.text())
    return (await response.json()).data
  }
  const original = await readCanvas()
  assert.ok(original.document)
  const calls = async () => (await (await page.request.get(api + '/test/runtime-controls')).json()).analysis_calls.length
  assert.equal(await calls(), 1)
  await open()
  await button('故事理解').click()
  await button('故事身份').click()
  await button('展开指代注解').waitFor()
  assert.deepEqual(await read(), accepted)
  assert.deepEqual(await read('/history'), [record, ...initial])
  assert.deepEqual(await read(canvasQuery), canvases)
  assert.deepEqual(await readCanvas(), original)
  assert.equal(await calls(), 1)
  await page.goto(origin + '/projects/canvas-project?tab=chapters')
  const later = await page.request.patch(endpoint, { data: { expected_basis_version: (await (await page.request.get(endpoint)).json()).data.basis_version,
    source_identities: [{ id: 'visitor', source: 'manual', name: '来客', mentioned_only: false,
      start: 0, end: 2, excerpt: '林渡', references: [{ start: 5, end: 6, excerpt: '他',
        targets: [], excluded: ['visitor'], certainty: '有意留白' }] }],
    source_explanations: [{ id: 'note', text: '不揭示身份', source_version: '' }],
    source_classifications: [],
  } })
  assert.ok(later.ok(), await later.text())
  const before = await read('/history')
  const writes = []
  page.on('request', request => {
    if (request.url().includes('/api/') && !['GET', 'OPTIONS'].includes(request.method())) writes.push(request.url())
  })
  await open()
  await button('版本历史').click()
  await button(new RegExp('比较记录 #' + record.id + ' ·')).click()
  const field = name => page.getByRole('textbox', { name }).inputValue()
  assert.match(await field('当前 · 故事身份'), /有意留白/)
  assert.match(await field('当前 · 补充解释'), /不揭示身份/)
  assert.match(await field('记录 · 原文理解'), /动作延续/)
  await button('整条恢复到草稿').click()
  await page.locator('.chapter-editor-history').waitFor({ state: 'hidden' })
  await page.reload()
  await button('故事理解').click()
  await button('故事身份').click()
  await button('展开指代注解').click({ timeout: 4000 })
  await button('他【林渡】').click({ timeout: 3000 })
  await page.getByText('动作延续', { exact: true }).waitFor()
  await button('返回注解').click()
  await page.getByRole('dialog').filter({ has: button('他【林渡】') }).locator('.ant-modal-close').click()
  assert.equal((await read()).source_identities[0].name, '来客')
  await button('保存').click()
  await page.getByText('章节已保存').waitFor()
  const [latest, ...older] = await read('/history')
  assert.deepEqual(older, before)
  assert.deepEqual(latest, { ...record, saved_at: latest.saved_at, id: latest.id, restored_from: record.id, initiated_by: [], decided_by: null })
  assert.deepEqual((await read()).understanding, record.understanding)
  await open()
  await button('版本历史').click()
  await button(new RegExp('比较记录 #' + before[0].id + ' ·')).click()
  assert.match(await field('记录 · 故事身份'), /有意留白/)
  await button('整条恢复到草稿').click()
  await page.locator('.chapter-editor-history').waitFor({ state: 'hidden' })
  await page.reload()
  await button('版本历史').click()
  await button(new RegExp('比较记录 #' + record.id + ' ·')).click()
  assert.deepEqual(JSON.parse(await field('当前 · 故事身份')), before[0].understanding.identities)
  assert.deepEqual(JSON.parse(await field('当前 · 补充解释')), before[0].source_explanations)
  await button('取消恢复').click()
  await button('保存').click()
  await page.getByText('章节已保存').waitFor()
  const restored = await read()
  assert.deepEqual(restored.understanding, before[0].understanding)
  assert.deepEqual(restored.source_explanations, before[0].source_explanations)
  assert.deepEqual(writes.map(url => new URL(url).pathname), Array(2).fill(new URL(endpoint).pathname))
  const saved = await read('/history')
  assert.ok((await page.request.patch(endpoint, { data: { expected_basis_version: (await (await page.request.get(endpoint)).json()).data.basis_version, restore_record_id: before[0].id } })).ok())
  assert.deepEqual(await read('/history'), saved)
  assert.deepEqual(await readCanvas(), original)
  assert.equal(await calls(), 1)
} finally { await cleanup() }
