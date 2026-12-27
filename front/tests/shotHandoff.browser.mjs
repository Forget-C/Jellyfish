import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
const dir = await mkdtemp(tmpdir() + '/shot-handoff-')
const fixture = dir + '/sample.mp4'
const encode = colors => execFileSync('ffmpeg', ['-y', '-v', 'error', ...colors.flatMap((color, index) =>
  ['-f', 'lavfi', '-i', 'color=' + color + ':s=128x128:r=10:d=' + [7, 0.5, 0.5][index]]), '-f', 'lavfi', '-i', 'sine=frequency=440:duration=8',
  '-filter_complex', '[0:v][1:v][2:v]concat=n=3:v=1:a=0', '-map', '3:a', '-c:v', 'libx264', '-c:a', 'aac', '-movflags', '+faststart', fixture])
const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 's10a-67-handoff-', port: 29364, apiPort: 28364, env: { CANVAS_BROWSER_SCENE_STORYBOARD: '1', CHAPTER_IDENTITY_TEST: '1', CANVAS_BROWSER_STORYBOARD_VIDEO_FIXTURE: fixture },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const { send } = storyboardRequests(page, api + '/test/runtime-controls')
  const query = '?project_id=canvas-project'
  await send(studio + '/chapters', { id: 'rain', project_id: 'canvas-project', title: '旧雨', index: 1, raw_text: '月下雨停。' })
  const { id, document } = await send(studio + '/chapters/rain/canvases' + query + '&request_id=' + crypto.randomUUID(), undefined, 'POST')
  const url = suffix => studio + '/generation-canvases/' + id + suffix + query
  document.cards.push({ id: 'shot', type: 'direction.shot', name: '夜雨',
    production_positions: [{ position_id: 'full', purpose: 'segment', handoff: '雨停', use_seconds: 7 }, { position_id: 'next', purpose: 'segment', start: '雨停' }],
    productions: [{ model_card_id: 'rain', position_id: 'full', role: 'segment' }, { model_card_id: 'after', position_id: 'next', role: 'segment' }] },
  { id: 'rain', type: 'model.video', model_id: 'story-video-model', config: { seconds: 5, resolution: '720p', ratio: '16:9' },
    prompt: { segments: [{ kind: 'text', id: 't', text: '雨夜' }] } })
  document.cards.push({ ...document.cards.at(-1), id: 'after' })
  document.cards.push({ id: 'tail', type: 'processor.last_frame' },
    { ...document.cards.at(-1), id: 'follow', prompt: { segments: [{ kind: 'text', id: 'f', text: '动态承接' }] },
      input_bindings: [{ id: 'dynamic', input_port: 'first_frame', source: { canvas_id: id, card_id: 'tail', port_id: 'image', position: 0 } }] })
  document.edges = [
    { id: 'clip', source_card: 'rain', source_port: 'video', target_card: 'tail', target_port: 'video' },
    { id: 'dynamic', source_card: 'tail', source_port: 'image', target_card: 'follow', target_port: 'first_frame' },
  ]
  const front = document.cards.find(card => card.id === 'rain')
  front.config = { ...front.config, seconds: 8 }
  front.input_bindings = []
  document.input_order = { tail: { video: ['clip'] }, follow: { first_frame: ['dynamic'] }, rain: { first_frame: ['first_frame'], last_frame: ['last_frame'] } }
  for (const [port, color] of [['first_frame', 'red'], ['last_frame', 'magenta']]) {
    const buffer = execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=' + color + ':s=128x128',
      '-frames:v', '1', '-c:v', 'png', '-f', 'image2pipe', 'pipe:1'])
    const upload = await page.request.post(studio + '/files/upload', { multipart: {
      project_id: 'canvas-project', usage_kind: 'generation_upload', file: { name: port + '.png', mimeType: 'image/png', buffer },
    } })
    assert.ok(upload.ok(), await upload.text())
    document.cards.push({ id: port, type: 'content.image', file_id: (await upload.json()).data.id })
    document.edges ??= []
    document.edges.push({ id: port, source_card: port, source_port: 'image', target_card: 'rain', target_port: port })
    front.input_bindings.push({ id: port, input_port: port,
      source: { canvas_id: id, card_id: port, port_id: 'image', position: 0 } })
  }
  await send(url(''), { request_id: crypto.randomUUID(), expected_revision: 0, document }, 'PUT')
  const wait = async read => {
    for (let i = 0; i < 100; i++) {
      const value = await read()
      if (value) return value
      await page.waitForTimeout(150)
    }
    throw Error('Result did not arrive')
  }
  const download = async key => (await page.request.get(studio + '/files/' + key + '/download')).body()
  const generate = async colors => {
    encode(colors)
    const { preview_token, diagnostics, input } = await send(url('/precheck'), { card_id: 'rain' })
    assert.ok(preview_token, JSON.stringify(diagnostics))
    const { run_id } = await send(url('/runs'), { request_id: crypto.randomUUID(), preview_token })
    const run = await wait(async () => (await send(url('/runtime'))).runs.find(item => item.id === run_id && item.lifecycle === 'finished'))
    assert.equal(run.nodes[0].status, 'succeeded', run.nodes[0].error_message)
    assert.equal(run.production.position_id, 'full')
    const call = (await send(api + '/test/runtime-controls')).media_calls.at(-1).body
    assert.equal(call.prompt, input.text)
    for (const [index, port] of ['first_frame', 'last_frame'].entries()) {
      assert.deepEqual(Buffer.from(call.images[index].split(',')[1], 'base64'),
        await download(document.cards.find(card => card.id === port).file_id))
    }
    assert.equal(run.nodes[0].basis.input.text, input.text)
    assert.equal(run.nodes[0].current_output_updated, true)
    const output = run.nodes[0].outputs[0].file_id
    assert.deepEqual(await download(output), await readFile(fixture))
    return { run_id, file_id: run.nodes[0].outputs[0].file_id, card_id: 'rain', position: 0, modality: 'video' }
  }
  const trial = await generate(['blue', 'red', 'white'])
  const selected = await generate(['red', 'lime', 'blue'])
  const fixed = await generate(['black', 'lime', 'red'])
  const current = await send(url(''))
  const observation = '第七秒画面转绿'
  current.document.continuity_notes = { shot: { [selected.file_id]: { observation, decision: '接受差异' } } }
  current.document.cards.find(c => c.id === 'shot').production_positions[0].selection = selected
  await send(url(''), { request_id: crypto.randomUUID(), expected_revision: current.revision, document: current.document }, 'PUT')
  // 自动提取也会新增文件，在提取完成后再检查取消选帧无副作用。
  const follow = () => send(url('/precheck'), { card_id: 'follow' })
  await wait(async () => (await follow()).can_run)
  const fileCount = (await send(url('/files'))).items.length
  await page.goto(origin + '/projects/canvas-project/chapters/rain/canvases/' + id)
  const button = name => page.getByRole('button', { name, exact: true })
  const open = async () => {
    await button('生成控制').click()
    const shot = page.getByRole('complementary', { name: '生成控制' }).getByRole('button', { name: '夜雨' })
    if (await shot.getAttribute('aria-expanded') === 'false') await shot.click()
  }
  await open()
  await button('从前段成果选帧').click({ timeout: 4000 })
  const drawer = page.getByRole('complementary', { name: '画布成果' })
  const slider = drawer.getByRole('slider', { name: '视频时间位置' })
  const version = drawer.getByRole('combobox', { name: '前段视频' })
  await wait(async () => await slider.inputValue() === '7000')
  assert.equal(await version.inputValue(), selected.file_id)
  const confirmed = drawer.getByText('已确认 · ' + observation + ' · 接受差异', { exact: true })
  await confirmed.waitFor({ timeout: 3000 })
  await version.selectOption(fixed.file_id)
  assert.equal(await confirmed.count(), 0)
  await wait(async () => await slider.getAttribute('max') === '7999')
  await slider.fill('3210')
  await drawer.getByText('3.210 秒').waitFor()
  await drawer.getByRole('button', { name: '取消', exact: true }).click()
  assert.equal((await send(url('/files'))).items.length, fileCount)
  await button('从前段成果选帧').click()
  await wait(async () => await slider.inputValue() === '7000')
  const before = await download(selected.file_id)
  const tail = execFileSync('ffmpeg', ['-v', 'error', '-i', 'pipe:0', '-ss', '7.9', '-vf', 'scale=1:1',
    '-pix_fmt', 'rgb24', '-f', 'rawvideo', 'pipe:1'], { input: before })
  assert.ok(tail[2] > 230 && tail[1] < 20 && tail[0] < 20, tail.toString('hex'))
  await version.selectOption(fixed.file_id)
  await wait(async () => await slider.inputValue() === '7000')
  await button('固定为后段首帧').click()
  const saved = await wait(async () => (await send(url(''))).document.cards.find(card => card.frame_origin))
  assert.equal(saved.frame_origin.at_ms, 7000)
  assert.equal(saved.frame_origin.source_file_id, fixed.file_id)
  assert.equal((await send(url(''))).document.cards.find(c => c.id === 'shot').production_positions[0].selection.file_id, selected.file_id)
  assert.deepEqual(await download(selected.file_id), before)
  const newer = await generate(['black', 'white', 'blue'])
  const checkVersions = async (latest, count, request = send) => {
    const state = await request(url('/runtime'))
    assert.equal(state.runs.length, count)
    assert.equal(state.current_outputs.rain[0].file_id, latest.file_id)
    const cards = (await request(url(''))).document.cards
    assert.equal(cards.find(c => c.id === 'shot').production_positions[0].selection.file_id, selected.file_id)
    assert.deepEqual(cards.find(c => c.frame_origin).frame_origin, saved.frame_origin)
    const files = (await request(url('/files') + '&media_type=image')).items
    assert.deepEqual(files.filter(file => file.used_by.some(use => use.card_id === 'after' && use.reasons.includes('first_frame')))
      .map(file => file.file_id), [saved.file_id])
    assert.equal((await request(api + '/test/runtime-controls')).media_calls.length, count)
  }
  const color = input => execFileSync('ffmpeg', ['-v', 'error', '-i', 'pipe:0', '-vf', 'scale=1:1', '-pix_fmt', 'rgb24',
    '-f', 'rawvideo', 'pipe:1'], { input })
  const dynamicPixel = async () => {
    const next = await wait(async () => {
      const check = await follow()
      return check.can_run && check.input.video_media.frames.first.file_id
    })
    return color(await download(next))
  }
  await checkVersions(newer, 4)
  const blue = await dynamicPixel()
  assert.ok(blue[2] > 230 && blue[0] < 20 && blue[1] < 20)
  await page.reload()
  const showSelection = async tab => {
    await tab.getByRole('button', { name: '画布成果', exact: true }).click()
    await tab.getByRole('button', { name: '镜头选片', exact: true }).click()
    const pane = tab.getByRole('complementary', { name: '画布成果' })
    await pane.getByText(/已选用 rain/).first().waitFor({ timeout: 5000 })
    await pane.getByRole('button', { name: '试看 · ' + selected.file_id.slice(0, 8) })
      .locator('..').getByRole('button', { name: '取消选片' }).waitFor({ timeout: 5000 })
    assert.equal(await pane.locator('[data-preview-file-id]').count(), 0)
  }
  await showSelection(page)
  await button('试看 · ' + trial.file_id.slice(0, 8)).click()
  const player = drawer.locator('[data-preview-file-id="' + trial.file_id + '"]')
  await player.waitFor()
  const fifth = await generate(['blue', 'black', 'yellow'])
  await checkVersions(fifth, 5)
  const fifthTail = await dynamicPixel()
  assert.ok(fifthTail[0] > 230 && fifthTail[1] > 230 && fifthTail[2] < 20)
  await player.waitFor()
  const other = await device({ viewport: { width: 1440, height: 900 } })
  await other.goto(page.url())
  await showSelection(other)
  await checkVersions(fifth, 5, storyboardRequests(other, api + '/test/runtime-controls').send)
  await other.close()
  await page.reload()
  await showSelection(page)
  await checkVersions(fifth, 5)
  await page.reload()
  await open()
  await page.getByText(new RegExp(fixed.file_id + '.*7.000')).waitFor({ timeout: 5000 })
  const check = await send(url('/precheck'), { card_id: 'after' })
  assert.equal(check.input.video_media.frames.first.file_id, saved.file_id)
  const { run_id } = await send(url('/runs'), { request_id: crypto.randomUUID(), preview_token: check.preview_token })
  const run = await wait(async () => (await send(url('/runtime'))).runs.find(item => item.id === run_id && item.lifecycle === 'finished'))
  assert.equal(run.nodes[0].status, 'succeeded', run.nodes[0].error_message)
  const received = (await send(api + '/test/runtime-controls')).media_calls.at(-1).body.images[0]
  const bytes = Buffer.from(received.split(',')[1], 'base64')
  assert.deepEqual(bytes, await download(saved.file_id))
  const pixel = execFileSync('ffmpeg', ['-v', 'error', '-i', 'pipe:0', '-vf', 'scale=1:1', '-pix_fmt', 'rgb24',
    '-f', 'rawvideo', 'pipe:1'], { input: bytes })
  assert.ok(pixel[1] > 230 && pixel[0] < 20 && pixel[2] < 20, pixel.toString('hex'))
  const controls = api + '/test/runtime-controls'
  const first = preview => preview.input.video_media.frames.first.file_id
  const prior = await follow()
  assert.ok(prior.can_run, JSON.stringify(prior.diagnostics))
  const yellow = await download(first(prior))
  const priorPixel = color(yellow)
  assert.ok(priorPixel[0] > 230 && priorPixel[1] > 230 && priorPixel[2] < 20)
  await send(controls, { media_hold_prompts: [prior.input.text] })
  const accepted = await send(url('/runs'), { request_id: crypto.randomUUID(), preview_token: prior.preview_token })
  const call = await wait(async () => (await send(controls)).media_calls.find(item => item.body.prompt === prior.input.text))
  assert.deepEqual(Buffer.from(call.body.images[0].split(',')[1], 'base64'), yellow)
  const published = await generate(['black', 'white', 'cyan'])
  const updated = await wait(async () => {
    const next = await follow()
    return next.can_run && first(next) !== first(prior) && next
  })
  const pending = (await send(url('/runtime'))).runs.find(item => item.id === accepted.run_id)
  assert.notEqual(pending.lifecycle, 'finished')
  assert.equal(first(pending.nodes[0].basis), first(prior))
  await send(controls, { media_hold_prompts: [] })
  await wait(async () => (await send(url('/runtime'))).runs.find(item => item.id === accepted.run_id && item.lifecycle === 'finished'))
  await page.reload()
  await open()
  const control = page.getByRole('complementary', { name: '生成控制' })
  await control.getByText('动态末帧 · ' + first(updated), { exact: true }).waitFor({ timeout: 4000 })
  await control.getByRole('button', { name: '定位动态末帧使用卡片 follow', exact: true }).waitFor({ timeout: 4000 })
  const state = await send(url('/runtime'))
  assert.equal(state.runs.length, 8)
  const original = state.runs.find(item => item.id === accepted.run_id).nodes[0]
  assert.equal(original.status, 'succeeded', original.error_message)
  assert.equal(first(original.basis), first(prior))
  assert.deepEqual(await download(first(prior)), yellow)
  assert.equal(first(await follow()), first(updated))
  const cyan = color(await download(first(updated)))
  assert.ok(cyan[0] < 20 && cyan[1] > 230 && cyan[2] > 230, cyan.toString('hex'))
  assert.equal(first(await send(url('/precheck'), { card_id: 'after' })), saved.file_id)
  assert.deepEqual(await download(saved.file_id), bytes)
  const reopened = (await send(url(''))).document
  assert.deepEqual(reopened.cards.find(card => card.frame_origin).frame_origin, saved.frame_origin)
  assert.equal(reopened.cards.find(c => c.id === 'shot').production_positions[0].selection.file_id, selected.file_id)
  assert.equal((await send(controls)).media_calls.length, 8)
  // 成功但仅入历史的上游结果不能刷新动态末帧。
  await send(controls, { media_hold: true })
  encode(['white', 'black', 'red'])
  const preview = await send(url('/precheck'), { card_id: 'rain' })
  const history = await send(url('/runs'), { request_id: crypto.randomUUID(), preview_token: preview.preview_token })
  await wait(async () => (await send(controls)).media_calls.length === 9)
  const draft = await send(url(''))
  draft.document.cards.find(card => card.id === 'rain').prompt.segments[0].text = '雨后晴天'
  await send(url(''), { request_id: crypto.randomUUID(), expected_revision: draft.revision, document: draft.document }, 'PUT')
  await send(controls, { media_hold: false })
  const historical = await wait(async () => (await send(url('/runtime'))).runs.find(item => item.id === history.run_id && item.lifecycle === 'finished'))
  assert.equal(historical.nodes[0].status, 'succeeded')
  assert.equal(historical.nodes[0].current_output_updated, false)
  assert.equal(first(await follow()), first(updated))
  assert.equal(await control.getByRole('checkbox', { checked: true }).count(), 0)
  await control.getByRole('button', { name: '定位动态末帧使用卡片 follow', exact: true }).click()
  await page.locator('.generation-card-editor:visible').waitFor({ timeout: 4000 })
  await checkVersions(published, 9)
  await send(controls, { media_hold: true, media_cancel_reply: 'accepted', media_poll_reply: 'hold_cancelled' })
  const late = await send(url('/precheck'), { card_id: 'rain' })
  const receipt = await send(url('/runs'), { request_id: crypto.randomUUID(), preview_token: late.preview_token })
  const readNode = async runId => (await send(url('/runtime'))).runs.find(item => item.id === runId).nodes[0]
  await wait(async () => (await send(controls)).media_calls.length === 10)
  const running = await readNode(receipt.run_id)
  await send(url('/runs/' + receipt.run_id + '/nodes/' + running.id + '/cancel'), undefined, 'POST')
  await send(controls, { media_hold: false })
  const task = () => send(api + '/api/v1/film/tasks/' + running.task_id + '/status')
  await wait(async () => (await task()).remote_cancellation === 'accepted')
  await send(controls, { media_poll_reply: 'success' })
  await wait(async () => (await readNode(receipt.run_id)).status === 'cancelled')
  assert.equal((await task()).remote_cancellation, 'unconfirmed')
  await checkVersions(published, 10)
  const partial = await send(url(''))
  partial.document.cards.push({ id: 'gallery', type: 'model.image', model_id: 'story-image-model',
    config: { count: 3, target_ratio: '1:1', resolution_profile: 'standard' },
    prompt: { segments: [{ id: 'body', kind: 'text', text: '清晨' }] } })
  await send(url(''), { request_id: crypto.randomUUID(), expected_revision: partial.revision, document: partial.document }, 'PUT')
  await send(controls, { truncate_second_image: true })
  const images = await send(url('/precheck'), { card_id: 'gallery' })
  const batch = await send(url('/runs'), { request_id: crypto.randomUUID(), preview_token: images.preview_token })
  await wait(async () => (await readNode(batch.run_id)).status === 'failed')
  const failed = await readNode(batch.run_id)
  assert.equal(failed.current_output_updated, false)
  assert.deepEqual(failed.outputs.map(item => item.source.position), [0])
  const copy = await send(url('/runs/' + batch.run_id + '/nodes/' + failed.id + '/outputs/0/content'))
  assert.equal(copy.origin.incomplete, true)
  assert.equal(copy.file_id, failed.outputs[0].file_id)
  assert.ok((await download(copy.file_id)).length > 0)
  const calls = (await send(controls)).media_calls
  assert.deepEqual(calls.slice(-3).map(item => item.body.prompt), [preview.input.text, late.input.text, images.input.text])
  await checkVersions(published, 11)
  assert.equal(first(await follow()), first(updated))
  console.log('Independent versions passed', id, trial.file_id, selected.file_id, fixed.file_id, newer.file_id, fifth.file_id)
  // 两个后段共用固定图，动态末帧继续跟随 rain 的当前发布版本。
  const shared = await send(url(''))
  shared.document.cards.find(c => c.id === 'shot').production_positions[0].selection = fixed
  const receiver = shared.document.cards.find(c => c.id === 'after')
  shared.document.cards.push({ ...receiver, id: 'another', input_bindings: [{ ...receiver.input_bindings[0], id: 'another-input' }] })
  await send(url(''), { request_id: crypto.randomUUID(), expected_revision: shared.revision, document: shared.document }, 'PUT')
  await page.reload()
  const picks = async () => {
    await button('画布成果').click()
    await button('镜头选片').click()
  }
  await picks()
  const verify = async (selection, frame) => {
    const doc = (await send(url(''))).document
    assert.equal(doc.cards.find(c => c.id === 'shot').production_positions[0].selection.file_id, selection)
    assert.equal(first(await send(url('/precheck'), { card_id: 'after' })), frame)
    assert.equal(first(await send(url('/precheck'), { card_id: 'another' })), saved.file_id)
    assert.equal(first(await follow()), first(updated))
    assert.equal((await send(url('/runtime'))).runs.length, 11)
    const files = (await send(url('/files') + '&media_type=image')).items
    const uses = target => files.filter(file => file.used_by.some(use => use.card_id === target && use.reasons.includes('first_frame')))
      .map(file => file.file_id)
    assert.deepEqual(uses('after'), [frame])
    assert.deepEqual(uses('another'), [saved.file_id])
  }
  const settled = () => page.getByRole('status', { name: '画布保存状态' }).filter({ hasText: '已保存' }).waitFor()
  const travel = async action => {
    const saved = page.waitForResponse(response => response.request().method() === 'PUT' &&
      response.url().includes('/generation-canvases/' + id + '?'))
    await button(action).click()
    const response = await saved
    assert.ok(response.ok(), await response.text())
    await settled()
  }
  const row = drawer.getByRole('button', { name: '试看 · ' + newer.file_id.slice(0, 8), exact: true }).locator('..')
  await row.getByRole('button', { name: /^替换为/ }).click({ timeout: 4000 })
  await settled()
  await verify(newer.file_id, saved.file_id)
  await button('镜头选片').click()
  await button('画布成果').click()
  await travel('撤销操作')
  await verify(fixed.file_id, saved.file_id)
  await picks()
  await row.getByRole('button', { name: '同时更新参考' }).click({ timeout: 4000 })
  await drawer.getByRole('button', { name: '更新首帧 · after', exact: true }).click()
  await drawer.getByText(new RegExp(fixed.file_id + '.*' + newer.file_id)).waitFor()
  await button('确认换片并更新参考').click()
  const fresh = await wait(async () => (await send(url(''))).document.cards.find(c => c.frame_origin?.source_file_id === newer.file_id))
  assert.equal(fresh.frame_origin.at_ms, 7000)
  const white = color(await download(fresh.file_id))
  assert.ok(white.every(channel => channel > 230))
  await verify(newer.file_id, fresh.file_id)
  await button('镜头选片').click()
  await button('画布成果').click()
  await travel('撤销操作')
  await verify(fixed.file_id, saved.file_id)
  await travel('重做操作')
  await page.reload()
  await picks()
  await verify(newer.file_id, fresh.file_id)
  console.log('Replace reference passed', id, saved.file_id, fresh.file_id, white.toString('hex'))
  console.log('Dynamic handoff passed', accepted.run_id, published.run_id, first(prior), first(updated), cyan.toString('hex'))
  console.log('Shot handoff passed', id, run_id, tail.toString('hex'), pixel.toString('hex'))
} finally {
  await cleanup()
  await rm(dir, { recursive: true })
}
