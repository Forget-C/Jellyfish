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
const output = await browserOutput('jellyfish-storyboard-planning-')
const api = 'http://127.0.0.1:8404', studio = api + '/api/v1/studio'
const project = 'canvas-project', chapter = 'workbench-planning'
const backend = spawn('uv', ['run', '--no-sync', 'python', '-m', 'tests.generation_canvas_runtime_browser_server'], {
  cwd: join(root, '../backend'),
  env: { ...process.env, PYTHONPATH: join(root, '../backend'), UV_CACHE_DIR: '/tmp/jellyfish-uv-cache',
    CANVAS_BROWSER_STORYBOARD_PLANNING: '1', CANVAS_BROWSER_DATABASE: join(output, 'browser.sqlite'), CANVAS_BROWSER_PORT: '8404' },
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
  const launch = async (name, modelId) => {
    await form.getByRole('textbox', { name: '画布名称' }).fill(name)
    const admitted = page.waitForResponse(response => response.request().method() === 'POST' && response.url().endsWith('/storyboards'))
    await form.getByRole('button', { name: '开始生成', exact: true }).click()
    const response = await admitted
    assert.ok(response.ok(), await response.text())
    assert.equal(response.request().postDataJSON().production_model_id, modelId)
    await drawer.getByRole('button', { name: '进入画布', exact: true }).waitFor()
    return (await response.json()).data
  }

  await origin.click()
  await form.getByText('viduq2', { exact: true }).waitFor()
  await page.screenshot({ animations: 'disabled', path: join(output, 'storyboard-default-model.png') })
  const defaulted = await launch('系统默认模型', 'planning-default')
  await drawer.getByText(/镜头 1 预计 10 秒/).waitFor()
  await page.screenshot({ animations: 'disabled', path: join(output, 'storyboard-split-summary.png') })
  const defaultCanvas = await readCanvas(defaulted.canvas_id)
  assert.deepEqual(defaultCanvas.document.storyboard.shots[0].segments.map(segment => segment.seconds), [5, 5])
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
  assert.equal(design.document.cards.find(card => card.type === 'model.video').model_id, null)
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
} finally {
  await cleanup()
}
