import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import { createServer } from 'vite'
import { browserOutput, browserCleanup, captureBackend } from './browser-runtime.mjs'
import { closePrecheck } from './generationCanvasWorkbench.browser-helpers.mjs'

const { chromium } = createRequire(import.meta.url)('playwright')
const root = fileURLToPath(new URL('..', import.meta.url))
const output = await browserOutput('jellyfish-storyboard-planning-')
const clip = join(output, 'production-fixture.mp4')
execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=red:s=160x90:r=10:d=1',
  '-f', 'lavfi', '-i', 'color=c=blue:s=160x90:r=10:d=1', '-filter_complex', '[0:v][1:v]concat=n=2:v=1:a=0',
  '-c:v', 'libx264', '-y', clip])
const api = 'http://127.0.0.1:8404', studio = api + '/api/v1/studio'
const project = 'canvas-project', chapter = 'workbench-planning'
const backend = spawn('uv', ['run', '--no-sync', 'python', '-m', 'tests.generation_canvas_runtime_browser_server'], {
  cwd: join(root, '../backend'),
  env: { ...process.env, PYTHONPATH: join(root, '../backend'), UV_CACHE_DIR: '/tmp/jellyfish-uv-cache',
    CANVAS_BROWSER_STORYBOARD_PLANNING: '1', CANVAS_BROWSER_STORYBOARD_VIDEO_FIXTURE: clip,
    CANVAS_BROWSER_MEDIA_STORAGE: join(output, 'media'), CANVAS_BROWSER_DATABASE: join(output, 'browser.sqlite'), CANVAS_BROWSER_PORT: '8404' },
  stdio: ['ignore', 'pipe', 'pipe'],
})
captureBackend(backend, output)
let server, browser
const cleanup = browserCleanup(() => ({ browser, server, backend }))
const data = async (url, method = 'GET', body) => {
  const response = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) })
  assert.ok(response.ok, await response.clone().text())
  return (await response.json()).data
}

const poll = async (read, condition) => {
  let state
  for (let attempt = 0; attempt < 150; attempt++) {
    state = await read()
    if (condition(state)) return state
    await delay(100)
  }
  assert.fail('Expected visible state: ' + JSON.stringify(state).slice(0, 1200))
}

try {
  let ready = false
  for (let attempt = 0; attempt < 80; attempt++) {
    if (backend.exitCode !== null) throw new Error('isolated backend exited')
    try { if ((await fetch(studio + '/generation-canvases')).ok) { ready = true; break } } catch {}
    await delay(250)
  }
  assert.ok(ready)
  const settings = api + '/api/v1/llm/model-settings'
  await data(settings, 'PUT', { default_text_model_id: 'canvas-runtime-text', default_video_model_id: 'planning-default' })
  const raw = '兄弟走到桌边站定。两人面对面交谈。'
  await data(studio + '/chapters', 'POST', { id: chapter, project_id: project, index: 0, title: '制作分段', raw_text: raw })
  const chapterApi = studio + '/projects/' + project + '/directing/chapters/' + chapter
  const source = await data(chapterApi)
  const scene = await data(chapterApi + '/sequences', 'POST', {
    title: '店内', position: 0, source_version: source.source_version, span: { start: 0, end: raw.length },
  })
  const sceneApi = chapterApi + '/sequences/' + scene.id
  const readCanvas = id => data(studio + '/generation-canvases/' + id + '?project_id=' + project)
  server = await createServer({ root, cacheDir: join(output, 'vite-cache'), server: {
    host: '127.0.0.1', port: 4404, strictPort: true, hmr: false, proxy: { '/api': api },
  } })
  await server.listen()
  browser = await chromium.launch({ headless: true, channel: process.env.PLAYWRIGHT_CHANNEL })
  const context = await browser.newContext({ viewport: { width: 1366, height: 900 } })
  await context.addInitScript(() => { window.__ENV = { BACKEND_URL: window.location.origin } })
  const page = await context.newPage()
  page.setDefaultTimeout(22000)
  const location = 'http://127.0.0.1:4404/projects/' + project + '/chapters/' + chapter +
    '/workbench-management?sequence=' + scene.id + '&step=storyboard'
  await page.goto(location)
  const form = page.getByRole('dialog', { name: '生成新分镜画布', exact: true })
  const drawer = page.getByRole('dialog', { name: '分镜生成助手', exact: true })
  const origin = page.getByRole('button', { name: '生成新分镜画布', exact: true })
  const launch = async (name, modelId, waitsForSave = true) => {
    await form.getByRole('textbox', { name: '画布名称' }).fill(name)
    const admitted = page.waitForResponse(response => response.request().method() === 'POST' && response.url().endsWith('/storyboards'))
    await form.getByRole('button', { name: '开始生成', exact: true }).click()
    const response = await admitted
    assert.ok(response.ok(), await response.text())
    assert.equal(response.request().postDataJSON().production_model_id, modelId)
    if (waitsForSave) await drawer.getByRole('button', { name: '进入画布', exact: true }).waitFor()
    return (await response.json()).data
  }

  await origin.click()
  await form.getByText('viduq2', { exact: true }).waitFor()
  const configuredCapability = form.getByText('视频模型有效能力', { exact: true })
  await configuredCapability.click()
  await form.getByText('720p · 5 秒', { exact: true }).first().waitFor()
  await configuredCapability.click()
  await page.screenshot({ animations: 'disabled', path: join(output, 'storyboard-default-model.png') })
  const defaulted = await launch('系统默认模型', 'planning-default')
  await drawer.getByText(/镜头 1 预计 10 秒/).waitFor()
  await page.screenshot({ animations: 'disabled', path: join(output, 'storyboard-split-summary.png') })
  const defaultCanvas = await readCanvas(defaulted.canvas_id)
  const planned = defaultCanvas.document.storyboard.shots[0].segments
  assert.deepEqual(planned.map(segment => segment.seconds), [5, 5])
  await drawer.getByRole('button', { name: '进入画布', exact: true }).click()
  await page.waitForURL(url => url.pathname.endsWith('/canvas-workbench'))
  const [predecessor, successor] = planned.map(segment => segment.model_card_id)
  const card = id => page.locator(`[data-card-id="${id}"]`)
  const fit = () => page.getByRole('button', { name: '适应全部', exact: true }).click()
  await fit()
  const precheck = page.getByRole('dialog', { name: '运行预检', exact: true })
  const confirm = precheck.getByRole('button', { name: /^(?:仍然)?生成(?:文本|图片|视频)$/ })
  const canvasApi = suffix => studio + '/generation-canvases/' + defaulted.canvas_id + suffix + '?project_id=' + project
  const verifyNoAutomaticRuns = async count => assert.equal((await data(canvasApi('/runtime'))).runs.length, count)
  const run = async id => {
    await card(id).getByRole('button', { name: '生成视频', exact: true }).click()
    const request = page.waitForResponse(response => response.request().method() === 'POST' && new URL(response.url()).pathname.endsWith('/runs'))
    await confirm.click()
    const sent = await request
    assert.ok(sent.ok(), await sent.text())
    const { run_id: runId } = (await sent.json()).data
    const runtime = await poll(() => data(canvasApi('/runtime')), snapshot => snapshot.runs.some(run => run.id === runId && run.lifecycle === 'finished'))
    const node = runtime.runs.find(run => run.id === runId).nodes[0]
    assert.equal(node.status, 'succeeded')
    return { runId, node }
  }
  await card(successor).getByText('计划采用前一片段末帧', { exact: true }).waitFor()
  await card(successor).getByRole('button', { name: '生成视频', exact: true }).click()
  await precheck.getByText(/请采用同一镜头前一制作片段的实际末帧作为首帧/).first().waitFor()
  await precheck.getByRole('button', { name: '返回修改', exact: true }).waitFor()
  assert.equal(await confirm.count(), 0)
  await page.screenshot({ animations: 'disabled', path: join(output, 'storyboard-tail-missing-precheck.png') })
  await closePrecheck(page)
  await verifyNoAutomaticRuns(0)
  const { runId, node } = await run(predecessor)
  await page.reload()
  await fit()
  await card(successor).getByText('待采用前一片段末帧', { exact: true }).waitFor()
  const openContinuity = async () => {
    await card(successor).getByRole('button', { name: '卡片操作' }).click()
    await card(successor).getByRole('button', { name: '视觉承接', exact: true }).click()
  }
  const continuity = page.getByRole('dialog', { name: '视觉承接', exact: true })
  await openContinuity()
  assert.match(await continuity.getByRole('combobox', { name: '视频来源' }).locator('option:checked').textContent(), /片段 1/)
  await continuity.getByRole('button', { name: '预览实际末帧', exact: true }).click()
  await continuity.getByRole('img', { name: '前一片段的实际末帧' }).evaluate(image => image.decode())
  await page.screenshot({ animations: 'disabled', path: join(output, 'storyboard-tail-adoption.png') })
  await continuity.getByRole('button', { name: '确认采用', exact: true }).click()
  await continuity.waitFor({ state: 'hidden' })
  const adoptedCanvas = await readCanvas(defaulted.canvas_id)
  const bindingId = adoptedCanvas.document.storyboard.visual_continuity[successor].binding_id
  const binding = adoptedCanvas.document.cards.find(item => item.id === successor).input_bindings.find(item => item.id === bindingId)
  const frame = adoptedCanvas.document.cards.find(item => item.id === binding.source.card_id)
  assert.equal(binding.input_port, 'first_frame')
  assert.deepEqual(frame.frame_origin, { source_card_id: predecessor, source_file_id: node.outputs[0].file_id,
    result: { run_id: runId, node_id: node.id, position: 0 }, at_ms: 1900, result_set_id: node.result_set_id, boundary: 'end' })
  const png = Buffer.from(await (await fetch(studio + '/files/' + frame.file_id + '/download')).arrayBuffer())
  const rgb = execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-i', 'pipe:0', '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1'], { input: png })
  assert.ok(rgb[2] > 240 && rgb[0] < 10, 'the actual final frame is blue')
  await card(successor).getByText('已采用前一片段末帧', { exact: true }).waitFor()
  const arbitrary = await data(canvasApi('/video-frames'), 'POST', { request_id: randomUUID(),
    source_card_id: predecessor, source_file_id: node.outputs[0].file_id, at_ms: 0,
    result: { run_id: runId, node_id: node.id, position: 0 } })
  const rejectWrongFrame = async candidate => {
    const invalidDocument = structuredClone(adoptedCanvas.document)
    invalidDocument.cards.push(candidate)
    const replacement = invalidDocument.cards.find(item => item.id === successor).input_bindings.find(item => item.id === bindingId)
    replacement.source.card_id = candidate.id
    invalidDocument.edges.filter(edge => edge.source_card === frame.id && edge.target_card === successor)
      .forEach(edge => { edge.source_card = candidate.id })
    const invalidAdoption = await fetch(canvasApi(''), { method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ request_id: randomUUID(), expected_revision: adoptedCanvas.revision, document: invalidDocument }) })
    assert.equal(invalidAdoption.status, 422, await invalidAdoption.clone().text())
    assert.equal((await invalidAdoption.json()).data?.code, 'INVALID_VISUAL_CONTINUITY')
  }
  await rejectWrongFrame(arbitrary)
  const modelApi = api + '/api/v1/llm/models/planning-default'
  const { capability_profile: profile } = await data(modelApi)
  await data(modelApi, 'PATCH', { capability_profile: { ...profile, video_modes: { ...profile.video_modes,
    first_frame: { ...profile.video_modes.first_frame, supported: false } } } })
  await fit()
  await card(successor).getByRole('button', { name: '生成视频', exact: true }).click()
  await precheck.getByText(/当前模型未声明支持本次视频模式/).first().waitFor()
  await precheck.getByRole('button', { name: '仍然生成视频', exact: true }).waitFor()
  await verifyNoAutomaticRuns(1)
  await page.screenshot({ animations: 'disabled', path: join(output, 'storyboard-tail-unsupported-mode.png') })
  await closePrecheck(page)
  await data(modelApi, 'PATCH', { capability_profile: profile })
  const expected = await data(canvasApi('/precheck'), 'POST', { card_id: successor })
  assert.ok(expected.can_run, JSON.stringify(expected.diagnostics))
  assert.equal(expected.input.video_media.frames.first.file_id, frame.file_id)
  await verifyNoAutomaticRuns(1)
  const completed = await run(successor)
  const successorFrame = await data(canvasApi('/video-frames'), 'POST', { request_id: randomUUID(), boundary: 'end',
    source_card_id: successor, source_file_id: completed.node.outputs[0].file_id,
    result: { run_id: completed.runId, node_id: completed.node.id, position: 0 } })
  await rejectWrongFrame(successorFrame)
  const media = await (await fetch(api + '/test/runtime-controls', { method: 'POST',
    headers: { 'Content-Type': 'application/json' }, body: '{}' })).json()
  assert.equal(media.media_calls.at(-1).path, '/ent/v2/img2video')
  assert.equal(media.media_calls.at(-1).body.images[0], 'data:image/png;base64,' + png.toString('base64'))
  await page.getByRole('button', { name: '返回工作台管理', exact: true }).click()
  await page.waitForURL(url => url.pathname.endsWith('/workbench-management'))
  await page.goto(location + '&canvas=' + defaulted.canvas_id + '&storyboardTask=' + defaulted.task_id)
  await drawer.locator('.ant-bubble').getByText(/镜头 1 · 片段 2 · 已采用前一片段末帧/).waitFor()
  await page.screenshot({ animations: 'disabled', path: join(output, 'storyboard-tail-saved-summary.png') })
  await drawer.getByRole('button', { name: '关闭助手', exact: true }).click()

  await origin.click()
  await form.getByText('viduq2', { exact: true }).waitFor()
  await form.getByRole('combobox', { name: '视频模型', exact: true }).click()
  await page.locator('.ant-select-dropdown:not(.ant-select-dropdown-hidden) .ant-select-item-option').getByText('viduq2-pro', { exact: true }).click()
  const changed = await launch('更换模型', 'planning-alternate')
  const changedCanvas = await readCanvas(changed.canvas_id)
  const [video] = changedCanvas.document.cards.filter(card => card.type === 'model.video')
  assert.equal(video.config.seconds, 10)
  assert.equal(video.model_id, 'planning-alternate')
  const foreignFrame = await fetch(studio + '/generation-canvases/' + changed.canvas_id + '/video-frames?project_id=' + project,
    { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ request_id: randomUUID(), boundary: 'end',
      source_card_id: predecessor, source_file_id: node.outputs[0].file_id, result: { run_id: runId, node_id: node.id, position: 0 } }) })
  assert.equal(foreignFrame.status, 422, await foreignFrame.clone().text())
  assert.equal((await foreignFrame.json()).data?.code, 'OUTPUT_NOT_AVAILABLE')
  await drawer.getByRole('button', { name: '关闭助手', exact: true }).click()

  await data(settings, 'PUT', { default_text_model_id: 'canvas-runtime-text', default_video_model_id: null })
  await page.setViewportSize({ width: 390, height: 844 })
  await origin.click()
  await form.getByText(/未选择模型时先生成分镜设计/).waitFor()
  await page.screenshot({ animations: 'disabled', path: join(output, 'storyboard-design-only-mobile.png') })
  const designed = await launch('先生成设计', undefined)
  const design = await readCanvas(designed.canvas_id)
  const [draftShot] = design.document.storyboard.shots
  assert.equal(draftShot.estimated_seconds, 10)
  assert.deepEqual(draftShot.model_card_ids, [])
  assert.equal(design.document.cards.some(card => card.type.startsWith('model.')), false)
  await drawer.getByRole('combobox', { name: '制作视频模型', exact: true }).click()
  await page.locator('.ant-select-dropdown:not(.ant-select-dropdown-hidden) .ant-select-item-option').getByText('viduq2', { exact: true }).click()
  const replanned = page.waitForResponse(response => response.request().method() === 'POST' && response.url().endsWith('/production'))
  await drawer.getByRole('button', { name: '为当前画布规划制作片段' }).click()
  const admitted = await replanned
  assert.ok(admitted.ok(), await admitted.text())
  const planning = (await admitted.json()).data
  assert.equal(planning.canvas_id, designed.canvas_id)
  const plannedBubble = drawer.locator('.ant-bubble').filter({ hasText: '计划采用前一片段末帧' })
  await plannedBubble.getByRole('button', { name: '进入画布', exact: true }).waitFor()
  await page.screenshot({ animations: 'disabled', path: join(output, 'storyboard-retained-plan-mobile.png') })
  const saved = await readCanvas(designed.canvas_id)
  assert.equal(saved.document.storyboard.task_id, planning.task_id)
  assert.equal(saved.document.storyboard.shots[0].shot_id, draftShot.shot_id)
  assert.deepEqual(saved.document.storyboard.shots[0].segments.map(segment => segment.seconds), [5, 5])
  const evidence = await (await fetch(api + '/test/runtime-controls', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).json()
  assert.equal(evidence.storyboard_planning_drafts, 3)
  assert.deepEqual(evidence.storyboard_planning_models, ['planning-default', 'planning-default'])
  assert.equal(evidence.legacy_storyboard_disabled, true)
  assert.equal((await data(sceneApi + '/canvases')).canvases.length, 3)

  const control = async options => {
    const response = await fetch(api + '/test/runtime-controls', { method: 'POST',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(options) })
    assert.ok(response.ok, await response.clone().text())
    return await response.json()
  }
  await drawer.getByRole('button', { name: '关闭助手', exact: true }).click()
  await page.setViewportSize({ width: 1366, height: 900 })
  await data(settings, 'PUT', { default_text_model_id: 'canvas-runtime-text', default_video_model_id: 'planning-default' })
  assert.equal((await control({ storyboard_planning_conflict: true })).storyboard_planning_conflict, true)
  const question = drawer.getByRole('region', { name: '待确认的分镜问题' })
  const confirmConflict = async name => {
    await origin.click()
    await form.getByText('viduq2', { exact: true }).waitFor()
    const task = await launch(name, 'planning-default', false)
    await question.getByText(/4 秒.*5 秒/).waitFor()
    await question.getByText('镜头 1', { exact: true }).waitFor()
    await question.getByText(/拆为 2 个故事镜头/).waitFor()
    assert.equal((await readCanvas(task.canvas_id)).document.storyboard, undefined)
    return task
  }
  const deferred = await confirmConflict('保留能力冲突草案')
  await page.screenshot({ animations: 'disabled', path: join(output, 'storyboard-capability-question.png') })
  await question.getByRole('button', { name: '拒绝', exact: true }).click()
  await drawer.locator('.ant-bubble').getByText(/拒绝建议/).waitFor()
  await drawer.locator('.ant-bubble').getByText(/已保留分镜草案/).waitFor()
  const retainedDraft = drawer.locator('details').filter({ has: page.getByText('查看保留的分镜草案', { exact: true }) })
  await retainedDraft.locator('summary').click()
  await retainedDraft.getByRole('listitem').filter({ hasText: '兄弟走到桌边站定。两人面对面交谈。' }).waitFor()
  const pending = await data(sceneApi + '/storyboards/' + deferred.task_id)
  assert.equal(pending.review_state, 'incomplete')
  assert.equal(pending.candidate.document.storyboard.task_id, deferred.task_id)
  assert.equal((await readCanvas(deferred.canvas_id)).document.storyboard, undefined)
  assert.equal((await control({})).storyboard_planning_replans, 0)
  assert.equal(await drawer.getByRole('button', { name: '进入画布', exact: true }).count(), 0)
  await page.screenshot({ animations: 'disabled', path: join(output, 'storyboard-capability-retained.png') })
  await drawer.getByRole('button', { name: '关闭助手', exact: true }).click()
  const agreed = await confirmConflict('确认切镜重新规划')
  await question.getByRole('button', { name: '同意', exact: true }).click()
  await drawer.locator('.ant-bubble').getByText(/同意建议/).waitFor()
  const completedReplan = drawer.locator('.ant-bubble').filter({ hasText: '已通过复查并写入画布' })
  await completedReplan.getByRole('button', { name: '进入画布', exact: true }).waitFor()
  assert.equal((await control({})).storyboard_planning_replans, 1)
  const approved = await readCanvas(agreed.canvas_id)
  assert.equal(approved.document.storyboard.task_id, agreed.task_id)
  assert.deepEqual(approved.document.storyboard.shots.map(shot => shot.estimated_seconds), [5, 5])
  await page.screenshot({ animations: 'disabled', path: join(output, 'storyboard-capability-approved.png') })
  await completedReplan.getByRole('button', { name: '进入画布', exact: true }).click()
  await page.waitForURL(url => url.pathname.endsWith('/canvas-workbench') && url.searchParams.get('canvas') === agreed.canvas_id)

  await control({ storyboard_planning_conflict: false, storyboard_planning_soft_risk: true })
  await page.goto(location)
  await origin.click()
  await form.getByText('viduq2', { exact: true }).waitFor()
  const risk = await launch('逐项核对的设计风险', 'planning-default', false)
  const acceptRisk = drawer.getByRole('checkbox', { name: /接受风险：镜头动势与拍摄空间存在冲突/ })
  await acceptRisk.waitFor()
  const applyRisk = drawer.getByRole('button', { name: '应用分镜', exact: true })
  assert.equal(await applyRisk.isEnabled(), false)
  assert.equal((await readCanvas(risk.canvas_id)).document.storyboard, undefined)
  await acceptRisk.check()
  await applyRisk.click()
  const riskSaved = drawer.locator('.ant-bubble').filter({ hasText: '分镜已按核对结果保存到画布。' })
  await riskSaved.getByRole('button', { name: '进入画布', exact: true }).waitFor()
  assert.equal((await readCanvas(risk.canvas_id)).document.storyboard.task_id, risk.task_id)
  assert.equal((await data(sceneApi + '/storyboards/' + risk.task_id)).review_state, 'accepted')
  await page.screenshot({ animations: 'disabled', path: join(output, 'storyboard-risk-accepted.png') })
} finally {
  await cleanup()
}
