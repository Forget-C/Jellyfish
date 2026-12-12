import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import { createServer } from 'vite'
import { browserOutput, browserCleanup, captureBackend } from './browser-runtime.mjs'
import { openCanvasCard, closeCanvasDetails } from './generationCanvasWorkbench.browser-helpers.mjs'

const { chromium } = createRequire(import.meta.url)('playwright')
const root = fileURLToPath(new URL('..', import.meta.url))
const output = await browserOutput('jellyfish-canvas-requirements-')
const api = 'http://127.0.0.1:8817'
const base = `${api}/api/v1/studio/generation-canvases`
const json = { 'Content-Type': 'application/json' }
const backend = spawn('uv', ['run', '--no-sync', 'python', '-m', 'tests.generation_canvas_runtime_browser_server'], {
  cwd: join(root, '../backend'),
  env: { ...process.env, PYTHONPATH: join(root, '../backend'), UV_CACHE_DIR: '/tmp/jellyfish-uv-cache',
    CANVAS_BROWSER_DATABASE: join(output, 'browser.sqlite'), CANVAS_BROWSER_PORT: '8817' },
  stdio: ['ignore', 'pipe', 'pipe'],
})
captureBackend(backend, output)
let server, browser, page
const cleanup = browserCleanup(() => ({ browser, server, backend }))
try {
  for (let attempt = 0; ; attempt++) {
    assert.ok(attempt < 80 && backend.exitCode === null, 'isolated backend ready')
    try { if ((await fetch(base)).ok) break } catch {}
    await delay(250)
  }
  server = await createServer({ root, cacheDir: join(output, 'vite-cache'),
    server: { host: '127.0.0.1', port: 4817, strictPort: true, open: false, proxy: { '/api': api } } })
  await server.listen()
  browser = await chromium.launch({ headless: true, channel: process.env.PLAYWRIGHT_CHANNEL })
  const context = await browser.newContext({ hasTouch: true, viewport: { width: 1440, height: 1000 } })
  page = await context.newPage()
  page.setDefaultTimeout(12000)
  await context.addInitScript(() => { window.__ENV = { BACKEND_URL: window.location.origin } })
  const canvas = (await (await fetch(base, { method: 'POST', headers: json, body: JSON.stringify({ name: '长要求列表' }) })).json()).data
  const url = base + '/' + canvas.id
  const items = Array.from({ length: 14 }, (_, index) => ({
    id: 'row' + index, content: index === 13 ? '' : '第' + (index + 1) + '处动作', enabled: index !== 1, source: '原文第' + (index + 1) + '行',
  }))
  const seed = await fetch(url, { method: 'PUT', headers: json, body: JSON.stringify({
    request_id: 'seed', expected_revision: 0, document: { ...canvas.document,
      cards: [{ id: 'review', type: 'review.check', acceptance_requirements: items }] },
  }) })
  assert.ok(seed.ok, await seed.text())
  await page.goto('http://127.0.0.1:4817/canvases/' + canvas.id)
  const dialog = await openCanvasCard(page, 'review')
  await dialog.getByRole('tab', { name: '验收要求' }).click()
  const add = dialog.getByRole('button', { name: '添加要求' })
  const row = index => dialog.getByRole('textbox', { name: '要求内容 ' + index, exact: true })
  assert.equal(await dialog.locator('footer').getByRole('button', { name: '添加要求' }).count(), 1)
  await dialog.getByText('启用 12 条 · 共 14 条').waitFor()
  const list = dialog.getByRole('tabpanel', { name: '验收要求' }).locator('.canvas-editor-tab-page')
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 1000 })
    await page.locator(`.generation-card-editor:visible[data-narrow="${width === 390}"]`).waitFor()
    const position = await add.boundingBox()
    for (const ratio of [0, .5, 1]) {
      await list.evaluate((node, fraction) => { node.scrollTop = node.scrollHeight * fraction }, ratio)
      assert.deepEqual(await add.boundingBox(), position)
      if (width === 390) await add.tap()
      else await add.click()
      await row(15).waitFor()
      await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === '要求内容 15')
      assert.equal(await row(16).count(), 0)
    }
    await page.screenshot({ path: join(output, `requirement-list-${width}.png`) })
  }
  await row(15).fill('新的要求')
  await row(15).fill('')
  await add.click()
  await row(16).waitFor()
  await dialog.getByRole('switch', { name: '启用' }).last().click()
  await add.click()
  await row(17).waitFor()
  await dialog.getByRole('button', { name: '撤销', exact: true }).click()
  assert.equal(await row(17).count(), 0)
  await page.setViewportSize({ width: 1440, height: 1000 })
  const more = dialog.getByRole('button', { name: '更多操作：要求内容 1', exact: true })
  assert.equal(await more.count(), 1)
  await more.click()
  await page.getByRole('menuitem', { name: '下移' }).click()
  assert.equal(await row(2).inputValue(), '第1处动作')
  await dialog.getByText('来源：原文第1行', { exact: true }).waitFor()
  const height = (await row(2).boundingBox()).height
  await row(2).fill('沿墙慢慢前行。'.repeat(40))
  assert.ok((await row(2).boundingBox()).height > height)
  await dialog.getByRole('button', { name: '更多操作：要求内容 2', exact: true }).click()
  await page.getByRole('menuitem', { name: '删除' }).click()
  assert.equal(await row(2).inputValue(), '第3处动作')
  await dialog.getByRole('button', { name: '撤销', exact: true }).click()
  assert.equal(await row(2).inputValue(), '沿墙慢慢前行。'.repeat(40))
  await closeCanvasDetails(page)
  await page.getByRole('button', { name: '保存画布', exact: true }).click()
  await page.getByLabel('画布保存状态').getByText('已保存', { exact: true }).waitFor()
  const stored = (await (await fetch(url)).json()).data.document.cards[0].acceptance_requirements
  assert.equal(stored[1].id, 'row0')
  assert.equal(stored[1].source, '原文第1行')
  await page.reload()
  await openCanvasCard(page, 'review')
  await dialog.getByRole('tab', { name: '验收要求' }).click()
  assert.equal(await row(2).inputValue(), '沿墙慢慢前行。'.repeat(40))
  const saveUrl = value => value.pathname.endsWith('/generation-canvases/' + canvas.id)
  await page.route(saveUrl, route => route.request().method() === 'PUT' ? route.fulfill({ status: 503, json: {} }) : route.continue())
  await row(2).fill('重试后保留')
  await dialog.getByText(/保存失败|请求结果未知/).waitFor()
  await page.unroute(saveUrl)
  await dialog.getByRole('button', { name: '重试保存' }).click()
  await page.getByLabel('画布保存状态').getByText('已保存', { exact: true }).waitFor()
  assert.equal((await (await fetch(url)).json()).data.document.cards[0].acceptance_requirements[1].content, '重试后保留')
  const legacy = (await (await fetch(base, { method: 'POST', headers: json, body: JSON.stringify({ name: '旧要求' }) })).json()).data
  const imported = await fetch(api + '/test/history/criterion/' + legacy.id, { method: 'POST' })
  assert.ok(imported.ok, await imported.text())
  await page.goto('http://127.0.0.1:4817/canvases/' + legacy.id)
  const reopened = await openCanvasCard(page, 'legacy')
  await reopened.getByRole('tab', { name: '验收要求' }).click()
  assert.equal(await row(1).inputValue(), '@视频1 左手握伞')
  await reopened.getByText('旧卡限制与来源（仅供回看，不参与验收）').click()
  await reopened.getByText(/夜间有效/).waitFor()
  await reopened.getByText(/第三章原文/).waitFor()
  assert.equal(await reopened.locator('input[value=夜间有效], textarea:has-text("夜间有效")').count(), 0)
} catch (error) {
  await page?.screenshot({ path: join(output, 'failure.png') }).catch(() => {})
  throw error
} finally {
  await cleanup()
}
