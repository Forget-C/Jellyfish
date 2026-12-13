import { createStoryboardCanvas, storyboardCanvasApi, storyboardCanvasPath, withFixedSource } from './storyboard-canvas-fixture.mjs'
import { openCanvasCard, closeCanvasDetails } from './generationCanvasWorkbench.browser-helpers.mjs'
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
  const canvas = await createStoryboardCanvas(base, '仅手动检查')
  const canvasUrl = storyboardCanvasApi(base, canvas.id)
  const document = { ...canvas.document, cards: [
    { id: 'm', type: 'model.image', model_id: 'canvas-image-model', config: { count: 3 }, prompt: { segments: [
      { id: 'description', kind: 'text', text: '保持红色背景' },
    ] } },
    { id: 'check', type: 'review.check', check_model_id: 'auto-vision' },
    { id: 'other', type: 'review.check', acceptance_requirements: [{ id: 'color', content: '保持红色背景', enabled: false }], check_model_id: 'auto-vision' },
  ], edges: [
    { id: 'observe', source_card: 'm', source_port: 'check_basis', target_card: 'check', target_port: 'check_basis' },
    { id: 'second', source_card: 'm', source_port: 'check_basis', target_card: 'other', target_port: 'check_basis' },
  ], input_order: { other: { check_basis: ['second'] }, check: { check_basis: ['observe'] } } }
  await request(canvasUrl, 'PUT', { request_id: 'seed', expected_revision: 0, document: withFixedSource(canvas, document) })
  await request(`${api}/test/image-controls`, 'POST', { response_delay: 3 })
  await page.goto(`http://127.0.0.1:4324${storyboardCanvasPath(canvas)}`)
  await openCanvasCard(page, 'check')
  await page.getByRole('tab', { name: '产物验收', exact: true }).click()
  const editor = page.getByRole('region', { name: '产物验收', exact: true })
  assert.equal(await editor.getByRole('switch', { name: '完整交付后自动检查' }).count(), 0)
  await closeCanvasDetails(page)
  await openCanvasCard(page, 'm')
  assert.equal(await page.getByRole('button', { name: /^(生成检查|验收要求|自动验收|复制检查配置)$/ }).count(), 0)
  await page.locator('.wb-details:visible').getByRole('button', { name: '预检运行', exact: true }).click()
  const preview = page.getByRole('dialog', { name: '运行预检', exact: true })
  await preview.waitFor()
  assert.equal(await preview.getByText(/完整交付后自动检查|预计调用/).count(), 0)
  await preview.getByRole('button', { name: /^(?:仍然)?生成(?:文本|图片|视频)$/ }).click()
  await preview.waitFor({ state: 'hidden' })
  for (let attempt = 0; ; attempt++) {
    const state = await request(storyboardCanvasApi(base, canvas.id, '/runtime'))
    if (state.runs[0]?.nodes[0]?.status === 'succeeded') {
      assert.equal(state.runs[0].nodes[0].outputs.length, 3)
      break
    }
    assert.ok(attempt < 90, 'complete image generation')
    await delay(300)
  }
  assert.deepEqual(await request(storyboardCanvasApi(base, canvas.id, '/checks/check/reports')), [])
  assert.deepEqual((await request(`${api}/test/image-controls`)).check_calls, [])
  await page.reload()
  await openCanvasCard(page, 'check')
  await page.getByRole('tab', { name: '产物验收', exact: true }).click()
  await editor.getByRole('combobox', { name: '当前输出', exact: true }).click()
  await page.locator('.ant-select-dropdown:visible').getByText(/位置 2$/).click()
  const chooseMode = async (owner, name) => {
    await owner.getByRole('combobox', { name: '验收方式', exact: true }).click()
    await page.locator('.ant-select-dropdown:visible').getByText(name, { exact: true }).click()
  }
  assert.equal(await editor.getByText('专业质量审看', { exact: true }).count(), 0)
  await chooseMode(editor, '画面异常')
  await editor.getByRole('combobox', { name: '当前输出', exact: true }).click()
  await page.locator('.ant-select-dropdown:visible').getByText(/位置 3$/).click()
  await editor.getByText('画面异常', { exact: true }).waitFor()
  const review = page.getByRole('button', { name: '开始审看', exact: true })
  await review.waitFor()
  assert.deepEqual((await request(`${api}/test/image-controls`)).check_calls, [])
  await review.click()
  await editor.getByRole('region', { name: '所选产物检查结果' }).waitFor()
  await editor.getByText('按要求验收', { exact: true }).waitFor()
  await editor.getByText('仅核对当前固定图片', { exact: false }).first().waitFor()
  const calls = (await request(`${api}/test/image-controls`)).check_calls
  assert.equal(calls.length, 1)
  assert.equal(calls[0][0].quality_review, true)
  assert.deepEqual((await request(canvasUrl)).document.cards.find(card => card.id === 'check').acceptance_requirements ?? [], [])
  const imported = (await request(storyboardCanvasApi(base, canvas.id, '/runtime'))).runs[0].nodes[0].outputs[0].file_id
  const saved = await request(canvasUrl)
  saved.document.cards.push({ id: 'asset', type: 'content.image', file_id: imported },
    { id: 'independent', type: 'review.check', check_model_id: 'auto-vision', acceptance_requirements: [{ id: 'red', content: '红色背景' }] })
  saved.document.edges.push({ id: 'link', source_card: 'asset', source_port: 'check_basis', target_card: 'independent', target_port: 'check_basis' })
  saved.document.cards.push({ id: 'notes', type: 'content.text', text: '白色背景' },
    { id: 'mixed', type: 'review.check', check_model_id: 'auto-vision' })
  for (const source of ['asset', 'notes']) {
    saved.document.edges.push({ id: 'mix-' + source, source_card: source, source_port: 'check_basis', target_card: 'mixed', target_port: 'check_basis' })
  }
  saved.document.input_order.mixed = { check_basis: ['mix-asset', 'mix-notes'] }
  saved.document.input_order.independent = { check_basis: ['link'] }
  saved.document.cards.push({ id: 'multi', type: 'review.check', check_model_id: 'auto-vision',
    acceptance_requirements: [{ id: 'red', content: '保持红色背景' },
      { id: 'pair', content: '@图片3 与 @图片1 对照颜色', document: { segments: [
        { kind: 'reference', id: 'third', source: { canvas_id: canvas.id, card_id: 'm', port_id: 'image', position: 2 } },
        { kind: 'text', id: 'separator', text: ' 与 ' },
        { kind: 'reference', id: 'first', source: { canvas_id: canvas.id, card_id: 'm', port_id: 'image', position: 0 } },
        { kind: 'text', id: 'question', text: ' 对照颜色' },
      ] } }] })
  const standards = saved.document.cards.at(-1).acceptance_requirements
  const secondQuestion = structuredClone(standards[1])
  secondQuestion.id = 'shape'
  secondQuestion.content = '@图片3 与 @图片1 对照形状'
  secondQuestion.document.segments.at(-1).text = ' 对照形状'
  standards.push(secondQuestion)
  for (const source of ['m', 'asset']) {
    saved.document.edges.push({ id: 'multi-' + source, source_card: source, source_port: 'check_basis', target_card: 'multi', target_port: 'check_basis' })
  }
  saved.document.input_order.multi = { check_basis: ['multi-m', 'multi-asset'] }
  await request(canvasUrl, 'PUT', { request_id: 'import', expected_revision: saved.revision, document: saved.document })
  await page.reload()
  await openCanvasCard(page, 'independent')
  assert.equal(await page.getByRole('tab', { name: '生成前检查' }).count(), 0)
  await page.getByRole('tab', { name: '产物验收' }).click()
  await page.getByRole('tabpanel', { name: '产物验收' }).getByText(imported, { exact: true }).waitFor()
  const submitContent = page.getByRole('button', { name: '验收内容', exact: true })
  await chooseMode(page, '画面异常')
  await page.getByRole('button', { name: '开始审看', exact: true }).waitFor()
  await chooseMode(page, '按要求验收')
  await submitContent.click()
  await page.getByRole('region', { name: '检查报告' }).getByText('已读取图片 · ' + imported).waitFor()
  await closeCanvasDetails(page)
  await openCanvasCard(page, 'mixed')
  await page.getByRole('tab', { name: '产物验收' }).click()
  await page.getByRole('switch', { name: '多选材料' }).click()
  const mixed = page.locator('.generation-check-editor:visible')
  await chooseMode(mixed, '画面异常')
  await mixed.getByText('已选 1 份 · 预计调用 1 次').waitFor()
  await mixed.getByRole('checkbox').last().check()
  await mixed.getByText('所选材料与验收方式不兼容，请调整选择').waitFor()
  assert.ok(await mixed.getByRole('checkbox').first().isChecked())
  assert.ok(await mixed.getByRole('button', { name: '确认逐份验收' }).isDisabled())
  await mixed.getByRole('button', { name: '取消' }).click()
  await mixed.getByRole('button', { name: '确认逐份验收' }).waitFor({ state: 'hidden' })
  await closeCanvasDetails(page)
  await openCanvasCard(page, 'multi')
  await page.getByRole('tab', { name: '产物验收', exact: true }).click()
  await page.getByRole('combobox', { name: '生成目标', exact: true }).click()
  await page.locator('.ant-select-dropdown:visible').getByText('图片内容卡 · asset', { exact: true }).click()
  const selectedFile = page.getByRole('tabpanel', { name: '产物验收' }).getByText(imported, { exact: true })
  await selectedFile.waitFor()
  await page.getByRole('tab', { name: '生成前检查' }).click()
  await page.getByRole('tab', { name: '产物验收' }).click()
  await selectedFile.waitFor()
  await page.getByRole('switch', { name: '多选材料' }).click()
  const plan = page.locator('.generation-check-editor:visible')
  await plan.getByRole('button', { name: '全选', exact: true }).waitFor()
  await chooseMode(plan, '画面异常')
  await plan.getByRole('button', { name: '全选', exact: true }).click()
  await plan.getByText('已选 4 份 · 预计调用 4 次', { exact: true }).waitFor()
  await chooseMode(plan, '按要求验收')
  await plan.getByText('已选 4 份 · 预计调用 4 次', { exact: true }).waitFor()
  await plan.getByRole('button', { name: '全选', exact: true }).click()
  await plan.getByRole('button', { name: '取消全选', exact: true }).click()
  await plan.getByText('已选 0 份 · 预计调用 0 次', { exact: true }).waitFor()
  await plan.getByRole('button', { name: '全选', exact: true }).click()
  await plan.getByText('已选 4 份 · 预计调用 5 次', { exact: true }).waitFor()
  assert.equal((await request(`${api}/test/image-controls`)).check_calls.length, 2)
  await plan.getByRole('button', { name: '取消全选', exact: true }).click()
  await plan.getByRole('checkbox').nth(0).check()
  const joint = plan.getByRole('checkbox', { name: /@图片3 与 @图片1 对照颜色/ })
  await joint.check()
  await plan.getByText(/缺少材料.*@图片3/).waitFor()
  assert.ok(await plan.getByRole('button', { name: '确认逐份验收' }).isDisabled())
  assert.equal((await request(`${api}/test/image-controls`)).check_calls.length, 2)
  await plan.getByRole('button', { name: '补齐所需材料' }).click()
  await plan.getByText('已选 2 份 · 预计调用 2 次').waitFor()
  await joint.uncheck()
  await joint.check()
  await plan.getByRole('button', { name: '本次取消该要求' }).click()
  assert.equal(await joint.isChecked(), false)
  await plan.getByRole('checkbox').nth(0).uncheck()
  await plan.getByRole('checkbox').nth(1).check()
  await plan.getByText('已选 1 份 · 预计调用 1 次', { exact: true }).waitFor()
  await page.setViewportSize({ width: 390, height: 844 })
  await plan.getByText('已选 1 份 · 预计调用 1 次', { exact: true }).waitFor()
  await plan.getByRole('tab', { name: '验收要求' }).click()
  const refreshed = page.waitForResponse(response => response.url().includes('/checks/multi/batch?') && response.ok())
  await plan.getByRole('button', { name: '在要求 3 后添加' }).click()
  await refreshed
  await plan.getByRole('tab', { name: '检查记录' }).click()
  await plan.getByRole('tab', { name: '产物验收' }).click()
  await plan.getByText('已选 1 份 · 预计调用 1 次', { exact: true }).waitFor()
  assert.ok(await plan.getByRole('checkbox').nth(1).isChecked())
  await page.setViewportSize({ width: 1440, height: 1000 })
  await plan.getByRole('button', { name: '取消' }).click()
  await plan.getByRole('button', { name: '确认逐份验收' }).waitFor({ state: 'hidden' })
  await page.getByRole('switch', { name: '多选材料' }).click()
  await plan.getByRole('button', { name: '全选', exact: true }).waitFor()
  await plan.getByText('已选 0 份 · 预计调用 0 次', { exact: true }).waitFor()
  await plan.getByRole('button', { name: '全选', exact: true }).click()
  await plan.getByText('已选 4 份 · 预计调用 5 次', { exact: true }).waitFor()
  assert.equal((await request(`${api}/test/image-controls`)).check_calls.length, 2)
  const comparison = plan.getByRole('checkbox', { name: /@图片3 与 @图片1 对照颜色/ })
  assert.ok(await comparison.isChecked())
  await comparison.press("Space")
  assert.ok(!(await comparison.isChecked()))
  await plan.getByRole('checkbox').nth(3).uncheck()
  await plan.getByText('已选 3 份 · 预计调用 3 次', { exact: true }).waitFor()
  const requests = []
  await page.route('**/checks/multi/batch/runs*', async route => {
    requests.push(route.request().postDataJSON())
    const response = await route.fetch()
    if (requests.length === 1) await route.abort()
    else await route.fulfill({ response })
  })
  await plan.getByRole('button', { name: '确认逐份验收' }).click()
  await plan.getByText('本次检查未完成，历史报告保留').waitFor()
  assert.ok(requests[0].request_id)
  await page.reload()
  await openCanvasCard(page, 'multi')
  await page.getByRole('tab', { name: '产物验收', exact: true }).click()
  await page.getByRole('switch', { name: '多选材料' }).click()
  await plan.getByRole('button', { name: '全选', exact: true }).waitFor()
  await plan.getByText('已选 0 份 · 预计调用 0 次', { exact: true }).waitFor()
  await plan.getByRole('button', { name: '全选', exact: true }).click()
  await plan.getByText('已选 4 份 · 预计调用 5 次', { exact: true }).waitFor()
  await comparison.press("Space")
  assert.ok(!(await comparison.isChecked()))
  await plan.getByRole('checkbox').nth(3).uncheck()
  await plan.getByRole('button', { name: '确认逐份验收' }).click()
  await plan.getByRole('button', { name: '查看报告' }).nth(2).waitFor()
  assert.deepEqual(requests[0], requests[1])
  await plan.getByRole('button', { name: '查看报告' }).nth(2).click()
  await page.getByRole('region', { name: '检查报告' }).getByText('仅核对当前固定图片', { exact: false }).first().waitFor()
  await page.reload()
  const reports = await request(storyboardCanvasApi(base, canvas.id, '/checks/multi/reports'))
  assert.deepEqual(reports.filter(row => row.check_card_id === 'multi').map(row => row.product.position).sort(), [0, 1, 2])
  await openCanvasCard(page, 'multi')
  await page.getByRole('tab', { name: '产物验收', exact: true }).click()
  await page.getByRole('switch', { name: '多选材料' }).click()
  await plan.getByRole('button', { name: '全选', exact: true }).waitFor()
  await plan.getByText('已选 0 份 · 预计调用 0 次', { exact: true }).waitFor()
  await plan.getByRole('button', { name: '全选', exact: true }).click()
  await plan.getByText('已选 4 份 · 预计调用 5 次', { exact: true }).waitFor()
  for (let index = 0; index < 4; index++) await plan.getByRole('checkbox').nth(index).uncheck()
  await plan.getByRole('button', { name: '补齐所需材料' }).click()
  await plan.getByText('已选 2 份 · 预计调用 1 次').waitFor()
  await plan.getByRole('combobox', { name: '选择验收要求' }).click()
  await page.locator('.ant-select-dropdown:visible').getByText(/对照颜色/).click()
  await plan.getByRole('button', { name: '确认逐份验收' }).click()
  await plan.getByRole('button', { name: '查看报告' }).click()
  const selectedQuestion = (await request(storyboardCanvasApi(base, canvas.id, '/checks/multi/reports'))).find(row => row.materials?.length)
  assert.equal(selectedQuestion.scope, 'item')
  assert.equal(selectedQuestion.items.length, 1)
  assert.match(selectedQuestion.items[0].requirement, /对照颜色/)
  const history = page.getByRole('region', { name: '检查报告' })
  assert.equal(await history.getByRole('button', { name: '补充说明后重新检查' }).count(), 0)
  const nextPreview = await request(storyboardCanvasApi(base, canvas.id, '/precheck'), 'POST', { card_id: 'm' })
  const nextRun = await request(storyboardCanvasApi(base, canvas.id, '/runs'), 'POST', { request_id: 'next-version', preview_token: nextPreview.preview_token })
  for (let attempt = 0; ; attempt++) {
    const state = await request(storyboardCanvasApi(base, canvas.id, '/runtime'))
    if (state.runs.find(run => run.id === nextRun.run_id)?.nodes[0]?.status === 'succeeded') break
    assert.ok(attempt < 90, 'second image version')
    await delay(300)
  }
  await history.getByRole('button', { name: '按当前要求选择材料重验' }).click()
  const recheck = page.getByRole('dialog', { name: '逐份验收', exact: true })
  const current = recheck.getByRole('checkbox', { name: /@图片3 与 @图片1 对照颜色/ })
  await recheck.getByText('已选 0 份 · 预计调用 0 次').waitFor()
  await current.waitFor()
  assert.equal(await recheck.getByRole('checkbox').count(), 1)
  assert.equal(await recheck.getByRole('combobox', { name: /材料版本/ }).count(), 0)
  await current.check()
  await recheck.getByRole('button', { name: '补齐所需材料' }).click()
  await recheck.getByText('已选 2 份 · 预计调用 1 次').waitFor()
  await recheck.getByRole('button', { name: '取消' }).click()
  await request(`${api}/test/image-controls`, 'POST', { lose_media: true })
  await page.reload()
  await openCanvasCard(page, 'independent')
  await page.getByRole('tab', { name: '产物验收' }).click()
  await page.getByRole('tabpanel', { name: '产物验收' }).getByText(/素材无法读取/).first().waitFor()
  assert.ok(await submitContent.isDisabled())
  await page.reload()
  await openCanvasCard(page, 'other')
  await page.getByRole('tab', { name: '产物验收', exact: true }).click()
  await editor.getByRole('combobox', { name: '当前输出', exact: true }).click()
  await page.locator('.ant-select-dropdown:visible').getByText(/位置 1$/).first().click()
  await chooseMode(editor, '穿帮')
  await review.click()
  const limited = editor.getByRole('region', { name: '所选产物检查结果' })
  await limited.getByText(/无法判断/).first().waitFor()
  assert.equal((await request(`${api}/test/image-controls`)).check_calls.length, 6)
  const other = (await request(canvasUrl)).document.cards.find(card => card.id === 'other')
  assert.deepEqual(other.acceptance_requirements.map(item => [item.id, item.enabled]), [['color', false]])
  console.log('three outputs without automatic checks passed')
} catch (error) {
  await page?.screenshot({ path: join(output, 'failure.png') }).catch(() => {})
  throw error
} finally {
  await cleanup()
}
