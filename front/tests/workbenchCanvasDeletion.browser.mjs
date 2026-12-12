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
const output = await browserOutput('jellyfish-workbench-canvas-deletion-')
const api = 'http://127.0.0.1:8390', studio = api + '/api/v1/studio'
const backend = spawn('uv', ['run', '--no-sync', 'python', '-m', 'tests.generation_canvas_runtime_browser_server'], {
  cwd: join(root, '../backend'),
  env: { ...process.env, PYTHONPATH: join(root, '../backend'), UV_CACHE_DIR: '/tmp/jellyfish-uv-cache',
    CANVAS_BROWSER_MEDIA_STORAGE: join(output, 'media'), CANVAS_BROWSER_DATABASE: join(output, 'browser.sqlite'),
    CANVAS_BROWSER_PORT: '8390' },
  stdio: ['ignore', 'pipe', 'pipe'],
})
captureBackend(backend, output)
let server, browser
const cleanup = browserCleanup(() => ({ browser, server, backend }))
const json = { 'Content-Type': 'application/json' }
const request = async (url, method = 'GET', body) => {
  const response = await fetch(url, { method, headers: json, body: body && JSON.stringify(body) })
  assert.ok(response.ok, await response.clone().text())
  return (await response.json()).data
}
const base = studio + '/generation-canvases'
const canvasUrl = (id, suffix = '', owner = '') => `${base}/${id}${suffix}${owner ? `?project_id=${owner}` : ''}`
const rename = (canvas, name, requestId) => request(canvasUrl(canvas.id, '', canvas.project_id), 'PUT', {
  request_id: requestId, expected_revision: canvas.revision, document: { ...canvas.document, name },
})

try {
  for (let attempt = 0; ; attempt++) {
    if (backend.exitCode !== null || attempt >= 80) throw new Error('isolated backend did not start')
    try { if ((await fetch(base)).ok) break } catch {}
    await delay(250)
  }
  const ordinary = await request(base, 'POST', { name: '自由画布删除目标' })
  server = await createServer({ root, cacheDir: join(output, 'vite-cache'), server: {
    host: '127.0.0.1', port: 4390, strictPort: true, proxy: { '/api': api },
  } })
  await server.listen()
  browser = await chromium.launch({ headless: true, channel: process.env.PLAYWRIGHT_CHANNEL })
  const context = await browser.newContext({ viewport: { width: 1400, height: 900 } })
  await context.addInitScript(() => { window.__ENV = { BACKEND_URL: window.location.origin } })
  const page = await context.newPage()
  page.setDefaultTimeout(12000)
  const origin = 'http://127.0.0.1:4390'
  const free = id => origin + '/canvases/' + id
  const freeDelete = async () => {
    await page.getByRole('button', { name: '更多操作', exact: true }).click()
    await page.getByRole('button', { name: '删除画布', exact: true }).click()
  }
  const dialog = page.getByRole('dialog', { name: '删除画布' })
  const confirm = () => dialog.getByRole('button', { name: '确认删除' }).click()

  await page.goto(free(ordinary.id))
  await freeDelete()
  await dialog.getByText(/整张画布及其运行历史/).waitFor()
  await rename(ordinary, '自由入口并发保存', 'ordinary-concurrent')
  await confirm()
  await page.getByText('画布已保存新修订，请重新核对并确认删除').waitFor()
  assert.equal((await request(canvasUrl(ordinary.id, '', ''))).document.name, '自由入口并发保存')
} finally {
  await cleanup()
}
