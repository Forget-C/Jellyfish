import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 's10a-result-history-', port: 29354, apiPort: 28354, env: { CANVAS_BROWSER_SCENE_STORYBOARD: '1', CHAPTER_IDENTITY_TEST: '1', CANVAS_BROWSER_STORYBOARD_VIDEO_FIXTURE: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const project = 'canvas-project'
  const query = '?project_id=' + project
  const chapter = studio + '/chapters/retained'
  await send(studio + '/chapters', { id: 'retained', project_id: project, title: '旧雨', index: 1, raw_text: '月下雨停。' })
  const { id, document } = await send(chapter + '/canvases' + query + '&request_id=' + crypto.randomUUID(), undefined, 'POST')
  const path = studio + '/generation-canvases/' + id + query
  const shot = { id: 'door', type: 'direction.shot', name: '开门',
    production_positions: [{ position_id: 'first', purpose: 'start_frame' }],
    productions: ['sun', 'moon'].map(model_card_id => ({ model_card_id, position_id: 'first', role: 'start_frame' })) }
  const street = { id: 'street', type: 'direction.shot', name: '街道',
    production_positions: [{ position_id: 'last', purpose: 'end_frame' }] }
  const attempts = ['sun', 'moon', 'trial'].map(key => ({ id: key, type: 'model.image', model_id: 'story-image-model',
    prompt: { segments: [{ kind: 'text', id: 'day', text: key }] },
    config: { count: key === 'sun' ? 3 : 1, target_ratio: '1:1', resolution_profile: 'standard' } }))
  const save = async data => send(path, { request_id: crypto.randomUUID(), expected_revision: data.revision,
    document: data.document }, 'PUT')
  const red = execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=red:s=128x128',
    '-frames:v', '1', '-c:v', 'png', '-f', 'image2pipe', 'pipe:1'])
  const upload = await page.request.post(studio + '/files/upload', { multipart: {
    project_id: project, usage_kind: 'generation_upload', file: { name: 'red.png', mimeType: 'image/png', buffer: red },
  } })
  assert.ok(upload.ok(), await upload.text())
  const file_id = (await upload.json()).data.id
  shot.production_positions[0].external_sources = [{ card_id: 'photo', file_id }]
  document.cards.push(shot, street, ...attempts, { id: 'photo', type: 'content.image', file_id })
  await save({ revision: 0, document })
  const endpoint = suffix => studio + '/generation-canvases/' + id + suffix + query
  for (const card of attempts) {
    const { preview_token, diagnostics } = await send(endpoint('/precheck'), { card_id: card.id })
    assert.ok(preview_token, JSON.stringify(diagnostics))
    const { run_id } = await send(endpoint('/runs'), { request_id: crypto.randomUUID(), preview_token })
    let run
    for (let i = 0; i < 100; i++) {
      run = (await send(endpoint('/runtime'))).runs.find(item => item.id === run_id)
      if (run?.lifecycle === 'finished') break
      await new Promise(resolve => setTimeout(resolve, 100))
    }
    assert.equal(run.nodes[0].status, 'succeeded', run.nodes[0].error_message)
    assert.equal(run.production?.position_id, card.id === 'trial' ? undefined : 'first')
    assert.deepEqual(run.nodes[0].outputs.map(o => o.source.position), card.id === 'sun' ? [0, 1, 2] : [0])
  }
  const moved = await send(path)
  moved.document.cards.find(card => card.id === 'door').productions.shift()
  moved.document.cards.find(card => card.id === 'street').productions = ['sun', 'trial'].map(model_card_id =>
    ({ model_card_id, position_id: 'last', role: 'end_frame' }))
  await save(moved)
  const results = page.getByRole('complementary', { name: '画布成果' })
  const check = async () => {
    await page.getByRole('button', { name: '画布成果', exact: true }).click()
    await results.getByText('共 6 项文件').waitFor({ timeout: 5000 })
    await results.getByRole('button', { name: '按分镜' }).click()
    assert.equal(await results.getByRole('heading', { name: '街道' }).count(), 0)
    assert.equal(await results.getByText(/^开门 · 起始图/).count(), 4)
    await results.getByText('外部成果 · 开门 · 起始图 1').waitFor()
    await results.getByRole('heading', { name: '未关联' }).waitFor()
    await results.getByText(/结果 3/).waitFor({ timeout: 3000 })
  }
  await page.goto(origin + '/projects/canvas-project/chapters/retained/canvases/' + id)
  await check()
  const removed = await send(path)
  removed.document.cards = removed.document.cards.filter(card => card.id !== 'sun')
  removed.document.cards.find(card => card.id === 'street').productions.shift()
  await save(removed)
  await page.reload()
  await check()
  assert.equal(await results.getByText(/来源卡已删除/).count(), 3)
  const original = (await send(endpoint('/runtime'))).runs.find(run => run.nodes[0].card_id === 'sun')
  await results.getByText(/结果 3/).click()
  await results.getByRole('button', { name: '查看运行' }).click()
  await page.locator('[data-history-node="' + original.nodes[0].id + '"]').waitFor({ timeout: 5000 })
  assert.deepEqual((await send(controls)).media_calls.map(call => call.body.prompt), ['sun', 'moon', 'trial'])
  assert.deepEqual(await (await page.request.get(studio + '/files/' + file_id + '/download')).body(), red)
  assert.equal((await page.request.delete(studio + '/files/' + file_id)).status(), 409)
  console.log('Result history passed', id)
} finally { await cleanup() }
