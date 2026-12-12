import { createHash } from 'node:crypto'
import { openCanvasSettings, renameFreeCanvas } from './generationCanvasWorkbench.browser-helpers.mjs'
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
const api = 'http://127.0.0.1:8591'
const backend = spawn(process.env.CANVAS_TEST_PYTHON || 'python3', ['-m', 'tests.generation_canvas_browser_server'], {
  cwd: join(root, '../backend'), env: { ...process.env, PYTHONPATH: join(root, '../backend'), CANVAS_BROWSER_DATABASE: join(output, 'browser.sqlite'), CANVAS_BROWSER_MEDIA_STORAGE: join(output, 'media'), CANVAS_BROWSER_PORT: '8591' }, stdio: ['ignore', 'pipe', 'pipe'],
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
  server = await createServer({ root, cacheDir: join(output, 'vite-cache'), server: { host: '127.0.0.1', port: 4591, strictPort: true, open: false, proxy: { '/api': api } } })
  await server.listen()
  browser = await chromium.launch({ headless: true, channel: process.env.PLAYWRIGHT_CHANNEL || 'chrome' })
  page = await browser.newPage({ reducedMotion: 'reduce', viewport: { width: 1366, height: 768 } })
  page.setDefaultTimeout(12000)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.addInitScript(() => { window.__ENV = { BACKEND_URL: window.location.origin } })
  const chapters = api + '/api/v1/studio/chapters'
  const chapter = { id: 'chapter-a', project_id: 'canvas-project', title: '清晨', index: 1, raw_text: '' }
  const create = await fetch(chapters, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(chapter) })
  assert.ok(create.ok, await create.text())
  await page.goto('http://127.0.0.1:4591/projects/canvas-project?tab=chapters')
  const button = name => page.getByRole('button', { name, exact: true })
  await button('画布').click()
  const drawer = page.getByRole('dialog').filter({ hasText: '新建画布' })
  await drawer.getByText('暂无画布').waitFor()
  for (const width of [1366, 380]) {
    await page.setViewportSize({ width, height: 768 })
    await page.waitForFunction(w => Math.abs(document.querySelector('[role="dialog"]').getBoundingClientRect().width - w) < 2, Math.min(720, width))
    assert.ok((await button('新建画布').boundingBox()).y < (await drawer.boundingBox()).y + 100)
  }
  await page.keyboard.press('Escape')
  await drawer.waitFor({ state: 'hidden' })
  await page.setViewportSize({ width: 1366, height: 768 })
  await button('画布').click()
  await button('新建画布').click()
  await page.getByRole('menuitem', { name: '直接创建' }).click()
  await drawer.getByRole('button', { name: '编辑原文' }).click()
  const source = '清晨，窗外下着雨。她推开门。'
  await page.getByLabel('章节原文', { exact: true }).fill(source)
  await button('保存').click()
  const requests = []
  await page.route('**/chapters/chapter-a/canvases?**', async route => {
    if (route.request().method() !== 'POST') return route.continue()
    requests.push(new URL(route.request().url()).searchParams.get('request_id'))
    if (requests.length > 1) return route.continue()
    const result = await route.fetch()
    assert.ok(result.ok())
    await route.abort('failed')
  })
  await drawer.getByRole('button', { name: '直接创建' }).click()
  await drawer.getByText('核实创建结果').waitFor()
  await page.reload()
  await button('核实创建结果').click()
  await page.waitForURL(/projects\/canvas-project\/chapters\/chapter-a\/canvases\/[^/]+$/)
  assert.ok(requests[0])
  assert.deepEqual(requests, [requests[0], requests[0]])
  const card = page.locator('[data-card-id][aria-label="章节原文"]')
  const toggle = card.getByText('整章正文', { exact: true })
  await toggle.click()
  assert.equal(await card.getByText(source).isVisible(), false)
  await toggle.click()
  await card.getByText(source).waitFor()
  await card.press('Enter')
  const text = page.getByLabel('创作依据正文')
  assert.equal(await text.inputValue(), source)
  assert.equal(await text.evaluate(node => node.readOnly), true)
  await page.keyboard.press('Escape')
  await renameFreeCanvas(page, '雨夜_01%')
  const update = await fetch(chapters + '/chapter-a', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ raw_text: '新的版本。' }) })
  assert.ok(update.ok)
  await page.reload()
  await page.getByText('章节原文已变化，画布仍使用创建时的原文。').waitFor()
  await card.getByText(source).waitFor()
  await button('返回章节画布').click()
  await drawer.waitFor()
  await button('新建画布').click()
  await page.getByRole('menuitem', { name: '直接创建' }).click()
  await page.waitForURL(/projects\/canvas-project\/chapters\/chapter-a\/canvases\/[^/]+$/)
  assert.notEqual(requests[2], requests[0])
  await card.getByText('新的版本。').waitFor()
  const list = chapters + '/chapter-a/canvases?project_id=canvas-project'
  const summaries = await fetch(list)
  assert.equal(summaries.status, 200)
  const { data } = await summaries.json()
  assert.equal(data.pagination.total, 2)
  assert.equal(data.items.length, 2)
  assert.ok(data.items.every(item => item.name && item.updated_at && !item.document))
  assert.equal((await fetch(chapters + '/chapter-a/canvases?project_id=another')).status, 404)
  assert.equal((await (await fetch(chapters + '?project_id=canvas-project')).json()).data.items.find(c => c.id === 'chapter-a').canvas_count, 2)
  for (let i = 0; i < 9; i++) {
    const result = await fetch(list + '&request_id=' + crypto.randomUUID(), { method: 'POST' })
    assert.ok(result.ok)
  }
  const draftEdit = {
    source_version: createHash('sha256').update('新的版本。').digest('hex'),
    revision: 0, stage: 'division', scenes: [],
  }
  const createDraft = async (chapterId, name) => {
    const result = await fetch(chapters + '/' + chapterId + '/storyboard-drafts/' + crypto.randomUUID() + '?project_id=canvas-project', {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...draftEdit, name }),
    })
    assert.ok(result.ok, await result.text())
  }
  for (const name of ['雨夜_01%', '雨夜_01%备选', '晴天', '清晨草稿']) await createDraft('chapter-a', name)
  const other = await fetch(chapters, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...chapter, id: 'chapter-b', index: 2, title: '另一章', raw_text: '新的版本。' }) })
  assert.ok(other.ok)
  await createDraft('chapter-b', '雨夜_01%')
  await page.goto('http://127.0.0.1:4591/projects/canvas-project?tab=dashboard')
  await page.getByText('11 张画布', { exact: true }).waitFor()
  await button('画布').click()
  await drawer.waitFor()
  const links = drawer.getByRole('link')
  await links.nth(9).waitFor()
  assert.equal(await links.count(), 10)
  const drafts = drawer.getByRole('region', { name: '创建中' })
  await drafts.getByText('4', { exact: true }).waitFor()
  const hidden = drafts.getByText('雨夜_01%', { exact: true })
  assert.equal(await hidden.count(), 0)
  await drafts.getByRole('button', { name: '查看全部' }).click()
  await hidden.waitFor()
  await drafts.getByRole('button', { name: '收起' }).click()
  await hidden.waitFor({ state: 'hidden' })
  const search = drawer.getByRole('textbox', { name: '搜索画布名称' })
  await search.fill('雨夜_01%')
  await hidden.waitFor()
  await drafts.getByText('2', { exact: true }).waitFor()
  await drawer.getByRole('link', { name: '雨夜_01%' }).waitFor()
  assert.equal(await links.count(), 1)
  await search.fill('雨夜_01%%')
  await drawer.getByText('暂无画布').waitFor()
  await search.clear()
  await links.nth(9).waitFor()
  await drawer.getByTitle('2', { exact: true }).click()
  await page.setViewportSize({ width: 380, height: 768 })
  await drawer.getByText('2 / 2', { exact: true }).waitFor()
  assert.equal(await links.count(), 1)
  assert.equal(await drawer.getByRole('button', { name: '下一页', exact: true }).isDisabled(), true)
  await page.setViewportSize({ width: 1366, height: 768 })
  const original = await links.first().getAttribute('href')
  await links.first().press('Enter')
  const updatedName = '刚更新的方案' + '清晨窗外的雨'.repeat(18)
  const settings = await openCanvasSettings(page)
  await settings.getByRole('textbox', { name: '画布名称' }).fill(updatedName)
  const buffer = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGMwCFgAAAHUASELh2rEAAAAAElFTkSuQmCC', 'base64')
  await settings.getByLabel('上传画布封面').setInputFiles({ name: '封面.png', mimeType: 'image/png', buffer })
  await settings.getByRole('button', { name: '保存设置' }).click()
  await settings.waitFor({ state: 'hidden' })
  await button('返回章节画布').click()
  await drawer.getByRole('link', { name: '刚更新的方案' }).waitFor()
  assert.equal(await links.first().getAttribute('href'), original)
  const updated = drawer.getByRole('link', { name: updatedName, exact: true })
  await updated.and(page.locator(':focus')).waitFor()
  const cover = updated.locator('img')
  await cover.waitFor()
  await cover.evaluate(image => image.decode())
  assert.equal(await cover.evaluate(image => getComputedStyle(image).objectFit), 'cover')
  assert.equal((await cover.boundingBox()).width, 88)
  await page.setViewportSize({ width: 380, height: 768 })
  await drawer.getByText('1 / 2', { exact: true }).waitFor()
  assert.equal((await cover.boundingBox()).width, 72)
  assert.equal((await cover.boundingBox()).height, 36)
  assert.ok(await drawer.evaluate(node => node.scrollWidth <= node.clientWidth))
  const start = await updated.getByText(updatedName).boundingBox()
  assert.equal(start.x, (await links.nth(1).locator('strong').boundingBox()).x)
  for (const status of [403, 404, 0]) {
    await page.route('**/files/*/download', route => status ? route.fulfill({ status }) : route.abort(), { times: 1 })
    await page.reload()
    await updated.and(page.locator(':focus')).waitFor()
    await updated.locator('svg').waitFor()
    assert.equal(await cover.count(), 0)
    assert.equal((await updated.getByText(updatedName).boundingBox()).x, start.x)
  }
  await page.setViewportSize({ width: 1366, height: 768 })
  await page.keyboard.press('Escape')
  await page.getByRole('cell', { name: '11 张画布' }).waitFor()
  await button('工作台管理').or(button('划分场次')).first().waitFor()
  await page.getByRole('row').filter({ hasText: '11 张画布' }).getByRole('button', { name: '画布', exact: true }).click()
  await updated.press('Tab')
  await button('更多 · ' + updatedName).and(page.locator(':focus')).press('Enter')
  await page.getByRole('menuitem', { name: '重命名' }).click()
  const duplicate = await links.nth(1).getAttribute('aria-label')
  await page.getByLabel('新名称').fill(duplicate)
  await button('保存名称').click()
  await button('更多 · ' + duplicate).nth(1).waitFor()
  await page.reload()
  await button('更多 · ' + duplicate).nth(1).waitFor()
  const id = original.split('/').pop()
  const target = links.and(page.locator('a[href="' + original + '"]'))
  assert.equal(await target.getAttribute('aria-label'), duplicate)
  await target.locator('xpath=ancestor::li').getByRole('button', { name: /更多/ }).click()
  await page.getByRole('menuitem', { name: '删除画布' }).click()
  const entry = (await (await fetch(list)).json()).data.items.find(item => item.id === id)
  const changed = await fetch(chapters + '/chapter-a/canvases/' + id + '/name?project_id=canvas-project', {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: '其他窗口的新修订', expected_revision: entry.revision }),
  })
  assert.ok(changed.ok)
  await button('确认删除').click()
  await page.getByText(/画布已保存新修订/).waitFor()
  await page.reload()
  await button('更多 · 其他窗口的新修订').click()
  await page.getByRole('menuitem', { name: '删除画布' }).click()
  await button('确认删除').click()
  await page.getByRole('cell', { name: '10 张画布' }).waitFor()
  await target.waitFor({ state: 'detached' })
  assert.equal(await button('更多 · ' + duplicate).count(), 1)
  assert.deepEqual(errors, [])
  console.log('Chapter canvas journey passed')
} catch (error) {
  console.log(await page?.locator('body').innerText(), output)
  throw error
} finally { await cleanup() }
