import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { verifyAppearanceVideo, videoReceipts } from './storyboardAppearanceVideo.mjs'
import { createHash } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { browserOutput, chapterDeliveryRuntime } from './browser-runtime.mjs'

const fixture = await browserOutput('jellyfish-object-journey-') + '/sample.mp4'
const { output, api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-object-journey-', port: 5144, apiPort: 9144,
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
  let windowId
  page.on('request', req => { windowId = req.headers()['x-storyboard-window'] || windowId })
  const send = async (url, data, method = data ? 'POST' : 'GET') => {
    const response = await page.request.fetch(url, { method, data, headers: windowId ? { 'X-Storyboard-Window': windowId } : {} })
    assert.ok(response.ok(), await response.text())
    const body = await response.json()
    return url === controls ? body : body.data
  }
  const button = name => page.getByRole('button', { name, exact: true })
  const chapters = studio + '/chapters'
  const query = '?project_id=canvas-project'
  const gaze = '甲组。老年的林渡站在镜前。'
  const reflection = '镜中映出少年时期的自己。'
  const parts = [gaze + reflection + '林渡举手。镜里的手落下。医院保安。',
    '乙组。林医生就是林渡，左眉有疤，正在值班。小区保安。', '甲组。林渡左眉有疤，天台远望。路人。']
  const raw = parts.join('')
  const llm = api + '/api/v1/llm/model-settings'
  await send(llm, { default_text_model_id: (await send(llm)).default_text_model_id,
    default_video_model_id: 'story-video-model' }, 'PUT')
  await send(chapters, { id: 'planning', project_id: 'canvas-project', title: '分镜规划', index: 0, raw_text: raw })
  await page.goto(origin + '/projects/canvas-project?tab=dashboard')
  await button('画布').click()
  await button('新建画布').click()
  await page.getByRole('menuitem', { name: '生成分镜' }).click()
  await page.getByLabel('画布名称').fill('同一草稿交付')
  await page.getByLabel('画布名称').press('Enter')
  await page.getByText('已保存', { exact: true }).waitFor()
  const id = new URL(page.url()).searchParams.get('draft')
  assert.ok(id)
  const path = chapters + '/planning/storyboard-drafts/' + id
  const read = () => send(path + query)
  const cross = path + '/cross-scene-objects' + query
  const until = async predicate => {
    for (let i = 0; i < 90; i++) {
      if (await predicate()) return
      await delay(150)
    }
    assert.fail((await page.locator('body').innerText()).slice(-650))
  }
  let end = 0
  await send(path + query, { revision: (await read()).revision, stage: 'configure', name: '同一草稿交付',
    source_version: createHash('sha256').update(raw).digest('hex'),
    scenes: parts.map((part, i) => ({ id: 's' + i, title: '场景' + i,
      span: { start: end, end: end += part.length } })) }, 'PUT')
  const character = (name, excerpt, description) => ({ kind: 'character', name, excerpt, description })
  const person = (name, excerpt, appearance_name) => ({
    ...character(name, excerpt, appearance_name === '少年' ? '左眉有疤' : '拄着拐杖'),
    appearance_name, appearance_kind: 'age', local_group: '镜中人',
  })
  const sources = {
    [parts[0]]: ['老年', '少年'].map(label => person('林渡', gaze.slice(3) + reflection, label))
      .concat(character('保安', '医院保安。', '医院值班')),
    [parts[1]]: [person('林医生', parts[1].slice(3, -5), '少年'), character('保安', '小区保安。', '小区守门')],
    [parts[2]]: [person('林渡', parts[2].slice(3, -3), '少年'), character('路人', '路人。', '背向镜头')],
  }
  await send(controls, { organization_sources: sources, hold_organization: true, storyboard_release: 100 })
  const configure = new URL(page.url())
  configure.searchParams.set('step', 'configure')
  await page.goto(configure.href)
  await button('批量提取对象').click()
  await button('提取所选（3 场）').click()
  await until(async () => (await send(controls)).organization_calls?.length === 1)
  await button('查看保安详情').click()
  await page.getByRole('textbox', { name: '本场描述' }).fill('守在医院门口')
  await until(async () => (await send(cross)).items.some(row => row.candidate.description === '守在医院门口'))
  await button('返回对象列表').click()
  await page.getByRole('article', { name: '保安 · 待确认' }).getByRole('button', { name: '确认', exact: true }).click()
  await until(async () => (await read()).contexts.s0?.objects.length === 1)
  await page.getByText('核对对象身份', { exact: true }).waitFor()
  await send(controls, { hold_organization: false })
  await page.getByText('核对对象身份', { exact: true }).waitFor({ state: 'hidden' })
  await page.reload()
  await button('全场对象管理').click()
  const { items } = await send(cross)
  const people = items.filter(row => row.candidate.name.startsWith('林'))
  assert.equal(people.length, 4)
  assert.equal(new Set(people.map(row => row.story_id)).size, 1)
  assert.equal(new Set(people.map(row => row.appearance_id)).size, 2)
  assert.deepEqual(people.map(item => item.appearance_id === people[1].appearance_id), [false, true, true, true])
  const [hospital, district] = items.filter(row => row.candidate.name === '保安')
  assert.notEqual(hospital.story_id, district.story_id ?? district.candidate.id)
  assert.equal(hospital.candidate.description, '守在医院门口')
  const group = page.getByRole('navigation', { name: '对象分组' }).locator('.storyboard-object-group').filter({ hasText: '林渡' })
  await group.getByRole('button', { name: '确认本组' }).press('Enter')
  await button('已确认 5/7').waitFor()
  const initial = await read()
  const front = ['object-browser-character', 'object-browser-image']
  const side = ['costume-character', 'costume-image']
  const [old, young, doctor, alias] = people.map(({ scene_id, candidate }) =>
    initial.contexts[scene_id].objects.find(obj => obj.id === candidate.id))
  assert.deepEqual(young.span, old.span)
  const selected = [old, young, doctor, alias]
  const linked = (await send(cross)).items.filter(row => selected.some(obj => obj.id === row.candidate.id))
  await send(cross, { revision: initial.revision, expected_impact: initial.object_impact,
    decisions: Object.fromEntries(linked.map(({ candidate, task_id, story_id }) => {
      const [asset_id, image_file_id] = candidate.id === doctor.id ? front : side
      return [candidate.id, { task_id, story_id, asset_id, image_file_id, reference_changed: true }]
    })) })
  const prior = await read()
  assert.deepEqual(prior.contexts.s0.objects.slice(-2).map(row => row.image_file_id), [side[1], side[1]])
  sources[parts[0]][1].description = '镜里白衣'
  sources[parts[0]][0].description = '镜外拄杖'
  await send(controls, { organization_sources: sources })
  await send(path + '/object-batch' + query, { revision: prior.revision, request_id: crypto.randomUUID(),
    targets: { s0: prior.object_task_ids.s0 } })
  await until(async () => (await read()).object_task_statuses.s0 === 'succeeded')
  const review = await send(cross)
  const update = review.items.find(row => row.candidate.id === young.id && !row.adopted)
  assert.equal(update.candidate.description, '镜里白衣')
  assert.equal(review.items.find(row => row.candidate.id === old.id && !row.adopted).candidate.description, '镜外拄杖')
  await send(cross, { revision: review.revision, expected_impact: (await read()).object_impact,
    decisions: { [young.id]: { task_id: update.task_id, story_id: update.story_id, review_update: true,
      asset_id: side[0], image_file_id: side[1], appearance_id: young.appearance_id,
      name: young.name, description: update.candidate.description } } })
  const revised = await read()
  assert.deepEqual(revised.contexts.s0.objects, prior.contexts.s0.objects.map(obj =>
    obj.id === young.id ? { ...obj, description: '镜里白衣' } : obj))
  assert.deepEqual(revised.contexts.s1, prior.contexts.s1)
  assert.deepEqual(revised.contexts.s2, prior.contexts.s2)
  const bystander = items.find(row => row.candidate.name === '路人')
  await send(path + '/candidate-edits' + query, { revision: revised.revision, changes: { s2: {
    task_id: bystander.task_id, items: { [bystander.candidate.id]: { description: '未确认的变更' } },
  } } }, 'PUT')
  const boundary = { position: '镜前', facing: '镜子', held_objects: '拐杖', motion: '站定', sound: '脚步停下' }
  const occurrences = [{ id: 'gaze', excerpt: gaze, object_ids: [old.id] },
    { id: 'reflection', excerpt: reflection, object_ids: [young.id] }]
  await send(controls, { group_shots: {
    [parts[0]]: [
      { id: 'mirror', excerpt: gaze + reflection, object_ids: [old.id, young.id], estimated_seconds: 10, occurrences },
      { id: 'hand', excerpt: '林渡举手。', object_ids: [old.id], estimated_seconds: 5 },
      { id: 'empty', excerpt: '镜里的手落下。医院保安。', object_ids: [], estimated_seconds: 5 },
    ],
    [parts[1]]: [{ id: 'doctor', excerpt: parts[1], object_ids: [doctor.id], estimated_seconds: 5 }],
    [parts[2]]: [{ id: 'alias', excerpt: parts[2], object_ids: [alias.id], estimated_seconds: 5 }],
  }, group_production: [{ id: 'mirror', segments: occurrences.map(({ id, excerpt }, index) => ({
    id, excerpt, seconds: 5, ratio: '16:9', mode: 'subject_reference',
    ...(index ? { start_state: boundary, cut_reason: '镜中映出少年' } : { end_state: boundary }),
  })) }] })
  await page.goto(configure.href)
  await button('查看场次 · 场景0').click()
  await button('生成本场分镜').click()
  const progress = page.getByRole('navigation', { name: '场次进度' })
  await progress.getByRole('button').filter({ hasText: '场景0' }).getByText('已完成').waitFor()
  await button('拍摄准备').click()
  await button('生成剩余分镜（2 场）').click()
  await button('创建画布').waitFor()
  await progress.getByRole('button').filter({ hasText: '场景0' }).click()
  const second = page.locator('details').filter({ hasText: '镜头 2 ·' })
  await second.locator('summary').click()
  await button('林渡 · 老年').click()
  await page.getByRole('dialog', { name: '纠正镜头形象' }).getByText('少年', { exact: true }).click()
  await button('保存形象修正').click()
  await second.getByRole('button', { name: '林渡 · 少年' }).waitFor()
  const canvasId = (await read()).canvas_id
  const before = await send(controls)
  assert.deepEqual(before.media_calls, [])
  assert.equal(before.group_designs.length, 3)
  for (const design of before.group_designs) {
    const context = revised.contexts['s' + parts.indexOf(design.script_text)]
    assert.deepEqual(design.objects.map(row => row.id), context.objects.map(row => row.id))
  }
  await button('创建画布').click()
  await button('放弃未确认修改并创建画布').click()
  await page.waitForURL('**/canvases/' + canvasId)
  await page.reload()
  await button('对象参考').waitFor()
  const canvasUrl = studio + '/generation-canvases/' + canvasId + query
  const canvas = () => send(canvasUrl)
  const delivered = (await canvas()).document
  const after = await send(controls)
  assert.ok(before.model_invocations > 0)
  assert.equal(after.model_invocations, before.model_invocations)
  assert.deepEqual(after.media_calls, [])
  const { objects, shots, origins } = delivered.storyboard
  const find = (doc, key) => doc.cards.find(row => row.id === key)
  assert.deepEqual(objects.map(obj => find(delivered, obj.description_card_id).name), ['保安', '林渡-老年', '林渡-少年'])
  const [unused, senior, junior] = objects
  assert.ok(!shots.some(shot => shot.object_ids.includes(unused.object_id)))
  assert.equal(find(delivered, unused.description_card_id).text, '守在医院门口')
  assert.deepEqual(junior.scene_names, { s0: '林渡', s1: '林医生', s2: '林渡' })
  assert.equal(junior.story_id, senior.story_id)
  assert.notEqual(junior.appearance_id, senior.appearance_id)
  const [note, noteOrigin] = Object.entries(origins).find(([, value]) =>
    value.semantic_key === 'scene-object:s0:' + junior.object_id)
  assert.equal(find(delivered, note).text, '镜里白衣')
  assert.deepEqual(noteOrigin.applicability.shot_ids, [shots[0].shot_id, shots[1].shot_id])
  assert.ok(!JSON.stringify(delivered).includes('未确认的变更'))
  assert.deepEqual(shots.map(shot => shot.segments.map(segment => origins[segment.model_card_id].sources[0].excerpt)),
    [[gaze, reflection], ['林渡举手。'], ['镜里的手落下。医院保安。'], [parts[1]], [parts[2]]])
  assert.deepEqual(shots.map(shot => shot.segments.map(segment => segment.object_ids)),
    [[[senior.object_id], [junior.object_id]], [[junior.object_id]], [[]], [[junior.object_id]], [[junior.object_id]]])
  const files = doc => doc.storyboard.shots.map(shot => shot.segments.map(segment =>
    find(doc, segment.model_card_id).input_bindings.filter(row => row.input_port === 'subject_image')
      .map(row => find(doc, row.source.card_id).image_binding.file_id)))
  const initialImages = [[[side[1]], [side[1]]], [[side[1]]], [[]], [[front[1]]], [[side[1]]]]
  assert.deepEqual(files(delivered), initialImages)
  const runUrl = suffix => studio + '/generation-canvases/' + canvasId + suffix + query
  const { precheck, submit, history } = videoReceipts({ send, controls, runUrl, output, front, side })
  // 默认图变更前，少年在不同场次使用不同图片。
  for (const [i, shot] of shots.entries()) {
    for (const [j, segment] of shot.segments.entries()) {
      await precheck(find(delivered, segment.model_card_id), initialImages[i][j])
    }
  }
  await button('对象参考').click()
  const dialog = page.getByRole('dialog', { name: '对象参考', exact: true })
  const change = dialog.getByRole('region', { name: '林渡-少年默认参考', exact: true })
  const images = delivered.cards.filter(item => item.type === 'content.image' && item.file_id)
  const image = images.findIndex(item => item.file_id === front[1]) + 1
  assert.ok(image > 0)
  await change.getByRole('combobox', { name: '选择默认参考图' }).press('ArrowDown')
  await page.locator('.ant-select-dropdown:not(.ant-select-dropdown-hidden)').getByText('图片内容卡 ' + image, { exact: true }).click()
  await dialog.getByRole('button', { name: '完成' }).click()
  await until(async () => files((await canvas()).document)[0][1][0] === front[1])
  await page.reload()
  await button('对象参考').waitFor()
  const reopened = (await canvas()).document
  const expectedImages = [[[side[1]], [front[1]]], [[front[1]]], [[]], [[front[1]]], [[front[1]]]]
  assert.deepEqual(files(reopened), expectedImages)
  const units = reopened.storyboard.shots.flatMap((shot, i) => {
    assert.equal(shot.shot_id, shots[i].shot_id)
    assert.deepEqual(shot.segments, shots[i].segments)
    return shot.segments.map((segment, j) => [find(reopened, segment.model_card_id), expectedImages[i][j]])
  })
  for (const [model, images] of units) await precheck(model, images)
  assert.deepEqual((await send(controls)).media_calls, [])
  for (const [model, images] of units) await submit(model, images)
  assert.equal(history.size, 6)
  await verifyAppearanceVideo({ page, send, controls, studio, canvasId, query, output, front, side, offset: history.size })
} finally { await cleanup() }
