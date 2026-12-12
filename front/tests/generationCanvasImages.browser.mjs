import { toggleRunHistory, openRunHistoryRecord } from './generationCanvasWorkbench.browser-helpers.mjs'
import { closeCanvasDetails, openModelInspection } from './generationCanvasWorkbench.browser-helpers.mjs'
import { browserOutput, browserCleanup, captureBackend } from './browser-runtime.mjs'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import { createServer } from 'vite'
const { chromium } = createRequire(import.meta.url)('playwright')
const root = fileURLToPath(new URL('..', import.meta.url))
const output = await browserOutput('jellyfish-generation-canvas-images-')
const api = 'http://127.0.0.1:8277', base = `${api}/api/v1/studio/generation-canvases`
const backend = spawn('uv', ['run', '--no-sync', 'python', '-m', 'tests.generation_canvas_images_browser_server'], {
  cwd: join(root, '../backend'), env: { ...process.env, PYTHONPATH: join(root, '../backend'), UV_CACHE_DIR: '/tmp/jellyfish-uv-cache', CANVAS_BROWSER_DATABASE: join(output, 'browser.sqlite'), CANVAS_BROWSER_MEDIA_STORAGE: join(output, 'media'), CANVAS_BROWSER_PORT: '8277' }, stdio: ['ignore', 'pipe', 'pipe'],
})
captureBackend(backend, output)
let server, browser, page
const cleanup = browserCleanup(() => ({ browser, server, backend }))
try {
  let ready = false
  for (let attempt = 0; attempt < 80; attempt++) {
    if (backend.exitCode !== null) throw new Error('isolated backend exited')
    try { if ((await fetch(base)).ok) { ready = true; break } } catch {}
    await delay(250)
  }
  assert.ok(ready, 'isolated backend ready')
  writeFileSync(join(output, 'openapi.json'), JSON.stringify(await (await fetch(`${api}/openapi.json`)).json()))
  server = await createServer({ root, server: { host: '127.0.0.1', port: 4277, strictPort: true, open: false, proxy: { '/api': api } } })
  await server.listen()
  browser = await chromium.launch({ headless: true, channel: process.env.PLAYWRIGHT_CHANNEL })
  page = await browser.newPage({ viewport: { width: 1440, height: 1000 } })
  page.setDefaultTimeout(12000)
  page.on('pageerror', error => console.log('PAGE ERROR', error.message))
  await page.addInitScript(() => { window.__ENV = { BACKEND_URL: window.location.origin } })
  const canvas = (await (await fetch(base, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: '多图与未完成成果' }) })).json()).data
  const document = { ...canvas.document, cards: [
    { id: 'm', type: 'model.image', model_id: 'canvas-image-model', prompt: { segments: [{ id: 'p', kind: 'text', text: '三张完整图片' }] }, config: { count: 3, target_ratio: '1:1', resolution_profile: 'standard' } },
    { id: 'text', type: 'content.text', text: 'Literal 图片3 [media:1]' },
    { id: 'consumer', type: 'model.image', model_id: 'canvas-image-model', prompt: { segments: [] }, config: { count: 3 } }],
    edges: [{ id: 'downstream', source_card: 'm', source_port: 'image', target_card: 'consumer', target_port: 'image' }, { id: 'text-edge', source_card: 'text', source_port: 'text', target_card: 'consumer', target_port: 'text' }], input_order: { consumer: { image: ['downstream'], text: ['text-edge'] } } }
  const seeded = await fetch(`${base}/${canvas.id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ request_id: 'seed', expected_revision: 0, document }) })
  assert.ok(seeded.ok, await seeded.text())
  await page.goto(`http://127.0.0.1:4277/canvases/${canvas.id}`)
  const open = async id => { await page.locator(`[data-card-id="${id}"]`).press('Enter'); await page.locator('.wb-details:not([hidden])').waitFor(); await openModelInspection(page) }
  await open('m')
  const card = page.locator('.wb-details:not([hidden])'), consumer = card
  const preview = page.getByRole('dialog', { name: '运行预检', exact: true })
  const control = async body => (await fetch(`${api}/test/image-controls`, body && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).json()
  const runtime = async () => (await (await fetch(`${base}/${canvas.id}/runtime`)).json()).data
  const start = async () => {
    await card.getByRole('button', { name: '预检运行', exact: true }).click()
    const received = page.waitForResponse(response => response.request().method() === 'POST' && new URL(response.url()).pathname.endsWith('/runs'))
    await preview.getByRole('button', { name: /^(?:仍然)?生成(?:文本|图片|视频)$/ }).click()
    return (await (await received).json()).data
  }
  const first = await start()
  const formal = card.getByRole('region', { name: '当前正式输出', exact: true })
  await formal.getByRole('button', { name: '预览输出 3', exact: true }).waitFor()
  const original = (await runtime()).current_outputs.m
  assert.equal(original.length, 3)
  const revision = (await (await fetch(`${base}/${canvas.id}`)).json()).data.revision
  await formal.getByRole('button', { name: '预览输出 3', exact: true }).click()
  await formal.getByText('输出 3 / 3', { exact: true }).waitFor()
  assert.equal(await formal.getByRole('img', { name: '图片预览', exact: true }).getAttribute('src'), `http://127.0.0.1:4277/api/v1/studio/files/${original[2].file_id}/download`)
  await formal.getByRole('img', { name: '图片预览', exact: true }).scrollIntoViewIfNeeded()
  assert.equal(await formal.getByRole('img', { name: '图片预览', exact: true }).evaluate(image => image.complete && image.naturalWidth === 240), true)
  await page.screenshot({ path: join(output, 'formal-third-selected.png'), fullPage: true })
  assert.deepEqual((await runtime()).current_outputs.m, original)
  assert.equal((await (await fetch(`${base}/${canvas.id}`)).json()).data.revision, revision)
  await open('consumer')
  const inputs = page.getByRole('region', { name: '已保存直接输入' })
  const sources = card.getByRole('region', { name: '关联来源', exact: true })
  const candidate = page.getByRole('region', { name: '素材候选详情', exact: true })
  const image3 = sources.getByRole('button', { name: /@图片3/ })
  const savedInputs = async count => {
    for (let attempt = 0; attempt < 80; attempt++) {
      const current = (await (await fetch(`${base}/${canvas.id}`)).json()).data.document.cards.find(item => item.id === 'consumer')
      if (current.input_bindings.length === count) return current.input_bindings
      await delay(100)
    }
    assert.fail(`Expected ${count} saved inputs`)
  }
  await image3.click()
  await candidate.getByRole('img', { name: '图片预览', exact: true }).waitFor()
  assert.equal((await (await fetch(`${base}/${canvas.id}`)).json()).data.document.cards.find(item => item.id === 'consumer').input_bindings.length, 0)
  await candidate.getByRole('button', { name: '采用为参考图', exact: true }).click()
  await candidate.getByText(/顺序 1/).waitFor()
  await savedInputs(1)
  await page.keyboard.press('Escape')
  await candidate.waitFor({ state: 'hidden' })
  await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label')?.includes('@图片3'))
  await openModelInspection(page)
  await inputs.getByRole('button', { name: '引用到正文 @文本1', exact: true }).click()
  await savedInputs(2)
  await inputs.getByRole('button', { name: '采用 @图片1', exact: true }).click()
  await savedInputs(3)
  await inputs.getByRole('button', { name: '前移 @图片1', exact: true }).click()
  await inputs.getByRole('button', { name: '前移 @图片1', exact: true }).click()
  await consumer.getByRole('button', { name: '预检运行', exact: true }).click()
  await preview.waitFor()
  assert.equal(await preview.getByRole('region', { name: '实际提交文本', exact: true }).textContent(), 'Literal 图片3 [media:1]')
  const selected = (await (await fetch(`${base}/${canvas.id}`)).json()).data.document.cards.find(item => item.id === 'consumer')
  assert.deepEqual(selected.input_bindings.map(item => item.source.position), [0, 2, 0])
  assert.deepEqual(selected.prompt.segments.map(segment => segment.binding_id), [selected.input_bindings[2].id], 'text is placed in the prompt while pictures stay independent')
  const actualImages = preview.getByRole('region', { name: '本次参考', exact: true })
  await actualImages.getByRole('img', { name: '图片预览', exact: true }).nth(1).waitFor()
  assert.equal(await actualImages.getByRole('img', { name: '图片预览', exact: true }).count(), 2)
  assert.match(await actualImages.textContent(), /1 · .*2 · /s)
  await page.getByRole('dialog', { name: '运行预检', exact: true }).locator('button.ant-modal-close').click()
  await inputs.getByRole('button', { name: '取消采用 @图片1', exact: true }).click()
  await consumer.getByRole('textbox', { name: '模型正文', exact: true }).fill('')
  await page.getByRole('status', { name: '画布保存状态' }).filter({ hasText: '已保存' }).waitFor()
  await open('m')
  await control({ fail_next: true })
  const failed = await start()
  await card.getByRole('alert').filter({ hasText: 'submission_failed' }).waitFor()
  const state = await runtime(), failedNode = state.runs.find(run => run.id === failed.run_id).nodes[0]
  assert.equal(failedNode.status, 'failed'); assert.equal(failedNode.outputs.length, 2)
  assert.equal(failedNode.result_set_id, null)
  assert.deepEqual(state.current_outputs.m, original)
  await preview.waitFor({ state: 'hidden' })
  await closeCanvasDetails(page)
  await toggleRunHistory(page)
  const history = page.getByRole('region', { name: '画布运行历史', exact: true })
  const oldRecord = await openRunHistoryRecord(history, { cardId: 'm', runId: first.run_id })
  await oldRecord.getByText('当前正式输出', { exact: true }).waitFor()
  assert.equal(await oldRecord.getByRole('img', { name: '图片预览', exact: true }).count(), 1)
  assert.equal(await oldRecord.getByRole('button', { name: /预览输出/ }).count(), 3)
  const record = await openRunHistoryRecord(history, { cardId: 'm', runId: failed.run_id })
  await record.getByText('部分成果', { exact: true }).waitFor()
  assert.equal(await record.getByText('当前正式输出', { exact: true }).count(), 0)
  assert.equal(await record.getByRole('img', { name: '图片预览', exact: true }).count(), 1)
  const previewImage = record.getByRole('img', { name: '图片预览', exact: true })
  const thumbnail = record.getByRole('button', { name: '预览输出 2', exact: true })
  const saveCopy = record.getByRole('button', { name: '另存为图片内容卡', exact: true })
  assert.ok((await previewImage.boundingBox()).y < (await thumbnail.boundingBox()).y)
  assert.ok((await previewImage.boundingBox()).y < (await record.getByRole('alert').boundingBox()).y)
  assert.ok((await record.getByRole('button', { name: '打开完整图片', exact: true }).boundingBox()).x < (await saveCopy.boundingBox()).x)
  assert.equal(await record.getByText('技术明细', { exact: true }).locator('..').evaluate(element => element.open), false)
  await thumbnail.click()
  await record.getByRole('button', { name: '另存为图片内容卡', exact: true }).click()
  const feedback = record.getByRole('status').filter({ hasText: '已另存为独立内容卡' })
  await feedback.waitFor()
  assert.ok((await saveCopy.boundingBox()).y < (await feedback.boundingBox()).y)
  await page.screenshot({ path: join(output, 'complete-and-unfinished-history.png'), fullPage: true })
  const saved = (await (await fetch(`${base}/${canvas.id}`)).json()).data.document
  const copy = saved.cards.find(item => item.type === 'content.image')
  assert.equal(copy.file_id, failedNode.outputs[1].file_id)
  assert.equal(copy.origin.incomplete, true)
  await toggleRunHistory(page)
  await open('consumer')
  await consumer.getByRole('combobox', { name: '连接已有卡', exact: true }).locator('..').locator('..').click()
  await page.locator('.ant-select-dropdown:not(.ant-select-dropdown-hidden)').getByText(new RegExp(`${copy.id.slice(0, 8)}$`)).click()
  await inputs.getByRole('button', { name: '采用 @图片4', exact: true }).click()
  await consumer.getByRole('button', { name: '预检运行', exact: true }).click()
  await preview.waitFor()
  assert.equal(await preview.getByRole('region', { name: '实际提交文本', exact: true }).count(), 0)
  await preview.getByRole('alert').filter({ hasText: '请提供非空文本输入' }).waitFor()
  await page.screenshot({ path: join(output, 'ordered-references-and-diagnostic.png'), fullPage: true })
  await preview.getByRole('button', { name: '定位问题', exact: true }).click()
  await preview.waitFor({ state: 'hidden' })
  assert.equal((await control()).calls.length, 2, 'preview, save and reference never generate')
  assert.equal((await control()).stream_connections, 1, 'all runs share one canvas SSE')
  await page.screenshot({ path: join(output, 'multi-image-history-content.png'), fullPage: true })
  await page.reload()
  await open(copy.id)
  await page.getByText('未完成成果副本', { exact: false }).waitFor()
  assert.deepEqual((await runtime()).current_outputs.m, original)
  assert.equal((await control()).calls.length, 2)
  await closeCanvasDetails(page)
  await page.setViewportSize({ width: 390, height: 844 })
  await open('consumer')
  await inputs.getByRole('button', { name: '取消采用 @图片3', exact: true }).waitFor()
  const detail = page.locator('.wb-details:not([hidden])')
  const box = await detail.boundingBox()
  assert.ok(box.x >= 0 && box.x + box.width <= 391, 'mobile detail stays inside viewport')
  if (await image3.count()) await image3.click()
  else {
    await sources.getByRole('button', { name: /素材更多/ }).click()
    await page.locator('.canvas-association-inspect:visible').getByRole('button', { name: /@图片3/ }).click()
  }
  const mobileCancel = candidate.getByRole('button', { name: '取消采用', exact: true })
  await mobileCancel.click({ trial: true })
  assert.ok(await mobileCancel.evaluate(node => node.getBoundingClientRect().bottom <= innerHeight))
  await candidate.screenshot({ path: join(output, 'mobile-image-candidate.png'), animations: 'disabled' })
  await page.keyboard.press('Escape')
  await candidate.waitFor({ state: 'hidden' })
  await page.screenshot({ path: join(output, 'mobile-independent-adoption.png'), fullPage: true })
  await page.setViewportSize({ width: 1440, height: 1000 })
  const modeCanvas = (await (await fetch(base, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: '按采用切换图片模式' }) })).json()).data
  const modeDocument = { ...modeCanvas.document, cards: [
    { id: 'mode', type: 'model.image', model_id: 'canvas-image-mode-options', config: { count: 2, target_ratio: '1:1' } },
    { id: 'one', type: 'content.image', file_id: original[0].file_id },
    { id: 'two', type: 'content.image', file_id: original[1].file_id },
    { id: 'duplicate', type: 'content.image', file_id: original[0].file_id },
  ], edges: ['one', 'two', 'duplicate'].map(id => ({
    id, source_card: id, source_port: 'image', target_card: 'mode', target_port: 'image',
  })), input_order: { mode: { image: ['one', 'two', 'duplicate'] } } }
  const savedMode = await fetch(`${base}/${modeCanvas.id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ request_id: 'mode', expected_revision: 0, document: modeDocument }) })
  assert.ok(savedMode.ok, await savedMode.text())
  await page.goto(`http://127.0.0.1:4277/canvases/${modeCanvas.id}`)
  await open('mode')
  const ratio = card.getByRole('combobox', { name: '图片画幅' })
  const option = label => page.locator('.ant-select-dropdown:not(.ant-select-dropdown-hidden) .ant-select-item-option-content')
    .filter({ hasText: new RegExp(`^${label}$`) })
  await ratio.locator('..').locator('..').click()
  await option('1:1').waitFor()
  assert.equal(await option('16:9').count(), 0, 'text-to-image respects the effective size and ratio')
  await ratio.press('Escape')
  await inputs.getByRole('button', { name: '采用 @图片1', exact: true }).click()
  await card.getByText('当前模型不支持已有图片画幅，配置已保留', { exact: true }).waitFor()
  assert.equal(await card.getByRole('spinbutton', { name: '图片数量' }).getAttribute('aria-valuemax'), '1')
  assert.ok(await inputs.getByRole('button', { name: '采用 @图片2', exact: true }).isDisabled(), 'edit reference limit controls new adoption')
  await sources.getByRole('button', { name: /@图片2/ }).click()
  await candidate.getByText('实际提交图片数量超出模型允许范围', { exact: true }).waitFor()
  assert.ok(await candidate.getByRole('button', { name: '采用为参考图', exact: true }).isDisabled())
  await page.keyboard.press('Escape')
  await candidate.waitFor({ state: 'hidden' })
  await ratio.locator('..').locator('..').click()
  await option('16:9').click()
  const resolution = card.getByRole('combobox', { name: '图片分辨率' })
  await resolution.locator('..').locator('..').click()
  await option('high').waitFor()
  assert.equal(await option('standard').count(), 0, 'only profiles whose implied size can be requested are offered')
  await option('high').click()
  await page.getByRole('status', { name: '画布保存状态' }).filter({ hasText: '已保存' }).waitFor()
  const disableEdit = await fetch(`${api}/api/v1/llm/models/canvas-image-mode-options`, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ capability_profile: { image_modes: {
      text_to_image: { ratios: ['1:1'], sizes: ['1024x1024'], max_outputs: 3 },
      edit: { supported: false },
    } } }),
  })
  assert.ok(disableEdit.ok, await disableEdit.text())
  await page.reload()
  await open('mode')
  await card.getByText('当前模型不支持采用参考图，已有采用已保留', { exact: true }).waitFor()
  assert.ok(await inputs.getByRole('button', { name: '取消采用 @图片1', exact: true }).isEnabled())
  assert.ok(await inputs.getByRole('button', { name: '采用 @图片2', exact: true }).isDisabled())
  const persisted = (await (await fetch(`${base}/${modeCanvas.id}`)).json()).data.document.cards.find(item => item.id === 'mode')
  assert.deepEqual(persisted.config, { count: 2, target_ratio: '16:9', resolution_profile: 'high' }, 'mode changes keep the prior configuration')
  const forbidDuplicates = await fetch(`${api}/api/v1/llm/models/canvas-image-mode-options`, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ capability_profile: { image_modes: {
      edit: { supported: true, max_reference_images: 3 },
    } } }),
  })
  assert.ok(forbidDuplicates.ok, await forbidDuplicates.text())
  const isModeCapability = url => url.pathname.endsWith('/models/canvas-image-mode-options/capability')
  await page.route(isModeCapability, async route => {
    const response = await route.fetch()
    const body = await response.json()
    body.data.capability.supports_duplicate_reference_images = false
    await route.fulfill({ response, json: body })
  })
  const duplicateCapability = page.waitForResponse(response => isModeCapability(new URL(response.url())))
  await page.reload()
  await open('mode')
  assert.equal((await (await duplicateCapability).json()).data.capability.supports_duplicate_reference_images, false)
  await sources.locator('[data-design-source*="duplicate"]').click()
  await candidate.getByRole('button', { name: '采用为参考图', exact: true }).waitFor()
  assert.match(await candidate.textContent(), /当前模型不支持不同来源使用同一图片文件/)
  await candidate.getByText('当前模型不支持不同来源使用同一图片文件', { exact: true }).waitFor()
  assert.ok(await candidate.getByRole('button', { name: '采用为参考图', exact: true }).isDisabled())
  console.log('PASS actual multi-image output selection/history/partial/save/independent reference/one SSE', output)
} finally { await cleanup() }
