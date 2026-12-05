import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import { createServer } from 'vite'
import { browserCleanup, browserOutput, captureBackend } from './browser-runtime.mjs'
import { createStoryboardCanvas, storyboardCanvasApi, storyboardCanvasPath } from './storyboard-canvas-fixture.mjs'
import { openCanvasCard } from './generationCanvasWorkbench.browser-helpers.mjs'

const { chromium } = createRequire(import.meta.url)('playwright')
const root = fileURLToPath(new URL('..', import.meta.url))
const output = await browserOutput('jellyfish-canvas-model-options-')
const api = 'http://127.0.0.1:8687', ui = 'http://127.0.0.1:4687'
const base = `${api}/api/v1/studio/generation-canvases`, llm = `${api}/api/v1/llm`
const backend = spawn('uv', ['run', '--no-sync', 'python', '-m', 'tests.generation_canvas_runtime_browser_server'], {
  cwd: join(root, '../backend'), env: { ...process.env, UV_CACHE_DIR: '/tmp/jellyfish-uv-cache',
    CANVAS_BROWSER_DATABASE: join(output, 'browser.sqlite'), CANVAS_BROWSER_PORT: '8687' }, stdio: ['ignore', 'pipe', 'pipe'],
})
captureBackend(backend, output)
let server, browser
const cleanup = browserCleanup(() => ({ browser, server, backend }))
const request = async (url, method = 'GET', body) => {
  const response = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) })
  assert.ok(response.ok, await response.clone().text())
  return (await response.json()).data
}
const matches = path => response => response.ok() && new URL(response.url()).pathname.endsWith(path)
const candidatePath = '/generation-canvases/model-options'
const detailPath = id => `/generation-canvases/models/${id}/capability`
const defaultId = 'canvas-default-late', defaultName = 'zz-canvas-default-late'
const modelCard = model_id => ({ id: 'm', type: 'model.text', model_id, config: {},
  prompt: { segments: [{ id: 'prompt', kind: 'text', text: '保留原文' }] },
})

try {
  for (let attempt = 0; attempt < 80; attempt++) {
    if (backend.exitCode !== null) throw new Error('isolated backend exited')
    if (await fetch(base).then(response => response.ok, () => false)) break
    await delay(250)
  }
  for (const id of ['early-options', 'late-options']) {
    await request(`${llm}/providers`, 'POST', { id, name: id, provider_key: 'openai', api_key: 'fixture', base_url: 'https://fixture.test/v1' })
  }
  for (let index = 0; index < 25; index++) {
    const id = `aa-canvas-option-${String(index).padStart(2, '0')}`
    await request(`${llm}/models`, 'POST', { id, name: id, category: 'text', provider_id: 'early-options' })
  }
  await request(`${llm}/models`, 'POST', { id: defaultId, name: defaultName, category: 'text', provider_id: 'late-options' })
  const settings = await request(`${llm}/model-settings`)
  await request(`${llm}/model-settings`, 'PUT', { ...settings, default_text_model_id: defaultId })
  const free = await request(base, 'POST', { name: '自由画布选模' }), freeUrl = `${base}/${free.id}`
  const scene = await createStoryboardCanvas(base, '场次画布选模'), sceneUrl = storyboardCanvasApi(base, scene.id)
  for (const [canvas, url, id] of [[free, freeUrl, defaultId], [scene, sceneUrl, null]]) {
    await request(url, 'PUT', { request_id: 'seed', expected_revision: 0,
      document: { ...canvas.document, cards: [...canvas.document.cards, modelCard(id)] } })
  }
  server = await createServer({ root, cacheDir: join(output, 'vite-cache'), server: {
    host: '127.0.0.1', port: 4687, strictPort: true, hmr: false, proxy: { '/api': api },
  } })
  await server.listen()
  browser = await chromium.launch({ headless: true, channel: process.env.PLAYWRIGHT_CHANNEL })
  const page = await browser.newPage({ viewport: { width: 1440, height: 960 } })
  page.setDefaultTimeout(16000)
  await page.addInitScript(() => { window.__ENV = { BACKEND_URL: window.location.origin } })
  const candidateRequests = [], legacyRequests = []
  page.on('request', request => {
    const url = new URL(request.url())
    if (url.pathname.endsWith(candidatePath)) candidateRequests.push(url)
    if (url.pathname.endsWith('/llm/models')) legacyRequests.push(url)
  })
  const editor = page.locator('.wb-details:visible')
  const chooser = editor.getByRole('combobox', { name: '选择模型', exact: true })
  const popup = page.locator('.ant-select-dropdown:visible')
  const waitForCandidates = () => page.waitForResponse(matches(candidatePath))
  const firstRead = page.waitForResponse(matches(detailPath(defaultId)))
  void firstRead.catch(() => undefined)
  await page.goto(`${ui}/canvases/${free.id}`)
  await openCanvasCard(page, 'm')
  assert.equal(legacyRequests.length, 0, 'opening the canvas does not read the management list')
  assert.equal(candidateRequests.length, 0, 'opening the editor does not read a candidate page')
  await firstRead
  await editor.getByText(defaultName, { exact: true }).waitFor()
  const firstPage = waitForCandidates()
  await chooser.press('ArrowDown')
  const first = (await (await firstPage).json()).data
  assert.equal(first.items.length, 24)
  assert.ok(first.items.every(model => model.id !== defaultId))
  assert.equal(candidateRequests.length, 1)
  assert.deepEqual(candidateRequests[0].searchParams.getAll('category'), ['text'])
  assert.equal(candidateRequests[0].searchParams.has('purpose'), false)
  const secondPage = waitForCandidates()
  await chooser.press('ArrowUp')
  await popup.getByText('加载更多模型', { exact: true }).waitFor()
  await chooser.press('Enter')
  assert.ok((await (await secondPage).json()).data.items.some(model => model.id === defaultId))
  assert.equal(candidateRequests[1].searchParams.get('cursor'), first.next_cursor)
  const searched = waitForCandidates()
  await chooser.fill(defaultName)
  assert.deepEqual((await (await searched).json()).data.items.map(model => model.id), [defaultId])
  assert.equal(candidateRequests.length, 3)
  assert.equal(candidateRequests[2].searchParams.has('cursor'), false)
  const reselection = page.waitForResponse(matches(detailPath(defaultId)))
  await popup.getByText(defaultName, { exact: true }).last().click()
  await reselection
  await page.goto(`${ui}${storyboardCanvasPath(scene)}`)
  const sceneDefault = page.waitForResponse(matches(detailPath(defaultId)))
  await openCanvasCard(page, 'm')
  await sceneDefault
  await editor.getByText(defaultName, { exact: true }).waitFor()
  assert.equal(candidateRequests.length, 3, 'default model lookup is independent of candidate paging')
  await page.getByLabel('画布保存状态').getByText('已保存', { exact: true }).waitFor()
  assert.equal((await request(sceneUrl)).document.cards.find(card => card.id === 'm').model_id, defaultId)
  const scenePage = waitForCandidates()
  await chooser.press('ArrowDown')
  await scenePage
  assert.deepEqual(candidateRequests[3].searchParams.getAll('category'), ['text'])

  await request(`${llm}/providers/late-options`, 'PATCH', { status: 'disabled' })
  const currentScene = await request(sceneUrl)
  await request(sceneUrl, 'PUT', { request_id: 'clear-model', expected_revision: currentScene.revision,
    document: { ...currentScene.document, cards: currentScene.document.cards.map(card => card.id === 'm' ? modelCard(null) : card) } })
  await page.reload()
  await openCanvasCard(page, 'm')
  await editor.getByRole('alert').filter({ hasText: '默认模型不可用，请手动选择模型' }).waitFor()
  assert.equal((await request(sceneUrl)).document.cards.find(card => card.id === 'm').model_id, null)

  await page.goto(`${ui}/canvases/${free.id}`)
  await openCanvasCard(page, 'm')
  await editor.getByRole('alert').filter({ hasText: '所选模型的供应商已停用' }).waitFor()
  await editor.getByText(defaultName, { exact: true }).waitFor()
  assert.equal(await editor.getByRole('textbox', { name: '模型正文', exact: true }).textContent(), '保留原文')
  assert.equal((await request(freeUrl)).document.cards.find(card => card.id === 'm').model_id, defaultId)
  await request(`${llm}/providers`, 'POST', { id: 'timing-provider', name: 'timing', provider_key: 'vidu',
    api_key: 'fixture', base_url: 'https://fixture.test' })
  for (const name of ['viduq3-pro', 'viduq1']) {
    await request(`${llm}/models`, 'POST', { id: name, name, category: 'video', provider_id: 'timing-provider' })
  }
  const videoCanvas = await request(base, 'POST', { name: '主动换模' })
  const videoUrl = `${base}/${videoCanvas.id}`
  await request(videoUrl, 'PUT', { request_id: 'seed-video', expected_revision: videoCanvas.revision,
    document: { ...videoCanvas.document, cards: [{ id: 'shot', type: 'model.video', model_id: 'viduq3-pro',
      config: { seconds: 15 } }] } })
  const assistantWrites = []
  page.on('request', req => {
    if (req.method() === 'POST' && /assistant|chat\/sessions/.test(req.url())) assistantWrites.push(req.url())
  })
  await page.goto(`${ui}/canvases/${videoCanvas.id}`)
  await openCanvasCard(page, 'shot')
  await chooser.fill('viduq1')
  const savedSwitch = page.waitForResponse(response => response.ok() && response.request().method() === 'PUT'
    && new URL(response.url()).pathname.endsWith('/' + videoCanvas.id))
  await popup.locator('.ant-select-item-option-content').filter({ hasText: /^viduq1$/ }).click()
  await savedSwitch
  await page.getByLabel('画布保存状态').getByText('已保存', { exact: true }).waitFor()
  const switched = (await request(videoUrl)).document.cards[0]
  assert.equal(switched.model_id, 'viduq1')
  assert.equal(switched.config.seconds, 15)
  assert.deepEqual(assistantWrites, [])
  console.log('free and scene canvas selection uses scoped pages and current model details')
} finally { await cleanup() }
