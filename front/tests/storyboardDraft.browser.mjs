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
const api = 'http://127.0.0.1:8593'
const backend = spawn(process.env.CANVAS_TEST_PYTHON || 'python3', ['-m', 'tests.directing.workbench_division_browser_server'], {
  cwd: join(root, '../backend'), env: { ...process.env, PYTHONPATH: join(root, '../backend'), CANVAS_BROWSER_DATABASE: join(output, 'browser.sqlite'), DIVISION_FIXTURE_DELAY: '3', CANVAS_BROWSER_PORT: '8593' }, stdio: ['ignore', 'pipe', 'pipe'],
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
  server = await createServer({ root, cacheDir: join(output, 'vite-cache'), server: { host: '127.0.0.1', port: 4593, strictPort: true, open: false, proxy: { '/api': api } } })
  await server.listen()
  browser = await chromium.launch({ headless: true, channel: process.env.PLAYWRIGHT_CHANNEL || 'chrome' })
  page = await browser.newPage({ viewport: { width: 1366, height: 768 } })
  page.setDefaultTimeout(12000)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.addInitScript(() => { window.__ENV = { BACKEND_URL: window.location.origin } })
  const chapters = api + '/api/v1/studio/chapters'
  const chapter = { id: 'chapter-a', project_id: 'canvas-project', title: '清晨', index: 1, raw_text: '' }
  const create = await fetch(chapters, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(chapter) })
  assert.ok(create.ok, await create.text())
  await page.goto('http://127.0.0.1:4593/projects/canvas-project?tab=chapters')
  const button = name => page.getByRole('button', { name, exact: true })
  await button('画布').click()
  const drawer = page.getByRole('dialog').filter({ hasText: '新建画布' })
  const start = async () => {
    await button('新建画布').click()
    await page.getByRole('menuitem', { name: '生成分镜' }).click()
  }
  await start()
  await drawer.getByRole('button', { name: '编辑原文' }).click()
  const source = '🌧雨。晴。'
  await page.getByLabel('章节原文', { exact: true }).fill(source)
  await button('保存').click()
  await drawer.getByRole('button', { name: '生成分镜' }).click()
  const select = async () => {
    await page.getByLabel('键盘／触屏选择').locator('xpath=ancestor::label').click()
    const input = page.getByLabel('键盘或触屏选择原文')
    assert.equal(await input.inputValue(), source)
    await input.press('Home')
    for (let i = 0; i < 3; i++) await input.press('Shift+ArrowRight')
    await button('添加场次').click()
  }
  await page.getByText('还没有场次').waitFor()
  const flow = page.getByRole('dialog', { name: /生成分镜.*清晨/ })
  assert.equal(await flow.count(), 1)
  assert.equal(new URL(page.url()).pathname, '/projects/canvas-project')
  assert.ok((await flow.boundingBox()).width > 720)
  assert.ok(await button('分镜配置').isDisabled())
  assert.ok(await button('分镜生成').isDisabled())
  const confirm = await button('确认本次划分').boundingBox()
  assert.ok(confirm.y + confirm.height <= (await page.getByLabel('完整章节原文').boundingBox()).y)
  await page.screenshot({ path: join(output, 'flow-desktop.png') })
  await page.setViewportSize({ width: 375, height: 768 })
  await page.waitForFunction(() => document.querySelector('[role=dialog]').clientWidth <= 375)
  assert.ok(await flow.evaluate(el => el.scrollWidth <= el.clientWidth))
  await page.screenshot({ path: join(output, 'flow-mobile.png') })
  await page.setViewportSize({ width: 1366, height: 768 })
  assert.ok(await button('确认本次划分').isDisabled())
  const list = chapters + '/chapter-a/canvases?project_id=canvas-project'
  const direct = await fetch(list + '&request_id=' + crypto.randomUUID(), { method: 'POST' })
  assert.equal(direct.ok, true)
  const { data: saved } = await direct.json()
  await page.getByLabel('画布名称').fill('第一套')
  await select()
  await button('确认本次划分').click()
  await page.getByText(/未覆盖.*晴。/).waitFor()
  await button('继续划分').click()
  await button('确认本次划分').click()
  await button('确认离开').click()
  await button('核对生成依据').waitFor()
  await page.getByRole('dialog').getByText('🌧雨。', { exact: true }).waitFor()
  await page.reload()
  await button('核对生成依据').waitFor()
  await page.getByRole('dialog').getByText('🌧雨。', { exact: true }).waitFor()
  const first = new URL(page.url()).searchParams.get('draft')
  assert.ok(first)
  await button('返回').click()
  await start()
  await page.getByText('还没有场次').waitFor()
  await page.getByLabel('画布名称').fill('第二套')
  await button('保存进度').click()
  await button('确认离开').click()
  await drawer.getByText('创建中', { exact: true }).waitFor()
  await page.reload()
  await drawer.getByRole('link', { name: saved.document.name }).waitFor()
  assert.equal(await drawer.getByRole('link').count(), 1)
  const { data: formal } = await (await fetch(list)).json()
  assert.equal(formal.pagination.total, 1)
  assert.equal(formal.items[0].id, saved.id)
  assert.equal((await (await fetch(chapters + '?project_id=canvas-project')).json()).data.items[0].canvas_count, 1)
  await drawer.getByRole('button', { name: /第二套.*划分场次/ }).click()
  await page.getByText('还没有场次').waitFor()
  assert.equal(await page.getByLabel('画布名称').inputValue(), '第二套')
  await button('返回').click()
  await drawer.getByRole('button', { name: /第一套.*配置分镜/ }).click()
  await button('核对生成依据').waitFor()
  await page.getByRole('dialog').getByText('🌧雨。', { exact: true }).waitFor()
  assert.equal(new URL(page.url()).searchParams.get('draft'), first)
  const address = chapters + '/chapter-a/storyboard-drafts/' + first + '?project_id=canvas-project'
  const { data: { raw_text, id, ...payload } } = await (await fetch(address)).json()
  assert.equal(raw_text, source)
  assert.equal(id, first)
  assert.equal((await fetch(address.replace('canvas-project', 'other-project'))).status, 404)
  const [scene] = payload.scenes
  for (const scenes of [[], [scene, { ...scene, id: 'duplicate' }], [{ ...scene, span: { start: 0, end: 6 } }]]) {
    const response = await fetch(address, { method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...payload, scenes }) })
    assert.equal(response.status, 422)
  }
  await button('返回').click()
  const updated = await fetch(chapters + '/chapter-a', { method: 'PATCH', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ raw_text: '前厅点灯。后院下雨。' }) })
  assert.ok(updated.ok)
  await page.reload()
  await start()
  await page.getByLabel('画布名称').fill('智能方案')
  let acceptedTask
  await page.route('**/storyboard-drafts/*/analysis?*', async route => {
    const response = await route.fetch()
    assert.ok(response.ok())
    acceptedTask = (await response.json()).data.task_id
    await route.abort()
  }, { times: 1 })
  const replay = page.waitForResponse(response => response.request().method() === 'POST' && response.url().includes('/analysis?'))
  await button('智能划分').click()
  assert.equal((await (await replay).json()).data.task_id, acceptedTask)
  await page.getByText('正在智能划分').waitFor()
  await button('返回').click()
  await page.reload()
  await button('更多 · 智能方案').click()
  await page.getByRole('menuitem', { name: '重命名' }).click()
  await page.getByLabel('新名称').fill('已改名的智能方案')
  await button('保存名称').click()
  await drawer.getByRole('button', { name: /已改名的智能方案.*(正在智能划分|待确认划分)/ }).click()
  await page.getByText('待确认划分').waitFor()
  await page.reload()
  await page.getByText('待确认划分').waitFor()
  await page.getByText(acceptedTask).waitFor()
  assert.equal(await page.getByLabel('场次名称').count(), 2)
  const titles = page.getByLabel('场次名称')
  assert.equal(await titles.first().inputValue(), 'AI 前厅')
  assert.equal(await titles.last().inputValue(), 'AI 后院')
  await titles.first().fill('点灯')
  await button('确认本次划分').click()
  await page.getByRole('dialog').getByText('点灯', { exact: true }).waitFor()
  await button('返回').click()
  await drawer.getByRole('button', { name: /第二套.*划分场次/ }).click()
  await page.getByText('还没有场次').waitFor()
  await button('返回').click()
  await drawer.waitFor()
  await page.goto('http://127.0.0.1:4593/projects/canvas-project?tab=dashboard')
  await button('画布').click()
  await start()
  await flow.waitFor()
  assert.equal(new URL(page.url()).searchParams.get('tab'), 'dashboard')
  await page.keyboard.press('Escape')
  await drawer.waitFor()
  await page.waitForFunction(() => document.activeElement?.textContent === '新建画布')
  await page.keyboard.press('Escape')
  await drawer.waitFor({ state: 'hidden' })
  await page.getByRole('heading', { name: '项目概览' }).waitFor()
  assert.deepEqual(errors, [])
  console.log('Storyboard draft passed')
} catch (error) {
  console.log(await page?.locator('body').innerText(), output)
  throw error
} finally { await cleanup() }
