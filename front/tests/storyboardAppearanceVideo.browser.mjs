import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { verifyAppearanceVideo } from './storyboardAppearanceVideo.mjs'
import { createHash } from 'node:crypto'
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
  await send(chapters, { id: 'planning', project_id: 'canvas-project', title: '分镜规划', index: 0, raw_text: raw,
    source_identities: [{ id: 'stranger', name: '陈灯', start: 0, end: 2, excerpt: '甲组', source: 'manual',
      mentioned_only: false, references: [{ start: 3, end: 5, excerpt: '老年', targets: ['stranger'], concealed: true }] }] })
  await send(path + query, { revision: 0, stage: 'configure', name: '按确认依据生成',
    source_version: createHash('sha256').update(raw).digest('hex'),
    scenes: [{ id: 's0', title: '场景0', span: { start: 0, end: raw.length } }] }, 'PUT')
  await send(path + '/context' + query, { revision: (await read()).revision, scene_id: 's0', scope: 'shared_notes',
    shooting_notes: [{ id: 'tone', text: '冷色调', scope: { start: gaze.length, end: gaze.length + reflection.length } }] }, 'PUT')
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
  const prior = await read()
  const masked = await send(path + '/context' + query, { revision: prior.revision, scope: 'object',
    scene_id: 's0', object_action: 'add', object_id: 'member', object_kind: 'character', object_name: '蒙面人',
    object_description: '背影', expected_impact: prior.object_impact,
    production_mapping: { relation: 'projection', identity_ids: ['stranger'] },
    choices: { member: front[0] }, expected_images: { member: front[1] },
  }, 'PUT')
  const stranger = masked.contexts.s0.objects.at(-1)
  await send(controls, { group_shots: { [raw]: [
    { id: 'old', excerpt: gaze, object_ids: [old.id, stranger.id], estimated_seconds: 5 },
    { id: 'young', excerpt: reflection, object_ids: [young.id], estimated_seconds: 5 },
    { id: 'hand', excerpt: '林渡举手。', object_ids: [], estimated_seconds: 5 },
  ] } })
  await page.goto(origin + '/projects/canvas-project?tab=dashboard')
  await button('画布').click()
  await page.getByRole('region', { name: '创建中' }).getByText('按确认依据生成').click()
  await button('生成本场分镜').click()
  await button('创建画布').waitFor()
  const { note_prompts, group_designs } = await send(controls)
  assert.ok(group_designs[0].shooting_notes.some(note => note.text === '冷色调'))
  assert.deepEqual(group_designs[0].prepared_reference_ids, [old.id, young.id])
  assert.equal(note_prompts.length, 3)
  for (const item of note_prompts) {
    assert.equal(JSON.stringify(item.shooting_notes ?? []).includes('冷色调'), item.prompt_unit.excerpt === reflection)
  }
  const canvasId = (await read()).canvas_id
  await button('创建画布').click()
  await page.waitForURL('**/canvases/' + canvasId)
  const canvas = studio + '/generation-canvases/' + canvasId
  const { document } = await send(canvas + query)
  const first = document.storyboard.shots[0].segments[0]
  assert.ok(first.object_ids.includes(stranger.id))
  const preview = await send(canvas + '/precheck' + query, { card_id: first.model_card_id })
  assert.ok(preview.can_run, JSON.stringify(preview.diagnostics))
  assert.deepEqual(preview.input.video_media.subjects.flatMap(group => group.media.map(row => row.file_id)), [side[1]])
  assert.deepEqual((await send(controls)).media_calls, [])
  await verifyAppearanceVideo({ page, send, controls, studio, canvasId, query, output, front, side })
} finally { await cleanup() }
