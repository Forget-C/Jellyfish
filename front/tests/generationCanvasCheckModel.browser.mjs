import { createStoryboardCanvas, storyboardCanvasApi, storyboardCanvasPath, withFixedSource } from './storyboard-canvas-fixture.mjs'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import { createServer } from 'vite'
import { browserOutput, browserCleanup, captureBackend } from './browser-runtime.mjs'
import { connectCanvasCards, toggleRunHistory, openCanvasCard, closeCanvasDetails, prepareCanvasCard, assertControlReachable } from './generationCanvasWorkbench.browser-helpers.mjs'

const { chromium } = createRequire(import.meta.url)('playwright')
const root = fileURLToPath(new URL('..', import.meta.url))
const output = await browserOutput('jellyfish-canvas-check-model-')
const api = 'http://127.0.0.1:8311'
const base = `${api}/api/v1/studio/generation-canvases`
const json = { 'Content-Type': 'application/json' }
const backend = spawn('uv', ['run', '--no-sync', 'python', '-m', 'tests.generation_canvas_runtime_browser_server'], {
  cwd: join(root, '../backend'),
  env: { ...process.env, PYTHONPATH: join(root, '../backend'), UV_CACHE_DIR: '/tmp/jellyfish-uv-cache',
    CANVAS_BROWSER_DATABASE: join(output, 'browser.sqlite'), CANVAS_BROWSER_PORT: '8311' },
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
    server: { host: '127.0.0.1', port: 4311, strictPort: true, open: false, proxy: { '/api': api } } })
  await server.listen()
  browser = await chromium.launch({ headless: true, channel: process.env.PLAYWRIGHT_CHANNEL })
  const context = await browser.newContext({ hasTouch: true, viewport: { width: 1440, height: 1000 } })
  page = await context.newPage()
  page.setDefaultTimeout(12000)
  await context.addInitScript(() => { window.__ENV = { BACKEND_URL: window.location.origin } })
  const manual = (await (await fetch(base, { method: 'POST', headers: json, body: JSON.stringify({ name: '手动验收' }) })).json()).data
  const manualUrl = base + '/' + manual.id
  const manualSeed = await fetch(manualUrl, { method: 'PUT', headers: json, body: JSON.stringify({
    request_id: 'manual', expected_revision: manual.revision,
    document: { ...manual.document, cards: [
      { id: 'model', type: 'model.text', model_id: 'canvas-runtime-text',
        prompt: { segments: [{ kind: 'text', id: 'prompt', text: '人物左手持伞' }] } },
      { id: 'review', type: 'review.check' },
      { id: 'another', type: 'model.text', model_id: 'canvas-runtime-text',
        prompt: { segments: [{ kind: 'text', id: 'prompt', text: '第二镜放下雨伞' }] } },
    ], edges: [{ id: 'link', source_card: 'model', source_port: 'check_basis', target_card: 'review', target_port: 'check_basis' }],
    input_order: { review: { check_basis: ['link'] } } },
  }) })
  assert.ok(manualSeed.ok, await manualSeed.text())
  await page.goto('http://127.0.0.1:4311/canvases/' + manual.id)
  await connectCanvasCards(page, 'another', 'review')
  await page.getByRole('button', { name: '保存画布', exact: true }).click()
  await page.getByLabel('画布保存状态').getByText('已保存', { exact: true }).waitFor()
  assert.equal((await (await fetch(manualUrl)).json()).data.document.edges.length, 2)
  await openCanvasCard(page, 'review')
  const review = page.getByRole('dialog')
  await review.getByRole('tab', { name: '验收要求' }).click()
  await review.getByRole('textbox', { name: '验收卡名称' }).fill('手部动作')
  await review.getByRole('button', { name: '添加要求' }).click()
  const savedRequirement = page.waitForResponse(response => response.url().includes(manualUrl.slice(api.length))
    && response.request().method() === 'PUT' && response.request().postData()?.includes('右手握伞') && response.ok())
  await review.getByRole('textbox', { name: '要求内容 1' }).fill('右手握伞')
  await savedRequirement
  assert.equal(await review.getByRole('button', { name: '整理布局', exact: true }).count(), 0)
  assert.equal(await review.getByRole('button', { name: '撤销', exact: true }).count(), 1)
  await page.reload()
  await openCanvasCard(page, 'review')
  await review.getByRole('tab', { name: '验收要求' }).click()
  assert.equal(await review.getByRole('textbox', { name: '验收卡名称' }).inputValue(), '手部动作')
  assert.equal(await review.getByRole('textbox', { name: '要求内容 1' }).textContent(), '右手握伞')
  await review.getByRole('tab', { name: '生成前检查' }).click()
  const chooseTarget = async index => {
    await review.getByRole('combobox', { name: '生成目标', exact: true }).click()
    await page.locator('.ant-select-dropdown:visible .ant-select-item-option').nth(index).click()
    await review.getByText('生成检查依据', { exact: true }).click()
  }
  await chooseTarget(1)
  await review.getByText('第二镜放下雨伞', { exact: true }).first().waitFor()
  await chooseTarget(0)
  await review.getByText('人物左手持伞', { exact: true }).first().waitFor()
  const temporaryModel = review.getByRole('combobox', { name: '本次验收模型' })
  await temporaryModel.fill('controlled')
  await page.locator('.ant-select-dropdown:visible').getByText('controlled-text', { exact: true }).click()
  await review.getByRole('tab', { name: '产物验收' }).click()
  await review.locator('footer').getByText('controlled-text', { exact: true }).waitFor()
  await review.getByRole('tab', { name: '生成前检查' }).click()
  await review.locator('footer').getByText(/预计调用 1 次/).waitFor()
  await review.locator('footer').getByRole('button', { name: '检查', exact: true }).click()
  await review.getByRole('tab', { name: '检查记录' }).click()
  await review.getByRole('tabpanel', { name: '检查记录' }).getByText('改为右手握伞', { exact: true }).waitFor()
  const free = (await (await fetch(base, { method: 'POST', headers: json, body: JSON.stringify({ name: '直接检查' }) })).json()).data
  const freeUrl = base + '/' + free.id
  const saved = await fetch(freeUrl, { method: 'PUT', headers: json, body: JSON.stringify({
    request_id: 'direct', expected_revision: free.revision,
    document: { ...free.document, cards: [{ id: 'direct', type: 'model.text', model_id: 'canvas-runtime-text' }] },
  }) })
  assert.ok(saved.ok, await saved.text())
  await page.goto('http://127.0.0.1:4311/canvases/' + free.id)
  const directDialog = page.getByRole('dialog', { name: '生成检查', exact: true })
  async function checkTabLayout(dialog, direct) {
    for (const [width, height] of [[390, 844], [1440, 520], [1440, 1000]]) {
      await page.setViewportSize({ width, height })
      const tabs = dialog.getByRole('tablist')
      const title = dialog.locator(direct ? '.ant-modal-title' : 'h2').first()
      const regions = [dialog, title, tabs, dialog.locator('footer')]
      const measure = async () => Promise.all(regions.map(region => region.boundingBox()))
      const labels = direct ? ['生成前检查', '生成后检查', '检查记录'] : ['验收要求', '生成前检查', '产物验收', '检查记录']
      if (!direct) {
        assert.deepEqual(await tabs.getByRole('tab').allTextContents(), labels)
        regions.push(dialog.getByRole('region', { name: '关联来源' }))
        assert.deepEqual(await title.evaluate(node => [getComputedStyle(node).fontSize, getComputedStyle(node).fontWeight]), ['16px', '600'])
      }
      let initial
      for (const name of [...labels, '生成前检查']) {
        const tab = dialog.getByRole('tab', { name, exact: true })
        if (width === 390) await tab.tap()
        else await tab.click()
        await dialog.getByRole('tabpanel', { name }).waitFor()
        await dialog.evaluate(node => Promise.all(node.getAnimations().map(animation => animation.finished)))
        const boxes = await measure()
        initial ??= boxes
        assert.deepEqual(boxes, initial, width + ' ' + name + ' keeps dialog, tabs and footer fixed')
        if (!direct) {
          assert.ok(boxes.every(Boolean), 'candidate strip and shared controls stay visible')
          const pageSize = await dialog.getByRole('tabpanel', { name }).locator('.canvas-editor-tab-page').boundingBox()
          assert.ok(pageSize.height > 76 && pageSize.y + pageSize.height <= boxes[3].y + 1)
          if (name === '检查记录') {
            assert.equal(await dialog.getByRole('combobox', { name: /本次验收模型|本卡默认模型|生成目标/ }).count(), 0)
          } else if (name !== '验收要求') {
            const model = dialog.getByRole('combobox', { name: '本次验收模型' })
            assert.ok(await model.isEditable())
            assert.ok((await dialog.locator('footer .ant-select').boundingBox()).height >= 40)
          }
        }
        if (name === '生成后检查' || name === '产物验收') {
          assert.ok(boxes[3] && boxes[3].y + boxes[3].height <= page.viewportSize().height)
          assert.equal(await dialog.getByRole('tab', { name: '联合验收' }).count(), 0)
          await page.keyboard.press('Tab')
          assert.ok(await dialog.evaluate(node => node.contains(document.activeElement)))
        }
      }
    }
  }
  for (const first of [true, false]) {
    await openCanvasCard(page, 'direct')
    await page.getByRole('button', { name: '生成检查', exact: true }).click()
    if (first) {
      await checkTabLayout(directDialog, true)
      await directDialog.getByRole('combobox', { name: '本次验收模型' }).click()
      await page.locator('.ant-select-dropdown:visible').getByText('controlled-text', { exact: true }).click()
      await directDialog.locator('footer').getByText(/预计调用 0 次/).waitFor()
      await directDialog.getByRole('button', { name: '检查', exact: true }).click()
    }
    await directDialog.getByRole('tab', { name: '检查记录' }).click()
    await directDialog.getByRole('tabpanel', { name: '检查记录' }).getByText(/仅核对已保存输入的编译诊断/).waitFor()
    if (first) {
      const before = (await (await fetch(freeUrl)).json()).data
      const linked = { ...before.document, cards: [...before.document.cards, { id: 'optional', type: 'review.check' }],
        edges: [{ id: 'link', source_card: 'direct', source_port: 'check_basis', target_card: 'optional', target_port: 'check_basis' }],
        input_order: { optional: { check_basis: ['link'] } } }
      const update = async (id, revision, document) => {
        const response = await fetch(freeUrl, { method: 'PUT', headers: json, body: JSON.stringify({ request_id: id, expected_revision: revision, document }) })
        assert.ok(response.ok, await response.text())
      }
      await update('link', before.revision, linked)
      await page.reload()
      await openCanvasCard(page, 'optional')
      const observer = page.getByRole('dialog', { name: '验收卡', exact: true })
      await observer.getByRole('combobox', { name: '本卡默认模型' }).waitFor()
      await checkTabLayout(observer, false)
      await observer.getByRole('tab', { name: '检查记录' }).click()
      assert.equal(await observer.getByRole('combobox', { name: /本次验收模型|本卡默认模型/ }).count(), 0)
      await observer.getByRole('tabpanel', { name: '检查记录' }).getByText(/仅核对已保存输入的编译诊断/).waitFor()
      await update('detach', before.revision + 1, before.document)
    }
    await page.reload()
  }
  assert.equal((await (await fetch(freeUrl + '/checks/direct/reports')).json()).data.length, 1)
  const checkStandard = async (id, content) => {
    const before = (await (await fetch(freeUrl)).json()).data
    const target = before.document.cards[0]
    target.prompt = { segments: [{ kind: 'text', id: 'prompt', text: '人物左手持伞' }] }
    target.acceptance_requirements = [{ id: 'hand', content, scope: '开场', source: '原文' }]
    const updated = await fetch(freeUrl, { method: 'PUT', headers: json, body: JSON.stringify({
      request_id: id, expected_revision: before.revision, document: before.document,
    }) })
    assert.ok(updated.ok, await updated.text())
    await page.reload()
    await openCanvasCard(page, 'direct')
    await page.getByRole('button', { name: '生成检查', exact: true }).click()
  }
  await checkStandard('initial', '右手握伞')
  await directDialog.getByRole('combobox', { name: '本次验收模型' }).click()
  await page.locator('.ant-select-dropdown:visible').getByText('controlled-text', { exact: true }).click()
  await directDialog.locator('footer').getByText(/预计调用 1 次/).waitFor()
  await directDialog.getByRole('button', { name: '重新检查', exact: true }).click()
  await directDialog.getByRole('tab', { name: '检查记录' }).click()
  const records = directDialog.getByRole('tabpanel', { name: '检查记录' })
  await records.getByText('改为右手握伞', { exact: true }).waitFor()
  await records.getByText('左手持伞', { exact: true }).waitFor()
  await checkStandard('changed', '左手握伞')
  await directDialog.getByRole('tab', { name: '检查记录' }).click()
  await records.getByText('验收要求或输入已变化，待复核', { exact: true }).waitFor()
  await records.getByText('改为右手握伞', { exact: true }).waitFor()
  const canvas = await createStoryboardCanvas(base, '独立文字检查')
  const canvasUrl = storyboardCanvasApi(base, canvas.id)
  const document = { ...canvas.document, cards: [
    { id: 'shot', type: 'direction.shot', estimated_duration: { text: '12 秒', state: 'proposal' },
      visible_result: { text: '保留灯光', state: 'fact' } },
    { id: 'target', type: 'model.video', config: { seconds: 5 },
      prompt: { segments: [{ id: 'shot-ref', kind: 'reference', binding_id: 'use-shot' }, { id: 'use-upstream', kind: 'reference', binding_id: 'upstream-binding' }] },
      input_bindings: [
      { id: 'use-shot', input_port: 'text', source: { canvas_id: canvas.id, card_id: 'shot', port_id: 'text', position: 0 } },
      { id: 'upstream-binding', input_port: 'text',
        source: { canvas_id: canvas.id, card_id: 'upstream', port_id: 'text', position: 0 } },
    ] },
    { id: 'upstream', type: 'model.text', model_id: 'canvas-runtime-text',
      prompt: { segments: [{ id: 'source-text', kind: 'text', text: '检查依赖的独立来源' }] } },
    { id: 'check', type: 'review.check', enabled_categories: ['P01', 'P06'] },
  ], edges: [
    { id: 'adopt', source_card: 'shot', source_port: 'text', target_card: 'target', target_port: 'text' },
    { id: 'adopt-upstream', source_card: 'upstream', source_port: 'text', target_card: 'target', target_port: 'text' },
    { id: 'observe', source_card: 'target', source_port: 'check_basis', target_card: 'check', target_port: 'check_basis' },
  ], input_order: { target: { text: ['adopt', 'adopt-upstream'] }, check: { check_basis: ['observe'] } } }
  const seed = await fetch(canvasUrl, { method: 'PUT', headers: json, body: JSON.stringify({ request_id: 'seed', expected_revision: 0, document: withFixedSource(canvas, document) }) })
  assert.ok(seed.ok, await seed.text())
  await page.goto(`http://127.0.0.1:4311${storyboardCanvasPath(canvas)}`)
  await page.getByRole('toolbar', { name: '卡片分类' }).getByRole('button', { name: '设计与验收', exact: true }).click()
  const menu = page.getByRole('navigation', { name: '添加卡片' })
  assert.ok((await menu.boundingBox()).width >= 240, 'design category keeps a usable width')
  assert.equal(await menu.getByRole('searchbox').count(), 0)
  await menu.getByRole('button', { name: '验收卡', exact: true }).waitFor()
  await menu.getByRole('button', { name: '关闭卡片列表' }).click()
  const face = page.locator('[data-card-id="check"]')
  await face.getByRole('button', { name: /^全部 \d+ 项$/ }).waitFor()
  assert.ok(await face.getByRole('button', { name: /^查看检查项：/ }).count() > 0, 'face shows actual check items before opening details')
  await openCanvasCard(page, 'check')
  const editor = page.locator('.generation-card-editor:visible')
  assert.equal(await page.getByRole('dialog', { name: '验收卡', exact: true }).getAttribute('aria-modal'), 'true', 'desktop opens the check editor directly as a modal')
  await editor.getByRole('region', { name: '已采用要求落实', exact: true })
    .getByText('暂不可执行 · 请选择独立的文字检查模型', { exact: true }).waitFor()
  await editor.getByRole('combobox', { name: '本卡默认模型' }).click()
  await page.locator('.ant-select-dropdown:visible').getByText('controlled-text', { exact: true }).click()
  await closeCanvasDetails(page)
  await page.getByRole('button', { name: '保存画布', exact: true }).click()
  for (let attempt = 0; ; attempt++) {
    const saved = (await (await fetch(canvasUrl)).json()).data.document.cards.find(card => card.id === 'check')
    if (saved.check_model_id === 'canvas-runtime-text') break
    assert.ok(attempt < 60, 'selected check model is saved')
    await delay(100)
  }
  const state = await (await fetch(canvasUrl)).json()
  assert.equal(state.data.document.cards.find(card => card.id === 'check').check_model_id, 'canvas-runtime-text')
  await page.reload()
  await prepareCanvasCard(page, 'check')
  await face.getByRole('button', { name: '检查', exact: true }).click()
  assert.equal(await editor.count(), 0, 'quick check does not open the editor')
  await face.getByRole('button', { name: '取消本轮检查', exact: true }).waitFor()
  const frozenOrder = await face.getByRole('button', { name: /^查看检查项：/ }).evaluateAll(nodes => nodes.map(node => node.getAttribute('aria-label')))
  await page.waitForResponse(response => response.request().method() === 'GET' && new URL(response.url()).pathname.endsWith(`${canvas.id}/checks/check/reports`))
  assert.deepEqual(await face.getByRole('button', { name: /^查看检查项：/ }).evaluateAll(nodes => nodes.map(node => node.getAttribute('aria-label'))), frozenOrder, 'running checks keep their row positions')
  assert.ok(frozenOrder.length <= 4, 'face has a finite item list')
  await page.screenshot({ path: join(output, 'check-face-running.png') })
  const controlUrl = `${api}/test/runtime-controls`
  const beforeEdit = (await (await fetch(canvasUrl)).json()).data
  const changedDocument = structuredClone(beforeEdit.document)
  changedDocument.cards.find(card => card.id === 'shot').visible_result.text = '保留柔和灯光'
  const changed = await fetch(canvasUrl, { method: 'PUT', headers: json, body: JSON.stringify({ request_id: 'change-running-basis', expected_revision: beforeEdit.revision, document: changedDocument }) })
  assert.ok(changed.ok, await changed.text())
  await page.reload()
  await prepareCanvasCard(page, 'check')
  await face.getByRole('button', { name: /查看检查项：.*可见结果/ }).locator('[data-check-status="待重查"]').waitFor()
  await fetch(controlUrl, { method: 'POST', headers: json, body: JSON.stringify({ check_release: true }) })
  await page.waitForResponse(response => response.request().method() === 'GET' && new URL(response.url()).pathname.endsWith(`${canvas.id}/checks/check/reports`))
  await face.locator('[data-check-status="待重查"]').first().waitFor()
  assert.equal(await editor.count(), 0, 'closed detail does not interrupt report polling')
  await face.getByRole('button', { name: '查看卡片问题' }).click()
  const checkIssues = page.getByRole('region', { name: '卡片问题', exact: true })
  const staleResult = checkIssues.getByRole('listitem').filter({ hasText: /可见结果.*待重查/ })
  await staleResult.getByRole('button', { name: '查看检查报告', exact: true }).click()
  const pinnedReport = editor.getByRole('region', { name: '检查报告', exact: true })
  await pinnedReport.getByText('保留灯光', { exact: true }).waitFor()
  assert.equal(await pinnedReport.getByText('12 秒', { exact: true }).filter({ visible: true }).count(), 0, 'explicit item opens only the matching report item')
  await pinnedReport.getByRole('button', { name: '定位检查项', exact: true }).click()
  await page.waitForFunction(() => document.activeElement?.closest('[data-check-item]') && document.activeElement.textContent.includes('可见结果'))
  await editor.getByRole('tab', { name: '检查记录', exact: true }).click()
  await pinnedReport.getByRole('button', { name: '定位当前来源', exact: true }).click()
  await page.locator('[data-card-details="shot"]').getByRole('textbox', { name: '可见结果内容' }).waitFor()
  await closeCanvasDetails(page)
  await openCanvasCard(page, 'check')
  await pinnedReport.getByText('保留灯光', { exact: true }).waitFor()
  await pinnedReport.getByRole('button', { name: '查看整份报告', exact: true }).click()
  await closeCanvasDetails(page)
  await face.getByRole('button', { name: /^查看检查项：/ }).first().click()
  assert.equal(await editor.getByRole('tab', { name: '生成前检查', exact: true }).getAttribute('aria-selected'), 'true')
  const preSize = await editor.boundingBox()
  await editor.getByRole('tab', { name: '检查记录', exact: true }).click()
  assert.deepEqual(await editor.boundingBox(), preSize, 'switching tabs keeps the modal bounds')
  await page.keyboard.press('Escape')
  await editor.waitFor({ state: 'hidden' })
  await openCanvasCard(page, 'check')
  assert.equal(await editor.getByRole('tab', { name: '检查记录', exact: true }).getAttribute('aria-selected'), 'true', 'ordinary reopen restores the last page')
  await page.mouse.click(2, 2)
  await editor.waitFor({ state: 'hidden' })
  await face.getByRole('button', { name: /^查看检查项：/ }).first().click()
  assert.equal(await editor.getByRole('tab', { name: '生成前检查', exact: true }).getAttribute('aria-selected'), 'true', 'explicit item takes priority over the restored tab')
  await editor.getByRole('tab', { name: '检查记录', exact: true }).click()
  const report = page.getByRole('region', { name: '检查报告', exact: true })
  const statuses = report.getByRole('list', { name: '模型检查执行状态' })
  await report.getByText('风险建议', { exact: true }).waitFor()
  await report.getByText('保留灯光', { exact: true }).waitFor()
  await statuses.getByRole('button', { name: '重新检查此项', exact: true }).click()
  await report.getByRole('button', { name: '查看最新报告', exact: true }).waitFor()
  await report.getByText(/整卡检查/).waitFor()
  await report.getByRole('button', { name: '查看最新报告', exact: true }).click()
  await report.getByText(/单项检查/).waitFor()
  await report.getByText('12 秒', { exact: true }).waitFor()
  const { check_calls: calls } = await (await fetch(controlUrl)).json()
  assert.equal(calls.length, 3)
  assert.equal(calls.filter(field => field === 'visible_result').length, 1)
  assert.equal(calls.filter(field => field === 'estimated_duration').length, 2)
  const history = await (await fetch(storyboardCanvasApi(base, canvas.id, `/checks/check/reports`))).json()
  assert.equal(history.data.length, 2)
  assert.equal(history.data[1].results.length, 2)
  assert.ok(history.data[1].executions.some(execution => execution.status === 'failed'))
  const currentBasis = (await (await fetch(storyboardCanvasApi(base, canvas.id, `/checks/check`))).json()).data.basis
  assert.deepEqual(currentBasis.observed_model_inputs, ['upstream'])
  await editor.getByRole('tab', { name: '生成前检查', exact: true }).click()
  const basisRequests = []
  const readsCheckBasis = request => request.method() === 'GET' && new URL(request.url()).pathname.endsWith(`/${canvas.id}/checks/check`)
  page.on('request', request => {
    if (readsCheckBasis(request)) basisRequests.push(request.url())
  })
  for (let attempt = 0; ; attempt++) {
    assert.ok(attempt < 50, 'canvas SSE was not connected')
    if ((await (await fetch(controlUrl)).json()).stream_connections > 0) break
    await delay(100)
  }
  const upstream = await (await fetch(storyboardCanvasApi(base, canvas.id, `/precheck`), { method: 'POST', headers: json,
    body: JSON.stringify({ card_id: 'upstream' }) })).json()
  assert.ok(upstream.data.can_run)
  const generated = await fetch(storyboardCanvasApi(base, canvas.id, `/runs`), { method: 'POST', headers: json,
    body: JSON.stringify({ request_id: 'upstream-output', preview_token: upstream.data.preview_token }) })
  assert.ok(generated.ok, await generated.clone().text())
  await fetch(controlUrl, { method: 'POST', headers: json, body: JSON.stringify({ release: 1 }) })
  for (let attempt = 0; ; attempt++) {
    assert.ok(attempt < 50)
    const runtime = (await (await fetch(storyboardCanvasApi(base, canvas.id, `/runtime`))).json()).data
    if (JSON.stringify(runtime.runs).includes('第二段')) break
    await delay(100)
  }
  assert.equal(basisRequests.length, 0, 'provisional upstream text does not reload the check basis')
  const refreshed = page.waitForResponse(response => readsCheckBasis(response.request()))
  await fetch(controlUrl, { method: 'POST', headers: json, body: JSON.stringify({ release: 2 }) })
  assert.ok((await refreshed).ok())
  await editor.getByText('生成检查依据', { exact: true }).click()
  await editor.getByRole('region', { name: '实际提交文本' }).getByText(/第一段第二段第三段/).waitFor()
  const { run_id: runId } = (await generated.json()).data
  const runtime = (await (await fetch(storyboardCanvasApi(base, canvas.id, '/runtime'))).json()).data
  const nodeId = runtime.runs.find(run => run.id === runId).nodes[0].id
  const pageUrl = `http://127.0.0.1:4311${storyboardCanvasPath(canvas)}`
  await page.goto(`${pageUrl}&${new URLSearchParams({ run: runId, node: nodeId, context: 'kept' })}`)
  await page.getByRole('region', { name: '画布运行历史' }).locator(`[data-history-run="${runId}"] [data-history-node="${nodeId}"]`).waitFor()
  await toggleRunHistory(page)
  await page.waitForURL(url => !url.searchParams.has('run') && !url.searchParams.has('node'))
  assert.equal(new URL(page.url()).searchParams.get('canvas'), canvas.id)
  assert.equal(new URL(page.url()).searchParams.get('context'), 'kept')
  await page.reload()
  await page.getByRole('button', { name: '更多操作', exact: true }).waitFor()
  assert.equal(await page.getByRole('region', { name: '画布运行历史' }).isVisible(), false)
  const taskList = (await (await fetch(`${api}/api/v1/film/tasks?project_id=canvas-project&target_id=${history.data[1].id}`)).json()).data
  assert.equal(taskList.items[0].source.check_report_id, history.data[1].id)
  const params = new URLSearchParams({ check: taskList.items[0].source.check_card_id,
    report: taskList.items[0].source.check_report_id })
  await page.goto(`${pageUrl}&${params}`)
  await report.getByText(/整卡检查/).waitFor()
  await page.screenshot({ path: join(output, 'check-task-link-desktop.png') })
  await page.setViewportSize({ width: 390, height: 844 })
  await page.reload()
  await report.getByText(/整卡检查/).waitFor()
  assert.equal(await page.locator('.wb-details:visible').evaluate(node => node.scrollWidth <= node.clientWidth), true)
  await page.screenshot({ path: join(output, 'check-task-link-mobile.png') })
  await editor.getByRole('tab', { name: '生成前检查', exact: true }).click()
  await assertControlReachable(editor.getByRole('button', { name: '重新检查', exact: true }), 'narrow check footer')
  await closeCanvasDetails(page)
  await page.getByRole('toolbar', { name: '卡片分类' }).getByRole('button', { name: '设计与验收', exact: true }).click()
  const menuBox = await menu.boundingBox()
  assert.ok(menuBox.x >= 0 && menuBox.x + menuBox.width <= 390, 'narrow check menu stays within viewport')
  assert.equal(await menu.evaluate(node => node.scrollWidth <= node.clientWidth), true)
  await menu.getByRole('button', { name: '关闭卡片列表' }).click()
  await page.setViewportSize({ width: 1440, height: 1000 })
  params.set('report', '00000000-0000-0000-0000-000000000000')
  await page.goto(`${pageUrl}&${params}`)
  await report.getByText('指定报告暂不可用', { exact: true }).waitFor()
  assert.equal(await report.getByRole('list', { name: '模型检查执行状态' }).count(), 0, 'missing explicit report does not show actions for another report')
  const sound = await createStoryboardCanvas(base, '声音能力检查')
  const soundDocument = { ...sound.document, cards: [
    { id: 'target', type: 'model.video', config: { seconds: 5, ratio: '16:9' }, prompt: { segments: [{ id: 'sound', kind: 'text', text: '使用音频参考' }] } },
    { id: 'check', type: 'review.check', enabled_categories: ['P08'] },
  ], edges: [
    { id: 'observe', source_card: 'target', source_port: 'check_basis', target_card: 'check', target_port: 'check_basis' },
  ], input_order: { check: { check_basis: ['observe'] } } }
  const soundSaved = await fetch(storyboardCanvasApi(base, sound.id), { method: 'PUT', headers: json,
    body: JSON.stringify({ request_id: 'seed-sound', expected_revision: 0, document: withFixedSource(sound, soundDocument) }) })
  assert.ok(soundSaved.ok, await soundSaved.text())
  await page.goto(`http://127.0.0.1:4311${storyboardCanvasPath(sound)}`)
  await openCanvasCard(page, 'check')
  await editor.getByRole('switch', { name: '启用类别：声音要求与已声明能力匹配', exact: true }).waitFor()
  await editor.getByRole('button', { name: '检查', exact: true }).click()
  await editor.getByRole('tab', { name: '检查记录', exact: true }).click()
  await report.getByText(/音频参考输入：声明未知/).waitFor()
  await report.getByText(/实际音轨的对白准确性.*未核验/).waitFor()
  await report.getByRole('list', { name: '要求证据', exact: true }).getByText(/使用音频参考/).waitFor()
  await report.getByRole('button', { name: '补充说明后重新检查', exact: true }).click()
  await report.getByRole('textbox', { name: '本次复核说明', exact: true }).fill('请按原模型能力复核')
  await report.getByRole('button', { name: '按原报告复核', exact: true }).click()
  await report.getByRole('button', { name: '查看最新报告', exact: true }).click()
  await report.getByText(/原报告复核 · /).waitFor()
  await report.getByText(/音频参考输入：声明未知/).filter({ visible: true }).waitFor()
  assert.equal((await (await fetch(controlUrl)).json()).check_calls.length, 3, 'explicit P08 and recheck required no provider call')
  const many = await createStoryboardCanvas(base, '检查清单边界')
  const manyUrl = storyboardCanvasApi(base, many.id)
  const shots = Array.from({ length: 6 }, (_, index) => ({ id: `shot-${index}`, name: `镜头${index + 1}`, type: 'direction.shot', estimated_duration: { text: '12 秒', state: 'proposal' } }))
  const shotTarget = (canvasId, selected) => ({
    id: 'target', type: 'model.video', config: { seconds: 5 },
    prompt: { segments: selected.map(shot => ({ id: 'ref-' + shot.id, kind: 'reference', binding_id: shot.id })) },
    input_bindings: selected.map(shot => ({ id: shot.id, input_port: 'text', source: { canvas_id: canvasId, card_id: shot.id, port_id: 'text', position: 0 } })),
  })
  const manyDocument = { ...many.document, cards: [...shots, shotTarget(many.id, shots), { id: 'check', type: 'review.check', enabled_categories: ['P06'] }],
    edges: [...shots.map(shot => ({ id: `adopt-${shot.id}`, source_card: shot.id, source_port: 'text', target_card: 'target', target_port: 'text' })), { id: 'observe', source_card: 'target', source_port: 'check_basis', target_card: 'check', target_port: 'check_basis' }],
    input_order: { target: { text: shots.map(shot => `adopt-${shot.id}`) }, check: { check_basis: ['observe'] } } }
  const seeded = await fetch(manyUrl, { method: 'PUT', headers: json, body: JSON.stringify({ request_id: 'seed-many', expected_revision: 0, document: withFixedSource(many, manyDocument) }) })
  assert.ok(seeded.ok, await seeded.text())
  await page.goto(`http://127.0.0.1:4311${storyboardCanvasPath(many)}`)
  await face.getByText(/已启用 6 项/).waitFor()
  assert.equal(await face.getByRole('button', { name: /^查看检查项：/ }).count(), 4)
  await openCanvasCard(page, 'check')
  const category = editor.getByRole('region', { name: '明确时长要求匹配', exact: true })
  const empty = editor.getByRole('group', { name: '空分类' })
  await empty.locator('summary').click()
  await empty.getByText('声音要求与已声明能力匹配', { exact: true }).waitFor()
  await empty.locator('summary').click()
  const itemSwitch = category.getByRole('switch', { name: /^纳入整卡检查：镜头1/ })
  await itemSwitch.uncheck()
  const categorySwitch = category.getByRole('switch', { name: '启用类别：明确时长要求匹配', exact: true })
  await categorySwitch.uncheck()
  await category.getByText(/全部关闭/).waitFor()
  await categorySwitch.check()
  assert.equal(await itemSwitch.isChecked(), false, 'category toggle preserves excluded items')
  await page.screenshot({ path: join(output, 'check-pre-desktop.png') })
  await page.setViewportSize({ width: 1440, height: 500 })
  await assertControlReachable(editor.getByRole('button', { name: '检查', exact: true }), 'short desktop check footer')
  const firstItem = category.getByRole('button', { name: /^镜头1 ·/ })
  await firstItem.click()
  await category.getByRole('button', { name: '定位来源' }).click()
  await page.getByRole('dialog', { name: '镜头1', exact: true }).waitFor()
  assert.equal(await page.getByRole('dialog', { name: '验收卡', exact: true }).count(), 0)
  await openCanvasCard(page, 'check')
  assert.equal(await firstItem.getAttribute('aria-expanded'), 'true', 'returning from the source keeps the check item expanded')
  const checkPage = editor.getByRole('region', { name: '生成前检查', exact: true })
  const position = await checkPage.evaluate(element => { element.scrollTop = 100; return element.scrollTop })
  assert.ok(position > 0, 'long list scrolls within the short modal')
  await page.waitForFunction(() => document.querySelector('[aria-label="生成前检查"]')?.scrollTop > 0)
  await closeCanvasDetails(page)
  await openCanvasCard(page, 'check')
  assert.equal(await checkPage.evaluate(element => element.scrollTop), position, 'reopen restores the current page scroll')
  await page.screenshot({ path: join(output, 'check-pre-short-desktop.png') })
  await page.setViewportSize({ width: 1440, height: 1000 })
  await closeCanvasDetails(page)
  await page.getByRole('button', { name: '保存画布', exact: true }).click()
  await face.getByText(/已启用 5 项/).waitFor()
  await page.reload()
  await face.getByText(/已启用 5 项/).waitFor()
  const other = await page.context().newPage()
  await other.goto(page.url())
  await other.getByText('此画布当前只读', { exact: true }).waitFor()
  await openCanvasCard(other, 'check')
  await other.getByRole('tab', { name: '检查记录', exact: true }).click()
  assert.equal(await other.getByRole('combobox', { name: '检查记录筛选' }).isEnabled(), true, 'readonly can browse reports')
  await other.getByRole('tab', { name: '生成前检查', exact: true }).click()
  assert.equal(await other.locator('.generation-card-editor:visible').getByRole('button', { name: '检查', exact: true }).isDisabled(), true)
  await other.getByRole('group', { name: '空分类' }).locator('summary').click()
  await other.getByText('声音要求与已声明能力匹配', { exact: true }).waitFor()
  await other.close()
  const single = await createStoryboardCanvas(base, '未纳入整卡的单项检查')
  const singleSeed = await fetch(storyboardCanvasApi(base, single.id), { method: 'PUT', headers: json, body: JSON.stringify({
    request_id: 'seed-single', expected_revision: 0,
    document: { ...single.document, cards: [...single.document.cards, shots[0], shotTarget(single.id, [shots[0]]), manyDocument.cards.at(-1)],
      edges: manyDocument.edges.filter(edge => ['adopt-shot-0', 'observe'].includes(edge.id)),
      input_order: { target: { text: ['adopt-shot-0'] }, check: { check_basis: ['observe'] } } },
  }) })
  assert.ok(singleSeed.ok, await singleSeed.text())
  await page.goto(`http://127.0.0.1:4311${storyboardCanvasPath(single)}`)
  await face.getByText(/已启用 1 项/).waitFor()
  await openCanvasCard(page, 'check')
  await itemSwitch.uncheck()
  await closeCanvasDetails(page)
  await page.getByRole('button', { name: '保存画布', exact: true }).click()
  await face.getByText(/已启用 0 项/).waitFor()
  await openCanvasCard(page, 'check')
  const excluded = category.getByRole('button', { name: /^检查此项：镜头1/ })
  await excluded.click()
  await category.getByRole('button', { name: /^重新检查此项：镜头1/ }).waitFor()
  await closeCanvasDetails(page)
  await face.getByText(/已启用 0 项/).waitFor()
  await face.getByRole('button', { name: '查看卡片问题', exact: true }).click()
  const excludedIssue = page.getByRole('region', { name: '卡片问题', exact: true }).getByRole('listitem').filter({ hasText: /镜头1.*风险建议/ })
  await excludedIssue.getByRole('button', { name: '查看检查报告', exact: true }).click()
  await editor.getByRole('tab', { name: '检查记录', exact: true, selected: true }).waitFor()
  await editor.getByRole('region', { name: '检查报告', exact: true }).getByText(/单项检查/).waitFor()
  await report.getByRole('button', { name: '定位检查项', exact: true }).click()
  const heading = category.getByRole('button', { name: '明确时长要求匹配', exact: true })
  await page.waitForFunction(() => document.activeElement?.closest('[data-check-item]'))
  await heading.click()
  assert.equal(await heading.getAttribute('aria-expanded'), 'false')
  await category.getByText(/待关注 1/).waitFor()
  const refresh = editor.getByRole('button', { name: '刷新检查依据' })
  const previewUrl = value => value.pathname.endsWith(single.id + '/checks/check')
  await page.route(previewUrl, async route => {
    const response = await route.fetch()
    const body = await response.json()
    body.data.items = body.data.items.filter(item => item.category !== 'P06')
    Object.assign(body.data.categories.find(row => row.id === 'P06'), { availability: 'not_applicable', reason: '未采用可核对时长的镜头设计' })
    await route.fulfill({ response, json: body })
  })
  await refresh.click()
  await category.waitFor({ state: 'hidden' })
  await empty.locator('summary').click()
  await empty.getByText('明确时长要求匹配', { exact: true }).waitFor()
  await page.unroute(previewUrl)
  const refreshedSingle = page.waitForResponse(response => new URL(response.url()).pathname.endsWith(single.id + '/checks/check'))
  await refresh.click()
  await refreshedSingle
  await heading.waitFor()
  await page.waitForFunction(() => !document.querySelector('.generation-check-intro button')?.disabled)
  assert.equal(await heading.getAttribute('aria-expanded'), 'false')
  assert.equal(await category.locator(':focus').count(), 0)
  await closeCanvasDetails(page)
  await openCanvasCard(page, 'check')
  assert.equal(await heading.getAttribute('aria-expanded'), 'false')
  await editor.getByRole('tab', { name: '检查记录', exact: true }).click()
  await report.getByRole('button', { name: '定位检查项', exact: true }).click()
  await page.waitForFunction(() => document.activeElement?.closest('[data-check-item]'))
  assert.equal(await heading.getAttribute('aria-expanded'), 'true')
  const language=await page.context().newPage()
  await language.goto('http://127.0.0.1:4311/canvases')
  await language.getByRole('button',{name:'用户与语言设置'}).click()
  await language.getByRole('menuitem',{name:'English',exact:true}).click()
  await language.close()
  await page.reload()
  await face.press('Enter')
  await editor.getByRole('tab',{name:'Check history',exact:true}).click()
  const translatedReport=editor.getByRole('region',{name:'Check report',exact:true})
  await translatedReport.getByText(/Single-item check/).waitFor()
  await translatedReport.getByText('Risk advisory',{exact:true}).first().waitFor()
  await editor.getByRole('tab',{name:'Pre-generation check',exact:true}).click()
  const retry=editor.getByRole('button',{name:/^Recheck item.*镜头1/}).first()
  const rerun=page.waitForRequest(request=>request.method()==='POST' && request.postDataJSON()?.item_id)
  await retry.click()
  const retryRequest=await rerun
  assert.ok(retryRequest.url().includes(single.id))
  assert.ok(retryRequest.url().includes('check'))
  console.log('check model, partial failure, single-item retry, and sound capability rule passed')
} catch (error) {
  await page?.screenshot({ path: join(output, 'failure.png') }).catch(() => {})
  throw error
} finally {
  await cleanup()
}
