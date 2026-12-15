import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { browserOutput, chapterDeliveryRuntime } from './browser-runtime.mjs'

const fixture = await browserOutput('jellyfish-appearance-video-') + '/sample.mp4'
const { output, api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-appearance-video-', port: 5140, apiPort: 9140,
  env: { CANVAS_TEST_CONTEXT: '1', CANVAS_BROWSER_STORYBOARD_VIDEO_FIXTURE: fixture,
    CANVAS_BROWSER_STORYBOARD_REEXTRACT: '1', CANVAS_BROWSER_STORYBOARD_RECOVERY: '1' },
})
try {
  const render = (path, color) => execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', 'color=c=' + color + ':s=160x90:d=0.5', '-frames:v', '1', path])
  render(fixture, 'red')
  render(output + '/media/costume.png', 'blue')
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const send = async (url, data, method = data ? 'POST' : 'GET') => {
    const response = await page.request.fetch(url, { method, data })
    assert.ok(response.ok(), await response.text())
    const body = await response.json()
    return url === controls ? body : body.data
  }
  const button = name => page.getByRole('button', { name, exact: true })
  const chapters = studio + '/chapters'
  const path = chapters + '/planning/storyboard-drafts/' + crypto.randomUUID()
  const query = '?project_id=canvas-project'
  const read = () => send(path + query)
  const gaze = '甲组。老年的林渡站在镜前。'
  const reflection = '镜中却映出少年时期的自己。'
  const raw = gaze + reflection + '林渡举手。'
  const llm = api + '/api/v1/llm/model-settings'
  await send(llm, { default_text_model_id: (await send(llm)).default_text_model_id,
    default_video_model_id: 'story-video-model' }, 'PUT')
  await send(chapters, { id: 'planning', project_id: 'canvas-project', title: '分镜规划', index: 0, raw_text: raw })
  await send(path + query, { revision: 0, stage: 'configure', name: '按确认依据生成',
    source_version: createHash('sha256').update(raw).digest('hex'),
    scenes: [{ id: 's0', title: '场景0', span: { start: 0, end: raw.length } }] }, 'PUT')
  await send(controls, { storyboard_release: 100 })
  const front = ['object-browser-character', 'object-browser-image']
  const side = ['costume-character', 'costume-image']
  const add = async (label, local, image, story) => {
    const prior = await read()
    const saved = await send(path + '/context' + query, { revision: prior.revision, scope: 'object',
      scene_id: 's0', object_action: 'add', object_id: 'member', object_kind: 'character', object_name: '林渡',
      object_description: local, expected_impact: prior.object_impact,
      object_span: { start: 3, end: gaze.length + reflection.length },
      appearance_name: label, appearance_description: label + '造型',
      story_ids: story ? { member: story } : {}, choices: { member: image[0] },
      expected_images: { member: image[1] },
    }, 'PUT')
    return saved.contexts.s0.objects.at(-1)
  }
  const old = await add('老年', '拄着拐杖', side)
  const young = await add('少年', '整理衣领', front, old.id)
  await send(controls, { group_shots: { [raw]: [
    { id: 'old', excerpt: gaze, object_ids: [old.id], estimated_seconds: 5 },
    { id: 'young', excerpt: reflection, object_ids: [young.id], estimated_seconds: 5 },
    { id: 'hand', excerpt: '林渡举手。', object_ids: [], estimated_seconds: 5 },
  ] } })
  await page.goto(origin + '/projects/canvas-project?tab=dashboard')
  await button('画布').click()
  await page.getByRole('region', { name: '创建中' }).getByText('按确认依据生成').click()
  await button('生成本场分镜').click()
  await button('创建画布').waitFor()
  const canvasId = (await read()).canvas_id
  await button('创建画布').click()
  await page.waitForURL('**/canvases/' + canvasId)
  const canvasUrl = studio + '/generation-canvases/' + canvasId + query
  const canvas = () => send(canvasUrl)
  const { document, revision } = await canvas()
  const { shots, objects } = document.storyboard
  const card = (id, doc = document) => doc.cards.find(row => row.id === id)

  assert.deepEqual((await send(controls)).media_calls, [])
  // 三张卡都可使用两种形象，分别验证显式改选、镜头关联和仅由提示词命中。
  const models = shots.map(shot => card(shot.segments[0].model_card_id))
  models.forEach((model, index) => {
    model.prompt.segments = [{ id: crypto.randomUUID(), kind: 'text', text: ['林渡站立', '林渡回头', '林渡-老年举手'][index] }]
    model.input_bindings = []
    shots[index].reference_uses?.forEach(use => { use.active = false })
    const order = document.input_order[model.id] ??= {}
    for (const obj of objects) {
      if (document.edges.some(edge => edge.source_card === obj.reference_card_id && edge.target_card === model.id)) continue
      const id = crypto.randomUUID()
      document.edges.push({ id, source_card: obj.reference_card_id, source_port: 'image', target_card: model.id, target_port: 'subject_image' })
      ;(order.subject_image ??= []).push(id)
    }
  })
  models[0].input_bindings.push({ id: crypto.randomUUID(), input_port: 'subject_image', subject_name: '林渡-少年',
    source: { canvas_id: canvasId, card_id: objects.find(o => o.object_id === young.id).reference_card_id, port_id: 'image', position: 0 } })
  await send(canvasUrl, { document, expected_revision: revision, request_id: crypto.randomUUID() }, 'PUT')
  await page.reload()
  await button('对象参考').waitFor()
  const runUrl = path => studio + '/generation-canvases/' + canvasId + path + query
  const image = name => 'data:image/png;base64,' + readFileSync(output + '/media/' + name + '.png', 'base64')
  const images = { [front[1]]: image('asset'), [side[1]]: image('costume') }
  assert.notEqual(images[front[1]], images[side[1]])
  const history = new Map()
  for (const [index, model] of models.entries()) {
    const checked = await send(runUrl('/precheck'), { card_id: model.id })
    assert.ok(checked.can_run, JSON.stringify(checked.diagnostics))
    const { subjects } = checked.input.video_media
    assert.deepEqual(subjects.flatMap(group => group.media.map(item => item.file_id)), [index === 2 ? side[1] : front[1]])
    const result = await send(runUrl('/runs'), { preview_token: checked.preview_token, request_id: crypto.randomUUID() })
    for (let i = 0; i < 100; i++) {
      const run = (await send(runUrl('/runtime'))).runs.find(row => row.id === result.run_id)
      if (run.lifecycle === 'finished') {
        assert.equal(run.nodes[0].status, 'succeeded', JSON.stringify(run.nodes[0]).slice(-850))
        assert.equal(run.nodes[0].card_id, model.id)
        history.set(result.run_id, run.nodes[0].basis)
        break
      }
      await delay(150)
    }
    assert.ok(history.has(result.run_id), 'video did not finish')
    const { media_calls } = await send(controls)
    assert.equal(media_calls.length, index + 1)
    const { body } = media_calls[index]
    assert.equal(body.prompt.split('\n')[0], model.prompt.segments[0].text)
    assert.deepEqual(body.subjects, subjects.map(({ name, media }) => ({
      name, images: media.map(item => images[item.file_id]),
    })))
  }
  const saved = await canvas()
  const changed = card(models[1].id, saved.document)
  changed.excluded_subject_card_ids = [models[0].input_bindings[0].source.card_id]
  await send(canvasUrl, { document: saved.document, expected_revision: saved.revision, request_id: crypto.randomUUID() }, 'PUT')
  await page.reload()
  await button('对象参考').waitFor()
  const excluded = await send(runUrl('/precheck'), { card_id: changed.id })
  assert.deepEqual(excluded.input.video_media.subjects, [])
  const { runs } = await send(runUrl('/runtime'))
  for (const [id, basis] of history) assert.deepEqual(runs.find(run => run.id === id).nodes[0].basis, basis)
} finally { await cleanup() }
