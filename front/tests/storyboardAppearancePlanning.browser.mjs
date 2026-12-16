import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'
import { startAssistant } from './appearanceAssistant.browser-helpers.mjs'

const assistant = await startAssistant()
const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-appearance-planning-', port: 5133, apiPort: 9133,
  env: { CANVAS_BROWSER_ASSISTANT_PROVIDER: assistant.url, CANVAS_TEST_CONTEXT: '1', CANVAS_BROWSER_STORYBOARD_VIDEO_FIXTURE: 'unused.mp4',
    CANVAS_BROWSER_STORYBOARD_REEXTRACT: '1', CANVAS_BROWSER_STORYBOARD_RECOVERY: '1' },
}).catch(error => { assistant.close(); throw error })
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
  const parts = [gaze + reflection + together, '乙组。少年回头。少年举手。', '甲组。两人相视。路人。']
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
  const prior = await add('s1', '老年', '站定', side, old.id, old.appearance_id)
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
    [parts[1]]: [{ id: 'turn', excerpt: '乙组。少年回头。', object_ids: [turned.id], estimated_seconds: 5 },
      { id: 'wave', excerpt: '少年举手。', object_ids: [prior.id], estimated_seconds: 5 }],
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
  await button('拍摄准备').click()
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
  await progress.getByRole('button').filter({ hasText: '场景1' }).click()
  const second = page.locator('details').filter({ hasText: '镜头 2 ·' })
  await second.locator('summary').click()
  await button('林渡 · 老年').click()
  await page.getByRole('dialog', { name: '纠正镜头形象' }).getByText('少年', { exact: true }).click()
  await button('保存形象修正').click()
  await second.getByRole('button', { name: '林渡 · 少年' }).waitFor()
  const canvasId = (await read()).canvas_id
  await button('创建画布').click()
  await page.waitForURL('**/canvases/' + canvasId)
  const canvasUrl = studio + '/generation-canvases/' + canvasId + query
  const canvas = () => send(canvasUrl)
  const { document } = await canvas()
  const { shots, objects } = document.storyboard
  const card = (id, doc = document) => doc.cards.find(row => row.id === id)
  const files = doc => doc.storyboard.shots.map(shot => shot.segments.map(segment => {
    const model = card(segment.model_card_id, doc)
    const bindings = model.input_bindings.filter(binding => binding.input_port === 'subject_image')
    assert.deepEqual(bindings.map(binding => binding.id), shot.reference_uses
      .filter(use => use.active && use.model_card_id === model.id).map(use => use.binding_id))
    return bindings.map(binding => {
      const ref = card(binding.source.card_id, doc)
      const object = objects.find(obj => obj.object_id === (ref.name_binding?.object_id ?? ref.object_id))
      assert.ok(segment.object_ids.includes(object.object_id))
      assert.equal(shot.reference_overrides?.[object.object_id] ?? object.reference_card_id, ref.id)
      assert.ok(doc.edges.some(edge => edge.target_card === model.id && edge.source_card === ref.id))
      return ref.image_binding.file_id
    })
  }))
  const expected = [[[side[1]], [front[1]]], [[front[1], side[1]]], [[side[1]]], [[side[1]]], [[front[1], side[1]]]]
  assert.deepEqual(files(document), expected)
  const preview = card_id => send(studio + '/generation-canvases/' + document.id + '/precheck' + query, { card_id })
  for (const [i, shot] of shots.entries()) {
    for (const [j, segment] of shot.segments.entries()) {
      const check = await preview(segment.model_card_id)
      assert.ok(check.can_run, JSON.stringify(check.diagnostics))
      assert.deepEqual(check.input.video_media.subjects.flatMap(group => group.media.map(row => row.file_id)), expected[i][j])
    }
  }
  const { origins } = document.storyboard
  assert.deepEqual(shots.map(shot => shot.segments.map(segment => origins[segment.model_card_id].sources[0].excerpt)),
    [[gaze, reflection], [together], ['乙组。少年回头。'], ['少年举手。'], [parts[2]]])
  const shared = shots[2].reference_overrides[young.id]
  assert.equal(shots[3].reference_overrides[young.id], shared)
  const target = objects.find(item => item.object_id === young.id)
  const name = card(target.description_card_id).name
  await button('对象参考').click()
  const dialog = page.getByRole('dialog', { name: '对象参考', exact: true })
  const choose = dialog.getByRole('region', { name: card(shots[2].card_id).name + '：' + name, exact: true })
  const images = document.cards.filter(item => item.type === 'content.image' && item.file_id)
  const image = images.findIndex(item => item.file_id === front[1]) + 1
  await choose.getByRole('combobox', { name: '指定镜头参考图' }).press('ArrowDown')
  await page.locator('.ant-select-dropdown:not(.ant-select-dropdown-hidden)').getByText('图片内容卡 ' + image, { exact: true }).click()
  await dialog.getByRole('button', { name: '完成' }).click()
  const saved = async predicate => {
    for (let attempt = 0; attempt < 90; attempt++) {
      const state = await canvas()
      if (predicate(state.document)) return state
      await delay(100)
    }
    assert.fail('画布未保存预期的描述或参考图')
  }
  const changed = await saved(doc => files(doc)[2][0][0] === front[1])
  expected[2] = [[front[1]]]
  assert.deepEqual(files(changed.document), expected)
  assert.equal(changed.document.storyboard.shots[3].reference_overrides[young.id], shared)
  assert.equal(card(shared, changed.document).image_binding.file_id, side[1])
  await page.reload()
  await button('对象参考').waitFor()
  const reloaded = await canvas()
  assert.deepEqual(files(reloaded.document), expected)
  const revised = reloaded.document
  const oldObject = objects.find(item => item.object_id === old.id)
  const excluded = revised.storyboard.shots[4].reference_uses.find(item => item.object_id === old.id)
  const model = card(excluded.model_card_id, revised)
  const defaultRef = oldObject.reference_card_id
  model.excluded_subject_card_ids = [defaultRef]
  model.input_bindings = model.input_bindings.filter(binding => binding.id !== excluded.binding_id)
  excluded.active = false
  card(target.description_card_id, revised).name = '小渡'
  await send(canvasUrl, { document: revised, expected_revision: reloaded.revision, request_id: crypto.randomUUID() }, 'PUT')
  await page.reload()
  await button('对象参考').click()
  await dialog.getByRole('region', { name: '小渡默认参考', exact: true }).waitFor()
  const oldRegion = dialog.getByRole('region', { name: card(oldObject.description_card_id).name + '默认参考', exact: true })
  await oldRegion.getByRole('combobox', { name: '选择默认参考图' }).press('ArrowDown')
  await page.locator('.ant-select-dropdown:not(.ant-select-dropdown-hidden)').getByText('图片内容卡 ' + image, { exact: true }).click()
  await dialog.getByRole('button', { name: '完成' }).click()
  await saved(doc => card(defaultRef, doc).image_binding.file_id === front[1])
  await page.reload()
  await button('对象参考').waitFor()
  const final = (await canvas()).document
  assert.deepEqual(card(model.id, final).excluded_subject_card_ids, [defaultRef])
  assert.deepEqual(files(final), [[[front[1]], [front[1]]], [[front[1], front[1]]],
    [[front[1]]], [[side[1]]], [[front[1]]]])
  await button('对象参考').click()
  const restore = dialog.getByRole('region', { name: card(shots[3].card_id).name + '：小渡', exact: true })
  await restore.getByRole('button', { name: '恢复继承' }).click()
  await dialog.getByRole('button', { name: '完成' }).click()
  const restored = await saved(doc => !doc.storyboard.shots[3].reference_overrides?.[young.id])
  assert.equal(card(shared, restored.document).image_binding.file_id, side[1])
  assert.deepEqual(restored.document.storyboard.origins[shared], origins[shared])
  assert.equal(restored.document.storyboard.shots[2].reference_overrides[young.id],
    changed.document.storyboard.shots[2].reference_overrides[young.id])
  assert.deepEqual(files(restored.document)[3], [[front[1]]])
  await page.reload()
  await button('对象参考').waitFor()
  const youngCard = target.description_card_id
  const oldCard = oldObject.description_card_id
  await page.locator(`[data-card-id="${youngCard}"]`).press('Enter')
  await page.getByRole('textbox', { name: '对象描述正文', exact: true }).fill('少年戴青色围巾')
  const manual = (await saved(doc => card(youngCard, doc).text === '少年戴青色围巾')).document
  assert.equal(card(oldCard, manual).text, card(oldCard).text)
  await page.reload()
  await button('打开画布助手').click()
  const panel = page.getByRole('complementary', { name: '画布助手' })
  const ask = async text => {
    await panel.getByRole('textbox', { name: '给画布助手发消息' }).fill(text)
    await button('发送消息').click()
  }
  await ask('只把林渡的少年形象描述改为青色围巾配白衬衣，不要改老年')
  for (let n = 0; n < 80 && !assistant.reads.length; n++) await delay(150)
  assert.ok(assistant.reads.length, await panel.innerText())
  const observed = assistant.reads[0]
  assert.equal(observed.appearances[youngCard].story_id, target.story_id)
  assert.equal(observed.appearances[youngCard].story_id, observed.appearances[oldCard].story_id)
  assert.equal(observed.cards.find(row => row.id === youngCard).text, '少年戴青色围巾')
  assert.equal(observed.appearances[youngCard].appearance_name, '少年')
  assert.equal(observed.appearances[oldCard].appearance_name, '老年')
  assert.ok(observed.target_card_ids.includes(youngCard))
  assert.ok(!observed.target_card_ids.includes(oldCard))
  const approve = () => panel.getByRole('button', { name: '同意', exact: true }).click()
  await approve()
  await saved(doc => card(youngCard, doc).text === '青色围巾配白衬衣')
  await page.reload()
  await button('对象参考').waitFor()
  const single = (await canvas()).document
  assert.equal(card(oldCard, single).text, card(oldCard).text)
  assert.deepEqual(files(single), files(manual))
  assert.equal(card(youngCard, single).text, '青色围巾配白衬衣')
  assert.deepEqual(single.storyboard.shots, manual.storyboard.shots)
  if (!await panel.isVisible()) await button('打开画布助手').click()
  await ask('把林渡所有形象都改为戴红围巾')
  await approve()
  await saved(doc => [youngCard, oldCard].every(id => card(id, doc).text === '戴红围巾'))
  await page.reload()
  await button('对象参考').waitFor()
  const both = (await canvas()).document
  assert.deepEqual(files(both), files(manual))
  assert.deepEqual(both.storyboard, manual.storyboard)
  assert.deepEqual([youngCard, oldCard].map(id => card(id, both).text), ['戴红围巾', '戴红围巾'])
  if (!await panel.isVisible()) await button('打开画布助手').click()
  await ask('参考林渡的老年形象，修改少年形象的描述')
  for (let n = 0; n < 80 && assistant.reads.length < 3; n++) await delay(150)
  assert.ok(!assistant.reads.at(-1).target_card_ids.includes(oldCard))
  assert.ok(assistant.reads.at(-1).target_card_ids.includes(youngCard))
  await approve()
  const referenced = await saved(doc => card(youngCard, doc).text === '青色围巾配白衬衣')
  assert.equal(card(oldCard, referenced.document).text, '戴红围巾')
  await ask('把林渡的描述改成黑围巾')
  await panel.getByText('请指定要修改的形象', { exact: true }).waitFor()
  await panel.getByRole('button', { name: '停止助手' }).waitFor({ state: 'hidden' })
  assert.equal(assistant.reads.length, 4)
  assert.ok(!assistant.reads.at(-1).target_card_ids.some(id => [oldCard, youngCard].includes(id)))
  await button('关闭画布助手').click()
  await page.reload()
  await button('对象参考').waitFor()
  const reopened = (await canvas()).document
  assert.deepEqual(reopened.storyboard, manual.storyboard)
  assert.deepEqual(files(reopened), files(manual))
  assert.deepEqual([youngCard, oldCard].map(id => card(id, reopened).text), ['青色围巾配白衬衣', '戴红围巾'])
  // 未关联对象的片段只给出形象名，不能把同一形象在两场的不同图片都发出去。
  const { document: edit, revision } = await canvas()
  const shot = edit.storyboard.shots[2]
  const segment = shot.segments[0]
  segment.object_ids = []
  const video = card(segment.model_card_id, edit)
  video.prompt.segments = [{ id: crypto.randomUUID(), kind: 'text', text: '林渡-少年回头' }]
  video.input_bindings = []
  video.excluded_subject_card_ids = []
  shot.reference_uses.forEach(use => { use.active = false })
  for (const ref of [target.reference_card_id, shared]) {
    if (edit.edges.some(edge => edge.source_card === ref && edge.target_card === video.id)) continue
    const id = crypto.randomUUID()
    edit.edges.push({ id, source_card: ref, source_port: 'image', target_card: video.id, target_port: 'subject_image' })
    edit.input_order[video.id].subject_image.push(id)
  }
  await send(canvasUrl, { document: edit, expected_revision: revision, request_id: crypto.randomUUID() }, 'PUT')
  const blocked = await preview(video.id)
  assert.ok(blocked.diagnostics.some(row => row.code === 'SUBJECT_IMAGE_AMBIGUOUS'), JSON.stringify(blocked.diagnostics))
  assert.ok(!blocked.can_run && !blocked.preview_token)
  assert.deepEqual((await send(controls)).media_calls, [])
} finally { await cleanup().finally(assistant.close) }
