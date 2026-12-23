import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const passages = ['林渡戴面具。', '医生戴面具。']
const raw = passages.join('')
const edited = '林渡摘面具。医生戴面具。'
const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'chapter-formal-', port: 16137, apiPort: 17137,
  env: { CANVAS_BROWSER_ANALYSIS: JSON.stringify({ classifications: passages.map(excerpt => ({
    excerpt, category: '剧情正文', features: [
      { anchor: '提及', quote: excerpt.slice(0, 2), kind: '外观', detail: '戴面具', purpose: '辨认',
        layer: '现实', story_time: '当日', duration: '阶段性' }],
  })) }) },
})
try {
  const page = await device()
  const { send } = storyboardRequests(page)
  const path = studio + '/chapters/formal'
  const records = () => send(path + '/history')
  const features = chapter => chapter.understanding.summaries.doctor.features
  await send(studio + '/chapters', {
    id: 'formal', project_id: 'canvas-project', index: 98, title: '值班', raw_text: raw,
    source_identities: [{ id: 'doctor', name: '林渡', start: 0, end: 2, excerpt: '林渡', source: 'manual',
      mentioned_only: false, aliases: [{ start: 6, end: 8, excerpt: '医生' }] }],
  })
  const initial = await records()
  await page.goto(origin + '/projects/canvas-project?tab=chapters')
  const button = name => page.getByRole('button', { name, exact: true })
  await button(/值班 · 编辑章节/).click()
  const accepted = page.waitForResponse(r => r.url().endsWith('/formal/analysis/tasks'))
  await button('分析原文').click()
  const task = (await (await accepted).json()).data.task_id
  await page.getByText('待核对 0', { exact: true }).waitFor()
  assert.equal((await send(api + '/api/v1/film/tasks/' + task + '/status')).status, 'succeeded')
  const controls = await (await page.request.get(api + '/test/runtime-controls')).json()
  assert.equal(controls.analysis_calls.length, 1)
  assert.equal(JSON.parse(controls.analysis_calls[0]).raw_text, raw)
  assert.deepEqual(features(await send(path)), { 戴面具: [0, 1] })
  assert.deepEqual(await records(), initial)
  const saved = page.waitForResponse(r => r.request().method() === 'PATCH' && r.url().endsWith('/chapters/formal'))
  await button('保存').click()
  assert.ok((await saved).ok())
  const formal = await records()
  assert.deepEqual(features(formal[0]), { 戴面具: [0, 1] })
  const query = '?project_id=canvas-project'
  const canvas = await send(path + '/canvases' + query + '&request_id=' + crypto.randomUUID(), undefined, 'POST')
  const current = await send(path)
  await page.getByRole('textbox', { name: '章节原文', exact: true }).fill(edited)
  await page.getByText(/已暂存到本浏览器/).waitFor()
  assert.deepEqual(await records(), formal)
  const failed = await page.request.patch(path, { data: {
    expected_basis_version: current.basis_version, raw_text: edited,
    source_classifications: [{ ...current.source_classifications[0], id: 'invalid', excerpt: '错误摘录' }],
  } })
  assert.equal(failed.status(), 422)
  assert.match(await failed.text(), /分类范围与原文摘录不匹配/)
  assert.deepEqual(await send(path), current)
  assert.deepEqual(await records(), formal)
  await send(path, { raw_text: edited }, 'PATCH')
  const after = await records()
  assert.deepEqual(features(after[0]), { 戴面具: [1] })
  assert.deepEqual(after.slice(1), formal)
  await send(path, { restore_record_id: formal[0].id }, 'PATCH')
  assert.deepEqual(features((await records())[0]), { 戴面具: [0, 1] })
  assert.deepEqual((await send(studio + '/generation-canvases/' + canvas.id + query)).document, canvas.document)
} finally {
  await cleanup()
}
