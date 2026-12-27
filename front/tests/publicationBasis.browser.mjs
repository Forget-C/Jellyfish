import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { readFile } from 'node:fs/promises'
import { setTimeout as delay } from 'node:timers/promises'
import { browserOutput, chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
const fixture = join(await browserOutput('s10a48-clip-'), 'clip.mp4')
execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=blue:s=1280x720:d=5',
  '-c:v', 'libx264', '-y', fixture])
const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 's10a-publication-', port: 29348, apiPort: 28348,
  env: { CANVAS_BROWSER_SCENE_STORYBOARD: '1', CHAPTER_IDENTITY_TEST: '1', CANVAS_BROWSER_STORYBOARD_VIDEO_FIXTURE: fixture },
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
  const endpoint = suffix => studio + '/generation-canvases/' + id + suffix + query
  const video = { id: 'clip', type: 'model.video', model_id: 'story-video-model',
    config: { seconds: 5, resolution: '720p', ratio: '16:9' },
    prompt: { segments: [{ id: 'body', kind: 'text', text: '月下转身' }] } }
  const image = { id: 'image', type: 'model.image', model_id: 'story-image-model',
    config: { count: 3, target_ratio: '1:1', resolution_profile: 'standard' },
    prompt: { segments: [{ id: 'body', kind: 'text', text: '日出' }] } }
  document.cards.push(video, image)
  const save = revision => send(endpoint(''), { request_id: crypto.randomUUID(), expected_revision: revision, document }, 'PUT')
  await save(0)
  const finish = async (runId, terminal = 'succeeded') => {
    for (let i = 0; i < 120; i++) {
      const state = await send(endpoint('/runtime'))
      const node = state.runs.find(run => run.id === runId).nodes[0]
      if (node.status === terminal) return { node, state }
      assert.ok(['queued', 'running', 'waiting'].includes(node.status), node.error_message || node.status)
      await delay(150)
    }
    assert.fail('Worker 未按时交付成果')
  }
  let first
  for (const round of [1, 2, 3]) {
    await send(controls, { media_hold: true })
    const preview = await send(endpoint('/precheck'), { card_id: 'clip' })
    assert.ok(preview.preview_token, JSON.stringify(preview.diagnostics))
    const { run_id } = await send(endpoint('/runs'), { request_id: crypto.randomUUID(), preview_token: preview.preview_token })
    let calls
    for (let i = 0; i < 100; i++) {
      calls = (await send(controls)).media_calls
      if (calls.length === round) break
      await delay(100)
    }
    assert.equal(calls.length, round)
    assert.equal(calls.at(-1).body.prompt, preview.input.text)
    if (round === 2) {
      video.prompt.segments[0].text = '月下停步'
      await save(1)
    }
    if (round === 3) {
      video.prompt.segments[0].text = '再次转身'
      await save(2)
      video.prompt.segments[0].text = '月下停步'
      document.display_titles = { 'card:clip': '月下' }
      await save(3)
    }
    await send(controls, { media_hold: false })
    const { node, state } = await finish(run_id)
    assert.equal(node.basis.input.text, round === 3 ? '月下停步' : '月下转身')
    assert.equal(node.current_output_updated, round !== 2)
    if (round === 1) first = node.result_set_id
    assert.equal(state.current_outputs.clip[0].result_set_id, round === 2 ? first : node.result_set_id)
    const download = await page.request.get(studio + '/files/' + node.outputs[0].file_id + '/download')
    assert.deepEqual(await download.body(), await readFile(fixture))
    await page.goto(origin + '/projects/canvas-project/chapters/retained/canvases/' + id)
    const card = page.locator('article[data-card-id="clip"]')
    await card.getByText('已完成', { exact: true }).waitFor()
    assert.equal(await card.getByText('本次结果仅入历史', { exact: true }).count(), round === 2 ? 1 : 0)
  }
  let priorImages
  for (const round of [1, 2, 3]) {
    await send(controls, { pause_worker: true })
    const preview = await send(endpoint('/precheck'), { card_id: 'image' })
    assert.ok(preview.preview_token, JSON.stringify(preview.diagnostics))
    const { run_id } = await send(endpoint('/runs'), { request_id: crypto.randomUUID(), preview_token: preview.preview_token })
    if (round === 2) {
      image.prompt.segments[0].text = '日落'
      await save(4)
    }
    if (round === 3) {
      image.prompt.segments[0].text = '日出'
      await save(5)
      image.prompt.segments[0].text = '日落'
      document.display_titles['card:image'] = '黄昏'
      await save(6)
    }
    await send(controls, { pause_worker: false })
    const { node, state } = await finish(run_id)
    const { media_calls } = await send(controls)
    assert.equal(media_calls.length, 3 + round)
    assert.equal(media_calls.at(-1).body.prompt, preview.input.text)
    assert.equal(node.basis.input.text, round === 3 ? '日落' : '日出')
    assert.equal(node.current_output_updated, round !== 2)
    assert.deepEqual(node.outputs.map(o => o.source.position), [0, 1, 2])
    const ids = node.outputs.map(o => o.file_id)
    if (round === 1) priorImages = ids
    assert.deepEqual(state.current_outputs.image.map(o => o.file_id), round === 2 ? priorImages : ids)
    const files = await Promise.all(ids.map(async file => {
      const response = await page.request.get(studio + '/files/' + file + '/download')
      assert.ok(response.ok())
      return (await response.body()).toString('base64')
    }))
    assert.equal(new Set(files).size, 3)
    await page.reload()
    const card = page.locator('article[data-card-id="image"]')
    await card.getByText('已完成', { exact: true }).waitFor()
    assert.equal(await card.getByText('本次结果仅入历史', { exact: true }).count(), round === 2 ? 1 : 0)
  }
  const last = (await send(endpoint('/runtime'))).current_outputs.image
  await send(controls, { truncate_second_image: true })
  const preview = await send(endpoint('/precheck'), { card_id: 'image' })
  const { run_id } = await send(endpoint('/runs'), { request_id: crypto.randomUUID(), preview_token: preview.preview_token })
  const { node, state } = await finish(run_id, 'failed')
  assert.deepEqual(state.current_outputs.image, last)
  assert.deepEqual(node.outputs.map(o => o.source.position), [0])
  assert.equal(node.result_set_id, null)
  const output = pos => endpoint('/runs/' + run_id + '/nodes/' + node.id + '/outputs/' + pos + '/content')
  for (const pos of [1, 2]) assert.equal((await page.request.get(output(pos))).status(), 422)
  const copy = await send(output(0))
  assert.deepEqual(copy.origin, { canvas_id: id, run_id, node_id: node.id, position: 0, incomplete: true })
  assert.equal(node.current_output_updated, false)
  const savedImage = await page.request.get(studio + '/files/' + copy.file_id + '/download')
  assert.ok(savedImage.ok())
  const dimensions = await page.evaluate(async data => {
    const image = new Image()
    image.src = 'data:image/png;base64,' + data
    await image.decode()
    return [image.naturalWidth, image.naturalHeight]
  }, (await savedImage.body()).toString('base64'))
  assert.deepEqual(dimensions, [640, 360])
  assert.equal(copy.file_id, node.outputs[0].file_id)
  document.cards.push(copy)
  await save(7)
  await page.reload()
  await page.locator('article[data-card-id="image"]').getByText('未完整完成，沿用上次完整输出').waitFor()
  const reopened = await send(endpoint('/runtime'))
  assert.deepEqual(reopened.current_outputs.image, last)
  const retained = reopened.runs.find(run => run.id === run_id).nodes[0]
  assert.equal(retained.status, 'failed')
  assert.deepEqual(retained.outputs, node.outputs)
  const content = (await send(endpoint(''))).document.cards.find(card => card.id === copy.id)
  assert.deepEqual(content.origin, copy.origin)
  assert.equal(content.file_id, copy.file_id)
  const { media_calls } = await send(controls)
  assert.equal(media_calls.length, 7)
  assert.equal(media_calls.at(-1).body.prompt, preview.input.text)
  console.log('Video and image publication verified', id)
} finally { await cleanup() }
