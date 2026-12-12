import { createStoryboardCanvas, storyboardCanvasApi, storyboardCanvasPath, withFixedSource } from './storyboard-canvas-fixture.mjs'
import { openCanvasCard, closeCanvasDetails, prepareCanvasCard } from './generationCanvasWorkbench.browser-helpers.mjs'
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
const output = await browserOutput('jellyfish-generation-canvas-auto-check-')
const api = 'http://127.0.0.1:8324', base = `${api}/api/v1/studio/generation-canvases`
const backend = spawn('uv', ['run', '--no-sync', 'python', '-m', 'tests.generation_canvas_images_browser_server'], {
  cwd: join(root, '../backend'), env: { ...process.env, PYTHONPATH: join(root, '../backend'), UV_CACHE_DIR: '/tmp/jellyfish-uv-cache', CANVAS_BROWSER_DATABASE: join(output, 'browser.sqlite'), CANVAS_BROWSER_MEDIA_STORAGE: join(output, 'media'), CANVAS_BROWSER_PORT: '8324', CANVAS_BROWSER_AUTO_CHECKS: '1' }, stdio: ['ignore', 'pipe', 'pipe'],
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
  server = await createServer({ root, cacheDir: join(output, 'vite-cache'), server: { host: '127.0.0.1', port: 4324, strictPort: true, open: false, proxy: { '/api': api } } })
  await server.listen()
  browser = await chromium.launch({ headless: true, channel: process.env.PLAYWRIGHT_CHANNEL })
  page = await browser.newPage({ viewport: { width: 1440, height: 1000 } })
  page.setDefaultTimeout(12000)
  page.on('pageerror', error => console.log('PAGE ERROR', error.message))
  await page.addInitScript(() => { window.__ENV = { BACKEND_URL: window.location.origin } })
  const headers = { 'Content-Type': 'application/json' }
  const request = async (url, method = 'GET', body) => {
    const response = await fetch(url, { method, headers, body: body ? JSON.stringify(body) : undefined })
    assert.ok(response.ok, await response.clone().text())
    const payload = await response.json()
    return payload.data ?? payload
  }
  const canvas = await createStoryboardCanvas(base, '完整交付后自动检查')
  const canvasUrl = storyboardCanvasApi(base, canvas.id)
  const document = { ...canvas.document, cards: [
    { id: 'm', type: 'model.image', model_id: 'canvas-image-model', config: { count: 3 }, prompt: { segments: [
      { id: 'description', kind: 'text', text: '保持红色背景' },
    ] } },
    { id: 'group', type: 'direction.criterion', criterion_id: 'color', name: '背景颜色', acceptance_requirements: [{ id: 'color', content: '保持红色背景' }] },
    { id: 'check', type: 'review.check', check_model_id: 'auto-vision' },
    { id: 'other', type: 'review.check', check_model_id: 'auto-vision' },
  ], edges: [
    { id: 'shared', source_card: 'group', source_port: 'criterion', target_card: 'm', target_port: 'acceptance_basis' },
    { id: 'observe', source_card: 'm', source_port: 'check_basis', target_card: 'check', target_port: 'check_basis' },
    { id: 'second', source_card: 'm', source_port: 'check_basis', target_card: 'other', target_port: 'check_basis' },
  ], input_order: { m: { acceptance_basis: ['shared'] }, other: { check_basis: ['second'] }, check: { check_basis: ['observe'] } } }
  await request(canvasUrl, 'PUT', { request_id: 'seed', expected_revision: 0, document: withFixedSource(canvas, document) })
  await request(`${api}/test/image-controls`, 'POST', { response_delay: 3 })
  await page.goto(`http://127.0.0.1:4324${storyboardCanvasPath(canvas)}`)
  const group = await openCanvasCard(page, 'group')
  await group.getByText('关联生成卡 1 张', { exact: true }).click()
  await group.getByRole('list', { name: '关联生成卡' }).getByText('m', { exact: true }).waitFor()
  await closeCanvasDetails(page)
  await openCanvasCard(page, 'check')
  await page.getByRole('tab', { name: '生成后检查', exact: true }).click()
  const editor = page.getByRole('region', { name: '生成后检查', exact: true })
  assert.equal(await editor.getByRole('switch', { name: '完整交付后自动检查' }).count(), 0)
  await closeCanvasDetails(page)
  await openCanvasCard(page, 'm')
  await page.getByRole('button', { name: '生成检查', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '生成检查', exact: true })
  await dialog.getByRole('tab', { name: '自动验收', exact: true }).click()
  const enabled = dialog.getByRole('switch', { name: '完整交付后自动检查', exact: true })
  await enabled.waitFor()
  assert.equal(await enabled.isChecked(), false)
  await enabled.check()
  await dialog.getByRole('button', { name: /复制检查配置/ }).first().click()
  await dialog.getByRole('switch', { name: '静态摄影与风格落实', exact: true }).uncheck()
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'hidden' })
  await closeCanvasDetails(page)
  await page.getByRole('button', { name: '保存画布', exact: true }).click()
  for (let attempt = 0; ; attempt++) {
    if ((await request(canvasUrl)).document.cards.find(card => card.id === 'm').automatic_check?.enabled) break
    assert.ok(attempt < 60, 'automatic configuration saved')
    await delay(100)
  }
  await openCanvasCard(page, 'm')
  await page.locator('.wb-details:visible').getByRole('button', { name: '预检运行', exact: true }).click()
  const preview = page.getByRole('dialog', { name: '运行预检', exact: true })
  await preview.getByText('生成后检查 1 项 · 预计调用 3 次', { exact: true }).waitFor()
  await preview.getByText('完整交付后自动检查', { exact: true }).click()
  await preview.getByRole('region', { name: '本次自动生成后检查', exact: true })
    .getByText(/产物 3 份 · 图片模型检查 · 预计调用 3 次/).waitFor()
  await preview.getByText(/明确内容与结果落实/).waitFor()
  assert.equal(await preview.getByText(/静态摄影与风格落实/).count(), 0)
  await preview.getByRole('button', { name: /^(?:仍然)?生成(?:文本|图片|视频)$/ }).click()
  await preview.waitFor({ state: 'hidden' })
  await openCanvasCard(page, 'check')
  assert.deepEqual(await request(storyboardCanvasApi(base, canvas.id, `/checks/check/reports`)), [])
  await page.getByRole('tab', { name: '检查记录', exact: true }).click()
  const report = page.getByRole('region', { name: '检查报告', exact: true })
  await report.getByText('完整交付后自动检查', { exact: true }).waitFor()
  await report.getByText('仅核对当前固定图片', { exact: true }).waitFor()
  const reports = await request(storyboardCanvasApi(base, canvas.id, `/checks/check/reports`))
  assert.equal(reports.length, 3)
  assert.deepEqual(reports.map(row => row.product.position).sort(), [0, 1, 2])
  assert.ok(reports.every(row => row.automatic))
  assert.equal((await request(`${api}/test/image-controls`)).check_calls.length, 3)
  const selectedReportText = await report.getByRole('combobox', { name: '选择检查报告' }).evaluate(node => node.closest('.ant-select').textContent)
  assert.ok(selectedReportText, 'a concrete automatic report is selected')
  await page.getByRole('tab', { name: '生成后检查', exact: true }).click()
  await editor.getByRole('combobox', { name: '历史产物' }).click()
  await page.locator('.ant-select-dropdown:visible').getByText(/位置 1$/).click()
  await page.locator('.generation-card-editor:visible').getByRole('button', { name: '重新检查所选产物', exact: true }).click()
  await page.getByRole('tab', { name: '检查记录', exact: true }).click()
  await report.getByRole('button', { name: '查看最新报告', exact: true }).waitFor()
  assert.equal(await report.getByRole('combobox', { name: '选择检查报告' }).evaluate(node => node.closest('.ant-select').textContent), selectedReportText, 'first automatic report stays selected after another report arrives')

  const observedReport = reports.find(row => row.product.position === 1)
  const observeIssues = async route => {
    const response = await route.fetch()
    const payload = await response.json()
    payload.data = payload.data.map(row => row.product?.position === 0 || row.id === observedReport.id
      ? { ...row, results: row.results.map(result => ({ ...result, outcome: 'indeterminate' })) } : row)
    if (!route.request().failure()) await route.fulfill({ response, json: payload })
  }
  const reportUrl = url => url.pathname.endsWith(`/${canvas.id}/checks/check/reports`)
  const fixedDownload = `**/files/${observedReport.product.file_id}/download`
  let fixedDownloadRequested = false
  const missingFile = route => {
    fixedDownloadRequested = true
    return route.fulfill({ status: 404, body: 'fixture withdrawn' })
  }
  await page.route(reportUrl, observeIssues)
  await page.route(fixedDownload, missingFile)
  await page.reload()
  await prepareCanvasCard(page, 'check')
  const navigationWrites = []
  const recordNavigationWrite = request => {
    if (request.url().includes(`/generation-canvases/${canvas.id}`) && !['GET', 'HEAD'].includes(request.method())) navigationWrites.push(request.url())
  }
  page.on('request', recordNavigationWrite)
  await page.locator('[data-card-id="check"]').getByRole('button', { name: '查看卡片问题' }).click()
  const issues = page.getByRole('region', { name: '卡片问题', exact: true })
  await issues.getByRole('listitem').filter({ hasText: /历史产物 1.*无法判断/ }).waitFor()
  await issues.getByRole('listitem').filter({ hasText: /历史产物 2.*无法判断/ })
    .getByRole('button', { name: '查看检查报告', exact: true }).click()
  await report.getByText('此结论仅适用于固定历史产物', { exact: true }).waitFor()
  const fixedProduct = report.getByText(/^固定图片产物 · 原生成修订/)
  await fixedProduct.click()
  await report.getByText(`固定文件 ${observedReport.product.file_id}`, { exact: true }).waitFor()
  await report.getByText(new RegExp(`运行 ${observedReport.product.run_id}.*位置 2`)).waitFor()
  await report.getByText('图片暂不可预览', { exact: true }).waitFor()
  assert.ok(fixedDownloadRequested, 'preview requests the fixed historical file')
  await page.unroute(fixedDownload, missingFile)
  await report.getByRole('button', { name: '查看整份报告', exact: true }).waitFor()
  await closeCanvasDetails(page)
  assert.deepEqual(navigationWrites, [], 'reading a specific product report does not execute or save')
  page.off('request', recordNavigationWrite)
  await page.unroute(reportUrl, observeIssues)

  const saved = await request(canvasUrl)
  const updated = saved.document.cards.find(card => card.id === 'group')
  updated.acceptance_requirements[0].content = '确认蓝色背景'
  await request(canvasUrl, 'PUT', { request_id: 'change-standard', expected_revision: saved.revision, document: saved.document })
  await page.reload()
  await openCanvasCard(page, 'm')
  await page.getByRole('button', { name: '生成检查', exact: true }).click()
  await dialog.getByRole('tab', { name: '检查记录', exact: true }).click()
  await report.getByText('验收标准已变化，原结论待复核', { exact: true }).waitFor()
  await report.getByText(/本报告要求.*保持红色背景/).waitFor()
  await report.getByRole('button', { name: '按当前标准重验此产物' }).click()
  await editor.getByText('确认蓝色背景', { exact: true }).first().waitFor()
  await dialog.getByRole('combobox', { name: '本次验收模型' }).click()
  await page.locator('.ant-select-dropdown:visible').getByText('qwen3-vl-plus', { exact: true }).click()
  await dialog.locator('footer').getByText(/产物 1 份.*预计调用 1 次/).first().waitFor()
  const targetReports = storyboardCanvasApi(base, canvas.id, '/checks/m/reports')
  const before = await request(targetReports)
  assert.equal(before.length, 4, 'reviewing new scope is free')
  await dialog.getByRole('button', { name: '重新检查所选产物', exact: true }).click()
  for (let attempt = 0; ; attempt++) {
    const after = await request(targetReports)
    if (after.length === 5 && after[0].results.length) {
      assert.deepEqual(after[0].product, before[0].product)
      assert.equal(after[0].items.find(item => item.standard).standard.content, '确认蓝色背景')
      assert.deepEqual(after.slice(1), before)
      break
    }
    assert.ok(attempt < 60, 'one new report and intact history')
    await delay(200)
  }
  await report.getByText(/本报告要求.*确认蓝色背景/).waitFor()
  assert.equal(await report.getByText('验收标准已变化，原结论待复核').count(), 0)
  await dialog.locator('button.ant-modal-close').click()
  await dialog.waitFor({ state: 'hidden' })
  await closeCanvasDetails(page)

  const skipped = await createStoryboardCanvas(base, '受理后重连检查卡')
  const skippedUrl = storyboardCanvasApi(base, skipped.id)
  const skippedDocument = withFixedSource(skipped, { ...skipped.document, cards: document.cards.map(card => card.id === 'm' ? { ...card, automatic_check: { enabled: true, check_model_id: 'auto-vision' } } : card), edges: document.edges, input_order: document.input_order })
  await request(skippedUrl, 'PUT', { request_id: 'skip-seed', expected_revision: 0, document: skippedDocument })
  const skippedPreview = await request(storyboardCanvasApi(base, skipped.id, `/precheck`), 'POST', { card_id: 'm' })
  await request(storyboardCanvasApi(base, skipped.id, `/runs`), 'POST', { request_id: 'skip-run', preview_token: skippedPreview.preview_token })
  await request(skippedUrl, 'PUT', { request_id: 'disconnect', expected_revision: 1, document: { ...skippedDocument, edges: skippedDocument.edges.filter(edge => edge.id !== 'observe'), input_order: { ...skippedDocument.input_order, check: { check_basis: [] } } } })
  await request(skippedUrl, 'PUT', { request_id: 'reconnect', expected_revision: 2, document: skippedDocument })
  const reportReads = []
  page.on('request', request => { if (new URL(request.url()).pathname.endsWith(`/${skipped.id}/checks/check/reports`)) reportReads.push(request.url()) })
  await page.goto(`http://127.0.0.1:4324${storyboardCanvasPath(skipped)}`)
  await prepareCanvasCard(page, 'check')
  for (let attempt = 0; ; attempt++) {
    const history = await request(storyboardCanvasApi(base, skipped.id, '/checks/check/reports'))
    if (history.length === 3 && history.every(row => row.results.length)) break
    assert.ok(attempt < 90, 'automatic plan survives check card reconnection')
    await delay(300)
  }
  await delay(2000)
  const stoppedAt = reportReads.length
  await delay(1600)
  assert.equal(reportReads.length, stoppedAt, 'completed automatic reports do not poll indefinitely')
  console.log('automatic check preview, existing open editor updates, and three fixed products passed')
} catch (error) {
  await page?.screenshot({ path: join(output, 'failure.png') }).catch(() => {})
  throw error
} finally {
  await cleanup()
}
