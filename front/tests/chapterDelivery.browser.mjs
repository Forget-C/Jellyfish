import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import { createServer } from 'vite'
import { browserOutput, browserCleanup, captureBackend } from './browser-runtime.mjs'
const { chromium } = createRequire(import.meta.url)('playwright')
const root = fileURLToPath(new URL('..', import.meta.url))
const output = await browserOutput('jellyfish-chapter-canvas-')
const context = process.env.CANVAS_TEST_CONTEXT !== '0'
const api = 'http://127.0.0.1:8595'
const backend = spawn(process.env.CANVAS_TEST_PYTHON || 'python3', ['-m', 'tests.generation_canvas_runtime_browser_server'], {
  cwd: join(root, '../backend'), env: { ...process.env, CANVAS_BROWSER_SCENE_OBJECTS: '1', CANVAS_BROWSER_STORYBOARD_REEXTRACT: context ? '1' : '0', CANVAS_TEST_CONTEXT: context ? '1' : '0', CANVAS_BROWSER_STORYBOARD_RECOVERY: '1',
    CANVAS_BROWSER_MEDIA_STORAGE: join(output, 'media'), PYTHONPATH: join(root, '../backend'), CANVAS_BROWSER_DATABASE: join(output, 'browser.sqlite'), CANVAS_BROWSER_PORT: '8595' }, stdio: ['ignore', 'pipe', 'pipe'],
})
captureBackend(backend, output)
let server, browser, page
const cleanup = browserCleanup(() => ({ browser, server, backend }))
try {
  let ready = false
  for (let i = 0; i < 80; i++) {
    if (backend.exitCode !== null) throw new Error('isolated backend exited: ' + output)
    try { if ((await fetch(`${api}/health`)).ok) { ready = true; break } } catch {}
    await delay(250)
  }
  assert.ok(ready)
  server = await createServer({ root, cacheDir: join(output, 'vite-cache'), server: { host: '127.0.0.1', port: 4595, strictPort: true, open: false, proxy: { '/api': api } } })
  await server.listen()
  browser = await chromium.launch({ headless: true, channel: process.env.PLAYWRIGHT_CHANNEL || 'chrome' })
  page = await browser.newPage({ viewport: { width: 1366, height: 768 } })
  page.setDefaultTimeout(12000)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.addInitScript(() => { window.__ENV = { BACKEND_URL: window.location.origin } })
  const chapters = api + '/api/v1/studio/chapters'
  const request = async (url, method = 'GET', body) => {
    const response = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) })
    assert.ok(response.ok, await response.clone().text())
    return (await response.json()).data
  }
  const raw = '序。窗外大雨。'
  await request(chapters, 'POST', { id: 'chapter-a', project_id: 'canvas-project', title: '清晨', index: 1, raw_text: raw })
  await request(api + '/test/runtime-controls', 'POST', { storyboard_review_release: 0 })
  await page.goto('http://127.0.0.1:4595/projects/canvas-project?tab=chapters')
  const button = name => page.getByRole('button', { name, exact: true })
  await button('画布').click()
  await button('新建画布').click()
  await page.getByRole('menuitem', { name: '生成分镜' }).click()
  await page.getByLabel('画布名称').fill('清晨分镜')
  await page.getByLabel('键盘／触屏选择').locator('xpath=ancestor::label').click()
  const input = page.getByLabel('键盘或触屏选择原文')
  await input.press('End')
  for (let i = 0; i < 5; i++) await input.press('Shift+ArrowLeft')
  await button('添加场次').click()
  await page.getByLabel('场次名称').fill('雨夜')
  await button('确认本次划分').click()
  await button('确认离开').click()
  const drawer = page.getByRole('dialog')
  await drawer.getByText('窗外大雨。', { exact: true }).waitFor()
  if (context) {
    await button('核对生成依据').click()
    await page.getByLabel('拍摄解释', { exact: true }).fill('雨景使用低机位')
    await page.getByLabel('视频模型', { exact: true }).click()
    await page.getByText('viduq2', { exact: true }).first().click()
    await button('保存生成依据').click()
    await drawer.getByText('雨景使用低机位').waitFor()
    await page.reload()
    await drawer.getByText('清晨分镜', { exact: true }).first().waitFor()
    await drawer.getByText('viduq2').waitFor()
    await button('核对生成依据').click()

    await button('提取对象').click()
    await page.getByText('小雨', { exact: true }).waitFor()
    await page.reload()
    await button('仅生成分镜设计').click()
    await page.getByLabel('小雨的项目参考').click()
    await page.locator('.ant-select-item-option').filter({ hasText: '已有角色' }).click()
    await button('采用本次对象').click()
    await button('保存生成依据').click()
    await drawer.getByText('小雨 · 窗外').waitFor()
    await button('核对生成依据').click()
    await button('更新对象').click()
    await page.getByText('待采用对象').waitFor()
    await button('沿用已保存参考').click()
    await button('保存生成依据').click()
    await drawer.getByText('雨景使用低机位').waitFor()
  }
  await button('开始生成').click()
  await drawer.getByText('生成中', { exact: true }).waitFor()
  const address = chapters + '/chapter-a/storyboard-drafts/' + new URL(page.url()).searchParams.get('draft')
  const query = '?project_id=canvas-project'
  const draft = await request(address + query)
  assert.ok(draft.canvas_id && draft.runs[0].task_id)
  const replay = await request(address + '/generate' + query, 'POST', { revision: draft.revision })
  assert.equal(replay.canvas_id, draft.canvas_id)
  assert.equal(replay.runs[0].task_id, draft.runs[0].task_id)
  const list = chapters + '/chapter-a/canvases' + query
  assert.equal((await request(list)).pagination.total, 0)
  const canvas = api + '/api/v1/studio/generation-canvases/' + draft.canvas_id + query
  assert.equal((await fetch(canvas)).status, 404)
  await page.reload()
  await drawer.getByText('生成中', { exact: true }).waitFor()
  await request(api + '/test/runtime-controls', 'POST', { storyboard_review_conflict_on: 1, storyboard_review_release: 10 })
  await drawer.getByText('前门的镜头使用固定机位吗？').waitFor()
  await button('返回').click()
  await page.reload()
  await drawer.getByRole('button', { name: /清晨分镜.*待答复/ }).click()
  await drawer.getByText('前门的镜头使用固定机位吗？').waitFor()
  await button('拒绝建议').click()
  await drawer.getByText('待核对', { exact: true }).waitFor()
  await page.reload()
  await drawer.getByText('静止与入场要求冲突').waitFor()
  assert.equal((await request(address + query)).runs[0].task_id, draft.runs[0].task_id)
  const delivery = address + '/deliver' + query
  const body = { revision: draft.revision, task_ids: [draft.runs[0].task_id], accept_issues: true }
  const rejected = await fetch(delivery, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...body, revision: draft.revision + 1 }) })
  assert.equal(rejected.status, 409)
  assert.equal((await request(list)).pagination.total, 0)
  await page.route('**/storyboard-drafts/*/deliver?*', route => route.abort(), { times: 1 })
  await drawer.getByRole('checkbox').check()
  await button('确认并生成画布').click()
  await button('重试保存').waitFor()
  assert.equal((await request(address + query)).runs[0].task_id, draft.runs[0].task_id)
  await button('重试保存').click()
  await page.waitForURL('**/canvases/' + draft.canvas_id)
  await page.getByText('章节原文', { exact: true }).first().waitFor()
  const receipt = await request(delivery, 'POST', body)
  assert.equal(receipt.canvas_id, draft.canvas_id)
  assert.equal(receipt.revision, 1)
  const { document } = await request(canvas)
  assert.equal(document.cards.filter(c => c.type === 'content.basis' && c.text === raw).length, 1)
  const [scene] = document.storyboard.scenes
  assert.equal(scene.title, '雨夜')
  assert.equal(document.cards.find(c => c.id === scene.card_id).text, '窗外大雨。')
  if (context) {
    const note = document.cards.find(c => c.text === '雨景使用低机位')
    assert.equal(document.display_titles['card:' + note.id], '拍摄解释 · 雨夜')
    assert.equal(document.storyboard.origins[note.id].sources[0].start, 2)
    assert.equal(draft.runs[0].context.note, '雨景使用低机位')
    assert.equal(draft.runs[0].context.model_id, null)
    const [object] = draft.runs[0].context.objects
    assert.equal(object.image_file_id, 'object-browser-image')
    assert.deepEqual(document.storyboard.shots[0].object_ids, [object.id])
    const reference = document.cards.find(c => c.id === document.storyboard.objects[0].reference_card_id)
    assert.equal(reference.image_binding.file_id, 'object-browser-image')
  }
  const [shot] = document.storyboard.shots
  assert.equal(document.storyboard.origins[shot.card_id].sources[0].start, 2)
  assert.equal(document.storyboard.origins[shot.card_id].sources[0].end, 7)
  const pageData = await request(list)
  assert.equal(pageData.pagination.total, 1)
  assert.equal(pageData.items[0].scene_summary, '雨夜')
  assert.deepEqual(await request(chapters + '/chapter-a/storyboard-drafts' + query), [])
  const nextId = crypto.randomUUID()
  const next = chapters + '/chapter-a/storyboard-drafts/' + nextId
  const scenes = [
    { id: 'z', title: '开场', span: { start: 0, end: 2 } },
    { id: 'm', title: '转场', span: { start: 2, end: 4 } },
    { id: 'a', title: '雨景', span: { start: 4, end: 7 } },
  ]
  const division = { name: '第二套', revision: 0, source_version: draft.source_version, scenes, stage: 'configure' }
  await request(next + query, 'PUT', division)
  await page.goto('http://127.0.0.1:4595/projects/canvas-project?tab=chapters&canvases=chapter-a&draft=' + nextId)
  const check = name => drawer.getByRole('checkbox', { name, exact: true })
  await button('开始生成（3 场）').waitFor()
  await check('全选').click()
  await button('开始生成（0 场）').waitFor()
  assert.ok(await button('开始生成（0 场）').isDisabled())
  await check('全选').click()
  await button('开始生成（3 场）').waitFor()
  await check('转场').click()
  await button('开始生成（2 场）').waitFor()
  await page.reload()
  await button('开始生成（2 场）').waitFor()
  assert.equal(await check('转场').isChecked(), false)
  assert.ok(await check('开场').isChecked())
  assert.ok(await check('雨景').isChecked())
  const { revision } = await request(next + query)
  await request(api + '/test/runtime-controls', 'POST', { storyboard_review_release: 1 })
  let concurrent
  await page.route('**/storyboard-drafts/*/generate?*', async route => {
    concurrent = request(next + '/generate' + query, 'POST', { revision })
    await route.continue()
  }, { times: 1 })
  const started = page.waitForResponse(response => response.url().includes('/generate?'))
  await button('开始生成（2 场）').click()
  const response = await started
  assert.ok(response.ok(), await response.text())
  const { data: batch } = await response.json()
  assert.equal(batch.runs.length, 2)
  assert.deepEqual(batch.runs[0].context.objects, [])
  assert.equal(batch.runs[0].context.note, '')
  assert.notEqual(batch.runs[0].task_id, batch.runs[1].task_id)
  assert.notEqual(batch.canvas_id, draft.canvas_id)
  const repeated = await Promise.all([concurrent, request(next + '/generate' + query, 'POST', { revision })])
  for (const attempt of repeated) {
    assert.equal(attempt.canvas_id, batch.canvas_id)
    assert.deepEqual(attempt.runs.map(run => run.task_id), batch.runs.map(run => run.task_id))
  }
  await button('返回').click()
  await page.reload()
  await drawer.getByRole('button', { name: /第二套.*0\/2/ }).click()
  assert.equal(await button('确认并生成画布').count(), 0)
  await request(api + '/test/runtime-controls', 'POST', { storyboard_review_release: 10 })
  await button('确认并生成画布').waitFor()
  const result = await request(next + query)
  assert.deepEqual(result.runs.map(run => run.shots), [['序。'], ['大雨。']])
  const taskIds = result.runs.map(run => run.task_id)
  const submit = task_ids => request(next + '/deliver' + query, 'POST', { revision, task_ids })
  await assert.rejects(submit(taskIds.slice(0, 1)), /409/)
  assert.equal((await request(list)).pagination.total, 1)
  const [first, second] = await Promise.all([submit(taskIds), submit(taskIds)])
  assert.deepEqual(first, second)
  assert.equal(first.revision, 1)
  assert.equal(first.canvas_id, batch.canvas_id)
  const formal = await request(list)
  assert.equal(formal.pagination.total, 2)
  assert.equal(formal.items.find(item => item.id === batch.canvas_id).scene_summary, '已生成 2/3 场')
  await page.reload()
  await page.waitForURL('**/canvases/' + batch.canvas_id)
  await page.getByText('章节原文', { exact: true }).first().waitFor()
  const { document: combined } = await request(api + '/api/v1/studio/generation-canvases/' + batch.canvas_id + query)
  const index = combined.storyboard
  assert.equal(combined.cards.filter(card => card.type === 'content.basis' && card.text === raw).length, 1)
  assert.equal(new Set(combined.cards.map(card => card.id)).size, combined.cards.length)
  assert.deepEqual(index.scenes.map(scene => scene.title), ['开场', '转场', '雨景'])
  assert.deepEqual(index.scenes.map(scene => scene.task_id), [taskIds[0], null, taskIds[1]])
  assert.deepEqual(index.scenes.map(scene => scene.shot_ids), [[index.shots[0].shot_id], [], [index.shots[1].shot_id]])
  assert.match(combined.display_titles['card:' + index.scenes[1].card_id], /未生成/)
  assert.equal(new Set(index.shots.map(shot => shot.shot_id)).size, 2)
  const sources = index.shots.map(shot => index.origins[shot.card_id].sources[0])
  assert.deepEqual(sources.map(source => [source.start, source.end]), [[0, 2], [4, 7]])
  for (const source of sources) assert.equal(source.card_id, combined.fixed_source.card_id)
  const thirdId = crypto.randomUUID()
  const third = chapters + '/chapter-a/storyboard-drafts/' + thirdId
  const manual = await request(third + query, 'PUT', { ...division, name: '逐场方案' })
  await page.goto('http://127.0.0.1:4595/projects/canvas-project?tab=chapters&canvases=chapter-a&draft=' + thirdId)
  await button('开始生成（3 场）').waitFor()
  await drawer.locator('section').filter({ hasText: '开场' }).getByRole('button', { name: '生成本场' }).click()
  await drawer.getByText('待核对', { exact: true }).waitFor()
  assert.equal(await drawer.getByText('待生成', { exact: true }).count(), 2)
  const one = await request(third + query)
  assert.deepEqual(one.runs.map(run => run.scene_id), ['z'])
  assert.ok(one.canvas_id)
  const replayOne = await request(third + '/generate' + query, 'POST', { revision: manual.revision, scene_id: 'z' })
  assert.equal(replayOne.runs[0].task_id, one.runs[0].task_id)
  assert.equal(replayOne.runs.length, 1)
  await button('返回').click()
  await page.reload()
  await drawer.getByRole('button', { name: /逐场方案.*1\/3/ }).click()
  assert.equal(await button('确认并生成画布').count(), 0)
  assert.equal((await request(list)).pagination.total, 2)
  const controls = api + '/test/runtime-controls'
  const { storyboard_review_calls: reviewed } = await (await fetch(controls)).json()
  await request(controls, 'POST', { storyboard_review_fail_on: reviewed + 1, storyboard_review_conflict_on: reviewed + 2 })
  await button('开始生成（2 场）').click()
  await drawer.getByText('前门的镜头使用固定机位吗？').waitFor()
  await page.reload()
  const suspended = await request(third + query)
  assert.equal(suspended.canvas_id, one.canvas_id)
  assert.equal(suspended.runs.length, 3)
  assert.equal(suspended.runs[0].task_id, one.runs[0].task_id)
  const failed = suspended.runs.find(run => run.status === 'failed')
  const asking = suspended.runs.find(run => run.question)
  assert.ok(failed?.error)
  const sectionFor = run => drawer.locator('section').filter({ hasText: scenes.find(item => item.id === run.scene_id).title })
  await sectionFor(asking).getByRole('button', { name: '拒绝建议' }).click()
  await drawer.getByText('静止与入场要求冲突').waitFor()
  await button('返回').click()
  await page.reload()
  await drawer.getByRole('button', { name: /逐场方案.*生成失败.*2\/3/ }).click()
  await sectionFor(failed).getByText(failed.error, { exact: true }).waitFor()
  await sectionFor(failed).getByRole('button', { name: '重试本场' }).click()
  await button('确认并生成画布').waitFor()
  const retried = await request(third + query)
  assert.equal(retried.canvas_id, one.canvas_id)
  for (const run of retried.runs) {
    const old = suspended.runs.find(item => item.scene_id === run.scene_id)
    assert.equal(old.task_id !== run.task_id, run.scene_id === failed.scene_id)
  }
  const replayRetry = await request(third + '/generate' + query, 'POST', {
    revision: manual.revision, scene_id: failed.scene_id, retry_task_id: failed.task_id,
  })
  assert.deepEqual(replayRetry.runs.map(run => run.task_id), retried.runs.map(run => run.task_id))
  await drawer.getByRole('checkbox', { name: /已核对以上问题/ }).check()
  await button('确认并生成画布').click()
  await page.waitForURL('**/canvases/' + one.canvas_id)
  const final = await request(api + '/api/v1/studio/generation-canvases/' + one.canvas_id + query)
  assert.deepEqual(final.document.storyboard.scenes.map(scene => scene.task_id), retried.runs.map(run => run.task_id))
  assert.equal((await request(list)).pagination.total, 3)
  const continuityId = crypto.randomUUID()
  const continuity = chapters + '/chapter-a/storyboard-drafts/' + continuityId
  await request(continuity + query, 'PUT', { ...division, name: '承接测试' })
  await page.goto('http://127.0.0.1:4595/projects/canvas-project?tab=chapters&canvases=chapter-a&draft=' + continuityId)
  await drawer.getByRole('combobox', { name: '雨景承接场次' }).click()
  await page.getByText('开场', { exact: true }).last().click()
  await drawer.getByText('等待「开场」确认承接').waitFor()
  await request(api + '/test/runtime-controls', 'POST', { storyboard_review_release: 0 })
  // 保存承接关系后 Ant 的加载图标仍可能短暂参与按钮的无障碍名称。
  await drawer.getByRole('button', { name: /开始生成（2 场）$/ }).click()
  await drawer.getByText('0/3', { exact: true }).waitFor()
  await page.reload()
  await drawer.getByText('等待「开场」确认承接').waitFor()
  const waiting = await request(continuity + query)
  assert.deepEqual(waiting.runs.map(run => run.scene_id), ['z', 'm'])
  const note = '灰色风衣仍然湿透'
  await request(api + '/test/runtime-controls', 'POST', { storyboard_review_release: 100 })
  await button('确认承接并生成').waitFor()
  await page.reload()
  await drawer.getByLabel('雨景承接说明').fill(note)
  await button('确认承接并生成').click()
  await button('确认并生成画布').waitFor()
  const readyDraft = await request(continuity + query)
  assert.equal(readyDraft.runs.length, 3)
  const expected = { scene_id: 'z', task_id: waiting.runs[0].task_id, text: note }
  assert.deepEqual(readyDraft.runs[2].continuity, expected)
  await button('确认并生成画布').click()
  await page.waitForURL('**/canvases/' + waiting.canvas_id)
  const delivered = await request(api + '/api/v1/studio/generation-canvases/' + waiting.canvas_id + query)
  assert.deepEqual(delivered.document.storyboard.scenes[2].continuity, expected)
  assert.ok(delivered.document.cards.some(card => card.text === note))
  const soloId = crypto.randomUUID()
  const solo = chapters + '/chapter-a/storyboard-drafts/' + soloId
  const isolated = scenes.map(scene => ({ ...scene, selected: scene.id === 'a',
    predecessor_id: scene.id === 'a' ? 'z' : null }))
  const saved = await request(solo + query, 'PUT', { ...division, scenes: isolated })
  await page.goto('http://127.0.0.1:4595/projects/canvas-project?tab=chapters&canvases=chapter-a&draft=' + soloId)
  await button('补选「开场」').waitFor()
  assert.ok(await button('开始生成（1 场）').isDisabled())
  await assert.rejects(request(solo + '/generate' + query, 'POST', { revision: saved.revision }), /422/)
  assert.equal((await request(solo + query)).canvas_id, null)
  await button('补选「开场」').click()
  await drawer.getByText('等待「开场」确认承接').waitFor()
  await check('开场').click()
  await drawer.getByLabel('雨景承接说明').fill('仍然戴着帽子')
  await button('确认承接说明').click()
  await drawer.getByText('仍然戴着帽子', { exact: true }).waitFor()
  await page.reload()
  await button('开始生成（1 场）').click()
  await button('确认并生成画布').waitFor()
  const standalone = await request(solo + query)
  assert.deepEqual(standalone.runs.map(run => run.scene_id), ['a'])
  assert.deepEqual(standalone.runs[0].continuity, { scene_id: 'z', task_id: null, text: '仍然戴着帽子' })
  const editId = crypto.randomUUID()
  const edit = chapters + '/chapter-a/storyboard-drafts/' + editId
  const revisionDraft = await request(edit + query, 'PUT', { ...division, name: '改稿方案' })
  await request(controls, 'POST', { storyboard_review_release: 0 })
  const before = await request(edit + '/generate' + query, 'POST', { revision: revisionDraft.revision })
  await page.goto('http://127.0.0.1:4595/projects/canvas-project?tab=chapters&canvases=chapter-a&draft=' + editId)
  await drawer.locator('section').filter({ hasText: '开场' }).getByRole('button', { name: '核对生成依据' }).click()
  await page.getByLabel('拍摄解释', { exact: true }).fill('保留环境声')
  await button('保存生成依据').click()
  await drawer.getByText('依据已变化，请重新生成').waitFor()
  await request(controls, 'POST', { storyboard_review_release: 100 })
  await drawer.getByText('2/3', { exact: true }).waitFor()
  await check('转场').click()
  await drawer.getByText('1/2', { exact: true }).waitFor()
  await page.reload()
  await button('开始生成（1 场）').click()
  await button('确认并生成画布').waitFor()
  const after = await request(edit + query)
  assert.equal(after.canvas_id, before.canvas_id)
  assert.notEqual(after.runs[0].task_id, before.runs[0].task_id)
  assert.equal(after.runs[1].task_id, before.runs[2].task_id)
  assert.equal(after.runs[0].context.note, '保留环境声')
  const deliveryInput = { revision: after.revision, task_ids: after.runs.map(run => run.task_id) }
  const submitEdit = () => request(edit + '/deliver' + query, 'POST', deliveryInput)
  const race = await Promise.allSettled([submitEdit(), request(edit + '/context' + query, 'PUT',
    { scene_id: 'a', revision: after.revision, note: '新解释' })])
  assert.equal(race.filter(r => r.status === 'fulfilled').length, 1)
  assert.match(race.find(r => r.status === 'rejected').reason.message, /409/)
  if (race[0].status === 'rejected') {
    await page.reload()
    await button('开始生成（1 场）').click()
    await button('确认并生成画布').waitFor()
    const current = await request(edit + query)
    deliveryInput.revision = current.revision
    deliveryInput.task_ids = current.runs.map(run => run.task_id)
  }
  const savedEdit = await submitEdit()
  assert.equal(savedEdit.canvas_id, before.canvas_id)
  assert.deepEqual(savedEdit, await submitEdit())
  await request(controls, 'POST', { storyboard_review_release: 100 })
  const beforeMerge = (await request(list)).pagination.total
  const script = '阿青进门。阿青换装。阿青离场。'
  await request(chapters + '/chapter-a', 'PATCH', { raw_text: script })
  const id = crypto.randomUUID()
  const flow = chapters + '/chapter-a/storyboard-drafts/' + id
  const source_version = Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(script))).toString('hex')
  await request(flow + query, 'PUT', { ...division, name: '阿青的故事', source_version,
    scenes: scenes.map((scene, i) => ({ ...scene, span: { start: i * 5, end: i * 5 + 5 } })) })
  await page.goto('http://127.0.0.1:4595/projects/canvas-project?tab=chapters&canvases=chapter-a&draft=' + id)
  if (context) {
    for (const [sceneIndex, label] of ['已有角色', '换装参考', '已有角色'].entries()) {
      await button('核对生成依据').nth(sceneIndex).click()
      await button('提取对象').click()
      await page.getByLabel('阿青的项目参考').click()
      await page.locator('.ant-select-item-option').filter({ hasText: label }).click()
      await button('采用本次对象').click()
      await button('保存生成依据').click()
      await button('开始生成（3 场）').waitFor()
    }
  }
  await button('开始生成（3 场）').click()
  await drawer.getByText('待整合确认', { exact: true }).waitFor()
  await button('返回').click()
  await page.reload()
  await drawer.getByRole('button', { name: /阿青的故事.*待整合确认/ }).click()
  const pending = await request(flow + query)
  assert.equal(pending.conflicts.length, 2)
  const payload = { revision: pending.revision, task_ids: pending.runs.map(run => run.task_id) }
  await assert.rejects(request(flow + '/deliver' + query, 'POST', payload), /409/)
  assert.equal((await request(list)).pagination.total, beforeMerge)
  await button('限定本场').first().click()
  await button('确认合并').last().click()
  await button('确认并生成画布').click()
  await page.waitForURL('**/canvases/' + pending.canvas_id)
  await page.getByText('章节原文', { exact: true }).first().waitFor()
  const { document: unified } = await request(api + '/api/v1/studio/generation-canvases/' + pending.canvas_id + query)
  assert.equal(unified.storyboard.objects.length, 1)
  const [shared] = unified.storyboard.objects
  assert.equal(unified.cards.filter(c => c.type === 'content.character').length, 1)
  assert.equal(unified.storyboard.origins[shared.description_card_id].sources.length, 3)
  for (const shot of unified.storyboard.shots) {
    assert.deepEqual(shot.object_ids, [shared.object_id])
    const card = unified.cards.find(item => item.id === shot.card_id)
    assert.equal(card.input_bindings.find(b => b.input_port === 'participant').source.card_id, shared.description_card_id)
  }
  assert.ok(unified.storyboard.shots[1].reference_overrides[shared.object_id])
  if (context) {
    assert.equal(unified.cards.filter(card => card.type === 'reference.character').length, 2)
    assert.equal(unified.cards.filter(card => card.type === 'content.image').length, 2)
    const files = unified.storyboard.shots.map(shot => {
      const refId = shot.reference_overrides?.[shared.object_id] || shared.reference_card_id
      const ref = unified.cards.find(card => card.id === refId)
      assert.equal(ref.name_binding.card_id, shared.description_card_id)
      assert.equal(ref.name_binding.object_id, shared.object_id)
      const image = unified.cards.find(card => card.id === ref.image_binding.source.card_id)
      assert.equal(ref.image_binding.file_id, image.file_id)
      return image.file_id
    })
    assert.deepEqual(files, ['object-browser-image', 'costume-image', 'object-browser-image'])
  }
  assert.equal((await request(list)).pagination.total, beforeMerge + 1)
  const splitId = crypto.randomUUID()
  const splitFlow = chapters + '/chapter-a/storyboard-drafts/' + splitId
  await request(splitFlow + query, 'PUT', { ...division, name: '同名角色', source_version,
    scenes: scenes.slice(0, 2).map((scene, i) => ({ ...scene, span: { start: i * 5, end: i * 5 + 5 } })) })
  await page.goto('http://127.0.0.1:4595/projects/canvas-project?tab=chapters&canvases=chapter-a&draft=' + splitId)
  await button('开始生成（2 场）').click()
  await button('分别保留').click()
  assert.equal(await button('分别保留').getAttribute('aria-pressed'), 'true')
  const split = await request(splitFlow + query)
  await button('确认并生成画布').click()
  await page.waitForURL('**/canvases/' + split.canvas_id)
  const canvases = api + '/api/v1/studio/generation-canvases/'
  const separate = await request(canvases + split.canvas_id + query)
  const distinct = separate.document.storyboard
  assert.equal(distinct.objects.length, 2)
  assert.notEqual(distinct.shots[0].object_ids[0], distinct.shots[1].object_ids[0])
  assert.equal(new Set(separate.document.cards.filter(c => c.type === 'content.character').map(c => c.name)).size, 2)
  await request(canvases + split.canvas_id + query + '&expected_revision=' + separate.revision, 'DELETE')
  assert.deepEqual((await request(canvases + pending.canvas_id + query)).document, unified)
  assert.equal((await request(chapters + '/chapter-a')).raw_text, script)
  assert.deepEqual(errors, [])
  console.log('Chapter storyboard delivery passed')
} catch (error) {
  console.log(await page?.locator('body').innerText(), output)
  throw error
} finally { await cleanup() }
