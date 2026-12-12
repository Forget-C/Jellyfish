import { prepareCanvasCard, openCanvasCard, closeCanvasDetails, assertVisibleInDetails } from './generationCanvasWorkbench.browser-helpers.mjs'
import { browserOutput, browserCleanup, captureBackend } from './browser-runtime.mjs'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import { createServer } from 'vite'
const { chromium } = createRequire(import.meta.url)('playwright')
const root = fileURLToPath(new URL('..', import.meta.url))
const output = await browserOutput('jellyfish-generation-canvas-acceptance-')
const api = 'http://127.0.0.1:8283', base = `${api}/api/v1/studio/generation-canvases`
const backend = spawn('uv', ['run', '--no-sync', 'python', '-m', 'tests.generation_canvas_images_browser_server'], {
  cwd: join(root, '../backend'), env: { ...process.env, PYTHONPATH: join(root, '../backend'), UV_CACHE_DIR: '/tmp/jellyfish-uv-cache', CANVAS_BROWSER_DATABASE: join(output, 'browser.sqlite'), CANVAS_BROWSER_MEDIA_STORAGE: join(output, 'media'), CANVAS_BROWSER_PORT: '8283' }, stdio: ['ignore', 'pipe', 'pipe'],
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
  server = await createServer({ root, cacheDir: join(output, 'vite-cache'), server: { host: '127.0.0.1', port: 4283, strictPort: true, open: false, proxy: { '/api': api } } })
  await server.listen()
  browser = await chromium.launch({ headless: true, channel: process.env.PLAYWRIGHT_CHANNEL })
  page = await browser.newPage({ viewport: { width: 1440, height: 1000 } })
  page.setDefaultTimeout(12000)
  page.on('pageerror', error => console.log('PAGE ERROR', error.message))
  await page.addInitScript(() => { window.__ENV = { BACKEND_URL: window.location.origin } })
  const headers = { 'Content-Type': 'application/json' }
  const draft = (await (await fetch(base, { method: 'POST', headers, body: JSON.stringify({ name: '镜头验收' }) })).json()).data
  const url = base + '/' + draft.id
  const read = async () => (await (await fetch(url)).json()).data.document
  const production = ids => ids.map((model_card_id, i) => ({ model_card_id, role: i === 2 ? 'alternative' : 'image' }))
  const write = async (document, expected_revision) => {
    const response = await fetch(url, { method: 'PUT', headers, body: JSON.stringify({ request_id: 'shot-' + expected_revision, expected_revision, document }) })
    assert.ok(response.ok, await response.text())
  }
  const fixed = { id: 'original', source_card: 'base', source_port: 'check_basis', target_card: 'check', target_port: 'check_basis' }
  await write({ ...draft.document, cards: [
    { id: 'check', type: 'review.check', name: '形象验收' },
    { id: 'rain', type: 'direction.shot', name: '雨夜重逢', productions: production(['base', 'oldA', 'oldB']) },
    { id: 'empty', type: 'direction.shot', name: '空镜' },
    ...['base', 'oldA', 'oldB', 'newA', 'newB'].map(id => ({ id, type: 'model.image', model_id: 'canvas-image-model' })),
  ], edges: [fixed], input_order: { check: { check_basis: ['original'] } } }, 0)
  await page.goto('http://127.0.0.1:4283/canvases/' + draft.id)
  const check = await openCanvasCard(page, 'check')
  await check.getByRole('tab', { name: '验收要求' }).click()
  const linkShot = async () => {
    await page.getByRole('button', { name: '按镜头关联' }).click()
    const dialog = page.getByRole('dialog', { name: '按镜头关联' })
    const select = dialog.getByRole('combobox', { name: '选择镜头' })
    await select.fill('雨夜')
    await page.locator('.ant-select-dropdown:visible').getByText('雨夜重逢').click()
    return dialog
  }
  const shotPreview = await linkShot()
  await shotPreview.getByText(/base.*已关联/).waitFor()
  await shotPreview.getByText(/oldB.*备选拍法.*待补齐/).waitFor()
  const changed = await read()
  changed.cards.find(c => c.id === 'rain').productions = production(['base', 'newA', 'newB'])
  await write(changed, 1)
  const confirm = shotPreview.getByRole('button', { name: '确认补齐' })
  await confirm.click()
  await shotPreview.getByText(/重新确认/).waitFor()
  await shotPreview.getByText(/newB.*备选拍法.*待补齐/).waitFor()
  assert.equal((await read()).edges.length, 1)
  const saveBatch = () => page.waitForResponse(r => r.url().includes('/' + draft.id) && r.request().method() === 'PUT' && r.ok())
  await Promise.all([saveBatch(), confirm.click()])
  assert.deepEqual((await read()).edges.map(e => e.source_card), ['base', 'newA', 'newB'])
  await page.setViewportSize({ width: 390, height: 844 })
  await page.locator('.generation-card-editor:visible[data-narrow="true"]').waitFor()
  await linkShot()
  await shotPreview.getByText('无需补齐', { exact: true }).waitFor()
  assert.ok(await confirm.isDisabled())
  await shotPreview.getByRole('button', { name: '取消' }).click()
  await Promise.all([saveBatch(), page.getByRole('button', { name: '撤销', exact: true }).click()])
  assert.deepEqual((await read()).edges.map(e => e.id), ['original'])

  await page.setViewportSize({ width: 1440, height: 1000 })
  const canvas = (await (await fetch(base, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: '多图与未完成成果' }) })).json()).data
  const document = { ...canvas.document, cards: [
    { id: 'shared', type: 'direction.criterion', criterion_id: 'criteria', name: '标准', acceptance_requirements: [{ id: 'a', content: '右手握伞' }, { id: 'b', content: '保持中景' }] },
    { id: 'shot', name: '雨中', type: 'direction.shot', productions: [
      { model_card_id: 'm', role: 'image' }, { model_card_id: 'consumer', role: 'alternative' },
    ] },
    { id: 'idea', type: 'content.text', text: '雨中行走' },
    { id: 'm', type: 'model.image', prompt_basis: ['idea', 'missing'].map(card_id => ({ card_id, fingerprint: '0'.repeat(64) })), model_id: 'canvas-image-model', prompt: { segments: [{ id: 'p', kind: 'text', text: '三张右手握伞完整图片' }] }, config: { count: 3, target_ratio: '1:1', resolution_profile: 'standard' } },
    { id: 'consumer', type: 'model.image', model_id: 'canvas-image-model', prompt: { segments: [{ id: 'fixed', kind: 'text', text: '伞在右手' }] }, config: { count: 3 } }],
    edges: [{ id: 'downstream', source_card: 'm', source_port: 'image', target_card: 'consumer', target_port: 'image' }], input_order: { consumer: { image: ['downstream'] } } }
  const seeded = await fetch(`${base}/${canvas.id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ request_id: 'seed', expected_revision: 0, document }) })
  assert.ok(seeded.ok, await seeded.text())
  await page.goto(`http://127.0.0.1:4283/canvases/${canvas.id}`)
  const group = await openCanvasCard(page, 'shared')
  const batch = group.getByRole('button', { name: '关联到本镜头全部制作' })
  await group.getByRole('combobox', { name: '选择镜头' }).click()
  await page.locator('.ant-select-dropdown:visible').getByText('雨中', { exact: true }).click()
  await batch.click()
  await group.getByText('关联生成卡 2 张', { exact: true }).waitFor()
  assert.ok(await batch.isDisabled())
  await group.getByRole('button', { name: '上移' }).last().click()
  await group.getByLabel('要求内容 1').fill('保持中景视角')
  await closeCanvasDetails(page)
  const summary = page.locator('[data-card-id="shared"]').getByRole('definition')
  assert.equal(await summary.getAttribute('aria-label'), '启用 2 条：保持中景视角、右手握伞')
  for (const id of ['m', 'consumer']) {
    await openCanvasCard(page, id)
    if (id === 'consumer') {
      const prompt = page.locator('.wb-details:visible').getByRole('textbox', { name: '模型正文', exact: true })
      await prompt.focus()
      await prompt.press('ControlOrMeta+a')
    }
    await page.locator('.wb-details:visible').getByRole('button', { name: '验收要求', exact: true }).click()
    const editor = page.getByRole('dialog', { name: '验收要求', exact: true })
    const association = editor.getByRole('checkbox', { name: '关联验收要求：标准' })
    assert.ok(await association.isChecked(), 'batch includes alternatives')
    if (id === 'consumer') await association.uncheck()
    if (id === 'm') {
      await editor.getByRole('button', { name: '添加要求' }).click()
      await editor.getByLabel('要求内容 1').fill('仅本卡')
    }
    assert.equal(await editor.getByRole('button', { name: /替换相同正文|替换选中文字|引用到正文/ }).count(), 0)
    await editor.getByRole('button', { name: '完成', exact: true }).click()
    await editor.waitFor({ state: 'hidden' })
    await closeCanvasDetails(page)
  }
  await openCanvasCard(page, 'shared')
  await group.getByText('关联生成卡 1 张', { exact: true }).waitFor()
  await group.getByRole('combobox', { name: '选择镜头' }).click()
  await page.locator('.ant-select-dropdown:visible').getByText('雨中', { exact: true }).click()
  await batch.click()
  await closeCanvasDetails(page)
  await page.getByRole('button', { name: '保存画布', exact: true }).click()
  await page.getByRole('status').filter({ hasText: '已保存' }).waitFor()
  const reopened = (await (await fetch(`${base}/${canvas.id}`)).json()).data.document
  assert.deepEqual(reopened.edges.filter(edge => edge.target_port === 'acceptance_basis').map(edge => edge.target_card).sort(), ['consumer', 'm'])
  const promptSegments = reopened.cards.find(item => item.id === 'm').prompt.segments
  assert.deepEqual(promptSegments.map(segment => segment.text), ['三张右手握伞完整图片'])
  const compiled = (await (await fetch(`${base}/${canvas.id}/cards/m/compile`)).json()).data
  assert.equal(compiled.text, '三张右手握伞完整图片')
  assert.equal(reopened.cards.find(item => item.id === 'm').acceptance_requirements[0].content, '仅本卡')
  assert.equal(reopened.cards.find(item => item.id === 'consumer').acceptance_requirements?.length || 0, 0)
  assert.deepEqual(reopened.cards.find(item => item.id === 'consumer').prompt.segments.map(segment => segment.text), ['伞在右手'])
  assert.deepEqual(reopened.cards.find(item => item.id === 'shared').acceptance_requirements.map(item => [item.id, item.content]), [['b', '保持中景视角'], ['a', '右手握伞']])
  await page.reload()
  await prepareCanvasCard(page, 'shared')
  const shared = await openCanvasCard(page, 'shared')
  const hand = shared.getByLabel('要求内容 2')
  await hand.waitFor()
  const remove = shared.getByRole('button', { name: '删除', exact: true }).last()
  await remove.click()
  await closeCanvasDetails(page)
  await page.getByRole('button', { name: '保存画布', exact: true }).click()
  await page.getByRole('status').filter({ hasText: '已保存' }).waitFor()
  const after = (await (await fetch(`${base}/${canvas.id}`)).json()).data.document
  assert.equal(after.cards.find(item => item.id === 'consumer').prompt.segments[0].text, '伞在右手')
  assert.equal(after.cards.find(item => item.id === 'm').prompt.segments[0].text, '三张右手握伞完整图片')
  assert.equal(after.edges.filter(edge => edge.target_port === 'acceptance_basis').length, 2)
  await openCanvasCard(page, 'm')
  const card = page.locator('.wb-details:visible')
  const preview = page.getByRole('dialog', { name: '运行预检', exact: true })
  const control = async body => (await fetch(`${api}/test/image-controls`, body && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).json()
  const runtime = async () => (await (await fetch(`${base}/${canvas.id}/runtime`)).json()).data
  const sources = page.getByRole('dialog', { name: '创作依据', exact: true })
  const review = async () => card.getByRole('button', { name: /创作依据/ }).click()
  let assistantCalls = 0
  page.on('request', request => {
    if (request.method() === 'POST' && new URL(request.url()).pathname.endsWith('/turns')) assistantCalls++
  })
  await review()
  await sources.getByText('来源缺失', { exact: true }).waitFor()
  await sources.getByRole('button', { name: '请助手分析' }).first().click()
  const composer = page.getByRole('textbox', { name: '给画布助手发消息' })
  await composer.waitFor()
  assert.match(await composer.inputValue(), /请分析创作依据 idea/)
  await page.getByRole('button', { name: '关闭画布助手' }).click()
  assert.equal(assistantCalls, 0)
  await review()
  await sources.getByRole('button', { name: '保留当前方案' }).first().click()
  await sources.getByRole('button', { name: '完成' }).click()
  await closeCanvasDetails(page)
  await page.getByRole('button', { name: '保存画布', exact: true }).click()
  await page.getByRole('status').filter({ hasText: '已保存' }).waitFor()
  await page.reload()
  await openCanvasCard(page, 'm')
  await review()
  await sources.getByText('来源缺失', { exact: true }).waitFor()
  assert.equal(await sources.getByRole('button', { name: '保留当前方案' }).count(), 1)
  await sources.getByRole('button', { name: '解除关联', exact: true }).last().click()
  await sources.getByRole('button', { name: '完成' }).click()
  const start = async () => {
    await card.getByRole('button', { name: '预检运行', exact: true }).click()
    const received = page.waitForResponse(response => response.request().method() === 'POST' && new URL(response.url()).pathname.endsWith('/runs'))
    await preview.getByRole('button', { name: /^(?:仍然)?生成(?:文本|图片|视频)$/ }).click()
    return (await (await received).json()).data
  }
  await start()
  const formal = card.getByRole('region', { name: '当前正式输出', exact: true })
  await formal.getByRole('button', { name: '预览输出 3', exact: true }).waitFor()
  assert.equal(await page.getByRole('button', { name: '创建第一章', exact: true }).count(), 0)
  for (const width of [1440, 375]) {
    await page.setViewportSize({ width, height: 1000 })
    await page.reload()
    await openCanvasCard(page, 'm')
    await formal.waitFor()
    await formal.getByRole('button', { name: '预览输出 3', exact: true }).click()
    const image = formal.getByRole('img', { name: '图片预览', exact: true })
    await image.scrollIntoViewIfNeeded()
    assert.equal(await image.evaluate(el => el.complete && el.naturalWidth === 240), true)
    await assertVisibleInDetails(image)
    await page.screenshot({ path: join(output, `media-${width}.png`) })
    await card.locator('.wb-details-body').evaluate(el => { el.scrollTop = 0 })
    await page.screenshot({ path: join(output, `parameters-${width}.png`) })
    const parameters = card.getByRole('combobox', { name: '图片画幅', exact: true })
    await parameters.focus()
    assert.equal(await parameters.evaluate(el => el.contains(document.activeElement) || el === document.activeElement), true)
    const prompt = card.getByRole('textbox', { name: '模型正文', exact: true })
    await prompt.fill('长正文'.repeat(180))
    await prompt.press('End')
    await prompt.press('Tab')
    assert.equal(await prompt.evaluate(el => el.textContent), '长正文'.repeat(180))
    await page.screenshot({ path: join(output, `long-text-${width}.png`) })
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, 'no page overflow')
    await closeCanvasDetails(page)
    await page.getByRole('button', { name: '保存画布', exact: true }).click()
    await page.getByRole('status').filter({ hasText: '已保存' }).waitFor()
  }
  console.log('PASS desktop/narrow visible native media and long editor, no chapter CTA', output)
} finally { await cleanup() }
