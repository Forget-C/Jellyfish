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
const api = 'http://127.0.0.1:8788'
const backend = spawn(process.env.CANVAS_TEST_PYTHON || 'python3', ['-m', 'tests.generation_canvas_runtime_browser_server'], {
  cwd: join(root, '../backend'), env: { ...process.env, CANVAS_BROWSER_SCENE_OBJECTS: '1', CANVAS_BROWSER_STORYBOARD_REEXTRACT: '1', CANVAS_TEST_CONTEXT: '1', CANVAS_BROWSER_STORYBOARD_RECOVERY: '1',
    CANVAS_BROWSER_MEDIA_STORAGE: join(output, 'media'), PYTHONPATH: join(root, '../backend'), CANVAS_BROWSER_DATABASE: join(output, 'browser.sqlite'), CANVAS_BROWSER_PORT: '8788' }, stdio: ['ignore', 'pipe', 'pipe'],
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
  server = await createServer({ root, cacheDir: join(output, 'vite-cache'), server: { host: '127.0.0.1', port: 4788, strictPort: true, open: false, proxy: { '/api': api } } })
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
  const origin = 'http://127.0.0.1:4788'
  const query = '?project_id=canvas-project'
  const button = name => page.getByRole('button', { name, exact: true })
  const raw = '静候五秒。窗外大雨。'
  await request(chapters, 'POST', { id: 'queue', project_id: 'canvas-project', title: '改稿', index: 1, raw_text: raw })
  const source_version = Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(raw))).toString('hex')
  const llm = api + '/api/v1/llm'
  const settings = await request(llm + '/model-settings')
  const selectDefault = default_video_model_id => request(llm + '/model-settings', 'PUT', {
    default_text_model_id: settings.default_text_model_id, default_video_model_id,
  })
  await request(llm + '/models', 'POST', { id: 'alternate', category: 'video', name: 'viduq2-pro', provider_id: 'story-video-provider' })
  await request(llm + '/models/story-video-model', 'PATCH', { capability_profile: {
    video_modes: { first_frame: { duration_by_resolution: { '720p': [5] } } },
  } })
  await selectDefault('alternate')
  const draft = crypto.randomUUID()
  const url = origin + '/projects/canvas-project?tab=chapters&canvases=queue&draft=' + draft
  const path = chapters + '/queue/storyboard-drafts/' + draft
  const scenes = [{ id: 'opening', title: '开场', span: { start: 0, end: 5 } }]
  const read = () => request(path + query)
  await request(path + query, 'PUT', { revision: 0, stage: 'division', scenes, source_version })
  await page.goto(url)
  await button('确认本次划分').waitFor()
  assert.equal((await selectDefault('story-video-model')).default_video_model_id, 'story-video-model')
  await button('确认本次划分').click()
  await button('确认离开').click()
  await button('核对生成依据').waitFor()
  assert.equal((await read()).contexts.opening?.model_id, 'story-video-model')

  await selectDefault('alternate')
  const other = await browser.newPage({ viewport: { width: 390, height: 800 } })
  other.setDefaultTimeout(12000)
  await other.addInitScript(() => { window.__ENV = { BACKEND_URL: window.location.origin } })
  await other.goto(url)
  await other.getByText('viduq2', { exact: true }).waitFor()
  await other.close()
  await page.getByRole('term').filter({ hasText: '目标视频模型' }).waitFor()
  await page.getByText(/首帧.*720p.*秒/).first().waitFor()
  await page.getByText(/规划.*预设视频生成卡.*不会生成视频/).waitFor()
  await button('核对生成依据').click()
  await button('仅生成分镜设计').click()
  await page.getByText(/预计时长.*不创建视频生成卡/).waitFor()
  await button('保存生成依据').click()
  await button('核对生成依据').waitFor()
  const both = [...scenes, { id: 'rain', title: '雨景', span: { start: 5, end: 10 } }]
  const configure = { stage: 'configure', source_version, scenes: both }
  const added = await request(path + query, 'PUT', { ...configure, revision: (await read()).revision })
  assert.equal(added.contexts.opening.model_id, null)
  assert.equal(added.contexts.rain.model_id, 'story-video-model')

  await page.reload()
  await button('开始生成（2 场）').click()
  await button('创建画布').waitFor()
  const generated = await read()
  assert.deepEqual(generated.runs.map(run => run.context.model_id), [null, 'story-video-model'])
  await button('创建画布').click()
  await page.waitForURL('**/canvases/' + generated.canvas_id)
  const { document } = await request(api + '/api/v1/studio/generation-canvases/' + generated.canvas_id + query)
  const [opening, rain] = document.storyboard.shots
  assert.equal(opening.estimated_seconds, 5)
  assert.deepEqual(opening.model_card_ids, [])
  const videos = document.cards.filter(card => card.type === 'model.video')
  assert.deepEqual(videos.map(card => card.id), rain.model_card_ids)
  assert.deepEqual(videos.map(card => card.model_id), ['story-video-model'])
  const tasks = await request(api + '/api/v1/film/tasks' + query)
  assert.equal(tasks.items.filter(task => task.task_kind === 'directing_storyboard').length, 2)
  assert.ok(!tasks.items.some(task => task.task_kind === 'video_generation'))

  const confirmAnother = async expected => {
    const id = crypto.randomUUID()
    const endpoint = chapters + '/queue/storyboard-drafts/' + id + query
    await request(endpoint, 'PUT', { ...configure, scenes, revision: 0 })
    await page.goto(origin + '/projects/canvas-project?tab=chapters&canvases=queue&draft=' + id)
    await button('核对生成依据').waitFor()
    await page.getByText(expected, { exact: true }).waitFor()
    return endpoint
  }
  await confirmAnother('viduq2-pro')
  await selectDefault(null)
  const design = await confirmAnother('仅生成分镜设计')
  await selectDefault('story-video-model')
  const kept = await request(design, 'PUT', { ...configure, revision: (await request(design)).revision })
  assert.equal(kept.contexts.rain?.model_id ?? null, null)
  await request(llm + '/providers/story-video-provider', 'PATCH', { status: 'disabled' })
  assert.equal((await request(llm + '/model-settings')).default_video_model_id, 'story-video-model')
  await confirmAnother('仅生成分镜设计')
  assert.deepEqual(errors, [])
} catch (error) {
  console.error(output, await page?.locator('body').innerText())
  throw error
} finally {
  await cleanup()
}
