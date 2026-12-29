import { openModelInspection } from './generationCanvasWorkbench.browser-helpers.mjs'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { readFile } from 'node:fs/promises'
import { setTimeout as delay } from 'node:timers/promises'
import { browserOutput, chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
import { startAssistant } from './appearanceAssistant.browser-helpers.mjs'
import { addParticipantSources } from './participantSources.browser-helpers.mjs'

const fixture = join(await browserOutput('s10a44-clip-'), 'clip.mp4')
execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=blue:s=1280x720:d=5',
  '-c:v', 'libx264', '-y', fixture])
const prepareCheck = process.argv.includes('--prepare-check')
const messages = []
const assistant = await startAssistant(async (_, turn) => {
  messages.push(turn)
  if (turn.some(m => m.role === 'tool')) return { role: 'assistant', content: '已核对当前视频卡' }
  return { role: 'assistant', tool_calls: [{ id: 'read', type: 'function', index: 0,
    function: { name: 'read_canvas', arguments: '{}' } }] }
})
const { api, studio, origin, browser, cleanup } = await chapterDeliveryRuntime({
  prefix: 's10a44-receipts-', port: 19344, apiPort: 18344, env: {
    ...(prepareCheck && { CANVAS_DIRECT_CHECK: '1', CANVAS_BROWSER_ASSISTANT_REVIEW: '1' }), CHAPTER_IDENTITY_TEST: '1', CANVAS_BROWSER_STORYBOARD_VIDEO_FIXTURE: fixture, CANVAS_BROWSER_ASSISTANT_PROVIDER: assistant.url,
  },
}).catch(error => { assistant.close(); throw error })
journey: try {
  const viewport = { width: 1440, height: 900 }
  const context = await browser.newContext({ viewport })
  await context.addInitScript(() => { window.__ENV = { BACKEND_URL: window.location.origin } })
  const page = await context.newPage()
  page.setDefaultTimeout(15000)
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const project = 'canvas-project'
  const query = '?project_id=' + project
  const chapter = studio + '/chapters/retained'
  await send(studio + '/chapters', { id: 'retained', project_id: project, title: '旧雨', index: 1, raw_text: '月下雨停。' })
  const { id, document } = await send(chapter + '/canvases' + query + '&request_id=' + crypto.randomUUID(), undefined, 'POST')
  const endpoint = suffix => studio + '/generation-canvases/' + id + suffix + query
  const files = await addParticipantSources(page, studio, project, id, document)
  const segments = [
    { id: 'action', kind: 'text', text: '近景。背影转身，' },
    { id: 'camera', kind: 'instruction', command: '画布共同要求', parameters: { canvas_id: id, role: 'cinematography' }, references: [] },
    { id: 'dialogue', kind: 'text', text: '问：“江涛去哪了？”' },
  ]
  document.design_requirements = { cinematography: '近景。' }
  const prompt = '近景。背影转身，逆光。问：“江涛去哪了？”'
  document.cards.push({ id: 'shot', type: 'direction.shot', name: '双影', participants: [
    { participant_id: 'one', identity: '林渡', look: '青年', visible: '背影，不得露脸',
      references: [{ card_id: 'red', file_id: files[0].file_id, purpose: '造型' }] },
    { participant_id: 'two', identity: '林渡', look: '老年',
      references: [{ card_id: 'blue', file_id: files[1].file_id, purpose: '服饰' }] },
    { participant_id: 'other', identity: '林渡', look: '替身' },
  ], production_positions: [{ position_id: 'main', purpose: 'video' }],
  productions: [{ position_id: 'main', role: 'segment', model_card_id: 'video' }] },
  { id: 'video', type: 'model.video', model_id: 'story-video-model', config: { seconds: 5, resolution: '720p', ratio: '16:9' },
    prompt: { segments } })
  document.display_titles['card:video'] = '转身'
  document.input_order.video = { subject_image: ['blue', 'red'].map(c => 'for-' + c) }
  for (const source_card of ['blue', 'red']) document.edges.push({ id: 'for-' + source_card, source_card, source_port: 'image',
    target_card: 'video', target_port: 'subject_image' })
  if (prepareCheck) {
    document.cards.push({ id: 'check', type: 'review.check', check_model_id: 'view', enabled_categories: ['requirements'],
      acceptance_requirements: [{ id: 'turn', content: '确认背影转身', stage: 'post' }] })
    document.edges.push({ id: 'basis', source_card: 'video', source_port: 'check_basis', target_card: 'check', target_port: 'check_basis' })
    document.input_order.check = { check_basis: ['basis'] }
  }
  const ambiguous = structuredClone(document)
  ambiguous.cards.find(c => c.id === 'shot').participants[1].look = '青年'
  await send(endpoint(''), { expected_revision: 0, request_id: crypto.randomUUID(), document: ambiguous }, 'PUT')
  const blocked = await send(endpoint('/precheck'), { card_id: 'video' })
  assert.equal(blocked.can_run, false)
  assert.ok(blocked.diagnostics.some(d => d.code === 'SUBJECT_IMAGE_AMBIGUOUS'))
  assert.ok(!blocked.preview_token)
  document.design_requirements.cinematography = '逆光。'
  await send(endpoint(''), { expected_revision: blocked.revision, request_id: crypto.randomUUID(), document }, 'PUT')
  await page.goto(origin + '/projects/canvas-project/chapters/retained/canvases/' + id)
  const button = name => page.getByRole('button', { name, exact: true })
  const card = page.locator('article[data-card-id="video"]')
  const preview = await send(endpoint('/precheck'), { card_id: 'video' })
  assert.equal(preview.can_run, true, JSON.stringify(preview.diagnostics))
  assert.deepEqual(preview.execution_nodes, ['video'])
  assert.deepEqual(preview.diagnostics.map(d => d.code), ['NATIVE_AUDIO_OUTPUT_UNAVAILABLE'])
  assert.equal(preview.input.text, prompt + '\n服装·blue = @林渡-老年 图片 1（正面）\n服装·red = @林渡-青年 图片 1（正面）')
  const names = ['林渡-青年', '林渡-老年']
  assert.deepEqual(preview.input.video_media.subjects.map(group => [group.name, group.media.map(m => m.file_id)]),
    names.map((name, i) => [name, [files[i].file_id]]))
  const extra = await page.request.post(endpoint('/precheck'), { data: { card_id: 'video', card_ids: ['shot'] } })
  assert.match(await extra.text(), /SINGLE_MODEL_ONLY/)
  assert.equal(extra.status(), 422)
  assert.deepEqual(preview.model, { id: 'story-video-model', name: 'viduq2',
    params: { ratio: '16:9', seconds: 5, resolution: '720p', seed: null, audio: null } })
  const invalid = await page.request.post(endpoint('/runs'), { data: {
    request_id: crypto.randomUUID(), preview_token: preview.preview_token, card_ids: ['video', 'shot'],
  } })
  assert.equal(invalid.status(), 422)
  assert.equal((await send(endpoint('/runtime'))).runs.length, 0)
  assert.deepEqual((await send(controls)).media_calls, [])
  const ids = []
  const production = { shot_card_id: 'shot', shot_id: 'shot', role: 'segment', position_id: 'main', purpose: 'video' }
  const responseFor = suffix => page.waitForResponse(response =>
    response.request().method() === 'POST' && response.url().includes('/' + suffix + '?'))
    .then(async response => (await response.json()).data)
  const verify = async receipt => {
    let run
    for (let i = 0; i < 120; i++) {
      const { runs } = await send(endpoint('/runtime'))
      run = runs.find(r => !ids.includes(r.id))
      if (run && ['succeeded', 'failed', 'blocked'].includes(run.nodes[0]?.status)) break
      await delay(150)
    }
    const { media_calls } = await send(controls)
    assert.equal(run?.id, receipt.run_id)
    assert.deepEqual(run.production, production)
    assert.equal(run?.nodes[0]?.status, 'succeeded', run?.nodes[0]?.error_message)
    ids.push(run.id)
    assert.equal(media_calls.length, ids.length)
    assert.deepEqual(media_calls.at(-1), { path: '/ent/v2/reference2video', body: {
      model: 'viduq2', prompt: preview.input.text, aspect_ratio: '16:9', duration: 5, resolution: '720p',
      subjects: names.map((name, i) => ({ name, images: ['data:image/png;base64,' + files[i].buffer.toString('base64')] })),
    } })
    assert.deepEqual(run.nodes.map(n => n.card_id), ['video'])
    assert.equal(run.nodes[0].outputs.length, 1)
    assert.equal(run.nodes[0].outputs[0].source.position, 0)
    const download = await page.request.get(studio + '/files/' + run.nodes[0].outputs[0].file_id + '/download')
    assert.deepEqual(await download.body(), await readFile(fixture))
    if (takeover) return run
    await page.reload()
    await card.waitFor()
    const reopened = await send(endpoint(''))
    assert.deepEqual(reopened.document.cards.find(c => c.id === 'video').prompt.segments, segments)
    assert.deepEqual(reopened.document.design_requirements, document.design_requirements)
    await comparePreview(send(endpoint('/precheck'), { card_id: 'video' }))
    const { runs } = await send(endpoint('/runtime'))
    assert.deepEqual(runs.map(r => r.id).sort(), [...ids].sort())
    assert.deepEqual(runs.find(r => r.id === run.id).nodes[0].outputs, run.nodes[0].outputs)
  }
  await card.press('Enter')
  await openModelInspection(page)
  const singlePreview = responseFor('precheck')
  await button('预检运行').click()
  const comparePreview = async pending => {
    const result = await pending
    assert.deepEqual(result.model, preview.model)
    assert.deepEqual(result.input.video_media, preview.input.video_media)
    assert.equal(result.input.text, preview.input.text)
  }
  await comparePreview(singlePreview)
  const request = page.waitForRequest(req => req.method() === 'POST' && req.url().includes('/runs?'))
  const takeover = process.argv.find(arg => arg.startsWith('--takeover='))?.split('=')[1]
  if (takeover) await send(controls, { hold_first_poll: true })
  const single = responseFor('runs')
  await page.getByRole('dialog', { name: '运行预检' }).getByRole('button', { name: /^(?:仍然)?生成视频$/ }).click()
  const original = await single
  const command = (await request).postDataJSON()
  if (takeover) {
    const wait = async predicate => {
      for (let i = 0; i < 150; i++) {
        if (predicate(await send(controls))) return
        await delay(100)
      }
      assert.fail('等待 Worker 接管超时')
    }
    await wait(state => state.held_video)
    const other = await page.context().newPage()
    const { send: edit } = storyboardRequests(other, controls)
    await other.goto(page.url())
    await other.getByRole('button', { name: '取得编辑权' }).click()
    await button('取得编辑权').waitFor()
    assert.ok(await button('保存画布').isDisabled())
    await send(controls, { restart_worker: 'takeover', pause_worker: true })
    await wait(state => state.restarts === 1)
    const { revision, document: updated } = await edit(endpoint(''))
    if (takeover === 'layout') {
      const video = other.locator('article[data-card-id="video"]')
      const left = () => video.evaluate(el => el.style.left)
      const before = await left()
      await video.press('ArrowRight')
      await delay(150)
      assert.notEqual(await left(), before)
    } else if (takeover === 'image') {
      const replacement = execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=green:s=300x150',
        '-frames:v', '1', '-f', 'image2pipe', '-vcodec', 'png', '-'])
      const upload = await other.request.post(studio + '/files/upload', { multipart: {
        project_id: project, usage_kind: 'generation_upload',
        file: { name: 'green.png', mimeType: 'image/png', buffer: replacement },
      } })
      assert.ok(upload.ok())
      const { data } = await upload.json()
      updated.cards.find(c => c.id === 'red-image').file_id = data.id
      updated.cards.find(c => c.id === 'red').image_binding.file_id = data.id
      updated.cards.find(c => c.id === 'shot').participants[0].references[0].file_id = data.id
    } else {
      assert.equal(takeover, 'text')
      updated.cards.find(c => c.id === 'video').prompt.segments[0].text = '新的正文'
    }
    if (takeover !== 'layout') {
      await edit(endpoint(''), { expected_revision: revision, request_id: crypto.randomUUID(), document: updated }, 'PUT')
    }
    await send(controls, { pause_worker: false })
    const finished = await verify(original)
    await send(controls, { hold_first_poll: false })
    await wait(state => state.late_worker_done)
    await other.reload()
    await other.locator('article[data-card-id="video"]').waitFor()
    assert.deepEqual((await edit(endpoint(''))).document, updated)
    const runtime = await edit(endpoint('/runtime'))
    assert.deepEqual(runtime.runs, [finished])
    const state = await send(controls)
    assert.equal(state.media_calls.length, 1)
    assert.deepEqual(state.video_queries, Array(2).fill('/ent/v2/tasks/storyboard-video/creations'))
    assert.deepEqual(state.video_downloads, ['/storyboard.mp4'])
    assert.deepEqual(state.check_calls, [])
    assert.equal(messages.length, 0)
    const node = runtime.runs[0].nodes[0]
    assert.equal(node.task_id, original.task_ids[0])
    assert.equal(node.basis.input.text, preview.input.text)
    assert.deepEqual(await edit(endpoint('/run-receipt'), command), original)
    assert.equal(node.outputs.length, 1)
    assert.equal(runtime.current_outputs.video?.[0]?.result_set_id, takeover === 'layout' ? node.result_set_id : undefined)
    console.log(id, original.run_id, node.task_id, node.result_set_id)
    break journey
  }
  await verify(original)
  assert.deepEqual(await send(endpoint('/runs'), command), original)
  const [repeated] = await send(endpoint('/run-selection'), [{ card_id: 'video', ...command }])
  assert.equal(repeated.status, 'accepted')
  assert.deepEqual(repeated.receipt, original)
  assert.equal((await send(controls)).media_calls.length, 1)
  await button('生成控制').click()
  const drawer = page.getByRole('complementary', { name: '生成控制' })
  await drawer.getByText('双影', { exact: true }).click()
  await drawer.getByRole('checkbox', { name: '选择转身', exact: true }).check()
  const selectionPreview = responseFor('precheck')
  await button('核对本次生成').click()
  await comparePreview(selectionPreview)
  const batch = responseFor('run-selection')
  await button('确认生成就绪项').click()
  const items = await batch
  assert.deepEqual(items.map(item => [item.card_id, item.status]), [['video', 'accepted']])
  await verify(items[0].receipt)
  assert.equal(messages.length, 0)
  await card.press('Enter')
  await page.locator('article[data-card-id="video"][data-selected="true"]').waitFor()
  await button('打开画布助手').click()
  const panel = page.getByRole('complementary', { name: '画布助手' })
  await panel.getByRole('textbox', { name: '给画布助手发消息' }).fill(prepareCheck ? '生成一版并验收' : '生成一版')
  const accepted = page.waitForResponse(r => r.request().method() === 'POST' && r.url().includes('/' + id + '/turns'))
  await button('发送消息').click()
  await panel.getByText('已核对当前视频卡', { exact: false }).first().waitFor()
  assert.equal(messages.length, 2)
  const read = messages[1].find(m => m.tool_call_id === 'read')
  assert.deepEqual(JSON.parse(read.content).target_card_ids, ['video'])
  if (prepareCheck) await panel.getByText(/预计调用 3 次/).waitFor({ timeout: 30000 })
  await panel.getByText('已授权生成版本数 1 · 已生成', { exact: true }).waitFor()
  const { history } = await send(studio + '/chat/sessions/canvas/' + id + '/snapshot')
  const { generation } = history.turns.at(-1)
  assert.equal(generation.versions.length, 1)
  const response = await accepted
  const retry = await send(response.url(), response.request().postDataJSON())
  assert.equal(retry.turn_id, (await response.json()).data.turn_id)
  assert.equal(messages.length, 2)
  await verify(generation.versions[0])
  await card.press('Enter')
  await openModelInspection(page)
  await page.getByRole('region', { name: '本次运行' }).and(page.locator('[data-run-id="' + ids[2] + '"]')).waitFor()
  const runtime = await send(endpoint('/runtime'))
  if (prepareCheck) {
    const [result] = generation.review.results
    assert.equal(result.run_id, ids[2])
    const product = runtime.runs.find(run => run.id === ids[2]).nodes[0].outputs[0]
    assert.ok(result.reply.includes(product.file_id), result.reply)
    assert.match(result.reply, /验收卡 check.*确认背影转身.*blue.*red.*qwen3-vl-plus.*预计调用 3 次.*确认后才会提交/)
    assert.deepEqual(await send(endpoint('/checks/check/reports')), [])
  }
  assert.equal(new Set(runtime.runs.map(run => run.nodes[0].task_id)).size, 3)
  assert.ok(!(await send(endpoint(''))).document.cards.find(c => c.id === 'shot').production_positions[0].selection)
  const controlsAfter = await send(controls)
  assert.deepEqual(controlsAfter.calls, [])
  assert.deepEqual(controlsAfter.check_calls, [])
  assert.equal(controlsAfter.video_queries.length, 3)
  assert.deepEqual(controlsAfter.video_downloads, Array(3).fill('/storyboard.mp4'))
  console.log('Three entry receipts passed', id, ids)
} finally { await cleanup(); assistant.close() }
