import { createHash } from 'node:crypto'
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
  const version = createHash('sha256').update(raw).digest('hex')
  const basis = { source_version: version, policy_version: 2 }
  await send(studio + '/chapters', {
    id: 'formal', project_id: 'canvas-project', index: 98, title: '值班', raw_text: raw,
    source_explanations: [
      { ...basis, id: 'setting', text: '背景是医院夜班。' },
      { ...basis, id: 'identity', excerpt: '医生', start: 6, end: 8, text: '医生就是林渡。' },
      { ...basis, id: 'stale', source_version: '', excerpt: '林渡', text: '旧稿曾用替身。' },
    ],
    source_classifications: [{ id: 'mask', excerpt: passages[0], start: 0, end: 6,
      category: '剧情正文', exclude: ['分镜设计'] }],
    source_identities: [{ id: 'doctor', name: '林渡', start: 0, end: 2, excerpt: '林渡', source: 'manual',
      mentioned_only: false, aliases: [{ start: 6, end: 8, excerpt: '医生' }] }],
  })
  const initial = await records()
  await page.goto(origin + '/projects/canvas-project?tab=chapters')
  const button = name => page.getByRole('button', { name, exact: true })
  await button(/值班 · 编辑章节/).click()
  await button('分析设置').click({ timeout: 6000 })
  const advice = page.getByRole('textbox', { name: '本次生成建议', exact: true })
  await page.getByText(/待复核，未采用.*林渡.*旧稿曾用替身/).waitFor({ timeout: 3000 })
  await advice.fill('拆成两个人，把第一句用于分镜设计。')
  await button('分析设置').click()
  await page.setViewportSize({ width: 390, height: 844 })
  await button('分析原文').press('Enter')
  const review = page.getByRole('dialog', { name: '核对建议与人工决定' })
  await review.getByText(/林渡.*医生/).first().waitFor({ timeout: 3000 })
  await review.getByText(/林渡戴面具。.*排除.*分镜设计/).waitFor()
  await button('返回编辑').press('Enter')
  await page.setViewportSize({ width: 1440, height: 900 })
  assert.equal((await (await page.request.get(api + '/test/runtime-controls')).json()).analysis_calls?.length ?? 0, 0)
  await button('分析设置').click()
  await advice.fill('核对医生的面具')
  await button('分析设置').click()
  const accepted = page.waitForResponse(r => r.url().endsWith('/formal/analysis/tasks'))
  await button('分析原文').click()
  await button('保留人工决定并分析').click()
  const task = (await (await accepted).json()).data.task_id
  await page.getByText('待核对 0', { exact: true }).waitFor()
  assert.equal((await send(api + '/api/v1/film/tasks/' + task + '/status')).status, 'succeeded')
  const controls = await (await page.request.get(api + '/test/runtime-controls')).json()
  assert.equal(controls.analysis_calls.length, 1)
  const actual = JSON.parse(controls.analysis_calls[0])
  assert.equal(actual.raw_text, raw)
  assert.deepEqual(actual.explanations.map(row => row.text), ['背景是医院夜班。', '医生就是林渡。'])
  assert.ok(!controls.analysis_calls[0].includes('旧稿曾用替身'))
  assert.deepEqual(actual.classifications[0].exclude, ['分镜设计'])
  assert.equal(actual.identities[0].name, '林渡')
  assert.ok(actual.identities[0].aliases.includes('医生'))
  assert.deepEqual((await send(path)).source_classifications[0].exclude, ['分镜设计'])
  assert.equal(JSON.parse(controls.analysis_calls[0]).suggestion, '核对医生的面具')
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
  await page.goto(origin + '/projects/canvas-project?tab=chapters')
  await button(/新建章节/).click()
  await page.getByRole('radio', { name: '已有章节内容' }).check()
  await page.getByRole('textbox', { name: '章节名称', exact: true }).fill('新的值班')
  await page.getByText('请先填写章节原文', { exact: true }).first().waitFor({ timeout: 5000 })
  assert.ok(await button('分析原文').isDisabled())
  const draft = page.getByRole('textbox', { name: '章节原文', exact: true })
  await draft.fill(raw)
  await button('分析设置').click()
  const suggestion = page.getByRole('textbox', { name: '本次生成建议', exact: true })
  await suggestion.fill('只查面具')
  await button('分析设置').click()
  let lost
  await page.route('**/drafts/analysis/tasks', async route => {
    lost = (await (await route.fetch()).json()).data.task_id
    await route.abort()
  }, { times: 1 })
  const failedRequest = page.waitForEvent('requestfailed', r => r.url().endsWith('/drafts/analysis/tasks'))
  await button('分析原文').click()
  await failedRequest
  const stop = Date.now() + 10000
  while ((await send(api + '/api/v1/film/tasks/' + lost + '/status')).status !== 'succeeded') {
    assert.ok(Date.now() < stop)
    await new Promise(resolve => setTimeout(resolve, 80))
  }
  const retry = page.locator('button').filter({ hasText: '分析原文' })
  const draftTask = page.waitForResponse(r => r.url().endsWith('/drafts/analysis/tasks'))
  await retry.click({timeout:4000})
  const response = await draftTask
  const payload = response.request().postDataJSON()
  assert.equal(payload.suggestion, '只查面具')
  const replay = data => page.request.post(response.url(), { data })
  const first = (await response.json()).data.task_id
  assert.equal(first, lost)
  assert.equal((await (await replay(payload)).json()).data.task_id, first)
  assert.equal((await replay({ ...payload, suggestion: '另一条建议' })).status(), 409)
  await button('重新分析').waitFor({ timeout: 12000 })
  await button('分析设置').click()
  assert.equal(await suggestion.inputValue(), '只查面具')
  await suggestion.fill('')
  await button('分析设置').click()
  await button('重新分析').click()
  const rerun = page.waitForResponse(r => r.url().endsWith('/drafts/analysis/tasks'))
  await button('全章重新分析').click()
  const renewed = await rerun
  assert.ok(renewed.ok(), await renewed.text())
  await button('重新分析').waitFor({ timeout: 12000 })
  const calls = async () => (await (await page.request.get(api + '/test/runtime-controls')).json()).analysis_calls.map(JSON.parse)
  assert.equal((await calls())[1].suggestion, '只查面具')
  assert.equal((await calls())[2].suggestion, undefined)
  const scoped = { ...payload, request_id: crypto.randomUUID(), raw_text: raw + '不授权', scope: 'selection',
    spans: [{ start: 0, end: raw.length }] }
  assert.equal((await replay({ ...scoped, spans: [] })).status(), 422)
  const local = (await (await replay(scoped)).json()).data
  const deadline = Date.now() + 10000
  while ((await send(api + '/api/v1/film/tasks/' + local.task_id + '/status')).status !== 'succeeded') {
    assert.ok(Date.now() < deadline)
    await new Promise(resolve => setTimeout(resolve, 80))
  }
  assert.equal((await calls()).length, 4)
  assert.equal((await calls())[3].raw_text, raw)
  await send(api + '/api/v1/llm/models/canvas-runtime-text', { capability_profile: { tool_results: false } }, 'PATCH')
  await page.goto(origin + '/projects/canvas-project?tab=chapters')
  await button(/新建章节/).click()
  await page.getByRole('textbox', { name: '章节名称', exact: true }).fill('仅手写')
  await draft.fill('雨停了。')
  await page.getByText('默认文本模型需支持文本输入输出、工具调用和工具结果回传', { exact: true }).first().waitFor()
  assert.ok(await button('分析原文').isDisabled())
  const created = page.waitForResponse(r => r.url().endsWith('/chapters') && r.request().method() === 'POST')
  await button('创建并继续').click()
  assert.equal((await (await created).json()).data.raw_text, '雨停了。')
  assert.equal((await calls()).length, 4)
} finally {
  await cleanup()
}
