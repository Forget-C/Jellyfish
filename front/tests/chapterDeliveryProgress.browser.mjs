import { createHash } from 'node:crypto'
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
const output = await browserOutput('jellyfish-delivery-progress-')
const api = 'http://127.0.0.1:8616', studio = `${api}/api/v1/studio`, origin = 'http://127.0.0.1:4616'
const project = 'canvas-project', chapter = 'delivery-progress-chapter'
const excerpt = '窗外大雨。'
const backend = spawn(process.env.CANVAS_TEST_PYTHON || 'python3', ['-m', 'tests.generation_canvas_runtime_browser_server'], {
  cwd: join(root, '../backend'), env: { ...process.env, PYTHONPATH: join(root, '../backend'),
    CANVAS_BROWSER_SCENE_OBJECTS: '1', CANVAS_BROWSER_MEDIA_STORAGE: join(output, 'media'),
    CANVAS_BROWSER_DATABASE: join(output, 'browser.sqlite'), CANVAS_BROWSER_PORT: '8616' }, stdio: ['ignore', 'pipe', 'pipe'],
})
captureBackend(backend, output)
let server, browser
const cleanup = browserCleanup(() => ({ browser, server, backend }))
const request = async (url, method = 'GET', body) => {
  const response = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) })
  assert.ok(response.ok, await response.clone().text())
  return (await response.json()).data
}
try {
  let ready = false
  for (let attempt = 0; attempt < 80; attempt++) {
    if (backend.exitCode !== null) throw new Error('isolated backend exited')
    try { if ((await fetch(`${studio}/generation-canvases`)).ok) { ready = true; break } } catch {}
    await delay(250)
  }
  assert.ok(ready)
  await request(`${studio}/chapters`, 'POST', { id: chapter, project_id: project, index: 0, title: '码头', raw_text: excerpt })
  server = await createServer({ root, cacheDir: join(output, 'vite-cache'), server: { host: '127.0.0.1', port: 4616, strictPort: true, proxy: { '/api': api } } })
  await server.listen()
  browser = await chromium.launch({ headless: true, channel: process.env.PLAYWRIGHT_CHANNEL || 'chrome' })
  const device = async () => {
    const page = await browser.newPage()
    page.setDefaultTimeout(15000)
    await page.addInitScript(() => { window.__ENV = { BACKEND_URL: window.location.origin } })
    return page
  }
  const page = await device()
  const base = studio + '/chapters/' + chapter
  const query = '?project_id=' + project
  const create = page.getByRole('button', { name: '创建画布', exact: true })
  for (const slow of [false, true]) {
    const id = crypto.randomUUID()
    const path = base + '/storyboard-drafts/' + id
    const name = slow ? '慢速交付' : '快速交付'
    const draft = await request(path + query, 'PUT', { revision: 0, name, stage: 'configure',
      source_version: createHash('sha256').update(excerpt).digest('hex'),
      scenes: [{ id: 'rain', title: '下雨', span: { start: 0, end: excerpt.length } }] })
    const state = await request(path + '/generate' + query, 'POST', { revision: draft.revision })
    const address = origin + '/projects/' + project + '?tab=chapters&canvases=' + chapter + '&draft=' + id
    await page.goto(address)
    await page.getByText('待创建画布', { exact: true }).waitFor()
    assert.ok(await page.getByLabel('画布名称').isEditable())
    const control = api + '/test/runtime-controls'
    if (slow) await request(control, 'POST', { pause_worker: true })
    const submitted = page.waitForResponse(res => res.url().includes('/deliver?'))
    await create.click()
    const response = await submitted
    assert.ok(response.ok(), await response.text())
    const canvas = '**/canvases/' + state.canvas_id
    if (!slow) {
      const destination = await Promise.race([
        page.waitForURL(canvas).then(() => 'canvas'),
        page.getByText('正在创建画布…', { exact: true }).waitFor().then(() => 'progress'),
      ])
      assert.equal(destination, 'canvas')
      assert.equal((await request(base + '/canvases' + query)).pagination.total, 1)
      continue
    }
    const readOnly = async tab => {
      await tab.getByText('正在创建画布…', { exact: true }).first().waitFor()
      assert.ok(!await tab.getByLabel('画布名称').isEditable())
      assert.equal(await tab.getByRole('button', { name: '接管编辑' }).count(), 0)
      assert.equal(await tab.getByRole('button', { name: '创建画布', disabled: false }).count(), 0)
    }
    await readOnly(page)
    const current = await request(path + query)
    assert.ok(current.delivering && !current.delivered)
    const headers = { 'Content-Type': 'application/json', 'X-Storyboard-Window': response.request().headers()['x-storyboard-window'] }
    for (const [route, body] of [['editor', { action: 'take', epoch: 1 }],
      ['abandonment', { revision: current.revision, active: 0, completed: 1, has_results: true }],
      ['deliver', response.request().postDataJSON()]]) {
      assert.equal((await fetch(path + '/' + route + query, { method: 'POST', headers, body: JSON.stringify(body) })).status, 409)
    }
    await page.reload()
    await readOnly(page)
    await page.getByRole('button', { name: '返回', exact: true }).click()
    const entry = page.getByRole('button', { name: /慢速交付.*正在创建画布/ })
    await entry.waitFor()
    assert.equal(await page.getByRole('button', { name: '更多 · 慢速交付' }).count(), 0)
    await entry.click()
    await readOnly(page)
    const other = await device()
    await other.goto(address)
    await readOnly(other)
    await page.getByRole('button', { name: '返回', exact: true }).click()
    await entry.waitFor()
    await request(control, 'POST', { pause_worker: false })
    await other.waitForURL(canvas)
    await page.getByRole('link', { name, exact: true }).waitFor()
    assert.equal((await request(base + '/canvases' + query)).pagination.total, 2)
    await page.goto(address + '&task=' + state.runs[0].task_id)
    await page.waitForURL(canvas)
  }
  console.log('Chapter delivery progress passed')
} catch (error) {
  console.error(output)
  throw error
} finally { await cleanup() }
