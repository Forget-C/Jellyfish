import { toggleRunHistory, openRunHistoryRecord } from './generationCanvasWorkbench.browser-helpers.mjs'
import { createStoryboardCanvas, storyboardCanvasApi, storyboardCanvasPath, withFixedSource } from './storyboard-canvas-fixture.mjs'
import { closeCanvasDetails, openModelInspection } from './generationCanvasWorkbench.browser-helpers.mjs'
import { browserOutput, browserCleanup, captureBackend } from './browser-runtime.mjs'
import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { spawn, execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import { createServer } from 'vite'
const { chromium } = createRequire(import.meta.url)('playwright')
const root = fileURLToPath(new URL('..', import.meta.url))
const output = await browserOutput('jellyfish-generation-canvas-video-')
const fixture = join(output, 'audio-video.mp4')
execFileSync('/opt/homebrew/bin/ffmpeg', ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=blue:s=160x90:d=1', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1', '-c:v', 'libx264', '-c:a', 'aac', '-shortest', '-y', fixture])
const api = 'http://127.0.0.1:8279', base = `${api}/api/v1/studio/generation-canvases`
const jsonHeaders = { 'Content-Type': 'application/json' }
const providerSubmissions = async () => (await (await fetch(`${api}/test/video-controls`)).json()).calls.filter(call => call.method === 'POST')
const precheckVideo = async (canvas, cardId) => {
  const response = await fetch(storyboardCanvasApi(base, canvas.id, '/precheck'), {
    method: 'POST', headers: jsonHeaders, body: JSON.stringify({ card_id: cardId }),
  })
  assert.ok(response.ok, await response.clone().text())
  return (await response.json()).data
}
const submitVideo = async (canvas, cardId, requestId) => {
  const preview = await precheckVideo(canvas, cardId)
  assert.equal(preview.can_run, true, JSON.stringify(preview.diagnostics))
  assert.ok(preview.preview_token)
  const count = (await providerSubmissions()).length
  const accepted = await fetch(storyboardCanvasApi(base, canvas.id, '/runs'), {
    method: 'POST', headers: jsonHeaders, body: JSON.stringify({ request_id: requestId, preview_token: preview.preview_token }),
  })
  assert.ok(accepted.ok, await accepted.clone().text())
  const run = (await accepted.json()).data
  await fetch(`${api}/test/video-controls`, { method: 'POST', headers: jsonHeaders, body: JSON.stringify({ release: true }) })
  for (let attempt = 0; attempt < 100; attempt++) {
    const call = (await providerSubmissions())[count]
    const runtime = (await (await fetch(storyboardCanvasApi(base, canvas.id, '/runtime'))).json()).data
    const node = runtime.runs.find(row => row.id === run.run_id)?.nodes[0]
    assert.notEqual(node?.status, 'failed', node?.error_message)
    if (call && node?.status === 'succeeded') {
      await fetch(`${api}/test/video-controls`, { method: 'POST', headers: jsonHeaders, body: JSON.stringify({ release: false }) })
      return { preview, call }
    }
    await delay(200)
  }
  assert.fail(`Isolated video run did not complete: ${requestId}`)
}
const backend = spawn('uv', ['run', '--no-sync', 'python', '-m', 'tests.generation_canvas_video_browser_server'], {
  cwd: join(root, '../backend'), env: { ...process.env, UV_CACHE_DIR: '/tmp/jellyfish-uv-cache', CANVAS_BROWSER_DATABASE: join(output, 'browser.sqlite'), CANVAS_BROWSER_MEDIA_STORAGE: join(output, 'media'), CANVAS_BROWSER_PORT: '8279', CANVAS_VIDEO_FIXTURE: fixture }, stdio: ['ignore', 'pipe', 'pipe'],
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
  const schema = await (await fetch(`${api}/openapi.json`)).json()
  assert.ok(schema.components.schemas.InputBinding.properties.subject_name, 'running backend exposes binding group contract')
  await writeFile(join(output, 'openapi-8279.json'), JSON.stringify(schema))
  const productionSchema = { ...schema, paths: Object.fromEntries(Object.entries(schema.paths).filter(([path]) => !path.startsWith('/test/'))) }
  assert.deepEqual(productionSchema, JSON.parse(await readFile(join(root, 'openapi.json'), 'utf8')), 'independent backend production routes match committed OpenAPI')
  server = await createServer({ root, server: { host: '127.0.0.1', port: 4279, strictPort: true, open: false, proxy: { '/api': api } } })
  await server.listen()
  browser = await chromium.launch({ headless: true, channel: process.env.PLAYWRIGHT_CHANNEL })
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } })
  page = await context.newPage()
  page.setDefaultTimeout(12000)
  page.on('pageerror', error => console.log('PAGE ERROR', error.message))
  await page.addInitScript(() => { window.__ENV = { BACKEND_URL: window.location.origin } })
  const omni = await createStoryboardCanvas(base, 'S02 悟空挥棒')
  const uploadReference = async filename => {
    const upload = new FormData()
    upload.append('file', new Blob([Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64')], { type: 'image/png' }), filename)
    upload.append('project_id', 'canvas-project')
    upload.append('usage_kind', 'canvas_upload')
    upload.append('source_ref', omni.id)
    const response = await fetch(api + '/api/v1/studio/files/upload', { method: 'POST', body: upload })
    assert.ok(response.ok, await response.clone().text())
    return (await response.json()).data
  }
  const file = await uploadReference('character.png')
  const valley = await uploadReference('valley.png')
  assert.notEqual(file.id, valley.id)

  const drama = await fetch(`${api}/api/v1/llm/models`, { method: 'POST', headers: jsonHeaders,
    body: JSON.stringify({ id: 'video-switch-drama', name: 'viduq3-drama', category: 'video', provider_id: 'subjects-provider' }) })
  assert.ok(drama.ok, await drama.clone().text())
  const switchingCanvas = await createStoryboardCanvas(base, '切换模型后预检')
  const switchSource = { canvas_id: switchingCanvas.id, card_id: 'frame', port_id: 'image', position: 0 }
  const switchDoc = withFixedSource(switchingCanvas, { ...switchingCanvas.document, cards: [
    { id: 'frame', type: 'content.image', file_id: file.id },
    { id: 'switch-model', type: 'model.video', model_id: 'video-omni', config: { ratio: '9:16', seconds: 5 },
      prompt: { segments: [{ id: 'prompt', kind: 'text', text: '镜头推进' }] },
      input_bindings: [{ id: 'first', source: switchSource, input_port: 'first_frame' }] },
  ], edges: [{ id: 'first-edge', source_card: 'frame', source_port: 'image', target_card: 'switch-model', target_port: 'first_frame' }],
  input_order: { 'switch-model': { first_frame: ['first-edge'] } } })
  const switchSeed = await fetch(storyboardCanvasApi(base, switchingCanvas.id), { method: 'PUT', headers: jsonHeaders,
    body: JSON.stringify({ request_id: 'switch-seed', expected_revision: 0, document: switchDoc }) })
  assert.ok(switchSeed.ok, await switchSeed.text())
  await page.goto('http://127.0.0.1:4279' + storyboardCanvasPath(switchingCanvas))
  await page.locator('[data-card-id="switch-model"]').press('Enter')
  const modeConfirmation = page.getByRole('dialog', { name: '切换视频模式', exact: true })
  const switchPrecheck = page.getByRole('button', { name: '预检运行', exact: true })
  const dramaCapability = /\/models\/video-switch-drama\/capability(?:\?|$)/
  let releaseCapability
  const waitForCapability = new Promise(resolve => { releaseCapability = resolve })
  await page.route(dramaCapability, async route => {
    await waitForCapability
    await route.continue()
  }, { times: 1 })
  const capabilityRequested = page.waitForRequest(dramaCapability)
  const selectedModel = page.getByRole('combobox', { name: '选择模型', exact: true })
  try {
    await selectedModel.click()
    await page.locator('.ant-select-dropdown:visible').getByText('viduq3-drama', { exact: true }).click()
    await capabilityRequested
    assert.equal(await switchPrecheck.isDisabled(), true, 'precheck waits for the selected model')
  } finally { releaseCapability() }
  await page.waitForFunction(() => document.querySelector('[aria-label="选择模型"]')
    ?.closest('.ant-select')?.textContent?.includes('viduq3-drama'))
  await page.getByRole('status', { name: '画布保存状态' }).filter({ hasText: '已保存' }).waitFor()
  await switchPrecheck.click()
  const switchPreview = page.getByRole('dialog', { name: '运行预检', exact: true })
  await switchPreview.locator('.generation-run-preview-summary').getByText(/viduq3-drama/).waitFor()
  assert.equal(await switchPreview.getByText('当前模式本次不发送画幅，已保留卡片偏好', { exact: true }).count(), 0)
  await switchPreview.getByRole('button', { name: '返回画布', exact: true }).click()
  console.log('PASS Kling 3.0 to Vidu Q3 Drama precheck')

  const editModel = await fetch(`${api}/api/v1/llm/models`, { method: 'POST', headers: jsonHeaders,
    body: JSON.stringify({ id: 'video-kling4', name: 'kling-4.0', category: 'video', provider_id: 'omni-provider' }) })
  assert.ok(editModel.ok, await editModel.text())
  const videoUpload = new FormData()
  videoUpload.append('file', new Blob([await readFile(fixture)], { type: 'video/mp4' }), 'original.mp4')
  videoUpload.append('project_id', 'canvas-project')
  videoUpload.append('usage_kind', 'generation_upload')
  const clip = await fetch(`${api}/api/v1/studio/files/upload`, { method: 'POST', body: videoUpload })
  assert.ok(clip.ok, await clip.clone().text())
  const clipId = (await clip.json()).data.id
  const roleCanvas = await createStoryboardCanvas(base, '视频用途切换')
  const roleUrl = storyboardCanvasApi(base, roleCanvas.id)
  const roleDocument = withFixedSource(roleCanvas, { ...roleCanvas.document, cards: [
    { id: 'original', type: 'content.video', file_id: clipId },
    { id: 'video', type: 'model.video', model_id: 'video-switch-drama',
      prompt: { segments: [{ id: 'instruction', kind: 'text', text: '请保留镜头运动' }] } },
  ], edges: [], input_order: {} })
  const roleSaved = await fetch(roleUrl, { method: 'PUT', headers: jsonHeaders,
    body: JSON.stringify({ request_id: 'roles', expected_revision: 0, document: roleDocument }) })
  assert.ok(roleSaved.ok, await roleSaved.text())
  await page.route(url => url.pathname.endsWith(`/${roleCanvas.id}/cards/video/outputs`), async route => {
    const response = await route.fetch()
    const json = await response.json()
    const original = json.data?.candidates.find(output => output.source.card_id === 'original')
    if (original) json.data.candidates.push({ ...original, token: '@视频2', source: { ...original.source, position: 1 } })
    await route.fulfill({ response, json })
  })
  await page.goto('http://127.0.0.1:4279' + storyboardCanvasPath(roleCanvas))
  await page.locator('[data-card-id="video"]').press('Enter')
  await page.locator('.generation-material-composer').waitFor()
  await page.getByRole('button', { name: '添加模型来源', exact: true }).click()
  await page.locator('.ant-dropdown-menu-submenu-title').filter({ hasText: '上传参考素材' }).hover()
  await page.getByRole('menuitem', { name: '上传视频素材', exact: true }).waitFor()
  await page.locator('.ant-dropdown-menu-submenu-title').filter({ hasText: '从素材库添加' }).hover()
  await page.getByRole('menuitem', { name: '选择视频素材', exact: true }).waitFor()
  await page.getByRole('menuitem', { name: '从当前画布选择', exact: true }).click()
  await page.getByRole('dialog', { name: '选择画布来源', exact: true }).getByRole('button', { name: /视频内容/ }).click({ timeout: 8000 })
  const persistedRoles = async () => (await (await fetch(roleUrl)).json()).data.document
  const savedStatus = page.getByRole('status', { name: '画布保存状态' }).filter({ hasText: '已保存' })
  await savedStatus.waitFor()
  assert.ok((await persistedRoles()).edges.some(edge => edge.source_card === 'original' && edge.target_card === 'video'))
  const savedVideo = async () => (await persistedRoles()).cards.find(card => card.id === 'video')
  const roleAssociation = page.getByRole('region', { name: '关联来源', exact: true })
  const roleDetails = page.getByRole('region', { name: '素材候选详情', exact: true })
  const openRoleDetails = () => roleAssociation.getByRole('button', { name: /@视频1/ }).click()
  await openRoleDetails()
  await roleDetails.getByRole('button', { name: '添加用途', exact: true }).click({ timeout: 8000 })
  const outputPicker = roleDetails.getByRole('combobox', { name: '选择预览', exact: true })
  await outputPicker.click()
  await page.getByRole('option', { name: '@视频2', exact: true }).click()
  await roleDetails.getByRole('button', { name: '添加用途', exact: true }).waitFor()
  assert.equal(await roleDetails.getByRole('button', { name: '采用为待编辑原片', exact: true }).count(), 0)
  await outputPicker.click()
  await page.getByRole('option', { name: '@视频1', exact: true }).click()
  await roleDetails.getByRole('button', { name: '添加用途', exact: true }).click()
  assert.deepEqual((await savedVideo()).input_bindings, [])
  await roleDetails.getByRole('button', { name: '采用为待编辑原片', exact: true }).click()
  await page.keyboard.press('Escape')
  const editSubmit = page.getByRole('button', { name: '编辑视频', exact: true })
  await editSubmit.waitFor()
  await savedStatus.waitFor()
  assert.equal((await savedVideo()).video_intent, 'edit')
  assert.equal((await savedVideo()).model_id, 'video-switch-drama')
  assert.deepEqual((await savedVideo()).input_bindings.map(input => input.input_port), ['base_video'])
  assert.equal(await page.getByRole('button', { name: /切换为编辑模式|切换为生成模式/ }).count(), 0)
  const blockedRole = page.getByRole('dialog', { name: '运行预检', exact: true })
  await editSubmit.click()
  await blockedRole.getByText('需要修改', { exact: true }).waitFor()
  assert.equal(await blockedRole.getByText('所选模型不支持编辑视频', { exact: true }).count(), 1)
  assert.equal(await blockedRole.getByRole('button', { name: '编辑视频', exact: true }).count(), 0)
  await blockedRole.getByRole('button', { name: '更换模型', exact: true }).click()
  await blockedRole.waitFor({ state: 'hidden' })
  await page.getByRole('combobox', { name: '选择模型', exact: true }).click()
  const unsupported = page.locator('.ant-select-dropdown:visible .ant-select-item-option').filter({ hasText: 'viduq3-drama' })
  assert.equal(await unsupported.getAttribute('aria-disabled'), 'false')
  await page.locator('.ant-select-dropdown:visible').getByText('kling-4.0', { exact: true }).click()
  await page.waitForFunction(() => document.querySelector('button[aria-label="编辑视频"]:enabled'))
  await savedStatus.waitFor()
  await editSubmit.click()
  await blockedRole.getByText('可编辑', { exact: true }).waitFor()
  await blockedRole.getByRole('button', { name: '返回画布', exact: true }).click()
  await openRoleDetails()
  await roleDetails.getByRole('button', { name: '添加用途', exact: true }).click()
  await roleDetails.getByRole('button', { name: '采用为特征参考视频', exact: true }).click()
  await modeConfirmation.getByRole('button', { name: '取消', exact: true }).click()
  await modeConfirmation.waitFor({ state: 'hidden' })
  assert.deepEqual((await savedVideo()).input_bindings.map(input => input.input_port), ['base_video'])
  await roleDetails.getByRole('button', { name: '采用为特征参考视频', exact: true }).click()
  await modeConfirmation.getByRole('button', { name: '确认切换', exact: true }).click()
  await page.getByRole('status', { name: '画布保存状态' }).filter({ hasText: '已保存' }).waitFor()
  assert.deepEqual((await savedVideo()).input_bindings.map(input => input.input_port), ['reference_video'])
  if (await roleDetails.isVisible()) await page.keyboard.press('Escape')
  await page.getByRole('button', { name: '撤销操作', exact: true }).click()
  await savedStatus.waitFor()
  assert.deepEqual((await savedVideo()).input_bindings.map(input => input.input_port), ['base_video'])
  await openRoleDetails()
  await roleDetails.getByRole('button', { name: '取消采用 待编辑原片', exact: true }).click()
  await savedStatus.waitFor()
  assert.equal((await savedVideo()).video_intent ?? 'generate', 'generate')
  assert.ok((await persistedRoles()).edges.some(edge => edge.source_card === 'original' && edge.target_card === 'video'))
  console.log('PASS ADR 0030 explicit video roles, model availability and undo')

  const source = { canvas_id: omni.id, card_id: 'picture', port_id: 'image', position: 0 }
  const omniDoc = withFixedSource(omni, { ...omni.document, cards: [
    { id: 's02', type: 'model.video', model_id: 'video-omni',
      input_bindings: [{ id: 'place-use', input_port: 'subject_image', prompt_owned: true, source: { ...source, card_id: 'place' } }],
      prompt: { segments: [{ id: 'p', kind: 'text', text: '孙悟空挥棒' }, { id: 'valley-ref', kind: 'reference', binding_id: 'place-use' }] } },
    { id: 'background', type: 'content.image', file_id: valley.id },
    { id: 'place', type: 'reference.place', name: '荒芜山谷', image_binding: { source: { ...source, card_id: 'background' }, file_id: valley.id } },
    { id: 'picture', type: 'content.image', file_id: file.id },
    { id: 'character', type: 'reference.character', name: '孙悟空', image_binding: { source, file_id: file.id } },
    { id: 'prop', type: 'reference.prop', name: '金箍棒' },
  ], edges: [
    { id: 'place-image', source_card: 'background', source_port: 'image', target_card: 'place', target_port: 'image_source' },
    { id: 'place-subject', source_card: 'place', source_port: 'image', target_card: 's02', target_port: 'subject_image' },
    { id: 'image-use', source_card: 'picture', source_port: 'image', target_card: 'character', target_port: 'image_source' },
    { id: 'role', source_card: 'character', source_port: 'image', target_card: 's02', target_port: 'subject_image' },
    { id: 'prop-subject', source_card: 'prop', source_port: 'image', target_card: 's02', target_port: 'subject_image' },
  ], input_order: { character: { image_source: ['image-use'] }, place: { image_source: ['place-image'] }, s02: { subject_image: ['role', 'place-subject', 'prop-subject'] } } })
  const omniSeed = await fetch(storyboardCanvasApi(base, omni.id), { method: 'PUT', headers: jsonHeaders,
    body: JSON.stringify({ request_id: 'omni-seed', expected_revision: 0, document: omniDoc }) })
  assert.ok(omniSeed.ok, await omniSeed.text())
  await page.goto('http://127.0.0.1:4279' + storyboardCanvasPath(omni))
  await page.locator('[data-card-id="s02"]').press('Enter')
  const warning = page.getByRole('button', { name: '主体参考警告', exact: true })
  await warning.hover()
  await page.getByRole('button', { name: '声明支持主体图片' }).click()
  const associations = page.getByRole('region', { name: '关联来源', exact: true })
  const characterTile = associations.getByRole('button', { name: /孙悟空.*使用中/ })
  await characterTile.waitFor()
  assert.equal(await page.getByRole('button', { name: /排除/ }).count(), 0)
  await page.getByRole('button', { name: '预检运行', exact: true }).click()
  const omniPreview = page.getByRole('dialog', { name: '运行预检', exact: true })
  await omniPreview.getByText('可生成', { exact: true }).waitFor()
  await omniPreview.getByRole('region', { name: '本次参考', exact: true }).getByText('主体参考 · 孙悟空', { exact: true }).waitFor()
  assert.equal(await omniPreview.getByText('有效模型参数', { exact: true }).isVisible(), false)
  await omniPreview.getByText(/@孙悟空 · 按角色名匹配/).waitFor()
  await omniPreview.getByRole('img').first().waitFor()
  await omniPreview.getByText(/音轨开启/).waitFor()
  let selected = await precheckVideo(omni, 's02')
  const subjectFiles = preview => preview.input.video_media.subjects.flatMap(group => group.media.map(item => item.file_id)).sort()
  assert.deepEqual(subjectFiles(selected), [file.id, valley.id].sort())
  await omniPreview.getByRole('button', { name: '返回画布', exact: true }).click()
  await omniPreview.waitFor({ state: 'hidden' })

  const selectVideoModel = async name => {
    await page.getByRole('combobox', { name: '选择模型', exact: true }).click()
    await page.locator('.ant-select-dropdown:visible').getByText(name, { exact: true }).click()
    await page.getByRole('status', { name: '画布保存状态' }).filter({ hasText: '已保存' }).waitFor()
  }
  await selectVideoModel('kling-3.0-turbo')
  await page.getByRole('button', { name: '预检运行', exact: true }).click()
  await omniPreview.getByRole('alert').filter({ hasText: /孙悟空.*本次跳过/ }).waitFor()
  await omniPreview.getByRole('alert').filter({ hasText: /荒芜山谷.*本次跳过/ }).waitFor()
  assert.equal(await omniPreview.getByRole('region', { name: '本次参考', exact: true }).count(), 0)
  await omniPreview.getByRole('button', { name: '仍然生成视频', exact: true }).click({ trial: true })
  assert.equal((await providerSubmissions()).length, 0)
  await omniPreview.getByRole('button', { name: '返回画布', exact: true }).click()
  await omniPreview.waitFor({ state: 'hidden' })
  await selectVideoModel('kling-3.0')
  await page.getByRole('button', { name: '预检运行', exact: true }).click()
  await omniPreview.getByRole('region', { name: '本次参考', exact: true }).getByText('主体参考 · 孙悟空', { exact: true }).waitFor()
  assert.deepEqual(subjectFiles(await precheckVideo(omni, 's02')), [file.id, valley.id].sort())
  await omniPreview.getByRole('button', { name: '返回画布', exact: true }).click()
  await omniPreview.waitFor({ state: 'hidden' })

  await page.route(`**/generation-canvases/${omni.id}/precheck?*`, async route => {
    const response = await route.fetch()
    const payload = await response.json()
    payload.data.diagnostics.push({ code: 'CREATIVE_REFERENCE_IMAGE_MISSING', severity: 'warning', message: '金箍棒尚未选择创作参考图，本次跳过该图', target: { card_id: 'prop' }, blocks: [] })
    await route.fulfill({ response, json: payload })
  }, { times: 1 })
  await page.getByRole('button', { name: '预检运行', exact: true }).click()
  const continueVideo = omniPreview.getByRole('button', { name: '仍然生成视频', exact: true })
  await continueVideo.waitFor()
  await page.setViewportSize({ width: 390, height: 844 })
  await continueVideo.click({ trial: true })
  const impact = omniPreview.getByRole('alert').filter({ hasText: '金箍棒尚未选择创作参考图，本次跳过该图' })
  assert.equal(await impact.count(), 1)
  for (const target of [impact, continueVideo]) assert.ok(await target.evaluate(node => {
    const rect = node.getBoundingClientRect()
    return rect.top >= 0 && rect.bottom <= innerHeight && rect.left >= 0 && rect.right <= innerWidth
  }))
  await omniPreview.screenshot({ path: join(output, 'run-precheck-warning-390.png'), animations: 'disabled' })
  await omniPreview.getByRole('button', { name: '返回画布', exact: true }).click()
  await omniPreview.waitFor({ state: 'hidden' })
  await page.setViewportSize({ width: 1440, height: 1000 })
  const modelEditor = page.locator('.generation-card-editor[data-card-type="model.video"]:visible')
  const prompt = modelEditor.getByRole('textbox', { name: '模型正文' })
  const compileRequest = url => url.pathname.endsWith('/cards/s02/compile')
  const compileResponse = response => compileRequest(new URL(response.url()))
  let compileReads = 0
  await page.route(compileRequest, async route => {
    compileReads++
    await delay(300)
    if (!page.isClosed()) await route.continue()
  })
  const editOpeningText = async text => {
    await prompt.evaluate(editor => {
      editor.focus()
      const range = document.createRange()
      range.selectNodeContents(editor.querySelector('[data-text-id]'))
      getSelection().removeAllRanges()
      getSelection().addRange(range)
    })
    await page.keyboard.insertText(text)
  }
  await modelEditor.and(page.locator('[data-narrow="false"][data-expanded="false"]')).waitFor()
  const layout = async () => ({
    prompt: await prompt.boundingBox(),
    scroll: await prompt.evaluate(editor => editor.scrollTop),
    footer: await modelEditor.getByRole('button', { name: '预检运行', exact: true }).boundingBox(),
    ratio: await modelEditor.getByRole('combobox', { name: '视频画幅', exact: true }).boundingBox(),
  })
  const initialBounds = await layout()
  await prompt.dispatchEvent('compositionstart')
  await editOpeningText('孙悟空双手挥棒')
  await page.getByRole('status', { name: '画布保存状态' }).filter({ hasText: '已保存' }).waitFor()
  assert.deepEqual(await layout(), initialBounds)
  assert.equal(compileReads, 0, 'composition does not trigger background compilation')
  assert.ok(await characterTile.isVisible())
  const afterComposition = page.waitForResponse(compileResponse)
  await prompt.dispatchEvent('compositionend')
  await afterComposition
  await characterTile.waitFor()
  assert.deepEqual(await layout(), initialBounds)
  assert.ok(await prompt.evaluate(editor => editor === document.activeElement && editor.contains(getSelection().anchorNode)))
  const beforeBurst = compileReads
  await editOpeningText('孙悟空双手挥动')
  await editOpeningText('孙悟空双手挥棒，向右')
  await editOpeningText('双手挥棒')
  assert.equal(compileReads, beforeBurst, 'consecutive text edits wait for a pause')
  await associations.getByRole('button', { name: /孙悟空.*候选/ }).waitFor()
  assert.deepEqual(await layout(), initialBounds)
  await editOpeningText('孙悟空挥棒')
  await page.getByRole('button', { name: '预检运行', exact: true }).click()
  await omniPreview.getByText(/@孙悟空 · 按角色名匹配/).waitFor()
  assert.deepEqual(subjectFiles(await precheckVideo(omni, 's02')), [file.id, valley.id].sort())
  await omniPreview.getByRole('button', { name: '返回画布', exact: true }).click()
  await page.unroute(compileRequest)
  const advanced = page.locator('.wb-details:visible').getByRole('button', { name: '高级设置', exact: true })
  const sound = page.getByRole('switch', { name: '生成有声视频', exact: true })
  await advanced.click()
  assert.equal(await sound.isChecked(), true)
  await sound.click({ trial: true })
  await page.screenshot({ path: join(output, 's02-sound-desktop.png'), animations: 'disabled' })
  await sound.click()
  await page.getByRole('status', { name: '画布保存状态' }).filter({ hasText: '已保存' }).waitFor()
  assert.equal((await precheckVideo(omni, 's02')).model.params.audio, false)
  await sound.click()
  await page.getByRole('status', { name: '画布保存状态' }).filter({ hasText: '已保存' }).waitFor()
  assert.equal((await precheckVideo(omni, 's02')).model.params.audio, true)
  await advanced.click()
  await characterTile.click()
  const characterDetail = page.getByRole('region', { name: '素材候选详情', exact: true })
  await characterDetail.getByText('@孙悟空', { exact: true }).waitFor()
  await characterDetail.getByText('已采用', { exact: true }).waitFor()
  await characterDetail.getByText('按角色名匹配', { exact: true }).waitFor()
  assert.equal(await characterDetail.getByText(file.id, { exact: false }).count(), 0)
  const exclude = characterDetail.getByRole('button', { name: '排除自动采用', exact: true })
  assert.equal(await exclude.evaluate(node => node.getBoundingClientRect().bottom <= innerHeight), true)
  await exclude.click({ trial: true })
  await characterDetail.screenshot({ path: join(output, 'character-exclude-desktop.png'), animations: 'disabled' })
  await exclude.click()
  await page.getByRole('status', { name: '画布保存状态' }).filter({ hasText: '已保存' }).waitFor()
  await page.setViewportSize({ width: 390, height: 844 })
  await page.reload()
  await page.locator('[data-card-id="s02"]').press('Enter')
  await associations.getByRole('button', { name: /孙悟空.*候选/ }).waitFor()
  await advanced.click()
  await sound.and(page.locator('[aria-checked="true"]')).waitFor()
  await sound.click({ trial: true })
  await page.screenshot({ path: join(output, 's02-sound-narrow.png'), animations: 'disabled' })
  await sound.click()
  await advanced.click()
  const management = page.locator('.wb-details:visible').getByLabel('管理候选与采用', { exact: true })
  await management.filter({ hasText: '已采用 1' }).click()
  const restore = page.getByRole('button', { name: '恢复自动采用', exact: true })
  await restore.waitFor()
  selected = await precheckVideo(omni, 's02')
  assert.deepEqual(subjectFiles(selected), [valley.id])
  await restore.scrollIntoViewIfNeeded()
  await page.screenshot({ path: join(output, 'character-restore-narrow.png') })
  await restore.click()
  await characterTile.waitFor()
  await management.filter({ hasText: '已采用 2' }).waitFor()
  const muted = await precheckVideo(omni, 's02')
  assert.equal(muted.model.params.audio, false)
  assert.deepEqual(subjectFiles(muted), [file.id, valley.id].sort())
  assert.equal((await providerSubmissions()).length, 0)
  await characterTile.press('Enter')
  await characterDetail.getByText('按角色名匹配', { exact: true }).waitFor()
  const narrowExclude = characterDetail.getByRole('button', { name: '排除自动采用', exact: true })
  await narrowExclude.click({ trial: true })
  assert.ok(await narrowExclude.evaluate(node => node.offsetHeight >= 36))
  await characterDetail.screenshot({ path: join(output, 'character-exclude-narrow.png'), animations: 'disabled' })
  await narrowExclude.press('Escape')
  await characterDetail.waitFor({ state: 'hidden' })
  assert.equal(await characterTile.evaluate(node => node === document.activeElement), true)
  await page.setViewportSize({ width: 1440, height: 1000 })
  await associations.getByRole('button', { name: /金箍棒/ }).click()
  await characterDetail.getByText('尚未选择图片', { exact: true }).waitFor()
  assert.equal(await characterDetail.getByRole('button', { name: /采用|添加用途/ }).count(), 0)
  await associations.getByRole('button', { name: /荒芜山谷/ }).click()
  const subjectGroupDraft = characterDetail.getByRole('combobox', { name: '主体分组', exact: true })
  assert.equal(await subjectGroupDraft.count(), 0)
  await characterDetail.getByRole('button', { name: '添加用途', exact: true }).click()
  await page.getByRole('option', { name: '主体图片', exact: true }).click()
  await subjectGroupDraft.fill('孙')
  await page.getByRole('option', { name: '孙悟空', exact: true }).click()
  assert.equal(await subjectGroupDraft.inputValue(), '孙悟空')
  await subjectGroupDraft.fill('山谷远景')
  assert.deepEqual(subjectFiles(await precheckVideo(omni, 's02')), [file.id, valley.id].sort(), 'editing a candidate group does not adopt it')
  await characterDetail.getByRole('button', { name: '采用为主体参考', exact: true }).click()
  await page.getByRole('status', { name: '画布保存状态' }).filter({ hasText: '已保存' }).waitFor()
  const groupPreview = await precheckVideo(omni, 's02')
  assert.ok(groupPreview.input.video_media.subjects.some(group => group.name === '山谷远景' && group.media.some(item => item.file_id === valley.id)))
  await characterDetail.getByRole('button', { name: '取消采用 主体图片 山谷远景', exact: true }).click()
  await page.getByRole('status', { name: '画布保存状态' }).filter({ hasText: '已保存' }).waitFor()
  assert.deepEqual(subjectFiles(await precheckVideo(omni, 's02')), [file.id, valley.id].sort())
  const observer = await context.newPage()
  observer.setDefaultTimeout(12000)
  try {
    await observer.addInitScript(() => { window.__ENV = { BACKEND_URL: window.location.origin } })
    await observer.goto(page.url())
    await observer.getByText('此画布当前只读', { exact: true }).waitFor()
    await observer.getByRole('button', { name: '画布配色', exact: true }).click()
    await observer.getByRole('menuitemradio', { name: '经典深色', exact: true }).click()
    await observer.locator('[data-card-id="s02"]').press('Enter')
    await observer.getByRole('region', { name: '关联来源', exact: true }).getByRole('button', { name: /孙悟空.*使用中/ }).click()
    const readonlyCandidate = observer.getByRole('region', { name: '素材候选详情', exact: true })
    await readonlyCandidate.getByText('按角色名匹配', { exact: true }).waitFor()
    assert.equal(await readonlyCandidate.getByRole('button', { name: /采用|添加用途/ }).count(), 0)
    await readonlyCandidate.screenshot({ path: join(output, 'character-readonly-dark.png'), animations: 'disabled' })
    await readonlyCandidate.getByRole('button', { name: '打开完整图片', exact: true }).click()
    const fullReference = observer.getByRole('dialog', { name: '图片预览', exact: true })
    await fullReference.getByRole('img', { name: '完整图片', exact: true }).waitFor()
    await fullReference.press('Escape')
    await fullReference.waitFor({ state: 'hidden' })
    await readonlyCandidate.waitFor()
    await observer.keyboard.press('Escape')
    await observer.getByRole('button', { name: '画布配色', exact: true }).click()
    await observer.getByRole('menuitemradio', { name: '跟随主站', exact: true }).click()
  } finally { await observer.close() }
  const waiting = await createStoryboardCanvas(base, '尾帧占位')
  const waitingDoc = { ...waiting.document, cards: [
    { id: 'tail', type: 'processor.last_frame' },
    { id: 'old', type: 'content.video' }, { id: 'new', type: 'model.video' },
    { id: 'next', type: 'model.video', model_id: 'video-frames', config: { ratio: '16:9', seconds: 5 } }],
    edges: [{ id: 'old-source', source_card: 'old', source_port: 'video', target_card: 'tail', target_port: 'video' },
      { id: 'use', source_card: 'tail', source_port: 'image', target_card: 'next', target_port: 'first_frame' }],
    input_order: { tail: { video: ['old-source'] }, next: { first_frame: ['use'] } } }
  const waitingUrl = storyboardCanvasApi(base, waiting.id)
  const seeded = await fetch(waitingUrl, { method: 'PUT', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ request_id: 'seed-tail', expected_revision: 0, document: withFixedSource(waiting, waitingDoc) }) })
  assert.ok(seeded.ok, await seeded.text())
  await page.setViewportSize({ width: 1440, height: 1000 })
  await page.goto(`http://127.0.0.1:4279${storyboardCanvasPath(waiting)}`)
  const waitingPreview = page.locator('[data-card-id="tail"]').getByRole('region', { name: '处理结果预览' })
  await waitingPreview.getByText('等待源视频', { exact: true }).waitFor()
  assert.match(await waitingPreview.evaluate(node => getComputedStyle(node).backgroundImage), /conic-gradient/)
  await page.locator('[data-card-id="tail"]').press('Enter')
  await page.locator('.wb-details:visible').getByRole('region', { name: '处理结果预览' }).getByText('等待源视频', { exact: true }).waitFor()
  await closeCanvasDetails(page)
  await page.locator('[data-card-id="next"]').press('Enter')
  await page.locator('.wb-details:visible .generation-material-composer').waitFor()
  await openModelInspection(page)
  await page.locator('.wb-details:visible').getByRole('region', { name: '视频实际输入' }).getByRole('button', { name: /^采用 .* 为首帧$/ }).click()
  await page.getByRole('status', { name: '画布保存状态' }).filter({ hasText: '已保存' }).waitFor()
  const persisted = (await (await fetch(waitingUrl)).json()).data.document.cards.find(card => card.id === 'next')
  assert.equal(persisted.input_bindings[0].input_port, 'first_frame')
  assert.equal(persisted.input_bindings[0].source.card_id, 'tail')
  await page.reload()
  await page.locator('[data-card-id="next"]').press('Enter')
  await page.locator('.wb-details:visible .generation-material-composer').waitFor()
  await openModelInspection(page)
  await page.locator('.wb-details:visible').getByRole('region', { name: '视频实际输入' }).getByRole('button', { name: /^取消首帧 / }).waitFor()
  await closeCanvasDetails(page)
  const replaceSource = async () => {
    await page.locator('[data-card-id="new"]').getByRole('button', { name: '右侧连接点', exact: true }).press('Enter')
    await page.locator('[data-card-id="tail"]').press('Enter')
  }
  await replaceSource()
  const replaceDialog = page.getByRole('dialog', { name: '替换视频来源？' })
  await replaceDialog.getByText(/视频生成卡/).waitFor()
  await replaceDialog.getByRole('button', { name: '取消', exact: true }).click()
  const tailSource = async () => (await (await fetch(waitingUrl)).json()).data.document.edges.find(edge => edge.target_card === 'tail')
  assert.equal((await tailSource()).source_card, 'old')
  await replaceSource()
  await replaceDialog.getByRole('button', { name: '替换来源' }).click()
  await page.getByRole('status', { name: '画布保存状态' }).filter({ hasText: '已保存' }).waitFor()
  assert.equal((await tailSource()).source_card, 'new')
  const canvas = await createStoryboardCanvas(base, '视频用途')
  const fileIds = []
  const imageBase64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jV4kAAAAASUVORK5CYII='
  const providerImage = `data:image/png;base64,${imageBase64}`
  for (let i = 0; i < 2; i++) {
    const form = new FormData()
    form.append('file', new Blob([Buffer.from(imageBase64, 'base64')], { type: 'image/png' }), `reference${i}.png`)
    form.append('project_id', 'canvas-project'); form.append('usage_kind', 'generation_upload')
    fileIds.push((await (await fetch(`${api}/api/v1/studio/files/upload`, { method: 'POST', body: form })).json()).data.id)
  }
  const audioModel = await fetch(`${api}/api/v1/llm/models`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id: 'video-audio-modes', name: 'viduq3-pro', category: 'video', provider_id: 'subjects-provider',
      capability_profile: { video_modes: {
        first_frame: { audio_switch: false },
        first_last_frames: { native_audio_output: false },
      } } }) })
  assert.ok(audioModel.ok, await audioModel.clone().text())
  const audioCanvas = await createStoryboardCanvas(base, '视频音轨模式')
  const audioDoc = { ...audioCanvas.document, cards: [
    { id: 'audio-model', type: 'model.video', model_id: 'video-audio-modes', config: { ratio: '16:9' } },
    ...fileIds.map((file_id, index) => ({ id: `audio-source-${index}`, type: 'content.image', file_id })),
  ], edges: ['first_frame', 'last_frame'].map((port, index) => ({ id: `audio-${port}`, source_card: `audio-source-${index}`,
    source_port: 'image', target_card: 'audio-model', target_port: port })),
  input_order: { 'audio-model': { first_frame: ['audio-first_frame'], last_frame: ['audio-last_frame'] } } }
  const audioUrl = storyboardCanvasApi(base, audioCanvas.id)
  const savedAudio = await fetch(audioUrl, { method: 'PUT', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ request_id: 'seed-audio', expected_revision: 0, document: withFixedSource(audioCanvas, audioDoc) }) })
  assert.ok(savedAudio.ok, await savedAudio.clone().text())
  await page.goto(`http://127.0.0.1:4279${storyboardCanvasPath(audioCanvas)}`)
  await page.locator('[data-card-id="audio-model"]').press('Enter')
  const audioDetails = page.locator('.wb-details:visible')
  const persistedAudio = async expected => {
    await page.getByRole('status', { name: '画布保存状态' }).filter({ hasText: '已保存' }).waitFor()
    const card = (await (await fetch(audioUrl)).json()).data.document.cards.find(card => card.id === 'audio-model')
    assert.equal(card.config.audio, expected)
  }
  await advanced.click()
  assert.equal(await sound.isChecked(), false)
  await audioDetails.getByText('音轨由供应商决定', { exact: true }).waitFor()
  assert.equal((await precheckVideo(audioCanvas, 'audio-model')).model.params.audio, null)
  await sound.click()
  await persistedAudio(true)
  await sound.click()
  await persistedAudio(false)
  await sound.click()
  await persistedAudio(true)
  await advanced.click()
  await openModelInspection(page)
  const audioUses = audioDetails.getByRole('region', { name: '视频实际输入' })
  const tailChoice = audioUses.getByRole('button', { name: '采用 @图片2 为尾帧', exact: true })
  await tailChoice.waitFor()
  assert.equal(await tailChoice.isEnabled(), false, 'Vidu keeps the tail candidate until a first frame is adopted')
  const tailOnly = (await (await fetch(audioUrl)).json()).data
  tailOnly.document.cards.find(card => card.id === 'audio-model').input_bindings = [{
    id: 'lone-tail', input_port: 'last_frame', source: { canvas_id: audioCanvas.id, card_id: 'audio-source-1', port_id: 'image', position: 0 },
  }]
  const tailOnlySave = await fetch(audioUrl, { method: 'PUT', headers: jsonHeaders,
    body: JSON.stringify({ request_id: 'lone-tail', expected_revision: tailOnly.revision, document: tailOnly.document }) })
  assert.equal(tailOnlySave.status, 422, await tailOnlySave.clone().text())
  assert.equal((await tailOnlySave.json()).data.code, 'FIRST_FRAME_REQUIRED')
  await audioUses.getByRole('button', { name: '采用 @图片1 为首帧', exact: true }).click()
  const audioAssociation = audioDetails.getByRole('region', { name: '关联来源', exact: true })
  const replaceFirstFrame = async (candidate, previous, next) => {
    await audioAssociation.getByRole('button', { name: new RegExp(candidate) }).click()
    const detail = page.getByRole('region', { name: '素材候选详情', exact: true })
    const addUse = detail.getByRole('button', { name: '添加用途', exact: true })
    if (await addUse.count()) {
      await addUse.click()
      await page.getByRole('option', { name: '首帧', exact: true }).click()
    }
    await detail.getByText('当前首帧：' + previous, { exact: true }).waitFor()
    const replace = detail.getByRole('button', { name: '替换首帧', exact: true })
    assert.ok(await replace.evaluate(node => node.getBoundingClientRect().bottom <= innerHeight))
    await replace.click()
    await page.getByRole('status', { name: '画布保存状态' }).filter({ hasText: '已保存' }).waitFor()
    assert.equal((await precheckVideo(audioCanvas, 'audio-model')).input.video_media.frames.first.file_id, next)
    await page.keyboard.press('Escape')
    await detail.waitFor({ state: 'hidden' })
  }
  await page.getByRole('status', { name: '画布保存状态' }).filter({ hasText: '已保存' }).waitFor()
  await replaceFirstFrame('@图片2', '@图片1', fileIds[1])
  await replaceFirstFrame('@图片1', '@图片2', fileIds[0])
  await advanced.click()
  assert.equal(await sound.isChecked(), true)
  await persistedAudio(true)
  await advanced.click()
  await openModelInspection(page)
  await audioUses.getByRole('button', { name: '采用 @图片2 为尾帧', exact: true }).click()
  await persistedAudio(true)
  await advanced.click()
  assert.equal(await sound.isChecked(), true)
  await sound.click()
  await persistedAudio(false)
  await advanced.click()
  await audioUses.getByRole('button', { name: '取消首帧 @图片1', exact: true }).click()
  await persistedAudio(false)
  const tailPreview = await precheckVideo(audioCanvas, 'audio-model')
  assert.equal(tailPreview.can_run, false)
  const tailIssue = tailPreview.diagnostics.find(issue => issue.code === 'FIRST_FRAME_REQUIRED')
  const savedTail = (await (await fetch(audioUrl)).json()).data.document.cards.find(card => card.id === 'audio-model').input_bindings
  assert.deepEqual(savedTail.map(binding => binding.input_port), ['last_frame'])
  assert.deepEqual(tailIssue?.target.path, ['input_bindings', savedTail[0].id])
  await audioDetails.getByRole('listitem').filter({ hasText: /^当前模型使用尾帧时需要先采用首帧$/ }).waitFor()
  assert.equal((await providerSubmissions()).length, 0, 'a blocked tail-only preview sends no provider request')
  const videoModes = {
    text_to_video: { ratios: ['16:9'] },
    first_frame: { ratios: ['9:16'], duration_by_resolution: { '720p': { min_seconds: 4, max_seconds: 8 }, '1080p': [5, 10], '540p': [1, 2, 3, 4, 5, 6, 7, 8] } },
    first_last_frames: { supported: false },
    key_frames: { max_references: 2 },
    subject_reference: { max_references: 3 },
  }
  const modeModel = await fetch(`${api}/api/v1/llm/models`, { method: 'POST', headers: jsonHeaders,
    body: JSON.stringify({ id: 'video-effective-modes', name: 'viduq2-pro-effective', category: 'video', provider_id: 'subjects-provider',
      capability_profile: { video_modes: videoModes } }) })
  assert.ok(modeModel.ok, await modeModel.clone().text())
  const modes = await createStoryboardCanvas(base, '视频有效模式')
  const modeDoc = { ...modes.document, cards: [
    { id: 'mode-model', type: 'model.video', model_id: 'video-effective-modes', config: { ratio: '16:9', seconds: 8 } },
    ...fileIds.map((file_id, index) => ({ id: `mode-source-${index}`, type: 'content.image', file_id })),
  ], edges: ['first_frame', 'subject_image'].map((port, index) => ({ id: port, source_card: `mode-source-${index}`,
    source_port: 'image', target_card: 'mode-model', target_port: port })),
  input_order: { 'mode-model': { first_frame: ['first_frame'], subject_image: ['subject_image'] } } }
  const modeUrl = storyboardCanvasApi(base, modes.id)
  const savedModes = await fetch(modeUrl, { method: 'PUT', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ request_id: 'seed-modes', expected_revision: 0, document: withFixedSource(modes, modeDoc) }) })
  assert.ok(savedModes.ok, await savedModes.clone().text())
  await page.setViewportSize({ width: 1440, height: 1200 })
  await page.goto(`http://127.0.0.1:4279${storyboardCanvasPath(modes)}`)
  await page.locator('[data-card-id="mode-model"]').press('Enter')
  await page.locator('.wb-details:visible .generation-material-composer').waitFor()
  await openModelInspection(page)
  const modeDetails = page.locator('.wb-details:visible')
  const duration = modeDetails.getByRole('textbox', { name: '视频时长（秒）', exact: true })
  const checkAdvancedPlacement = async (editor, placement) => {
    const trigger = editor.getByRole('button', { name: '高级设置', exact: true })
    const seed = editor.getByRole('spinbutton', { name: '随机种子', exact: true })
    const prompt = editor.getByLabel('输入区', { exact: true })
    const editorGeometry = async () => {
      const [frame, body, button] = await Promise.all([editor.boundingBox(), prompt.boundingBox(), trigger.boundingBox()])
      return [{ width: frame.width, height: frame.height }, ...[body, button].map(box => ({
        ...box, x: box.x - frame.x, y: box.y - frame.y,
      }))]
    }
    const before = await editorGeometry()
    await trigger.click()
    await seed.waitFor()
    const buttonBox = await trigger.boundingBox()
    const panel = editor.locator('.generation-video-advanced-panel')
    const seedBox = await panel.boundingBox()
    const after = await editorGeometry()
    for (const [index, box] of after.entries()) {
      for (const dimension of Object.keys(box)) {
        assert.ok(Math.abs(box[dimension] - before[index][dimension]) < 0.5, 'advanced settings preserve editor, prompt and trigger geometry')
      }
    }
    if (placement === 'above') assert.ok(seedBox.y + seedBox.height <= buttonBox.y + 1, 'settings flip above the trigger')
    else assert.ok(seedBox.y >= buttonBox.y + buttonBox.height - 1, 'settings open below the trigger with room')
    assert.ok(seedBox.x >= 0 && seedBox.x + seedBox.width <= page.viewportSize().width, 'seed stays in the viewport horizontally')
    assert.ok(seedBox.y + seedBox.height <= page.viewportSize().height, 'seed stays in the viewport vertically')
    assert.equal(await trigger.evaluate(node => getComputedStyle(node).fontSize), '11px')
    assert.equal(buttonBox.height, 20, 'advanced settings keeps the compact parameter-row height')
    if (await seed.isEnabled()) await seed.focus()
    await page.keyboard.press('Escape')
    await seed.waitFor({ state: 'hidden' })
    assert.equal(await trigger.evaluate(node => node === document.activeElement), true)
    await trigger.click()
    await seed.waitFor()
    await editor.getByRole('textbox', { name: '视频时长（秒）', exact: true }).click()
    await seed.waitFor({ state: 'hidden' })
    await editor.waitFor()
  }
  await checkAdvancedPlacement(modeDetails, 'below')
  await page.setViewportSize({ width: 1440, height: 1000 })
  await duration.focus()
  assert.equal(await duration.evaluate(node => getComputedStyle(node).backgroundColor), 'rgba(0, 0, 0, 0)')
  assert.equal(await duration.evaluate(node => getComputedStyle(node.parentElement).outlineStyle), 'solid')
  const savedDuration = async () => (await (await fetch(modeUrl)).json()).data.document.cards.find(card => card.id === 'mode-model').config.seconds
  await duration.fill('')
  await duration.press('Tab')
  await page.getByRole('status', { name: '画布保存状态' }).filter({ hasText: '已保存' }).waitFor()
  assert.equal(await savedDuration(), null, 'clearing the input delegates duration to the model')
  assert.equal(await duration.evaluate(el => el.closest('.generation-video-duration').getBoundingClientRect().width), 80)
  await duration.fill('8')
  await duration.press('Enter')
  const modeUses = modeDetails.getByRole('region', { name: '视频实际输入' })
  await modeUses.getByRole('button', { name: '采用 @图片1 为首帧', exact: true }).click()
  await page.getByRole('status', { name: '画布保存状态' }).filter({ hasText: '已保存' }).waitFor()
  await modeUses.getByRole('textbox', { name: '主体分组 @图片2', exact: true }).fill('演员')
  const subject = modeUses.getByRole('button', { name: '采用 @图片2 为主体图片', exact: true })
  await subject.waitFor()
  assert.equal(await subject.isEnabled(), true, 'both reference purposes can remain adopted')
  await modeDetails.getByRole('listitem').filter({ hasText: /^当前模式未声明支持已有视频画幅，配置已保留$/ }).waitFor()
  const resolution = modeDetails.getByRole('combobox', { name: '分辨率', exact: true })
  await resolution.click()
  const visibleOptions = page.locator('.ant-select-dropdown:visible .ant-select-item-option')
  await visibleOptions.filter({ hasText: /^720p$/ }).click()
  assert.equal(await duration.getAttribute('placeholder'), '4–8 秒')
  assert.equal(await duration.getAttribute('aria-invalid'), 'false', 'the upper bound is inclusive')
  await resolution.click()
  await visibleOptions.filter({ hasText: /^540p$/ }).click()
  assert.equal(await duration.getAttribute('placeholder'), '8 档时长')
  await duration.focus()
  const tooltip = page.getByRole('tooltip')
  await tooltip.getByText('仅支持 1、2、3、4、5、6、7、8 秒', { exact: true }).waitFor()
  await resolution.click()
  await visibleOptions.filter({ hasText: /^1080p$/ }).click()
  assert.equal(await duration.getAttribute('placeholder'), '5 / 10 秒')
  await duration.hover()
  await tooltip.getByText('当前模型未声明支持该时长，供应商可能拒绝本次请求', { exact: true }).waitFor()
  assert.equal(await duration.inputValue(), '8', 'changing resolution preserves the previously saved duration')
  await tooltip.getByText('仅支持 5、10 秒', { exact: true }).waitFor()
  await duration.fill('5.5')
  await duration.press('Tab')
  await duration.focus()
  await tooltip.getByText('请输入整数秒数', { exact: true }).waitFor()
  assert.notEqual(await duration.evaluate(node => getComputedStyle(node.parentElement).borderColor), 'rgba(0, 0, 0, 0)')
  assert.equal(await modeDetails.getByRole('button', { name: '预检运行', exact: true }).isDisabled(), true)
  assert.equal(await savedDuration(), 8, 'invalid numeric drafts do not overwrite the saved duration')
  await duration.fill('10')
  await duration.press('Enter')
  await modeDetails.getByRole('combobox', { name: '视频画幅', exact: true }).click()
  await visibleOptions.filter({ hasText: /^9:16$/ }).click()
  await page.getByRole('status', { name: '画布保存状态' }).filter({ hasText: '已保存' }).waitFor()
  const modePersisted = (await (await fetch(modeUrl)).json()).data.document.cards.find(card => card.id === 'mode-model')
  assert.deepEqual([modePersisted.config.ratio, modePersisted.config.resolution, modePersisted.config.seconds], ['9:16', '1080p', 10])

  const readModeCard = async () => (await (await fetch(modeUrl)).json()).data.document.cards.find(card => card.id === 'mode-model')
  const chooseModel = async (name, id) => {
    await modeDetails.getByRole('combobox', { name: '选择模型' }).click()
    await visibleOptions.filter({ hasText: new RegExp('^' + name + '$') }).click()
    for (let attempt = 0; attempt < 30; attempt++) {
      if ((await readModeCard()).model_id === id) return
      await delay(150)
    }
    assert.fail(`Model selection was not saved for ${id}`)
  }
  await chooseModel('viduq2-pro', 'video-subjects')
  assert.deepEqual((await readModeCard()).config, modePersisted.config)
  await duration.fill('9')
  await duration.press('Enter')
  await page.getByRole('status', { name: '画布保存状态' }).filter({ hasText: '已保存' }).waitFor()
  await chooseModel('viduq2-pro-effective', 'video-effective-modes')
  assert.equal((await readModeCard()).config.seconds, 9)
  const switchedPreview = await precheckVideo(modes, 'mode-model')
  assert.equal(switchedPreview.can_run, true)
  assert.equal(switchedPreview.model.params.seconds, 9)
  assert.ok(switchedPreview.diagnostics.some(item => item.severity === 'warning' && item.target.path?.[1] === 'seconds'))
  await page.reload()
  await page.locator('[data-card-id="mode-model"]').press('Enter')
  await page.locator('.wb-details:visible .generation-material-composer').waitFor()
  await openModelInspection(page)
  assert.equal(await duration.inputValue(), '9')

  const subjectGroup = modeUses.getByRole('textbox', { name: '主体分组 @图片2', exact: true })
  await subjectGroup.fill('Straße')
  await subject.click()
  await page.getByRole('status', { name: '画布保存状态' }).filter({ hasText: '已保存' }).waitFor()
  await modeDetails.getByRole('button', { name: '预检运行', exact: true }).click()
  const combinationPreview = page.getByRole('dialog', { name: '运行预检', exact: true })
  await combinationPreview.getByRole('alert').filter({ hasText: /首帧本次跳过/ }).waitFor()
  await combinationPreview.getByRole('region', { name: '本次参考', exact: true }).getByText('主体参考 · Straße', { exact: true }).waitFor()
  await combinationPreview.getByRole('button', { name: '仍然生成视频', exact: true }).click({ trial: true })
  await combinationPreview.getByRole('button', { name: '返回画布', exact: true }).click()
  await combinationPreview.waitFor({ state: 'hidden' })
  await modeUses.getByRole('button', { name: '取消首帧 @图片1', exact: true }).click()
  await page.getByRole('status', { name: '画布保存状态' }).filter({ hasText: '已保存' }).waitFor()
  await subjectGroup.fill('STRASSE')
  assert.equal(await subject.isEnabled(), false, 'Unicode-equivalent spellings select the same adopted group')
  await subjectGroup.fill('\u0085STRASSE\u0085')
  assert.equal(await subject.isEnabled(), false, 'NEL padding follows server trimming')
  await subjectGroup.fill('\ufeffSTRASSE')
  assert.equal(await subject.isEnabled(), true, 'BOM remains part of the subject name')
  const modeCurrent = (await (await fetch(modeUrl)).json()).data
  const keyframeSource = { canvas_id: modes.id, card_id: 'mode-source-0', port_id: 'image', position: 0 }
  modeCurrent.document.cards.find(card => card.id === 'mode-model').input_bindings = ['first-key', 'second-key'].map(id => ({
    id, source: keyframeSource, input_port: 'key_frame',
  }))
  const repeated = await fetch(modeUrl, { method: 'PUT', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ request_id: 'repeated-keyframes', expected_revision: modeCurrent.revision, document: modeCurrent.document }) })
  assert.ok(repeated.ok, await repeated.clone().text())
  await page.reload()
  await page.locator('[data-card-id="mode-model"]').press('Enter')
  await page.locator('.wb-details:visible .generation-material-composer').waitFor()
  await openModelInspection(page)
  await modeUses.locator('[data-input-binding-id="first-key"]').waitFor()
  await modeUses.locator('[data-input-binding-id="second-key"]').waitFor()
  const nextKeyframe = modeUses.getByRole('button', { name: '采用 @图片2 为关键帧', exact: true })
  assert.equal(await nextKeyframe.isEnabled(), true, 'declared reference slots do not prevent an adoption')
  const compiledModes = await fetch(storyboardCanvasApi(base, modes.id, '/cards/mode-model/compile'))
  assert.ok(compiledModes.ok, await compiledModes.clone().text())
  const previousCompilation = (await compiledModes.json()).data
  assert.equal(previousCompilation.video_media.frames.keys.length, 2)
  assert.ok(!previousCompilation.diagnostics.some(issue => issue.code === 'VIDEO_REFERENCE_LIMIT_EXCEEDED'))
  const changeKeyframeLimit = async maxReferences => {
    const response = await fetch(`${api}/api/v1/llm/models/video-effective-modes`, {
      method: 'PATCH', headers: jsonHeaders, body: JSON.stringify({ capability_profile: {
        video_modes: { ...videoModes, key_frames: { max_references: maxReferences } },
      } }),
    })
    assert.ok(response.ok, await response.clone().text())
  }
  const blockedReads = []
  const modeReads = /\/cards\/mode-model\/compile\?/
  await page.route(modeReads, route => {
    blockedReads.push(new URL(route.request().url()).pathname.split('/').at(-1))
    return route.fulfill({ status: 503, json: { detail: 'isolated refresh failure' } })
  })
  await changeKeyframeLimit(1)
  await page.reload()
  await page.locator('[data-card-id="mode-model"]').press('Enter')
  await openModelInspection(page)
  await modeDetails.getByText(/^已保存输入(?:诊断)?读取失败，请保存或重开后重试$/).first().waitFor()
  const fallbackWarning = modeDetails.getByRole('listitem').filter({ hasText: /^实际提交参考素材数量超出当前模式范围$/ })
  assert.equal(await fallbackWarning.count(), 0, 'compile failure does not invent a hard declared limit')
  assert.ok(blockedReads.length > 0, 'the saved compilation request failed')
  await page.unroute(modeReads)
  await changeKeyframeLimit(2)
  await page.reload()
  const repeatedRun = await submitVideo(modes, 'mode-model', 'run-repeated-keyframes')
  assert.deepEqual(repeatedRun.preview.input.video_media.frames.keys.map(frame => [frame.file_id, frame.ordinal]), [
    [fileIds[0], 0], [fileIds[0], 1],
  ])
  assert.deepEqual(repeatedRun.call.body.images, [providerImage, providerImage])

  const subjectState = (await (await fetch(modeUrl)).json()).data
  const subjectCard = subjectState.document.cards.find(card => card.id === 'mode-model')
  subjectCard.input_bindings = ['first-subject', 'second-subject'].map((id, index) => ({
    id, source: keyframeSource, input_port: 'subject_image', subject_name: ['北', '南'][index],
  }))
  subjectCard.prompt = { segments: [{ id: 'body-subject', kind: 'reference', binding_id: 'first-subject' }] }
  const putSubjects = requestId => fetch(modeUrl, { method: 'PUT', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ request_id: requestId, expected_revision: subjectState.revision, document: subjectState.document }) })
  const grouped = await putSubjects('implicit-subject')
  assert.ok(grouped.ok, await grouped.clone().text())
  const compiledSubjects = (await (await fetch(storyboardCanvasApi(base, modes.id, '/cards/mode-model/compile'))).json()).data.video_media.subjects
  assert.deepEqual(compiledSubjects.map(group => group.name), ['北', '南', 'media1'])
  await page.reload()
  await page.locator('[data-card-id="mode-model"]').press('Enter')
  await page.locator('.wb-details:visible .generation-material-composer').waitFor()
  await openModelInspection(page)
  await modeUses.locator('[data-input-binding-id="second-subject"]').waitFor()
  await subjectGroup.fill('北')
  await subject.waitFor()
  assert.equal(await subject.isEnabled(), true, 'a declared count does not block a supported subject adoption')

  subjectState.revision += 1
  subjectCard.input_bindings.push({
    id: 'third-image', source: { ...keyframeSource, card_id: 'mode-source-1' }, input_port: 'subject_image', subject_name: '北',
  })
  const aboveLimit = await putSubjects('above-implicit-limit')
  assert.ok(aboveLimit.ok, await aboveLimit.clone().text())
  const abovePreview = await precheckVideo(modes, 'mode-model')
  assert.ok(abovePreview.can_run && abovePreview.diagnostics.some(issue => issue.code === 'VIDEO_REFERENCE_DECLARATION_MISMATCH'))
  subjectCard.input_bindings.pop()
  subjectState.revision += 1
  const restoredSubjects = await putSubjects('restore-implicit-subjects')
  assert.ok(restoredSubjects.ok, await restoredSubjects.clone().text())
  const implicitRun = await submitVideo(modes, 'mode-model', 'run-implicit-subject')
  assert.deepEqual(implicitRun.preview.input.video_media.subjects, compiledSubjects)
  assert.deepEqual(implicitRun.call.body.subjects,
    ['北', '南', 'media1'].map(name => ({ name, images: [providerImage] })))
  await closeCanvasDetails(page)

  const document = { ...canvas.document, cards: [{ id: 'm', type: 'model.video', model_id: 'video-frames', prompt: { segments: [] }, config: { ratio: '16:9', seconds: 5, seed: 7 } }, ...fileIds.map((file_id, i) => ({ id: `s${i}`, type: 'content.image', file_id })), { id: 'text-source', type: 'content.text', text: '原文' }],
    edges: fileIds.map((_, i) => ({ id: `e${i}`, source_card: `s${i}`, source_port: 'image', target_card: 'm', target_port: i ? 'key_frame' : 'first_frame' })), input_order: { m: { first_frame: ['e0'], key_frame: ['e1'], text: ['et'] } } }
  document.edges.push({ id: 'et', source_card: 'text-source', source_port: 'text', target_card: 'm', target_port: 'text' })
  assert.ok((await fetch(storyboardCanvasApi(base, canvas.id), { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ request_id: 'seed', expected_revision: 0, document: withFixedSource(canvas, document) }) })).ok)
  await page.addInitScript(id => localStorage.setItem(`jellyfish:generation-layout:canvas-project:${id}:view:canvas`, JSON.stringify({ schema: 1, transform: { x: 40, y: 104, scale: 1 }, positions: { m: { x: 0, y: 0 }, s0: { x: 900, y: 0 }, s1: { x: 1400, y: 0 }, 'text-source': { x: 1900, y: 0 } }, sizes: {} })), canvas.id)
  await page.goto(`http://127.0.0.1:4279${storyboardCanvasPath(canvas)}`)
  await page.locator('[data-card-id="m"]').click()
  await page.locator('.generation-material-composer').waitFor(); await openModelInspection(page)
  const details = page.getByRole('complementary', { name: '视频生成卡' })
  const uses = details.getByRole('region', { name: '视频实际输入' })
  await uses.waitFor()
  assert.equal((await (await fetch(storyboardCanvasApi(base, canvas.id))).json()).data.document.cards[0].input_bindings.length, 0, 'connection remains candidate')
  await uses.getByRole('button', { name: '采用 @图片1 为首帧', exact: true }).click()
  await page.getByRole('status', { name: '画布保存状态' }).filter({ hasText: '已保存' }).waitFor()
  const saved = (await (await fetch(storyboardCanvasApi(base, canvas.id))).json()).data.document.cards[0]
  assert.equal(saved.input_bindings[0].input_port, 'first_frame')
  const compiled = (await (await fetch(storyboardCanvasApi(base, canvas.id, `/cards/m/compile`))).json()).data
  assert.equal(compiled.video_media.frames.first.file_id, fileIds[0])
  await uses.getByRole('button', { name: '采用 @图片2 为关键帧', exact: true }).click()
  await page.getByRole('status', { name: '画布保存状态' }).filter({ hasText: '已保存' }).waitFor()
  await page.reload()
  await page.locator('[data-card-id="m"]').click()
  await page.locator('.generation-material-composer').waitFor(); await openModelInspection(page)
  await uses.getByText('首帧 · @图片1', { exact: true }).waitFor()
  await uses.getByText('关键帧 · @图片2', { exact: true }).waitFor()
  await uses.getByRole('button', { name: '取消首帧 @图片1', exact: true }).click()
  await page.getByRole('status', { name: '画布保存状态' }).filter({ hasText: '已保存' }).waitFor()
  assert.equal((await (await fetch(storyboardCanvasApi(base, canvas.id))).json()).data.document.cards[0].input_bindings.length, 1)
  await details.getByRole('button', { name: '预检运行', exact: true }).click()
  const preview = page.getByRole('dialog', { name: '运行预检', exact: true })
  await preview.waitFor()
  const accepted = page.waitForResponse(response => response.request().method() === 'POST' && new URL(response.url()).pathname.endsWith('/runs'))
  await preview.getByRole('button', { name: /^(?:仍然)?生成(?:文本|图片|视频)$/ }).click()
  const run = (await (await accepted).json()).data
  await preview.waitFor({ state: 'hidden' })
  await fetch(`${api}/test/video-controls`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ release: true }) })
  const video = details.getByRole('region', { name: '当前正式输出', exact: true }).locator('video')
  await video.waitFor({ timeout: 20000 })
  await video.evaluate(async element => { element.muted = true; await element.play() })
  assert.equal(await video.evaluate(element => element.captureStream().getAudioTracks().length), 1, 'complete output retains original audio')
  await closeCanvasDetails(page)
  await toggleRunHistory(page)
  const history = page.getByRole('region', { name: '画布运行历史', exact: true })
  await openRunHistoryRecord(history, { cardId: 'm', runId: run.run_id })
  await history.locator('summary').filter({ hasText: '本次输入' }).click()
  await history.getByRole('region', { name: '历史视频用途' }).waitFor()
  await history.getByRole('button', { name: '另存为视频内容卡', exact: true }).click()
  await history.getByText('已另存为独立内容卡，保留原运行来源', { exact: true }).waitFor()
  await page.getByRole('status', { name: '画布保存状态' }).filter({ hasText: '已保存' }).waitFor()
  assert.equal(await history.getByRole('button', { name: '选帧为图片', exact: true }).count(), 0)
  const url = storyboardCanvasApi(base, canvas.id)
  const current = (await (await fetch(url)).json()).data
  const result = current.document
  const fixedVideo = result.cards.find(card => card.type === 'content.video' && card.origin?.run_id === run.run_id)
  assert.ok(fixedVideo)
  const original = (await (await fetch(storyboardCanvasApi(base, canvas.id, '/runtime'))).json()).data.runs
    .find(item => item.id === run.run_id).nodes[0]
  assert.equal(fixedVideo.file_id, original.outputs[0].file_id)
  result.cards.push({ id: 'pick-saved', type: 'processor.pick_frame' })
  result.edges.push({ id: 'from-saved', source_card: fixedVideo.id, source_port: 'video', target_card: 'pick-saved', target_port: 'video' })
  result.input_order['pick-saved'] = { video: ['from-saved'] }
  const connected = await fetch(url, { method: 'PUT', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ expected_revision: current.revision, request_id: 'connect-saved', document: result }) })
  assert.ok(connected.ok, await connected.clone().text())
  await page.reload()
  await page.getByRole('button', { name: '适应全部', exact: true }).click()
  await page.locator('[data-card-id="pick-saved"]').press('Enter')
  await page.locator('.wb-details:visible').getByRole('button', { name: '选择画面', exact: true }).click()
  const picker = page.getByRole('dialog', { name: '选帧为图片', exact: true }).filter({ has: page.getByRole('slider', { name: '视频时间位置' }) })
  await page.waitForFunction(() => document.querySelector('[aria-label="视频时间位置"]')?.disabled === false)
  await picker.getByRole('slider').fill('800')
  await picker.getByRole('button', { name: '使用此帧', exact: true }).click()
  await page.locator('[data-card-id="pick-saved"]').getByText('已选 0.800 秒', { exact: true }).waitFor()

  await page.reload()
  await page.locator('[data-card-id="m"]').press('Enter')
  await page.locator('.generation-material-composer').waitFor(); await openModelInspection(page)
  await uses.getByText('关键帧 · @图片2', { exact: true }).waitFor()
  await page.screenshot({ path: join(output, 'video-inputs-desktop.png'), fullPage: true })
  await page.setViewportSize({ width: 390, height: 844 })
  await page.getByRole('dialog', { name: '视频生成卡', exact: true }).waitFor()
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  await checkAdvancedPlacement(page.getByRole('dialog', { name: '视频生成卡', exact: true }), 'above')
  await page.screenshot({ path: join(output, 'video-inputs-narrow.png'), fullPage: true })
  const fixed = result.cards.find(card => card.type === 'content.video' && card.origin?.run_id === run.run_id)
  const subjectCanvas = await createStoryboardCanvas(base, '主体视频采用')
  const subjectDoc = { ...subjectCanvas.document, cards: [
    { id: 'subject-model', type: 'model.video', model_id: 'video-subjects', config: { ratio: '16:9', seconds: 5 }, prompt: { segments: [] } },
    { id: 'saved-video', type: 'content.video', file_id: fixed.file_id }],
    edges: [{ id: 'subject-edge', source_card: 'saved-video', source_port: 'video', target_card: 'subject-model', target_port: 'subject_video' }],
    input_order: { 'subject-model': { subject_video: ['subject-edge'] } } }
  assert.ok((await fetch(storyboardCanvasApi(base, subjectCanvas.id), { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ request_id: 'subject-seed', expected_revision: 0, document: withFixedSource(subjectCanvas, subjectDoc) }) })).ok)
  await page.setViewportSize({ width: 1440, height: 1000 })
  await page.goto(`http://127.0.0.1:4279${storyboardCanvasPath(subjectCanvas)}`)
  await page.locator('[data-card-id="subject-model"]').press('Enter')
  await page.locator('.generation-material-composer').waitFor(); await openModelInspection(page)
  const subjectUses = page.getByRole('region', { name: '视频实际输入' })
  const adopt = subjectUses.getByRole('button', { name: '采用 @视频1 为主体视频', exact: true })
  assert.equal(await adopt.isDisabled(), true, 'multi-subject media is not assigned without an explicit group')
  await subjectUses.getByRole('textbox', { name: '主体分组 @视频1', exact: true }).fill('主人公')
  await adopt.click()
  await page.getByRole('status', { name: '画布保存状态' }).filter({ hasText: '已保存' }).waitFor()
  const subjectPreview = (await (await fetch(storyboardCanvasApi(base, subjectCanvas.id, `/cards/subject-model/compile`))).json()).data
  assert.equal(subjectPreview.video_media.subjects[0].name, '主人公')
  assert.equal(subjectPreview.video_media.subjects[0].media[0].media_kind, 'video')
  assert.equal((await providerSubmissions()).length, 3, 'adoption does not run upstream or downstream')
  await page.screenshot({ path: join(output, 'subject-video-adoption.png'), fullPage: true })
  await page.getByRole('button', { name: '预检运行', exact: true }).click()
  const mapping = page.getByRole('dialog', { name: '运行预检', exact: true }).getByLabel('引用与实际媒体映射', { exact: true })
  await page.getByText('引用与实际媒体映射', { exact: true }).click()
  await mapping.waitFor()
  assert.match(await mapping.textContent(), /@视频1 → video 1/)
  assert.doesNotMatch(await mapping.textContent(), /image 1/)
  console.log(`video binding adoption passed: ${output}`)
} finally { await cleanup() }
