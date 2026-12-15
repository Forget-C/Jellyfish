import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-appearance-planning-', port: 5133, apiPort: 9133,
  env: { CANVAS_TEST_CONTEXT: '1', CANVAS_BROWSER_STORYBOARD_VIDEO_FIXTURE: 'unused.mp4',
    CANVAS_BROWSER_STORYBOARD_REEXTRACT: '1', CANVAS_BROWSER_STORYBOARD_RECOVERY: '1' },
})
try {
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
  const together = '两人同时抬手。'
  const parts = [gaze + reflection + together, '乙组。少年回头。', '甲组。两人相视。路人。']
  const raw = parts.join('')
  const llm = api + '/api/v1/llm/model-settings'
  await send(llm, { default_text_model_id: (await send(llm)).default_text_model_id,
    default_video_model_id: 'story-video-model' }, 'PUT')
  await send(chapters, { id: 'planning', project_id: 'canvas-project', title: '分镜规划', index: 0, raw_text: raw })
  let end = 0
  const draft = await send(path + query, { revision: 0, stage: 'configure', name: '按确认依据生成',
    source_version: createHash('sha256').update(raw).digest('hex'),
    scenes: parts.map((part, i) => ({ id: 's' + i, title: '场景' + i,
      span: { start: end, end: end += part.length } })) }, 'PUT')
  await send(controls, { storyboard_release: 100, group_members: ['路人'] })
  await send(path + '/object-batch' + query, { revision: draft.revision, request_id: crypto.randomUUID(), targets: { s2: null } })
  for (let i = 0; i < 80 && (await read()).object_review_states.s2 !== 'pending'; i++) await delay(150)
  assert.equal((await read()).object_review_states.s2, 'pending')
  const front = ['object-browser-character', 'object-browser-image']
  const side = ['costume-character', 'costume-image']
  const add = async (scene_id, label, local, image, story, appearance) => {
    const prior = await read()
    const saved = await send(path + '/context' + query, { revision: prior.revision, scope: 'object',
      scene_id, object_action: 'add', object_id: 'member', object_kind: 'character', object_name: label ? '林渡' : '店主',
      object_description: local, expected_impact: prior.object_impact,
      object_span: scene_id === 's0' && label ? { start: 3, end: gaze.length + reflection.length } : undefined,
      ...(appearance ? { appearance_id: appearance } : label ? { appearance_name: label, appearance_description: label + '造型' } : {}),
      story_ids: story ? { member: story } : {}, choices: { member: image?.[0] ?? null },
      expected_images: image ? { member: image[1] } : {},
    }, 'PUT')
    return saved.contexts[scene_id].objects.at(-1)
  }
  const old = await add('s0', '老年', '拄着拐杖', side)
  const young = await add('s0', '少年', '整理衣领', front, old.id)
  const offscreen = await add('s0', '', '在门外')
  const turned = await add('s1', '少年', '回头', side, old.id, young.appearance_id)
  const a = await add('s2', '少年', '低头', front, old.id, young.appearance_id)
  const b = await add('s2', '老年', '抬头', side, old.id, old.appearance_id)
  const boundary = { position: '镜前', facing: '镜子', held_objects: '拐杖', motion: '站定', sound: '脚步停下' }
  const occurrences = [{ id: 'gaze', excerpt: gaze, object_ids: [old.id] },
    { id: 'reflection', excerpt: reflection, object_ids: [young.id] }]
  await send(controls, { group_shots: {
    [parts[0]]: [
      { id: 'mirror', excerpt: gaze + reflection, object_ids: [old.id, young.id], estimated_seconds: 10, occurrences },
      { id: 'hands', excerpt: together, object_ids: [young.id, old.id], estimated_seconds: 5 },
    ],
    [parts[1]]: [{ id: 'turn', excerpt: parts[1], object_ids: [turned.id], estimated_seconds: 5 }],
    [parts[2]]: [{ id: 'both', excerpt: parts[2], object_ids: [a.id, b.id], estimated_seconds: 5 }],
  }, group_production: [{ id: 'mirror', segments: occurrences.map(({ id, excerpt }, index) => ({
    id, excerpt, seconds: 5, ratio: '16:9', mode: 'subject_reference',
    ...(index ? { start_state: boundary, cut_reason: '镜中映出少年' } : { end_state: boundary }),
  })) }] })
  await page.goto(origin + '/projects/canvas-project?tab=dashboard')
  await button('画布').click()
  await page.getByRole('region', { name: '创建中' }).getByText('按确认依据生成').click()
  await button('查看场次 · 场景0').click()
  await button('生成本场分镜').click()
  const progress = page.getByRole('navigation', { name: '场次进度' })
  await progress.getByRole('button').filter({ hasText: '场景0' }).getByText('已完成').waitFor()
  const first = (await send(controls)).group_designs[0]
  assert.deepEqual(first.objects.slice(0, 2).map(obj => [obj.id, obj.story_id, obj.appearance_id,
    obj.appearance_name, obj.appearance_description, obj.description]), [
    [old.id, old.id, old.appearance_id, '老年', '老年造型', '拄着拐杖'],
    [young.id, old.id, young.appearance_id, '少年', '少年造型', '整理衣领'],
  ])
  assert.equal(first.objects[0].excerpt, first.objects[1].excerpt)
  assert.ok(first.objects.some(obj => obj.id === offscreen.id))
  await button('分镜配置').click()
  await button('生成剩余分镜（2 场）').click()
  await button('创建画布').waitFor()
  await page.reload()
  await button('创建画布').waitFor()
  const { group_designs, media_calls } = await send(controls)
  assert.deepEqual(media_calls, [])
  assert.equal(group_designs.length, 3)
  const batch = group_designs.find(row => row.script_text === parts[2])
  assert.deepEqual(batch.objects.map(row => [row.appearance_description, row.description]), [
    ['少年造型', '低头'], ['老年造型', '抬头'],
  ])
  const { runs } = await read()
  const check = (scene, shot, objects, segments) => {
    const run = runs.find(row => row.scene_id === scene)
    const item = run.shot_participation.find(row => row.shot_id === shot)
    assert.deepEqual(objects.map(obj => run.context.objects.find(row => row.id === obj.id).appearance_id),
      objects.map(obj => obj.appearance_id))
    assert.deepEqual(item.segments.map(row => row.occurrence_id), shot === 'mirror' ? ['gaze', 'reflection'] : [shot])
    assert.deepEqual(item.object_ids, objects.map(row => row.id))
    assert.deepEqual(item.segments.map(row => row.object_ids), segments.map(group => group.map(row => row.id)))
    const member = id => run.context.objects.find(row => row.id === id)
    assert.deepEqual(item.segments.map(row => row.reference_object_ids.map(id => member(id).image_file_id)),
      segments.map(group => group.map(row => row.image_file_id)))
  }
  check('s0', 'mirror', [old, young], [[old], [young]])
  check('s0', 'hands', [young, old], [[young, old]])
  check('s1', 'turn', [turned], [[turned]])
  check('s2', 'both', [a, b], [[a, b]])
} finally { await cleanup() }
