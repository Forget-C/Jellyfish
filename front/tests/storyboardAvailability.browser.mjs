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
    CANVAS_BROWSER_MEDIA_STORAGE: join(output, 'media'), PYTHONPATH: join(root, '../backend'), CANVAS_BROWSER_DATABASE: join(output, 'browser.sqlite'), CANVAS_BROWSER_PORT: '8711' }, stdio: ['ignore', 'pipe', 'pipe'],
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
  await button('生成分镜（1 场）').waitFor()
  assert.match(await page.getByRole('navigation', { name: '场次范围' }).innerText(), /雨景[^]*模型不可用/)
  assert.equal((await before.read()).contexts.rain.model_id, video)
  await button('生成分镜（1 场）').click()
  await row('起身').getByText('已完成').waitFor()
  assert.deepEqual((await before.read()).runs.map(run => run.scene_id), ['opening'])

  await provider('active')
  const queued = await makeDraft('等待时停用', true)
  await request(queued.path + '/context' + query, 'PUT', {
    revision: (await queued.read()).revision, scene_id: 'rain', model_id: video, model_changed: true,
  })
  const pause = pause_worker => request(api + '/test/runtime-controls', 'POST', { pause_worker })
  await pause(true)
  await page.goto(queued.url)
  await button('生成分镜（2 场）').click()
  await row('雨景').getByText('已授权等待').waitFor()
  assert.deepEqual((await queued.read()).waiting_scene_ids, ['rain'])
  await provider('disabled')
  await pause(false)
  await row('起身').getByText('已完成').waitFor()
  await row('雨景').getByText('模型不可用').waitFor()
  const suspended = await queued.read()
  assert.deepEqual(suspended.waiting_scene_ids, [])
  assert.deepEqual(suspended.runs.map(run => run.scene_id), ['opening'])
  assert.equal(suspended.contexts.rain.model_id, video)
  await provider('active')
  await page.reload()
  await button('加入生成队列（1 场）').waitFor()
  assert.equal((await queued.read()).runs.length, 1)
  await button('加入生成队列（1 场）').click()
  await button('创建画布').waitFor()

  await selectDefault(video)
  const done = await makeDraft('已完成')
  await page.goto(done.url)
  await button('生成分镜（2 场）').click()
  await button('创建画布').waitFor()
  const original = await done.read()
  await provider('disabled')
  await page.reload()
  await button('创建画布').waitFor()
  assert.match(await row('雨景').innerText(), /模型不可用/)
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
  await openCanvasCard(page, card.id)
  await page.getByText('所选模型的供应商已停用').first().waitFor()
  await request(canvas + '/cards/' + card.id + '/compile' + query)
  const checked = await request(canvas + '/precheck' + query, 'POST', { card_id: card.id })
  assert.equal(checked.can_run, false)
  assert.ok(checked.diagnostics.some(item => item.code === 'MODEL_UNAVAILABLE'))
  await provider('active')
  const deleted = await makeDraft('删除模型')
  await page.goto(deleted.url)
  await button('生成分镜（2 场）').click()
  await button('创建画布').waitFor()
  const candidate = await deleted.read()
  await selectDefault(null)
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
  await button('核对生成依据').click()
  await button('仅生成分镜设计').click()
  await button('保存生成依据').click()
  await button('确认改稿').click()
  await button('生成剩余分镜（1 场）').waitFor()
  assert.deepEqual((await deleted.read()).runs.map(run => run.task_id), [body.task_ids[0]])
  assert.deepEqual(errors, [])
  console.log('Storyboard availability passed')
} catch (error) {
  console.error(output, await page?.locator('body').innerText())
  throw error
} finally { await cleanup() }
