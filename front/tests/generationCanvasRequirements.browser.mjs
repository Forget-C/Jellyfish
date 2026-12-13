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
  await dialog.getByRole('tab', { name: '生成前检查', exact: true }).click()
  assert.equal(await dialog.getByText('请将生成卡或内容卡连接到本验收卡。').count(), 1)
  await dialog.getByRole('tab', { name: '验收要求' }).click()
  const add = index => dialog.getByRole('button', { name: '在要求 ' + index + ' 后添加', exact: true })
  const remove = index => dialog.getByRole('button', { name: '移除要求 ' + index, exact: true })
  const row = index => dialog.getByRole('textbox', { name: '要求内容 ' + index, exact: true })
  assert.equal(await dialog.locator('footer').getByRole('button', { name: '添加要求' }).count(), 0)
  await dialog.getByText('启用 12 条 · 共 14 条').waitFor()
  const list = dialog.getByRole('tabpanel', { name: '验收要求' }).locator('.canvas-editor-tab-page')
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 1000 })
    await page.locator(`.generation-card-editor:visible[data-narrow="${width === 390}"]`).waitFor()
    await dialog.evaluate(node => Promise.all(node.getAnimations({ subtree: true }).filter(item => item.effect?.getTiming().iterations === 1).map(item => item.finished.catch(() => {}))))
    await list.evaluate(node => new Promise(resolve => {
      node.scrollTop = 120
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
    }))
    const scrollTop = await list.evaluate(node => node.scrollTop)
    assert.ok(scrollTop > 0)
    await dialog.getByRole('tab', { name: '检查记录' }).click()
    await dialog.getByRole('tab', { name: '验收要求' }).click()
    assert.equal(await list.evaluate(node => node.scrollTop), scrollTop)
    for (const index of [1, 7, 14]) {
      if (width === 390) await add(index).tap()
      else await add(index).press('Enter')
      await page.waitForFunction(n => document.activeElement?.getAttribute('aria-label') === '要求内容 ' + n, index + 1)
      assert.equal(await row(index + 1).textContent(), '')
      if (index < 14) assert.equal(await row(index + 2).textContent(), '第' + (index + 1) + '处动作')
      await dialog.getByText('启用 12 条 · 共 15 条').waitFor()
      if (index === 7) {
        await row(8).fill('保存中的要求')
        const before = await list.evaluate(node => node.scrollTop)
        for (const name of ['产物验收', '检查记录', '验收要求']) {
          await dialog.getByRole('tab', { name }).click()
        }
        assert.equal(await row(8).textContent(), '保存中的要求')
        assert.equal(await list.evaluate(node => node.scrollTop), before)
        await row(8).focus()
        assert.ok(await row(8).evaluate(node => node.contains(document.activeElement)))
        await row(8).fill('')
      }
      await remove(index + 1).click()
      assert.equal(await row(15).count(), 0)
    }
    await page.screenshot({ path: join(output, `requirement-list-${width}.png`) })
  }
  await add(14).click()
  await row(15).fill('新的要求')
  await row(15).fill('')
  await add(15).click()
  await row(16).waitFor()
  await dialog.getByRole('switch', { name: '启用' }).last().click()
  await add(16).click()
  await row(17).waitFor()
  await dialog.getByRole('button', { name: '撤销', exact: true }).click()
  assert.equal(await row(17).count(), 0)
  await page.setViewportSize({ width: 1440, height: 1000 })
  const more = dialog.getByRole('button', { name: '更多操作：要求内容 1', exact: true })
  assert.equal(await more.count(), 1)
  await more.click()
  await page.getByRole('menuitem', { name: '下移' }).click()
  assert.equal(await row(2).textContent(), '第1处动作')
  await dialog.getByText('来源：原文第1行', { exact: true }).waitFor()
  const height = (await row(2).boundingBox()).height
  await row(2).fill('沿墙慢慢前行。'.repeat(40))
  await page.waitForFunction(previous => document.querySelector('[aria-label="要求内容 2"]').getBoundingClientRect().height > previous, height)
  await remove(2).click()
  assert.equal(await row(2).textContent(), '第3处动作')
  await dialog.getByRole('button', { name: '撤销', exact: true }).click()
  assert.equal(await row(2).textContent(), '沿墙慢慢前行。'.repeat(40))
  await closeCanvasDetails(page)
  await page.getByRole('button', { name: '保存画布', exact: true }).click()
  await page.getByLabel('画布保存状态').getByText('已保存', { exact: true }).waitFor()
  const stored = (await (await fetch(url)).json()).data.document.cards[0].acceptance_requirements
  assert.equal(stored[1].id, 'row0')
  assert.equal(stored[1].source, '原文第1行')
  await page.reload()
  await openCanvasCard(page, 'review')
  await dialog.getByRole('tab', { name: '验收要求' }).click()
  assert.equal(await row(2).textContent(), '沿墙慢慢前行。'.repeat(40))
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
  assert.equal(await row(1).textContent(), '@视频1 左手握伞')
  await reopened.getByText('旧卡限制与来源（仅供回看，不参与验收）').click()
  await reopened.getByText(/夜间有效/).waitFor()
  await reopened.getByText(/第三章原文/).waitFor()
  assert.equal(await reopened.locator('input[value=夜间有效], textarea:has-text("夜间有效")').count(), 0)
  const sample = (await (await fetch(base, { method: 'POST', headers: json, body: JSON.stringify({ name: '候选覆盖' }) })).json()).data
  const sampleUrl = base + '/' + sample.id
  const cards = [{ id: 'review', type: 'review.check' }, { id: 'images', type: 'model.image' },
    ...Array.from({ length: 18 }, (_, index) => ({ id: 'clip' + index, type: 'model.video' }))]
  const connect = async count => {
    const { document, revision } = (await (await fetch(sampleUrl)).json()).data
    const edges = cards.slice(1, count + 1).map(source => ({
      id: 'edge-' + source.id, source_card: source.id, source_port: 'check_basis', target_card: 'review', target_port: 'check_basis',
    }))
    const saved = await fetch(sampleUrl, { method: 'PUT', headers: json, body: JSON.stringify({
      request_id: 'connect-' + revision, expected_revision: revision, document: { ...document, cards: revision ? document.cards : cards,
        display_titles: { 'card:images': '雨夜' }, edges, input_order: { review: { check_basis: edges.map(edge => edge.id) } } },
    }) })
    assert.ok(saved.ok, await saved.text())
  }
  await connect(1)
  const submissions = []
  page.on('request', request => {
    if (request.method() === 'POST' && /checks|analysis|runs/.test(request.url())) submissions.push(request.url())
  })
  await page.route('**/studio/files/image-*/download*', route => route.fulfill({
    contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="2" height="2"></svg>',
  }))
  let renumbered = false
  await page.route('**/' + sample.id + '/cards/review/outputs*', async route => {
    const response = await route.fetch()
    const body = await response.json()
    const outputs = Array.from({ length: 4 }, (_, position) => ({
      source: { canvas_id: sample.id, card_id: 'images', port_id: 'image', position },
      token: '@图片' + (renumbered ? 4 - position : position + 1), modality: 'image', available: position !== 2, file_id: 'image-' + position,
    }))
    body.data.candidates.splice(0, 1, ...outputs)
    await route.fulfill({ response, json: body })
  })
  const openReview = async () => {
    await page.goto('http://127.0.0.1:4817/canvases/' + sample.id)
    await openCanvasCard(page, 'review')
    await dialog.getByRole('tab', { name: '验收要求' }).click()
    await dialog.getByRole('button', { name: /雨夜.*@图片1/ }).waitFor()
  }
  await openReview()
  const strip = dialog.getByRole('region', { name: '关联来源' })
  const used = strip.locator('.generation-material-adopted')
  assert.equal(await used.count(), 0)
  const first = dialog.getByRole('button', { name: '添加要求', exact: true })
  await first.click()
  await remove(1).click()
  await first.click()
  await row(1).fill('  ')
  assert.equal(await used.count(), 0)
  await row(1).fill('检查雨夜的光线')
  assert.equal(await used.count(), 4)
  const broken = strip.getByRole('button', { name: /@图片3/ })
  const issue = await broken.locator('.generation-material-reference-issue').boundingBox()
  const mark = await broken.locator('.generation-material-adopted').boundingBox()
  assert.ok(issue.x + issue.width < mark.x)
  await dialog.getByRole('button', { name: '关联目标 1 张' }).click()
  await page.getByRole('list', { name: '关联目标' }).getByText('雨夜').waitFor()
  await row(1).click()
  await page.getByLabel('画布保存状态').getByText('已保存', { exact: true }).waitFor()
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 1000 })
    await connect(19)
    await openReview()
    const toggle = dialog.getByRole('switch', { name: '启用', exact: true }).first()
    await toggle.click()
    assert.equal(await used.count(), 0)
    await toggle.click()
    assert.ok(await used.count() > 0)
    await strip.getByRole('button', { name: /素材更多/ }).click()
    const entries = page.locator('.canvas-association-list-item:visible')
    await entries.last().waitFor()
    assert.equal(await entries.count(), 22)
    assert.match(await entries.last().innerText(), /使用中.*尚无生成结果/s)
    await entries.last().click()
    await page.locator('.canvas-association-inspect:visible').getByText('尚无生成结果').waitFor()
    await page.keyboard.press('Escape')
    await page.getByLabel('画布保存状态').getByText('已保存', { exact: true }).waitFor()
    await connect(1)
    await openReview()
    await dialog.getByRole('button', { name: '关联目标 1 张' }).waitFor()
    assert.equal(await used.count(), 4)
  }
  await row(1).fill('检查雨夜的光线 ')
  await row(1).press('End')
  await row(1).dispatchEvent('compositionstart')
  await page.keyboard.insertText('@雨夜')
  await row(1).dispatchEvent('compositionend')
  const options = page.getByRole('listbox', { name: '引用候选' })
  await options.getByRole('option', { name: '@图片2' }).click()
  assert.equal(await used.count(), 1)
  await strip.getByRole('button', { name: /@图片2.*使用中/ }).waitFor()
  await page.keyboard.insertText(' @图片2')
  await options.getByRole('option', { name: '@图片2' }).waitFor()
  await page.keyboard.press('Enter')
  assert.equal(await row(1).locator('.generation-prompt-token').count(), 2)
  assert.equal(await used.count(), 1)
  await add(1).click()
  await row(2).fill('通用要求')
  assert.equal(await used.count(), 4)
  await dialog.getByRole('switch', { name: '启用', exact: true }).last().click()
  assert.equal(await used.count(), 1)
  await page.getByLabel('画布保存状态').getByText('已保存', { exact: true }).waitFor()
  renumbered = true
  await openReview()
  await row(1).locator('.generation-prompt-token').filter({ hasText: '@图片3' }).last().waitFor()
  const savedItems = (await (await fetch(sampleUrl)).json()).data.document.cards[0].acceptance_requirements
  assert.deepEqual(savedItems[0].document.segments.filter(part => part.kind === 'reference').map(part => part.source.position), [1, 1])
  assert.equal(await used.count(), 1)
  await add(2).click()
  await row(3).evaluate(destination => {
    const selection = window.getSelection(), range = document.createRange(), clipboardData = new DataTransfer()
    const source = document.querySelector('[aria-label="要求内容 1"]')
    range.selectNodeContents(source)
    selection.removeAllRanges()
    selection.addRange(range)
    source.dispatchEvent(new ClipboardEvent('copy', { clipboardData, bubbles: true }))
    destination.focus()
    range.selectNodeContents(destination)
    selection.removeAllRanges()
    selection.addRange(range)
    destination.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true }))
  })
  assert.equal(await row(3).locator('.generation-prompt-token').count(), 2)
  assert.equal(await used.count(), 1)
  await page.getByLabel('画布保存状态').getByText('已保存', { exact: true }).waitFor()
  const pasted = (await (await fetch(sampleUrl)).json()).data.document.cards[0].acceptance_requirements[2]
  assert.deepEqual(pasted.document.segments.filter(part => part.kind === 'reference').map(part => part.source.position), [1, 1])
  await page.setViewportSize({ width: 1440, height: 1000 })
  await closeCanvasDetails(page)
  const wire = page.locator('.generation-edges .canvas-edge-hit')
  await wire.press('Enter')
  await page.getByRole('button', { name: '断开此连接', exact: true }).click()
  await dialog.getByText('请先替换或移除验收要求中的引用').waitFor()
  await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === '要求内容 1')
  assert.equal(await wire.count(), 1)
  await row(1).fill('检查雨夜的光线')
  const warning = dialog.getByText('已移除最后一处引用，此要求将适用于全部关联目标。')
  await warning.waitFor()
  await dialog.getByRole('button', { name: '撤销', exact: true }).click()
  await warning.waitFor({ state: 'hidden' })
  assert.equal(await used.count(), 1)
  await row(1).fill('')
  assert.equal(await warning.count(), 0)
  await closeCanvasDetails(page)
  const sourceCard = page.locator('[data-card-id="images"]')
  await sourceCard.click({ position: { x: 18, y: 45 } })
  await sourceCard.press('Delete')
  await dialog.getByText('请先替换或移除验收要求中的引用').waitFor()
  await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === '要求内容 3')
  await closeCanvasDetails(page)
  await sourceCard.getByRole('button', { name: '卡片操作', exact: true }).click()
  await sourceCard.getByRole('button', { name: '选择多个', exact: true }).click()
  const extra = page.locator('[data-card-id="clip0"]')
  await extra.press('Enter')
  assert.equal(await extra.getAttribute('data-selected'), 'true')
  await sourceCard.press('Delete')
  await dialog.getByText('请先替换或移除验收要求中的引用').waitFor()
  await strip.getByRole('button', { name: /@图片3.*使用中/ }).click()
  await page.getByRole('button', { name: '断开候选连接', exact: true }).click()
  await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === '要求内容 3')
  await row(3).fill('只保留文字要求')
  await closeCanvasDetails(page)
  await wire.press('Enter')
  await page.getByRole('button', { name: '断开此连接', exact: true }).click()
  await wire.waitFor({ state: 'detached' })
  assert.deepEqual(submissions, [])
} catch (error) {
  await page?.screenshot({ path: join(output, 'failure.png') }).catch(() => {})
  throw error
} finally {
  await cleanup()
}
