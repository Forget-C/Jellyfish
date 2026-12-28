import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
import { analyzeChapter, enterUnderstanding } from './chapter-entry.mjs'
import { openCanvasCard } from './generationCanvasWorkbench.browser-helpers.mjs'

const raw = '清晨，工厂空无一人，远处一声汽笛。'
const { api, studio, origin, device, cleanup, output } = await chapterDeliveryRuntime({
  prefix: 's09b05-', port: 37505, apiPort: 38505,
  env: { CHAPTER_IDENTITY_TEST: '1', PORTRAIT_BROWSER_FIXTURE: '1', CANVAS_BROWSER_TRIAL_TEXT: '1',
    CANVAS_BROWSER_ANALYSIS: JSON.stringify({ identities: [], empty: [{ unit: 1, excerpt: raw, reason: '没有具体人物' }] }) },
})
try {
  console.log(output)
  const page = await device()
  page.setDefaultNavigationTimeout(90000)
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const { send: read } = storyboardRequests(await device(), controls)
  const url = origin + '/projects/canvas-project?tab=chapters'
  const click = (view, name) => view.getByRole('button', { name, exact: true }).click()
  const { id } = await enterUnderstanding({ page, url, index: 2, title: '清晨', raw })
  const path = studio + '/chapters/' + id
  await click(page, '剧本')
  await click(page, '生成剧本')
  await analyzeChapter(page, { id, api, send }, '授权补查全文身份')
  const saved = page.waitForResponse(r => r.url().endsWith('/chapters/' + id) && r.request().method() === 'PATCH')
  await click(page, '保存')
  assert.ok((await saved).ok())
  await send(path, { structured_script: { scenes: [
    { id: 'mill', location: '工厂', items: [{ id: 'dawn', kind: 'action', text: raw }] },
  ] } }, 'PATCH')
  const list = url + '&canvases=' + id
  const query = '?project_id=canvas-project'
  const canvas = key => studio + '/generation-canvases/' + key
  const tasks = api + '/api/v1/film/tasks'
  const trial = await send(path + '/canvases' + query + '&request_id=' + crypto.randomUUID(), {})
  const source = canvas(trial.id)
  const initial = await read(source + query)
  const note = { id: 'note', type: 'model.text', model_id: process.env.CANVAS_BROWSER_DATABASE_URL ? 'canvas-project-text' : 'canvas-runtime-text',
    prompt: { segments: [{ id: 'prompt', kind: 'text', text: '车门试拍记录' }] } }
  const shot = { id: 'door', name: '补镜', type: 'direction.shot', visible_result: { text: '车门打开' } }
  await send(source + query, { request_id: crypto.randomUUID(), expected_revision: initial.revision,
    document: { ...initial.document, cards: [...initial.document.cards, shot, note] } }, 'PUT')
  const before = await read(controls)
  const baseline = await read(tasks)
  const precheck = await send(source + '/precheck' + query, { card_id: note.id })
  await send(controls, { release: 2 })
  const run = await send(source + '/runs' + query, { request_id: crypto.randomUUID(), preview_token: precheck.preview_token })
  const history = () => read(source + '/runtime' + query)
  let recorded
  for (let i = 0; i < 120; i++) {
    recorded = await history()
    if (recorded.runs[0]?.lifecycle === 'finished') break
    await page.waitForTimeout(250)
  }
  assert.ok(recorded.runs[0]?.nodes[0].result_set_id)
  const prepared = await read(controls)
  const jobs = await read(tasks)
  assert.equal(jobs.items?.length ?? jobs.length, (baseline.items?.length ?? baseline.length) + 1)
  assert.equal(prepared.calls.length, before.calls.length + 1)
  const original = await read(source + query)
  const name = original.document.name
  console.log(id, trial.id, original.revision, run.run_id, baseline.items?.length ?? baseline.length, jobs.items?.length ?? jobs.length, prepared.analysis_calls.length, prepared.calls.length)
  await page.goto(list)
  await page.getByRole('link', { name, exact: true }).click()
  await openCanvasCard(page, shot.id)
  const borrowed = await page.getByRole('textbox', { name: '可见结果内容', exact: true }).innerText()
  assert.equal(borrowed, shot.visible_result.text)
  await click(page, '关闭详情')
  const independent = await send(studio + '/generation-canvases', { name })
  const free = canvas(independent.id)
  const targets = []
  for (const picture of [borrowed, '厂房全景']) {
    await click(page, '更多操作')
    await click(page, '继续拍摄创作')
    const popup = page.waitForEvent('popup')
    await page.getByRole('link', { name: '另建正式拍摄方案' }).click()
    const plan = await popup
    plan.setDefaultTimeout(10000)
    await plan.getByLabel('方案名称', { exact: true }).fill(name)
    const save = () => plan.waitForResponse(r => r.url().includes('/shooting-plans/') && r.request().method() === 'PUT')
    const created = save()
    await click(plan, '保存方案')
    const detail = (await (await created).json()).data
    assert.equal(detail.name, name)
    await click(plan, '编辑摄影方向')
    await plan.getByLabel('摄影场次').selectOption('mill')
    await plan.getByLabel('本场摄影方向').fill('固定全景')
    const direction = save()
    await click(plan, '采用摄影方向')
    assert.ok((await direction).ok())
    await click(plan, '手写一镜')
    await plan.getByLabel('镜头剧本位置').selectOption('dawn')
    const fields = { 创作意图: '以远声衬出寂静', 画面: picture, 声音: '远处一声汽笛', 拍法: '固定机位留白', 预计秒数: '4.5' }
    for (const [label, value] of Object.entries(fields)) await plan.getByLabel(label, { exact: true }).fill(value)
    const written = save()
    await click(plan, '保存镜头')
    const result = (await (await written).json()).data
    await plan.getByLabel('拟交付第 1 场', { exact: true }).check()
    const delivered = plan.waitForResponse(r => r.url().includes('/first-delivery?'))
    await click(plan, '交付并打开新画布')
    const response = await delivered
    assert.ok(response.ok(), await response.text())
    const receipt = (await response.json()).data
    await plan.waitForURL('**/canvases/' + receipt.canvas_id)
    const target = await read(canvas(receipt.canvas_id) + query)
    assert.equal(target.document.fixed_source.shooting_plan_id, detail.id)
    assert.equal(target.document.name, name)
    assert.deepEqual(await read(path + '/shooting-plans/' + detail.id), { ...result, first_delivery: receipt })
    assert.deepEqual((await read(canvas(target.id) + '/runtime' + query)).runs, [])
    assert.ok(!target.document.cards.some(card => [shot.id, note.id].includes(card.id)))
    console.log(detail.id, result.revision, target.id, target.revision, receipt.card_id)
    targets.push(target)
    await openCanvasCard(plan, receipt.card_id)
    await click(plan, '继续完善拍摄方案')
    await plan.getByLabel('拟交付第 1 场', { exact: true }).check()
    await plan.getByText('可复用原镜头', { exact: true }).waitFor()
    await click(plan, '取消拟交付')
    await click(plan, '返回画布列表')
    await plan.close()
  }
  assert.equal(new Set([trial.id, ...targets.map(t => t.id)]).size, 3)
  const work = await device()
  await work.goto(origin + '/canvases/' + independent.id)
  await click(work, '更多操作')
  assert.equal(await work.getByRole('button', { name: '继续拍摄创作' }).count(), 0)
  assert.ok(!independent.project_id && !independent.document.fixed_source)
  console.log('自由画布', independent.id)
  await work.goto(list + '&prepare=' + crypto.randomUUID())
  const missing = work.getByRole('dialog', { name: '拍摄准备' })
  await click(missing, '返回画布列表')
  assert.equal((await read(path)).canvas_count, 3)
  await work.goto(list)
  const existing = work.getByRole('region', { name: '已有画布' })
  const row = key => existing.getByRole('listitem').filter({ has: work.locator('a[href$="/canvases/' + key + '"]') })
  await row(trial.id).waitFor()
  assert.equal(await existing.getByRole('link', { name, exact: true }).count(), 3)
  assert.equal(await row(trial.id).getByRole('button', { name: '拍摄设计' }).count(), 0)
  for (const [index, target] of targets.entries()) {
    const other = canvas(targets[1 - index].id) + query
    const unchanged = await read(other)
    const planId = target.document.fixed_source.shooting_plan_id
    const document = structuredClone(target.document)
    document.fixed_source.shooting_plan_id = unchanged.document.fixed_source.shooting_plan_id
    const rejected = await work.request.put(canvas(target.id) + query, { data: {
      request_id: crypto.randomUUID(), expected_revision: target.revision, document,
    } })
    assert.equal(rejected.status(), 422)
    assert.equal((await rejected.json()).data.code, 'FIXED_SOURCE_IMMUTABLE')
    assert.deepEqual(await read(canvas(target.id) + query), target)
    const opened = work.waitForResponse(r => r.url().includes('/shooting-plans/' + planId) && r.request().method() === 'GET')
    await click(row(target.id), '拍摄设计')
    assert.ok((await opened).ok())
    await click(work, '编辑摄影方向')
    await work.getByLabel('摄影场次').selectOption('mill')
    const text = index ? '缓慢推进' : '俯拍'
    await work.getByLabel('本场摄影方向').fill(text)
    const save = work.waitForResponse(r => r.url().includes('/shooting-plans/' + planId) && r.request().method() === 'PUT')
    await click(work, '采用摄影方向')
    assert.ok((await save).ok())
    await click(work, '查看设计差异')
    await work.getByRole('checkbox', { name: /摄影与拍法/ }).check()
    const update = work.waitForResponse(r => r.url().includes('/apply-design') && r.request().method() === 'POST')
    await click(work, '更新画布')
    const receipt = (await (await update).json()).data
    console.log('更新', receipt)
    assert.equal(receipt.canvas_id, target.id)
    const updated = await read(canvas(target.id) + query)
    assert.equal(updated.revision, target.revision + 1)
    assert.ok(updated.document.cards.some(c => c.design_requirements?.cinematography?.includes(text)))
    assert.deepEqual(await read(other), unchanged)
    await click(work, '返回画布列表')
  }
  assert.deepEqual(await read(source + query), original)
  assert.deepEqual((await read(free)).document, independent.document)
  assert.deepEqual(await history(), recorded)
  assert.deepEqual(await read(tasks), jobs)
  const after = await read(controls)
  for (const key of ['calls', 'analysis_calls', 'media_calls', 'check_calls']) assert.deepEqual(after[key], prepared[key])
  console.log('同名目标隔离通过')
} finally { await cleanup() }
