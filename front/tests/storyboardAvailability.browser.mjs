import { openCanvasCard } from './generationCanvasWorkbench.browser-helpers.mjs'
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
const output = await browserOutput('jellyfish-availability-')
const api = 'http://127.0.0.1:8711'
const backend = spawn(process.env.CANVAS_TEST_PYTHON || 'python3', ['-m', 'tests.generation_canvas_runtime_browser_server'], {
  cwd: join(root, '../backend'), env: { ...process.env, CANVAS_BROWSER_SCENE_OBJECTS: '1', CANVAS_BROWSER_STORYBOARD_REEXTRACT: '1', CANVAS_TEST_CONTEXT: '1', CANVAS_BROWSER_STORYBOARD_RECOVERY: '1',
    CANVAS_BROWSER_STORYBOARD_VIDEO_FIXTURE: join(output, 'clip.mp4'), CANVAS_BROWSER_MEDIA_STORAGE: join(output, 'media'), PYTHONPATH: join(root, '../backend'), CANVAS_BROWSER_DATABASE: join(output, 'browser.sqlite'), CANVAS_BROWSER_PORT: '8711' }, stdio: ['ignore', 'pipe', 'pipe'],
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
  server = await createServer({ root, cacheDir: join(output, 'vite-cache'), server: { host: '127.0.0.1', port: 4711, strictPort: true, open: false, proxy: { '/api': api } } })
  await server.listen()
  browser = await chromium.launch({ headless: true, channel: process.env.PLAYWRIGHT_CHANNEL || 'chrome' })
  page = await browser.newPage({ viewport: { width: 1366, height: 768 } })
  page.setDefaultTimeout(12000)
  let editorWindow
  page.on('request', request => { editorWindow = request.headers()['x-storyboard-window'] || editorWindow })
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.addInitScript(() => { window.__ENV = { BACKEND_URL: window.location.origin } })
  const chapters = api + '/api/v1/studio/chapters'
  const request = async (url, method = 'GET', body) => {
    const headers = { 'Content-Type': 'application/json' }
    if (editorWindow && (method === 'POST' || method === 'PUT' && body?.revision > 0) && url.includes('/storyboard-drafts/')) {
      headers['X-Storyboard-Window'] = editorWindow
    }
    const response = await fetch(url, { method, headers, body: body && JSON.stringify(body) })
    assert.ok(response.ok, await response.clone().text())
    return (await response.json()).data
  }
  const origin = 'http://127.0.0.1:4711'
  const query = '?project_id=canvas-project'
  const button = name => page.getByRole('button', { name, exact: true })
  const raw = '起身。窗外大雨。'
  await request(chapters, 'POST', { id: 'queue', project_id: 'canvas-project', title: '改稿', index: 1, raw_text: raw })
  const source_version = Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(raw))).toString('hex')
  const llm = api + '/api/v1/llm'
  const settings = await request(llm + '/model-settings')
  const selectDefault = default_video_model_id => request(llm + '/model-settings', 'PUT', {
    default_text_model_id: settings.default_text_model_id, default_video_model_id,
  })
  const video = 'story-video-model'
  const provider = status => request(llm + '/providers/story-video-provider', 'PATCH', { status })
  const scenes = [{ id: 'opening', title: '起身', span: { start: 0, end: 3 } },
    { id: 'rain', title: '雨景', span: { start: 3, end: 8 } }]
  const makeDraft = async (name, waiting = false) => {
    const id = crypto.randomUUID()
    const path = chapters + '/queue/storyboard-drafts/' + id
    const url = origin + '/projects/canvas-project?tab=chapters&canvases=queue&draft=' + id
    const read = () => request(path + query)
    const draft = await request(path + query, 'PUT', { revision: 0, stage: 'configure', name, source_version,
      scenes: [scenes[0], { ...scenes[1], predecessor_id: waiting ? 'opening' : undefined }] })
    await request(path + '/context' + query, 'PUT', { revision: draft.revision, scene_id: 'opening', model_id: null })
    return { read, path, url }
  }
  {
    const text = raw + '阿青进门。阿青换装。'
    await request(chapters, 'POST', { id: 'issues', project_id: 'canvas-project', title: '受阻', index: 2, raw_text: text })
    const id = crypto.randomUUID()
    const path = chapters + '/issues/storyboard-drafts/' + id
    const read = () => request(path + query)
    const draft = await request(path + query, 'PUT', { revision: 0, stage: 'configure',
      source_version: Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))).toString('hex'),
      scenes: [{ ...scenes[0], selected: false }, { ...scenes[1], predecessor_id: 'opening' },
        { id: 'door', title: '进门', predecessor_id: 'rain', span: { start: 8, end: 13 } },
        { id: 'dress', title: '换装', span: { start: 13, end: 18 } }] })
    await request(llm + '/models', 'POST', { id: 'removed', category: 'video', name: 'viduq2-pro', provider_id: 'story-video-provider' })
    const model = await request(path + '/context' + query, 'PUT', { revision: draft.revision, scene_id: 'rain', model_id: 'removed' })
    await request(path + '/object-batch' + query, 'POST', { revision: model.revision, request_id: crypto.randomUUID(), targets: { rain: null } })
    await request(llm + '/models/removed', 'DELETE')
    for (let i = 0; i < 80 && (await read()).object_task_statuses.rain !== 'succeeded'; i++) await delay(150)
    await page.goto(origin + '/projects/canvas-project?tab=chapters&canvases=issues&draft=' + id + '&step=configure')
    const blocked = button('受阻 2')
    await blocked.waitFor()
    const tools = page.getByRole('toolbar', { name: '本场操作' })
    await button('查看场次 · 进门').click()
    await tools.getByRole('button', { name: '前场受阻' }).press('Enter')
    const issues = tools.getByRole('button', { name: '3 项待处理' })
    await issues.waitFor()
    const top = await tools.boundingBox()
    await button('原文与解释').click()
    await issues.click()
    assert.equal(await page.getByRole('menuitem').count(), 3)
    await issues.click()
    await page.getByRole('menu', { name: '3 项待处理' }).waitFor({ state: 'hidden' })
    await button('返回对象').click()
    assert.deepEqual(await tools.boundingBox(), top)
    const rain = page.getByRole('checkbox', { name: '雨景', exact: true })
    await rain.click()
    await button('受阻 1').waitFor()
    assert.ok(await tools.getByRole('button', { name: '2 项待处理' }).isVisible())
    await rain.click()
    await blocked.waitFor()
    const scope = button('查看生成明细')
    await button('受阻 · 雨景').click()
    await page.getByRole('menuitem', { name: /雨景.*请补充承接说明/ }).click()
    const panel = page.getByRole('dialog', { name: /场次承接.*雨景/ })
    await panel.getByLabel('雨景承接说明').and(page.locator(':focus')).waitFor()
    await panel.getByRole('button', { name: /取.*消/ }).click()
    assert.equal(await page.getByText('立即生成（1 场） · 换装').isVisible(), false)
    await scope.click()
    await page.getByText('立即生成（1 场） · 换装').waitFor()
    await page.getByText('暂不生成（2 场） · 雨景、进门').waitFor()
    await scope.click()
    await button('查看场次 · 换装').click()
    await request(api + '/test/runtime-controls', 'POST', { pause_worker: true })
    await button('生成本场分镜').click()
    await page.getByRole('navigation', { name: '场次进度' }).waitFor()
    await blocked.click()
    await page.getByRole('menuitem', { name: /雨景.*请补充承接说明/ }).click()
    await page.waitForURL(/step=configure/)
    await panel.getByLabel('雨景承接说明').and(page.locator(':focus')).waitFor()
    await panel.getByRole('button', { name: /取.*消/ }).click()
    await blocked.click()
    const menu = page.getByRole('menu', { name: '受阻 2' })
    const item = name => menu.getByRole('menuitem', { name })
    assert.equal(await menu.getByRole('menuitem').count(), 4)
    await item(/雨景.*请确认对象或跳过/).waitFor()
    await item(/雨景.*视频模型不可用/).waitFor()
    await item(/雨景.*请补充承接说明/).waitFor()
    await item(/进门.*雨景/).click()
    await page.getByRole('button', { name: '查看场次 · 雨景' }).and(page.locator('[aria-current=true]')).waitFor()
    await blocked.click()
    await item(/雨景.*请补充承接说明/).click()
    const continuity = panel.getByLabel('雨景承接说明')
    await continuity.and(page.locator(':focus')).waitFor()
    await continuity.fill('已起身')
    const refreshed = page.waitForResponse(async response => response.url().includes('/storyboard-drafts/' + id.replaceAll('-', '') + '?') &&
      response.ok() && (await response.json()).data.runs[0]?.status === 'succeeded')
    await request(api + '/test/runtime-controls', 'POST', { pause_worker: false })
    await refreshed
    assert.equal(await continuity.inputValue(), '已起身')
    assert.ok(await continuity.evaluate(input => input === document.activeElement))
    await button('保存说明').click()
    await panel.waitFor({ state: 'hidden' })
    assert.equal((await read()).scenes[1].continuity_text, '已起身')
    await blocked.click()
    await item(/雨景.*视频模型不可用/).click()
    await page.getByRole('dialog', { name: '改选目标视频模型' }).waitFor({ timeout: 3500 })
    await button('仅生成分镜设计').click()
    await tools.getByRole('button', { name: '请确认对象或跳过' }).waitFor()
    const guest = await browser.newPage({ hasTouch: true, viewport: { width: 390, height: 844 } })
    await guest.addInitScript(() => { window.__ENV = { BACKEND_URL: window.location.origin } })
    await guest.goto(page.url())
    await guest.getByRole('toolbar', { name: '本场操作' }).getByRole('button', { name: '请确认对象或跳过' }).tap()
    await guest.getByRole('menuitem', { name: '查看候选' }).waitFor()
    assert.equal(await guest.getByRole('menuitem', { name: '跳过对象参考' }).count(), 0)
    await guest.close()
    const warning = tools.getByRole('button', { name: '请确认对象或跳过' })
    await button('原文与解释').click()
    await button('编辑本场补充').click()
    const note = page.getByLabel('本场补充', { exact: true })
    await note.fill('先保留这一句')
    await warning.press('Enter')
    const view = page.getByRole('menuitem', { name: '查看候选' })
    await view.waitFor()
    assert.equal(await button('继续编辑').count(), 0)
    await view.click()
    await button('继续编辑').click()
    await note.and(page.locator(':focus')).waitFor()
    assert.equal(await note.inputValue(), '先保留这一句')
    await button('取消本场补充').click()
    await warning.click()
    await view.click()
    await page.getByRole('region', { name: '对象参考' }).and(page.locator(':focus')).waitFor()
    await warning.click()
    await page.getByRole('menuitem', { name: '跳过对象参考' }).click()
    await button('生成剩余分镜（2 场）').waitFor()
    const repaired = await read()
    assert.deepEqual(repaired.runs.map(run => run.scene_id), ['dress'])
    assert.deepEqual(repaired.waiting_scene_ids, [])
    assert.deepEqual(repaired.scenes.filter(scene => scene.selected).map(scene => scene.id), ['rain', 'door', 'dress'])
  }
  await selectDefault(video)
  const progress = page.getByRole('navigation', { name: '场次进度' })
  const row = title => progress.getByRole('button').filter({ hasText: title })
  const before = await makeDraft('发起前停用')
  await request(llm + '/providers', 'POST', { id: 'other-provider', name: 'other', provider_key: 'vidu',
    api_key: 'fixture', base_url: 'https://fixture.test/v1' })
  await request(llm + '/models', 'POST', { id: 'other', category: 'video', name: 'viduq2-pro', provider_id: 'other-provider' })
  await selectDefault('other')
  await provider('disabled')
  await page.goto(before.url)
  await button('生成分镜（2 场）').click()
  await row('雨景').getByText('已完成').waitFor()
  assert.equal((await before.read()).contexts.rain.model_id, video)

  await provider('active')
  const queued = await makeDraft('等待时停用', true)
  await request(queued.path + '/context' + query, 'PUT', {
    revision: (await queued.read()).revision, scene_id: 'rain', model_id: video, model_changed: true,
  })
  const controls = api + '/test/runtime-controls'
  const readControls = async () => (await fetch(controls)).json()
  const pause = pause_worker => request(api + '/test/runtime-controls', 'POST', { pause_worker })
  await pause(true)
  await page.goto(queued.url)
  await button('生成分镜（2 场）').click()
  await row('雨景').getByText('已授权等待').waitFor()
  assert.deepEqual((await queued.read()).waiting_scene_ids, ['rain'])
  await provider('disabled')
  await request(controls, 'POST', { storyboard_review_fail_on: (await readControls()).storyboard_review_calls + 2 })
  await pause(false)
  await row('起身').getByText('已完成').waitFor()
  await row('雨景').click()
  await button('重试本场').waitFor()
  const failed = await queued.read()
  assert.equal(failed.runs[1].status, 'failed')
  const beforeRetry = await readControls()
  await button('重试本场').click()
  await row('雨景').getByText('已完成').waitFor()
  const retried = await queued.read()
  const afterRetry = await readControls()
  assert.equal(afterRetry.storyboard_review_calls, beforeRetry.storyboard_review_calls + 1)
  assert.deepEqual(afterRetry.rain_timings, beforeRetry.rain_timings)
  assert.deepEqual(retried.waiting_scene_ids, [])
  assert.notEqual(retried.runs[1].task_id, failed.runs[1].task_id)
  assert.equal(retried.runs[0].task_id, failed.runs[0].task_id)
  await provider('active')
  await selectDefault(video)
  const done = await makeDraft('已完成')
  const key = api_key => request(llm + '/providers/story-video-provider', 'PATCH', { api_key })
  await key('')
  await page.goto(done.url)
  await button('生成分镜（2 场）').click()
  await button('创建画布').waitFor()
  const original = await done.read()
  await provider('disabled')
  await page.reload()
  await button('创建画布').waitFor()
  assert.doesNotMatch(await row('雨景').innerText(), /模型不可用/)
  assert.equal((await done.read()).blocked_scenes.rain, undefined)
  await button('创建画布').click()
  await page.waitForURL('**/canvases/' + original.canvas_id)
  const canvas = api + '/api/v1/studio/generation-canvases/' + original.canvas_id
  const { document } = await request(canvas + query)
  assert.deepEqual(document.storyboard.scenes.map(scene => scene.task_id), original.runs.map(run => run.task_id))
  const [segment] = document.storyboard.shots[1].segments
  const card = document.cards.find(c => c.id === segment.model_card_id)
  assert.equal(card.model_id, video)
  assert.equal(segment.seconds, 5)
  const { media_calls, rain_timings } = await readControls()
  assert.deepEqual(media_calls, [])
  assert.equal(rain_timings.length, 3)
  for (const timing of rain_timings) {
    assert.equal(timing.model_id, video)
    assert.equal(timing.video_modes.text_to_video.supported, true)
    assert.deepEqual([timing.min_seconds, timing.max_seconds], [1, 10])
  }
  await openCanvasCard(page, card.id)
  await page.getByText('所选模型的供应商已停用').first().waitFor()
  await request(canvas + '/cards/' + card.id + '/compile' + query)
  const checked = await request(canvas + '/precheck' + query, 'POST', { card_id: card.id })
  assert.equal(checked.can_run, false)
  assert.ok(checked.diagnostics.some(item => item.code === 'MODEL_UNAVAILABLE'))
  await provider('active')
  await key('fixture')
  const preview = await request(canvas + '/precheck' + query, 'POST', { card_id: card.id })
  assert.ok(preview.can_run, JSON.stringify(preview.diagnostics))
  await key('')
  await assert.rejects(request(canvas + '/runs' + query, 'POST', {
    request_id: crypto.randomUUID(), preview_token: preview.preview_token,
  }), /所选模型或供应商不可用/)
  assert.deepEqual((await readControls()).media_calls, [])
  await key('fixture')
  const deleted = await makeDraft('删除模型')
  await page.goto(deleted.url)
  await button('生成分镜（2 场）').click()
  await button('创建画布').waitFor()
  const candidate = await deleted.read()
  await selectDefault(null)
  const update = body => request(llm + '/models/' + video, 'PATCH', body)
  await update({ category: 'text', name: 'custom', provider_id: 'canvas-runtime-provider', capability_profile: {} })
  assert.equal((await deleted.read()).video_model_issues.rain, 'missing')
  await update({ category: 'video', capability_profile: {} })
  const untimed = await makeDraft('缺少时长')
  await update({ capability_profile: { video_modes: { text_to_video: { duration_by_resolution: { '720p': [5] } } } } })
  await request(untimed.path + '/context' + query, 'PUT', {
    revision: (await untimed.read()).revision, scene_id: 'rain', model_id: video, model_changed: true,
  })
  assert.equal((await untimed.read()).video_model_issues.rain, undefined)
  await update({ capability_profile: { video_modes: { text_to_video: { duration_by_resolution: { '720p': [601] } } } } })
  assert.equal((await untimed.read()).video_model_issues.rain, 'unavailable')
  await update({ capability_profile: {} })
  const blocked = await untimed.read()
  assert.match(blocked.blocked_scenes.rain, /缺少视频时长配置.*重选.*仅生成分镜设计/)
  assert.equal(blocked.contexts.rain.model_id, video)
  await request(llm + '/models/' + video, 'DELETE')
  const body = { revision: candidate.revision, task_ids: candidate.runs.map(run => run.task_id),
    defer: true, canvas_id: candidate.canvas_id }
  await assert.rejects(request(deleted.path + '/deliver' + query, 'POST', body), /雨景.*模型.*重新选择/)
  await page.reload()
  await row('雨景').click()
  await page.getByText(/viduq2.*已删除.*重新选择/).first().waitFor()
  assert.equal(await button('创建画布').count(), 0)
  assert.deepEqual((await deleted.read()).runs.map(run => run.task_id), body.task_ids)
  assert.equal((await request(chapters + '/queue/canvases' + query)).pagination.total, 1)
  await page.getByText('生成依据', { exact: true }).click()
  await button('修改配置 · 目标视频模型').click()
  await button('更换模型').click()
  await button('仅生成分镜设计').click()
  await button('确认改稿').click()
  await button('生成剩余分镜（1 场）').waitFor()
  assert.deepEqual((await deleted.read()).runs.map(run => run.task_id), [body.task_ids[0]])
  await pause(true)
  const reconsider = await makeDraft('重划前的授权', true)
  await page.goto(reconsider.url)
  await button('生成分镜（2 场）').click()
  await row('雨景').getByText('已授权等待').waitFor()
  const submitted = await reconsider.read()
  await button('场次划分').click()
  await button('重新划分').click()
  await page.getByText('正在分析原文…').waitFor()
  const analyzing = await reconsider.read()
  assert.deepEqual(analyzing.waiting_scene_ids, ['rain'])
  assert.deepEqual(analyzing.runs.map(run => run.task_id), submitted.runs.map(run => run.task_id))
  assert.deepEqual(analyzing.scenes, submitted.scenes)
  assert.deepEqual(errors, [])
  console.log('Storyboard availability passed')
} catch (error) {
  console.error(output, await page?.locator('body').innerText())
  throw error
} finally { await cleanup() }
