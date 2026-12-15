import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-shot-appearance-', port: 5134, apiPort: 9134,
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
  const gaze = '甲组。老年的林渡站在镜前。走吧！'
  const reflection = '镜中却映出少年时期的自己。'
  const together = '两人同时抬手。走吧！'
  const parts = [gaze + reflection + together]
  const raw = parts.join('')
  const llm = api + '/api/v1/llm/model-settings'
  await send(llm, { default_text_model_id: (await send(llm)).default_text_model_id,
    default_video_model_id: 'story-video-model' }, 'PUT')
  await send(chapters, { id: 'planning', project_id: 'canvas-project', title: '分镜规划', index: 0, raw_text: raw })
  let end = 0
  await send(path + query, { revision: 0, stage: 'configure', name: '按确认依据生成',
    source_version: createHash('sha256').update(raw).digest('hex'),
    scenes: parts.map((part, i) => ({ id: 's' + i, title: '场景' + i,
      span: { start: end, end: end += part.length } })) }, 'PUT')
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
  const textOnly = await add('s0', '孩童', '红帽', null, old.id)
  const offscreen = await add('s0', '', '在门外')
  const boundary = { position: '镜前', facing: '镜子', held_objects: '拐杖', motion: '站定', sound: '脚步停下' }
  const occurrences = [{ id: 'gaze', excerpt: gaze, object_ids: [old.id] },
    { id: 'reflection', excerpt: reflection, object_ids: [old.id] }]
  await send(controls, { storyboard_release: 100, storyboard_recheck_release: true, group_shots: { [raw]: [
    { id: 'mirror', excerpt: gaze + reflection, object_ids: [old.id], estimated_seconds: 10, occurrences },
    { id: 'hands', excerpt: together, object_ids: [young.id], estimated_seconds: 5,
      narrative_role: { state: 'fact', text: '走吧!', excerpt: '走吧!' } },
  ] }, group_production: [{ id: 'mirror', segments: occurrences.map(({ id, excerpt }, index) => ({
    id, excerpt, seconds: 5, ratio: '16:9', mode: 'subject_reference',
    ...(index ? { start_state: boundary, cut_reason: '镜中映出少年' } : { end_state: boundary }),
  })) }] })
  await page.goto(origin + '/projects/canvas-project?tab=dashboard')
  await button('画布').click()
  await page.getByRole('region', { name: '创建中' }).getByText('按确认依据生成').click()
  await button('生成本场分镜').click()
  await button('创建画布').waitFor()
  const before = await read()
  const original = before.runs[0]
  const first = page.locator('details').filter({ hasText: '镜头 1 ·' })
  await first.locator('summary').click()
  const change = first.getByRole('button', { name: '林渡 · 老年' })
  await change.click({ timeout: 4500 })
  const dialog = page.getByRole('dialog', { name: '纠正镜头形象' })
  await dialog.getByText('少年', { exact: true }).click()
  assert.match(await dialog.innerText(), /镜头 1.*2 个制作片段/)
  assert.match(await dialog.innerText(), /已生成.*重新生成/)
  await dialog.getByRole('button', { name: /取.*消/ }).click()
  assert.deepEqual((await read()).runs, before.runs)
  await change.click()
  await dialog.getByText('少年', { exact: true }).click()
  const submitted = page.waitForRequest('**/revise?*')
  await button('保存形象修正').click()
  const request = await submitted
  await first.getByRole('button', { name: '林渡 · 少年' }).waitFor()
  const revise = async (data, status) => {
    const response = await page.request.post(request.url(), { data, headers: {
      'x-storyboard-window': request.headers()['x-storyboard-window'],
    } })
    assert.equal(response.status(), status, await response.text())
  }
  const replay = request.postDataJSON()
  await revise(replay, 409)
  await revise({ ...replay, revision: (await read()).revision, source_object_id: young.id,
    target_object_id: offscreen.id }, 422)
  await first.getByRole('button', { name: '林渡 · 少年' }).click()
  await dialog.getByText('孩童', { exact: true }).click()
  await button('保存形象修正').click()
  await first.getByRole('button', { name: '林渡 · 孩童' }).waitFor()
  const text = (await read()).runs[0].shot_participation[0]
  assert.deepEqual(text.object_ids, [textOnly.id])
  assert.deepEqual(text.segments.map(part => part.reference_object_ids), [[], []])
  await first.getByRole('button', { name: '林渡 · 孩童' }).click()
  await dialog.getByText('少年', { exact: true }).click()
  await button('保存形象修正').click()
  await first.getByRole('button', { name: '林渡 · 少年' }).waitFor()
  await page.reload()
  await button('创建画布').waitFor()
  await first.locator('summary').click()
  await first.getByRole('button', { name: '林渡 · 少年' }).waitFor()
  const after = await read()
  const run = after.runs[0]
  assert.equal(run.task_id, original.task_id)
  assert.deepEqual(run.context, original.context)
  assert.deepEqual(run.shot_participation[1], original.shot_participation[1])
  assert.deepEqual(run.shot_participation[0].object_ids, [young.id])
  assert.deepEqual(run.shot_participation[0].segments.map(item => item.reference_object_ids), [[young.id], [young.id]])
  assert.deepEqual(after.contexts, before.contexts)
  assert.equal((await send(controls)).group_designs.length, 1)
  const second = page.locator('details').filter({ hasText: '镜头 2 ·' })
  await second.locator('summary').click()
  await second.getByRole('textbox').fill('两人举手')
  await send(controls, { inspect_budget: true, budget_usage: { input_tokens: 100, output_tokens: 65536, total_tokens: 65636 } })
  const described = page.waitForResponse('**/revise?*')
  await button('保存镜头描述').click()
  assert.ok((await described).ok())
  const resume = button('查看本场限额')
  await resume.waitFor()
  const stopped = (await read()).runs[0]
  assert.notEqual(stopped.review_status, 'passed')
  await resume.click()
  const scope = page.getByRole('dialog', { name: '本场达到限额' })
  assert.match(await scope.innerText(), /已保留 2 个镜头.*最多追加 8 次模型请求、180 秒/s)
  const prior = await send(controls)
  await send(controls, { budget_usage: null })
  await scope.getByRole('button', { name: '追加额度并继续' }).click()
  await page.waitForResponse(async res => res.url().includes('/storyboard-drafts/') && res.request().method() === 'GET' &&
    res.ok() && (await res.json()).data?.runs?.[0]?.descriptions?.[1] === '两人举手')
  await button('创建画布').waitFor()
  const revised = (await read()).runs[0]
  assert.match((await send(controls)).budget_calls[0], /模型请求 0\/8.*执行时间 .*\/180 秒.*工具 0\/16.*自主修正 0\/2/)
  assert.notEqual(revised.task_id, original.task_id)
  assert.notEqual(revised.task_id, stopped.task_id)
  assert.equal((await send(controls)).group_designs.length, prior.group_designs.length)
  const prompts = (await send(controls)).note_prompts.slice(prior.note_prompts.length)
  assert.equal(prompts.length, 2)
  assert.ok(prompts.every(item => item.prompt_unit.excerpt !== prior.note_prompts.at(-1).prompt_unit.excerpt))
  const { usage } = await send(api + '/api/v1/film/tasks/' + revised.task_id + '/result')
  assert.ok(usage.stages.additional.requests > 0)
  assert.ok(usage.plan.requests > usage.stages.additional.requests)
  assert.deepEqual(revised.shot_participation[0], run.shot_participation[0])
  await send(api + '/api/v1/llm/models/canvas-runtime-text', { capability_profile: { tool_results: false } }, 'PATCH')
  await page.reload()
  await page.getByText(/工具结果回传/).waitFor()
  await button('重做本场').waitFor()
  assert.ok(await button('重做本场').isDisabled())
  assert.equal((await send(llm)).default_video_model_id, 'story-video-model')
  await button('创建画布').click()
  await page.waitForURL('**/canvases/' + after.canvas_id)
  const { document } = await send(studio + '/generation-canvases/' + after.canvas_id + query)
  const card = key => document.cards.find(row => row.id === key)
  assert.deepEqual(document.storyboard.shots.map(shot => shot.object_ids), [[young.id], [young.id]])
  const dialogue = document.storyboard.origins[document.storyboard.shots[1].card_id].sources.find(row => row.field_id === 'narrative_role')
  assert.deepEqual([dialogue.start, dialogue.end, dialogue.excerpt], [raw.lastIndexOf('走吧！'), raw.length, '走吧！'])
  for (const shot of document.storyboard.shots) {
    assert.ok(!shot.object_ids.includes(offscreen.id))
    for (const segment of shot.segments) {
      assert.deepEqual(segment.object_ids, [young.id])
      const source = card(segment.model_card_id).input_bindings.find(item => item.input_port === 'subject_image').source
      assert.equal(card(source.card_id).image_binding.file_id, young.image_file_id)
    }
  }
  assert.deepEqual((await send(controls)).media_calls, [])
} finally { await cleanup() }
