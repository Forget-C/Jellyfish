import { openCanvasCard } from './generationCanvasWorkbench.browser-helpers.mjs'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { browserOutput, chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const fixture = join(await browserOutput('s10a-ready-clip-'), 'clip.mp4')
execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=blue:s=1280x720:d=8',
  '-c:v', 'libx264', '-y', fixture])
const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 's10a-check-preparation-', port: 19376, apiPort: 18376, env: { CANVAS_BROWSER_SCENE_STORYBOARD: '1', CHAPTER_IDENTITY_TEST: '1', CANVAS_BROWSER_STORYBOARD_VIDEO_FIXTURE: fixture },
})
try {
  const page = await device()
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const project = 'canvas-project'
  const query = '?project_id=' + project
  const chapter = studio + '/chapters/retained'
  await send(studio + '/chapters', { id: 'retained', project_id: project, title: '旧雨', index: 1, raw_text: '月下雨停。' })
  const { id, document } = await send(chapter + '/canvases' + query + '&request_id=' + crypto.randomUUID(), undefined, 'POST')
  const path = studio + '/generation-canvases/' + id + query
  const shot = { id: 'door', type: 'direction.shot', name: '开门',
    production_positions: [{ position_id: 'first', purpose: "start_frame", handoff: "门保持半开" }, { position_id: 'second', purpose: 'key_frame' }],
    productions: [{ model_card_id: 'sun', position_id: 'first', role: 'start_frame' }] }
  await send(path, { request_id: crypto.randomUUID(), expected_revision: 0,
    document: { ...document, cards: [...document.cards, shot, { id: 'sun', type: 'model.image', model_id: 'story-image-model',
      prompt: { segments: [{ kind: 'text', id: 'day', text: '晴空' }] },
      config: { count: 1, target_ratio: '1:1', resolution_profile: 'standard' } }],
      display_titles: { 'card:sun': '日光' } } }, 'PUT')
  await page.goto(origin + '/canvases', { waitUntil: 'commit' })
  await page.getByRole('button', { name: /新建画布/ }).waitFor()
  await page.goto(origin + '/projects/canvas-project/chapters/retained/canvases/' + id)
  await page.locator('article[data-card-id="door"]').waitFor()
  const writes = []
  page.on('request', request => {
    if (request.url().includes('/generation-canvases/') && request.method() !== 'GET') writes.push(request.url())
  })
  const button = name => page.getByRole('button', { name, exact: true })
  await openCanvasCard(page, 'door')
  await button('准备验收').click({ timeout: 4000 })
  assert.ok(await button('创建验收卡').isDisabled())
  await page.getByRole('checkbox', { name: '日光' }).check()
  await page.getByRole('checkbox', { name: /门保持半开/ }).check()
  await page.getByRole('textbox', { name: '手写要求' }).fill('确认光线')
  const saving = page.waitForResponse(r => r.request().method() === 'PUT' && r.url().includes(id) && r.ok())
  await button('创建验收卡').click()
  await page.getByRole('tab', { name: '验收要求' }).click()
  await page.getByRole('textbox', { name: '要求内容 1' }).waitFor()
  await saving
  const saved = await send(path)
  const check = saved.document.cards.find(card => card.type === 'review.check')
  assert.deepEqual(saved.document.edges.filter(e => e.target_card === check.id).map(e => e.source_card), ['sun'])
  assert.equal(check.acceptance_requirements[0].content, '门保持半开')
  assert.equal(check.acceptance_requirements[1].content, '确认光线')
  assert.equal(writes.length, 1)
  await page.goto('about:blank')
  const door = saved.document.cards.find(card => card.id === 'door')
  door.production_positions[0].handoff = '关门'
  door.productions.push({ model_card_id: 'moon', position_id: 'second', role: 'image' })
  saved.document.cards.push({ id: 'moon', type: 'model.image' })
  await send(path, { request_id: crypto.randomUUID(), expected_revision: saved.revision, document: saved.document }, 'PUT')
  const reopened = (await send(path)).document
  assert.deepEqual(reopened.edges.filter(e => e.target_card === check.id).map(e => e.source_card), ['sun'])
  assert.equal(reopened.cards.find(card => card.id === check.id).acceptance_requirements[0].content, '门保持半开')
  await page.goto(origin + '/projects/canvas-project/chapters/retained/canvases/' + id)
  await openCanvasCard(page, 'sun')
  await button('准备验收').click()
  await page.getByRole('button', { name: /查看验收卡 ·/ }).click()
  await page.getByRole('tab', { name: '验收要求' }).click()
  const receipts = await send(controls)
  assert.deepEqual(receipts.media_calls, [])
  assert.deepEqual(receipts.check_calls, [])
  assert.deepEqual(receipts.calls, [])
  await page.goto('about:blank')
  const endpoint = suffix => studio + '/generation-canvases/' + id + suffix + query
  const { preview_token, diagnostics } = await send(endpoint('/precheck'), { card_id: 'sun' })
  assert.ok(preview_token, JSON.stringify(diagnostics))
  await send(endpoint('/runs'), { request_id: crypto.randomUUID(), preview_token })
  let result
  for (let i = 0; i < 100; i++) {
    result = (await send(endpoint('/runtime'))).runs[0]?.nodes[0]
    if (['succeeded', 'failed', 'blocked'].includes(result?.status)) break
    await new Promise(resolve => setTimeout(resolve, 100))
  }
  assert.equal(result?.status, 'succeeded', result?.error_message)
  assert.equal((await send(controls)).media_calls.length, 1)
  await page.goto(origin + '/projects/canvas-project/chapters/retained/canvases/' + id)
  await button('画布成果').click()
  await page.locator('.generation-files-row').first().click()
  await page.getByRole('button', { name: /到生成卡准备验收/ }).click()
  await button('准备验收').click()
  await page.getByRole('button', { name: /查看验收卡 ·/ }).waitFor()
  const final = await send(controls)
  assert.equal(final.media_calls.length, 1)
  assert.deepEqual(final.check_calls, [])
  assert.equal((await send(path)).document.cards.filter(card => card.type === 'review.check').length, 1)
  console.log('Independent check preparation passed', id)
} finally { await cleanup() }
