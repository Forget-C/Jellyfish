import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import { browserOutput, browserCleanup, captureBackend } from './browser-runtime.mjs'

const { chromium } = createRequire(import.meta.url)('playwright')
const root = fileURLToPath(new URL('..', import.meta.url))
const output = await browserOutput('jellyfish-scene-canvas-legacy-routes-')
const api = 'http://127.0.0.1:8331', origin = 'http://127.0.0.1:4331'
const project = 'canvas-project', chapter = 'canvas-chapter'
const directing = `${api}/api/v1/studio/projects/${project}/directing`
const backend = spawn('uv', ['run', '--no-sync', 'python', '-m', 'tests.directing.scene_version_browser_server'], {
  cwd: join(root, '../backend'), env: { ...process.env, UV_CACHE_DIR: '/tmp/jellyfish-uv-cache',
    SCENE_BROWSER_TEST_DATABASE: join(output, 'browser.sqlite'), SCENE_BROWSER_TEST_PORT: '8331' },
  stdio: ['ignore', 'pipe', 'pipe'],
})
captureBackend(backend, output)
let server, browser, page
const cleanup = browserCleanup(() => ({ browser, server, backend }))
const request = async (url, method = 'GET', body) => {
  const response = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) })
  assert.ok(response.ok, await response.clone().text())
  return (await response.json()).data
}

try {
  let data
  for (let attempt = 0; attempt < 80; attempt++) {
    if (backend.exitCode !== null) throw new Error('isolated backend exited')
    try { data = await request(`${directing}/chapters/${chapter}`); break } catch {}
    await delay(250)
  }
  assert.ok(data)
  const sequence = data.sequences[0]
  const versions = `${directing}/sequences/${sequence.id}/versions`
  const versionId = 'retired-version'
  assert.equal((await fetch(versions)).status, 404)
  assert.equal((await fetch(`${versions}/${versionId}`)).status, 404)
  const chapters = `${origin}/projects/${project}?tab=chapters`
  const base = origin + '/projects/' + project + '/chapters/' + chapter
  server = await createServer({ root, cacheDir: join(output, 'vite-cache'), server: {
    host: '127.0.0.1', port: 4331, strictPort: true, proxy: { '/api': api },
  } })
  await server.listen()
  browser = await chromium.launch({ headless: true, channel: process.env.PLAYWRIGHT_CHANNEL })
  page = await browser.newPage({ viewport: { width: 1440, height: 960 } })
  page.setDefaultTimeout(15000)
  await page.addInitScript(() => { window.__ENV = { BACKEND_URL: window.location.origin } })
  const removedRequests = []
  page.on('request', req => {
    if (req.url().includes('/api/v1/studio/projects/' + project + '/directing/')) removedRequests.push(req.url())
  })
  for (const suffix of ['/workbench-management', '/sequences', '/storyboards/new', '/sequences/' + sequence.id]) {
    await page.goto(base + suffix)
    await page.getByText('404', { exact: true }).waitFor({ timeout: 5000 })
  }
  await page.goto(chapters + '&chapter=' + chapter + '&panel=assembly')
  await page.getByRole('button', { name: '画布', exact: true }).first().waitFor()
  assert.equal(await page.getByRole('button', { name: /工作台管理|划分场次|章节组合/ }).count(), 0)
  assert.deepEqual(removedRequests, [])
  assert.equal((await fetch(`${directing}/chapters/${chapter}/deliveries`)).status, 404)
  assert.equal((await fetch(`${directing}/sequences/${sequence.id}/deliveries`)).status, 404)
  console.log('retired routes verified', output)
} catch (error) {
  await page?.screenshot({ path: join(output, 'failure.png') }).catch(() => {})
  throw error
} finally {
  await cleanup()
}
