import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-backfill-', port: 5433, apiPort: 9433,
  env: { CANVAS_TEST_CONTEXT: '1', CANVAS_BROWSER_STORYBOARD_VIDEO_FIXTURE: 'unused.mp4',
    CANVAS_BROWSER_STORYBOARD_REEXTRACT: '1', CANVAS_BROWSER_STORYBOARD_RECOVERY: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const button = name => page.getByRole('button', { name, exact: true })
  const chapters = studio + '/chapters'
  const title = '分镜补漏'
  const path = chapters + '/planning/storyboard-drafts/' + crypto.randomUUID()
  const query = '?project_id=canvas-project'
  const read = () => send(path + query)
  const overview = () => send(path + '/cross-scene-objects' + query)
  const excerpt = '怀表与实体键条同时落地。'
  const raw = '甲组。' + excerpt + '少年林渡和老年林渡伸手，表链晃动。小陈拿起铜匣。'
  const llm = api + '/api/v1/llm/model-settings'
  await send(llm, { default_text_model_id: (await send(llm)).default_text_model_id,
    default_video_model_id: 'story-video-model' }, 'PUT')
  await send(chapters, { id: 'planning', project_id: 'canvas-project', title: '分镜规划', index: 0, raw_text: raw })
  await send(path + query, { revision: 0, stage: 'configure', name: title,
    source_version: createHash('sha256').update(raw).digest('hex'),
    scenes: [{ id: 's0', title: '镜前', span: { start: 0, end: raw.length } }] }, 'PUT')

  const missed = ['怀表', '实体键条'].map((name, i) => ({ id: 'prop' + i, name, kind: 'prop', excerpt,
    importance: i ? 'optional' : 'required' }))
  missed.push({ id: 'chain', kind: 'prop', name: '表链', excerpt: '表链晃动。', importance: 'detail' })
  for (const appearance of ['少年', '老年']) {
    missed.push({ id: appearance === '少年' ? 'young' : 'old', kind: 'character', name: '林渡', appearance, excerpt: '少年林渡和老年林渡伸手' })
  }
  missed.push({ id: 'box', kind: 'prop', name: '铜匣', excerpt: '小陈拿起铜匣。' })
  await send(controls, { storyboard_recheck_release: true, organization_sources: { [raw]: [
    { name: '小陈', kind: 'character', excerpt: '小陈拿起铜匣。' },
    { name: '铜匣', kind: 'prop', excerpt: '小陈拿起铜匣。' },
    { name: '实体键条', kind: 'prop', excerpt },
  ] }, group_missed: { [raw]: missed }, group_shots: { [raw]: [{
    id: 'fall', excerpt: raw.slice(0, -7), estimated_seconds: 5, object_ids: ['prop0', 'prop1', 'young', 'old'],
    visible_result: { state: 'proposal', text: '怀表与实体键条落地' },
  }, {
    id: 'box', excerpt: '小陈拿起铜匣。', estimated_seconds: 5, object_ids: [],
    visible_result: { state: 'proposal', text: '铜匣' },
  }] } })
  await page.goto(origin + '/projects/canvas-project?tab=dashboard')
  await button('画布').click()
  await page.getByRole('region', { name: '创建中' }).getByText(title).click()
  await button('提取对象').click()
  await button('重新提取').waitFor()
  const initial = await overview()
  const [actor, box, keys] = initial.items
  const saved = await send(path + '/cross-scene-objects' + query, { revision: initial.revision,
    decisions: { [actor.candidate.id]: { story_id: actor.candidate.id, task_id: actor.task_id } } })
  await send(path + '/context' + query, { revision: saved.revision, scene_id: 's0', scope: 'object',
    object_action: 'discard', object_task: box.task_id, object_id: box.candidate.id,
    choices: { [box.candidate.id]: null } }, 'PUT')
  await send(path + '/candidate-edits' + query, { revision: (await read()).revision, changes: {
    s0: { task_id: keys.task_id, items: { [keys.candidate.id]: { description: '保留我的说明' } } },
  } }, 'PUT')
  await page.reload()
  await button('生成本场分镜').click()
  for (let i = 0; i < 100; i++) {
    const run = (await read()).runs[0]
    if (run && !['pending', 'running', 'queued'].includes(run.status)) break
    await page.waitForTimeout(200)
  }
  await page.reload()
  const [run] = (await read()).runs
  assert.equal(run.status, 'succeeded', JSON.stringify(run))
  assert.equal(run.review_status, 'blocked')
  const { items } = await overview()
  assert.deepEqual(items.map(item => item.candidate.name).sort(), ['实体键条', '小陈', '怀表', '林渡', '林渡'])
  const people = items.filter(item => item.candidate.name === '林渡')
  assert.equal(people[0].story_id, people[1].story_id)
  assert.notEqual(people[0].appearance_id, people[1].appearance_id)
  for (const item of items) {
    if (item.candidate.name === '小陈') {
      assert.equal(item.adopted, true)
      continue
    }
    assert.equal(item.adopted, false)
    if (item.candidate.name === '实体键条') {
      assert.equal(item.candidate.id, keys.candidate.id)
      assert.equal(item.candidate.description, '保留我的说明')
      continue
    }
    assert.ok(!item.image_file_id && !item.asset_id)
    if (item.candidate.name === '林渡') continue
    assert.equal(item.candidate.excerpt, excerpt)
    assert.equal(item.candidate.span.start, 3)
    assert.equal(item.candidate.backfill_task_id, run.task_id)
  }
  assert.equal((await overview()).items.length, 5)
  await button('查看怀表补漏详情').click()
  const initialRequests = (await send(controls)).model_invocations
  const initialCalls = (await send(controls)).group_designs.length
  await button('仅确认对象').click()
  await page.getByText('已确认对象，草案尚未更新').waitFor()
  assert.equal((await send(controls)).model_invocations, initialRequests)
  await page.reload()
  assert.equal((await overview()).items.find(item => item.candidate.name === '怀表').adopted, true)
  const confirmed = await read()
  assert.equal(confirmed.runs[0].task_id, run.task_id)
  const delivery = { revision: confirmed.revision, task_ids: [run.task_id], canvas_id: confirmed.canvas_id, defer: true }
  await assert.rejects(send(path + '/deliver' + query, delivery), /未采用修改/)
  await assert.rejects(send(path + '/deliver' + query, { ...delivery, discard_candidate_edits: ['s0'] }),
    /镜前.*怀表.*必要引用/)
  assert.equal((await read()).stage, 'configure')
  await button('查看怀表补漏详情').click()
  await button('继续修复').click()
  let repaired
  for (let i = 0; i < 100; i++) {
    repaired = (await read()).runs[0]
    if (repaired.task_id !== run.task_id && !['pending', 'running', 'queued'].includes(repaired.status)) break
    await page.waitForTimeout(200)
  }
  assert.equal(repaired.status, 'succeeded', repaired.error)
  assert.notEqual(repaired.task_id, run.task_id)
  assert.equal(repaired.review_status, 'passed')
  assert.deepEqual(repaired.shots, run.shots)
  assert.deepEqual(repaired.shot_participation[1], run.shot_participation[1])
  const watch = items.find(item => item.candidate.name === '怀表').candidate.id
  assert.ok(repaired.shot_participation[0].object_ids.includes(watch))
  assert.equal(repaired.backfill.find(item => item.member_id === watch).source_task_id, run.task_id)
  assert.equal((await send(controls)).group_designs.length, initialCalls)
  assert.equal((await send(controls)).storyboard_recheck_calls, 1)
  await page.reload()
  await button('查看实体键条补漏详情').click()
  const posted = page.waitForRequest(request => request.url().includes('/revise?'))
  await button('确认并继续修复').click()
  const request = await posted
  const replay = await page.request.post(request.url(), { data: request.postDataJSON(), headers: {
    'X-Storyboard-Window': request.headers()['x-storyboard-window'],
  } })
  assert.equal(replay.status(), 409)
  for (let i = 0; i < 100; i++) {
    const next = (await read()).runs[0]
    if (next.task_id !== repaired.task_id && next.status === 'succeeded') break
    await page.waitForTimeout(200)
  }
  const after = (await read()).runs[0]
  assert.equal(after.status, 'succeeded', after.error)
  assert.equal(after.review_status, 'passed')
  assert.equal((await send(controls)).storyboard_recheck_calls, 2)
  assert.ok(after.shot_participation[0].object_ids.includes(keys.candidate.id))
  assert.equal(after.context.objects.find(item => item.id === keys.candidate.id).description, '保留我的说明')
  assert.deepEqual(after.shot_participation[1], run.shot_participation[1])
  await page.reload()
  await button('查看林渡 · 少年补漏详情').click()
  await button('不作为独立对象处理').click()
  await button('仅确认对象').waitFor({ state: 'detached' })
  assert.equal((await overview()).items.filter(item => item.candidate.name === '林渡').length, 1)
  assert.equal((await send(controls)).storyboard_recheck_calls, 2)
  await page.reload()
  await button('查看林渡 · 老年补漏详情').click()
  await button('仅确认对象').click()
  await page.getByText('已确认对象，草案尚未更新').waitFor()
  await page.reload()
  const before = await send(controls)
  const ready = await read()
  assert.equal(ready.stage, 'configure')
  const create = page.waitForRequest(r => r.method() === 'POST' && r.url().includes('/deliver?'))
  await button('创建画布').click()
  await page.waitForURL('**/canvases/' + ready.canvas_id)
  await page.reload()
  const submitted = await create
  const receipts = await Promise.all(Array.from({ length: 2 }, () => send(submitted.url(), submitted.postDataJSON())))
  assert.deepEqual(receipts[0], receipts[1])
  assert.equal(receipts[0].canvas_id, ready.canvas_id)
  assert.equal((await send(chapters + '/planning/canvases' + query)).pagination.total, 1)
  const { document } = await send(studio + '/generation-canvases/' + ready.canvas_id + query)
  const { objects, shots } = document.storyboard
  const cards = new Set(document.cards.map(card => card.id))
  for (const obj of objects) {
    assert.ok(cards.has(obj.description_card_id))
    assert.ok(cards.has(obj.reference_card_id))
  }
  const elderly = after.backfill.find(row => row.missed_id === 'old').member_id
  assert.deepEqual(objects.map(item => item.object_id).sort(), [actor.candidate.id, watch, keys.candidate.id, elderly].sort())
  assert.deepEqual(shots[0].object_ids.toSorted(), [watch, keys.candidate.id].sort())
  assert.deepEqual(shots[1].object_ids, [])
  for (const segment of shots[0].segments) assert.deepEqual(segment.object_ids.toSorted(), shots[0].object_ids.toSorted())
  assert.equal((await send(controls)).model_invocations, before.model_invocations)
  assert.deepEqual((await send(controls)).media_calls, [])
} finally { await cleanup() }
