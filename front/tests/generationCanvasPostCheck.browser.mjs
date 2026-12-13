import { storyboardCanvasApi, withFixedSource } from './storyboard-canvas-fixture.mjs'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import { createServer } from 'vite'
import { browserOutput, browserCleanup, captureBackend } from './browser-runtime.mjs'
import { openCanvasCard } from './generationCanvasWorkbench.browser-helpers.mjs'

const { chromium } = createRequire(import.meta.url)('playwright')
const root = fileURLToPath(new URL('..', import.meta.url))
const output = await browserOutput('jellyfish-canvas-post-check-')
const api = 'http://127.0.0.1:8317'
const base = `${api}/api/v1/studio/generation-canvases`
const json = { 'Content-Type': 'application/json' }
const backend = spawn('uv', ['run', '--no-sync', 'python', '-m', 'tests.generation_canvas_runtime_browser_server'], {
  cwd: join(root, '../backend'),
  env: { ...process.env, PYTHONPATH: join(root, '../backend'), UV_CACHE_DIR: '/tmp/jellyfish-uv-cache',
    CANVAS_BROWSER_DATABASE: join(output, 'browser.sqlite'), CANVAS_BROWSER_PORT: '8317' },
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
    server: { host: '127.0.0.1', port: 4317, strictPort: true, open: false, proxy: { '/api': api } } })
  await server.listen()
  browser = await chromium.launch({ headless: true, channel: process.env.PLAYWRIGHT_CHANNEL })
  page = await browser.newPage({ viewport: { width: 1440, height: 1000 } })
  page.setDefaultTimeout(12000)
  page.setDefaultNavigationTimeout(60000)
  await page.addInitScript(() => { window.__ENV = { BACKEND_URL: window.location.origin } })
  const request = async (url, method = 'GET', body) => {
    const response = await fetch(url, { method, headers: json, body: body ? JSON.stringify(body) : undefined })
    assert.ok(response.ok, await response.clone().text())
    const payload = await response.json()
    return payload.data ?? payload
  }
  const chapters = `${api}/api/v1/studio/chapters`
  const chapter = await request(chapters, 'POST', {
    id: 'post-check', project_id: 'canvas-project', title: '固定历史文字检查', index: 1, raw_text: '保留红伞。',
  })
  const canvas = await request(`${chapters}/${chapter.id}/canvases?project_id=canvas-project&request_id=${crypto.randomUUID()}`, 'POST')
  const canvasUrl = storyboardCanvasApi(base, canvas.id)
  const controlUrl = `${api}/test/runtime-controls`
  const document = { ...canvas.document, cards: [
    { id: 'target', type: 'model.text', model_id: 'canvas-runtime-text',
      prompt: { segments: [{ id: 'brief', kind: 'text', text: '红伞' }] } },
    { id: 'check', type: 'review.check', check_model_id: 'canvas-runtime-text' },
  ], edges: [
    { id: 'observe', source_card: 'target', source_port: 'check_basis', target_card: 'check', target_port: 'check_basis' },
  ], input_order: { check: { check_basis: ['observe'] } } }
  await request(canvasUrl, 'PUT', { request_id: 'seed', expected_revision: 0, document: withFixedSource(canvas, document) })
  await request(controlUrl, 'POST', { release: 2 })
  const run = async (id, partial = false) => {
    if (partial) await request(controlUrl, 'POST', { fail_next: true })
    const preview = await request(storyboardCanvasApi(base, canvas.id, `/precheck`), 'POST', { card_id: 'target' })
    const run = await request(storyboardCanvasApi(base, canvas.id, `/runs`), 'POST', { request_id: id, preview_token: preview.preview_token })
    for (let attempt = 0; attempt < 40; attempt++) {
      const runtime = await request(storyboardCanvasApi(base, canvas.id, `/runtime`))
      const node = runtime.runs.find(row => row.id === run.run_id)?.nodes[0]
      if (node?.status === (partial ? 'failed' : 'succeeded')) return run
      await delay(100)
    }
    throw new Error('generation did not finish')
  }
  await page.goto(`http://127.0.0.1:4317/projects/canvas-project/chapters/${chapter.id}/canvases/${canvas.id}`)
  await openCanvasCard(page, 'check')
  await page.getByRole('tab', { name: '产物验收', exact: true }).click()
  await page.getByText('尚无生成结果', { exact: true }).waitFor()
  assert.ok(await page.getByRole('button', { name: '检查所选产物', exact: true }).isDisabled())
  await page.goto('about:blank')
  const original = await run('first')
  document.cards[0].prompt.segments[0].text = '换成蓝伞'
  document.cards[1].acceptance_requirements = [{ id: 'red', stage: 'post', scope: '第一段开头', content: '保留红伞' }]
  await request(canvasUrl, 'PUT', { request_id: 'edit', expected_revision: 1, document: withFixedSource(canvas, document) })
  await run('partial', true)
  assert.deepEqual((await request(controlUrl)).check_calls, [])

  await page.goto(`http://127.0.0.1:4317/projects/canvas-project/chapters/${chapter.id}/canvases/${canvas.id}`)
  await openCanvasCard(page, 'check')
  const editor = page.locator('.generation-card-editor:visible')
  await editor.getByRole('tab', { name: '产物验收', exact: true }).click()
  const panel = page.getByRole('region', { name: '产物验收', exact: true })
  assert.equal(await editor.getByRole('button', { name: '检查所选产物', exact: true }).isDisabled(), true)
  const choose = async label => {
    await panel.locator('.ant-select').click()
    await page.locator('.ant-select-dropdown:visible').getByText(label).click()
  }
  const currentBefore = (await request(storyboardCanvasApi(base, canvas.id, '/runtime'))).current_outputs
  await choose(/当前输出.*修订 1.*完整交付/)
  const changedInput = '生成输入已变化，仍按产出该结果时的输入验收。'
  await panel.getByText(changedInput, { exact: true }).waitFor()
  await editor.getByRole('button', { name: '批量验收' }).click()
  const currentPlan = page.getByRole('dialog', { name: '逐份验收', exact: true })
  await currentPlan.getByText('产物验收 · 按要求验收', { exact: true }).waitFor()
  await currentPlan.getByText(changedInput, { exact: true }).waitFor()
  await currentPlan.getByRole('button', { name: '取消', exact: true }).click()
  assert.deepEqual((await request(controlUrl)).check_calls, [])
  await editor.locator('footer').getByText('controlled-text · 产物 1 份 · 文字模型检查 · 预计调用 1 次', { exact: true }).waitFor()
  await editor.getByRole('tab', { name: '检查记录' }).click()
  await page.route(/checks\/check\/products(?:\?|$)/, async route => {
    const response = await route.fetch()
    const payload = await response.json()
    payload.data = payload.data.filter(row => row.run_id !== original.run_id)
    await route.fulfill({ response, json: payload })
  }, { times: 1 })
  await editor.getByRole('tab', { name: '产物验收' }).click()
  await panel.getByText('所选产物已失效，请重新选择').waitFor()
  assert.ok(await editor.getByRole('button', { name: '检查所选产物', exact: true }).isDisabled())
  await editor.getByRole('tab', { name: '检查记录' }).click()
  await editor.getByRole('tab', { name: '产物验收' }).click()
  await panel.locator('summary').filter({ hasText: '保留红伞' }).click()
  await panel.getByText(/适用范围 第一段开头/).waitFor()
  const check = editor.getByRole('button', { name: '检查所选产物', exact: true })
  await check.click()
  await panel.getByRole('button', { name: '查看对应报告', exact: true }).last().click()
  const report = page.getByRole('region', { name: '检查报告', exact: true })
  await report.getByText('此结论仅适用于固定历史产物', { exact: true }).waitFor()
  await report.getByText('第一段第二段第三段', { exact: true }).filter({ visible: true }).waitFor()
  assert.equal(await report.getByText('验收标准已变化，原结论待复核', { exact: true }).count(), 0)
  const history = await request(storyboardCanvasApi(base, canvas.id, `/checks/check/reports`))
  assert.equal(history[0].product.run_id, original.run_id)
  await editor.getByText('检查模型 · controlled-text', { exact: true }).waitFor()
  const filter = report.getByRole('combobox', { name: '检查记录筛选' })
  for (const label of ['生成前', '生成后']) {
    await filter.click()
    await page.locator('.ant-select-dropdown:visible .ant-select-item-option').filter({ hasText: label }).click()
    if (label === '生成前') await report.getByText('暂无此范围的检查记录').waitFor()
  }
  const tasks = await request(`${api}/api/v1/film/tasks?project_id=canvas-project`)
  const sources = tasks.items.map(task => task.source).filter(source => source?.canvas_id === canvas.id)
  assert.equal(sources.find(source => source.run_id === original.run_id)?.chapter_id, chapter.id)
  assert.equal(sources.find(source => source.check_report_id === history[0].id)?.chapter_id, chapter.id)
  await editor.getByRole('tab', { name: '产物验收', exact: true }).click()
  await panel.getByText(/仍使用上次正式结果/).waitFor()
  await panel.locator('.ant-select').click()
  await page.locator('.ant-select-dropdown:visible').getByText(/当前输出.*修订 1/).waitFor()
  assert.equal(await page.locator('.ant-select-dropdown:visible').getByText(/修订 2.*生成失败/).count(), 0)
  await page.keyboard.press('Escape')
  assert.deepEqual((await request(storyboardCanvasApi(base, canvas.id, '/runtime'))).current_outputs, currentBefore)
  assert.equal((await request(controlUrl)).check_calls.length, 1, 'changing selection does not call the model')
  await editor.getByRole('tab', { name: '检查记录', exact: true }).click()
  await report.getByText('生成后', { exact: true }).waitFor()
  await report.getByText('第一段第二段第三段', { exact: true }).filter({ visible: true }).waitFor()
  await report.getByRole('button', { name: '补充说明后重新检查', exact: true }).click()
  const lead = report.getByRole('textbox', { name: '本次复核说明', exact: true })
  await lead.fill('请重新核对原产物第三段')
  await report.getByRole('button', { name: '按原报告复核', exact: true }).click()
  await report.getByRole('button', { name: '查看最新报告', exact: true }).click()
  await report.getByText(/原报告复核 · /).click()
  await report.getByText('本次复核说明 请重新核对原产物第三段', { exact: true }).waitFor()
  await report.getByText('第一段第二段第三段', { exact: true }).filter({ visible: true }).waitFor()
  const afterReview = await request(storyboardCanvasApi(base, canvas.id, `/checks/check/reports`))
  assert.equal(afterReview[0].product.run_id, original.run_id)
  assert.equal(afterReview[0].recheck.report_id, history[0].id)
  assert.deepEqual(afterReview[1], history[0])
  assert.equal((await request(controlUrl)).check_calls.length, 2)
  const free = await request(base, 'POST', { name: '独立文本验收' })
  const freeUrl = base + '/' + free.id
  const text = { id: 'brief', type: 'content.text', text: '她用右手握伞。' }
  const review = { id: 'review', type: 'review.check', check_model_id: 'canvas-runtime-text',
    acceptance_requirements: [{ id: 'hand', content: '人物用哪只手握伞' }] }
  const saveText = revision => request(freeUrl, 'PUT', {
    request_id: 'content-' + revision, expected_revision: revision, document: { ...free.document, cards: [text, review],
      edges: [{ id: 'source', source_card: text.id, source_port: 'check_basis', target_card: review.id, target_port: 'check_basis' }],
      input_order: { review: { check_basis: ['source'] } } },
  })
  await saveText(0)
  await page.goto('http://127.0.0.1:4317/canvases/' + free.id)
  await openCanvasCard(page, 'review')
  assert.equal(await editor.getByRole('tab', { name: '生成前检查' }).count(), 0)
  const inspectText = async () => {
    await editor.getByRole('tab', { name: '产物验收' }).click()
    await editor.getByRole('tabpanel', { name: '产物验收' }).getByText(text.text, { exact: true }).waitFor()
    await editor.getByRole('button', { name: '验收内容', exact: true }).click()
    await report.locator('blockquote').filter({ hasText: text.text }).waitFor()
  }
  await inspectText()
  await page.goto('about:blank')
  text.text = '她换成左手握伞。'
  await saveText(1)
  await page.goto('http://127.0.0.1:4317/canvases/' + free.id)
  await openCanvasCard(page, 'review')
  await editor.getByRole('tab', { name: '检查记录' }).click()
  await report.locator('blockquote').filter({ hasText: '她用右手握伞。' }).waitFor()
  await report.getByText('内容已变化，原结论待复核', { exact: true }).waitFor()
  await report.getByRole('button', { name: '按当前要求选择材料重验' }).click()
  const reassess = page.getByRole('dialog', { name: '逐份验收', exact: true })
  await reassess.getByText('已选 1 份 · 预计调用 1 次').waitFor()
  await reassess.getByText('她换成左手握伞。', { exact: true }).waitFor()
  await reassess.getByRole('button', { name: '确认逐份验收' }).click()
  await reassess.getByRole('button', { name: '查看报告' }).click()
  await report.locator('blockquote').filter({ hasText: '她换成左手握伞。' }).waitFor()
  console.log('historical text, one-shot pinned recheck, and rejected partial text passed')
} catch (error) {
  await page?.screenshot({ path: join(output, 'failure.png') }).catch(() => {})
  throw error
} finally {
  await cleanup()
}
