import assert from 'node:assert/strict'
import { createServer as createProbe } from 'node:net'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import { appendFileSync } from 'node:fs'
import { mkdir, mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { once } from 'node:events'

// 跟随浏览器当前的编辑窗口，接管后用新窗口核对同一草稿。
export function storyboardRequests(page, controls) {
  let windowId
  const observe = request => {
    windowId = request.headers()['x-storyboard-window'] || windowId
  }
  page.on('request', observe)
  const track = tab => {
    page.off('request', observe)
    page = tab
    windowId = undefined
    page.on('request', observe)
  }
  const headers = () => windowId ? { 'X-Storyboard-Window': windowId } : {}
  const send = async (url, data, method = data ? 'POST' : 'GET') => {
    if (method === 'PATCH' && /\/chapters\/[^/]+$/.test(new URL(url).pathname) && !('expected_basis_version' in data)) {
      data = { ...data, expected_basis_version: (await send(url)).basis_version }
    }
    const response = await page.request.fetch(url, { method, data, headers: headers() })
    if (!response.ok()) assert.fail(response.status() + ' ' + (await response.text()).slice(0, 500))
    const body = await response.json()
    return url === controls ? body : body.data
  }
  return { send, headers, track }
}

/** 统一入口分配证据目录；直接运行单文件时保留原有临时目录。 */
export async function browserOutput(prefix) {
  if (!process.env.JELLYFISH_BROWSER_OUTPUT) return mkdtemp(join(tmpdir(), prefix))
  const output = resolve(process.env.JELLYFISH_BROWSER_OUTPUT)
  await mkdir(output, { recursive: true })
  return output
}

/** 后端完整日志保留在证据中，不依赖失败分支是否打印内存日志。 */
export function captureBackend(backend, output) {
  for (const stream of [backend.stdout, backend.stderr]) stream.on('data', data => appendFileSync(join(output, 'backend.log'), data))
}

/** 正常完成、失败和中断共用同一清理；浏览器可能有独立进程组，先显式关闭。 */
export function browserCleanup(resources) {
  let pending
  const cleanup = () => pending ||= (async () => {
    const { browser, server, backend } = resources()
    try { await browser?.close() }
    finally {
      try { await server?.close() }
      finally {
        if (backend?.pid && backend.exitCode === null && backend.signalCode === null) {
          const closed = once(backend, 'close')
          backend.kill('SIGTERM')
          await closed
        }
      }
    }
  })()
  for (const [signal, code] of [['SIGINT', 130], ['SIGTERM', 143]]) process.once(signal, async () => {
    try { await cleanup() } finally { process.exit(code) }
  })
  return cleanup
}

const pollMs = 250

/** 并发建表时可设 CANVAS_BROWSER_MYSQL_STARTUP_MS=90000。默认仍等待 80 次，SQLite 不受影响。 */
export function browserStartupAttempts(env) {
  const value = env.CANVAS_BROWSER_MYSQL_STARTUP_MS
  if (value === undefined || !env.CANVAS_BROWSER_DATABASE_URL?.startsWith('mysql+aiomysql://')) return 80
  const ms = Number(value)
  assert.ok(Number.isSafeInteger(ms) && ms > 0, 'CANVAS_BROWSER_MYSQL_STARTUP_MS 必须是正整数')
  return Math.ceil(ms / pollMs)
}

/** 交付旅程各自启动真实 Worker 与独立数据库，多个设备只共享后端。 */
export async function chapterDeliveryRuntime({ prefix, port, apiPort, env }) {
  const settings = { ...process.env, ...env }
  const attempts = browserStartupAttempts(settings)
  const { chromium } = await import('playwright')
  const { createServer } = await import('vite')
  const root = fileURLToPath(new URL('..', import.meta.url))
  const output = await browserOutput(prefix)
  const api = 'http://127.0.0.1:' + apiPort
  const studio = api + '/api/v1/studio'
  const cwd = join(root, '../backend')
  // 其他用例的后端也可能响应同一路径，先排除端口已占用的情况。
  const probe = createProbe()
  probe.listen(apiPort, '127.0.0.1')
  await once(probe, 'listening')
  await new Promise(resolve => probe.close(resolve))
  const backend = spawn(process.env.CANVAS_TEST_PYTHON || 'python3', ['-m', 'tests.generation_canvas_runtime_browser_server'], {
    cwd, env: { ...settings, PYTHONPATH: cwd, CANVAS_BROWSER_SCENE_OBJECTS: '1',
      CANVAS_BROWSER_MEDIA_STORAGE: join(output, 'media'), CANVAS_BROWSER_DATABASE: join(output, 'browser.sqlite'),
      CANVAS_BROWSER_PORT: String(apiPort) }, stdio: ['ignore', 'pipe', 'pipe'],
  })
  const stopChild = () => { if (backend.exitCode === null && backend.signalCode === null) backend.kill('SIGTERM') }
  process.once('exit', stopChild)
  backend.once('close', () => process.off('exit', stopChild))
  captureBackend(backend, output)
  let server, browser
  const cleanup = browserCleanup(() => ({ browser, server, backend }))
  try {
    for (let attempt = 0; ; attempt++) {
      if (backend.exitCode !== null || attempt === attempts) throw new Error('isolated backend unavailable: ' + output)
      try { if ((await fetch(studio + '/generation-canvases')).ok) break } catch {}
      await delay(pollMs)
    }
    server = await createServer({ root, cacheDir: join(output, 'vite-cache'),
      server: { host: '127.0.0.1', port, strictPort: true, proxy: { '/api': api } } })
    await server.listen()
    browser = await chromium.launch({ headless: true, channel: process.env.PLAYWRIGHT_CHANNEL || 'chrome' })
    const device = async options => {
      const page = await browser.newPage(options)
      page.setDefaultTimeout(15000)
      // 文件和造型定位会打开新窗口，整个浏览器上下文都应走本轮代理。
      await page.context().addInitScript(() => { window.__ENV = { BACKEND_URL: window.location.origin } })
      return page
    }
    return { api, studio, origin: 'http://127.0.0.1:' + port, output, browser, device, cleanup }
  } catch (error) {
    await cleanup()
    throw error
  }
}


/** 通过新建页面提交章节，并从正式章节接口重新读取。 */
export async function createAndReadChapter(page, studio, send) {
  const created = page.waitForResponse(r => r.url().endsWith('/chapters') && r.request().method() === 'POST')
  await page.getByRole('button', { name: '创建并继续', exact: true }).click()
  const response = await (await created).json()
  assert.ok(response.data, JSON.stringify(response))
  const chapter = response.data
  const saved = await send(studio + '/chapters/' + chapter.id)
  return { chapter, saved }
}
