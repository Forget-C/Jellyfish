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
const output = await browserOutput('jellyfish-workbench-chapter-tasks-')
const api = 'http://127.0.0.1:8398'
const project = 'canvas-project'
const chapter = 'chapter-task-migration'
const backendDirectory = join(root, '../backend')
const backend = spawn('uv', ['run', '--no-sync', 'python', '-m', 'tests.directing.workbench_division_browser_server'], {
  cwd: backendDirectory,
  env: { ...process.env, PYTHONPATH: backendDirectory, UV_CACHE_DIR: '/tmp/jellyfish-uv-cache',
    CANVAS_BROWSER_DATABASE: join(output, 'browser.sqlite'), CANVAS_BROWSER_PORT: '8398' },
  stdio: ['ignore', 'pipe', 'pipe'],
})
captureBackend(backend, output)
let server, browser
const cleanup = browserCleanup(() => ({ browser, server, backend }))
const read = async path => {
  const reply = await fetch(api + path)
  assert.ok(reply.ok, await reply.clone().text())
  return (await reply.json()).data
}

try {
  for (let attempt = 0; ; attempt++) {
    if (backend.exitCode !== null || attempt >= 80) throw new Error('isolated backend did not start')
    try { await read('/api/v1/studio/generation-canvases?project_id=' + project); break } catch {}
    await delay(250)
  }
  const raw = '前厅点灯。后院下雨。'
  const created = await fetch(api + '/api/v1/studio/chapters', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id: chapter, project_id: project, index: 0, title: '章节任务', raw_text: raw }),
  })
  assert.equal(created.status, 201, await created.clone().text())

  server = await createServer({ root, cacheDir: join(output, 'vite-cache'),
    server: { host: '127.0.0.1', port: 4398, strictPort: true, proxy: { '/api': api } } })
  await server.listen()
  browser = await chromium.launch({ headless: true, channel: process.env.PLAYWRIGHT_CHANNEL })
  const page = await browser.newPage({ viewport: { width: 1600, height: 960 } })
  page.setDefaultTimeout(10000)
  await page.addInitScript(() => { window.__ENV = { BACKEND_URL: window.location.origin } })
  await page.goto(`http://127.0.0.1:4398/projects/${project}/chapters/${chapter}/workbench-management?step=division`)

  const taskSubmission = suffix => page.waitForResponse(response => response.request().method() === 'POST'
    && response.url().endsWith(suffix))
  const receipt = async response => {
    const accepted = await response
    const body = await accepted.text()
    assert.equal(accepted.status(), 201, body)
    const { data } = JSON.parse(body)
    assert.ok(data.task_id)
    return data.task_id
  }

  await page.getByRole('button', { name: '智能划分' }).click()
  const confirmation = page.locator('.ant-modal-confirm').filter({ hasText: '确认智能划分？' })
  const divisionSubmission = taskSubmission('/division/tasks')
  await confirmation.getByRole('button', { name: '开始划分', exact: true }).click()
  const divisionId = await receipt(divisionSubmission)
  await page.getByText(/AI 生成 · 未保存/).waitFor()
  const divided = await read(`/api/v1/film/tasks/${divisionId}/result`)
  assert.deepEqual(divided.result.scenes.map(scene => scene.excerpt), ['前厅点灯。', '后院下雨。'])

  await page.getByRole('button', { name: '拍摄解释', exact: true }).click()
  const drawer = page.getByRole('dialog', { name: '本章拍摄解释' })
  const checkSubmission = taskSubmission('/shooting-checks/tasks')
  await drawer.getByRole('button', { name: 'AI 分析全文', exact: true }).click()
  const checkId = await receipt(checkSubmission)
  await page.getByRole('dialog', { name: '核对 AI 拍摄解释' }).getByText('点灯动作可以补充说明').waitFor()
  const report = await read(`/api/v1/studio/projects/${project}/directing/chapters/${chapter}/shooting-checks/${checkId}`)
  assert.equal(report.source_text, raw)
  assert.equal(report.report.issues[0].excerpt, '前厅点灯。')
  console.log('workbench chapter tasks browser passed', output)
} finally {
  await cleanup()
}
