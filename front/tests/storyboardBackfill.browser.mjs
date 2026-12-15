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
  await send(controls, { organization_sources: { [raw]: [
    { name: '小陈', kind: 'character', excerpt: '小陈拿起铜匣。' },
    { name: '铜匣', kind: 'prop', excerpt: '小陈拿起铜匣。' },
    { name: '实体键条', kind: 'prop', excerpt },
  ] }, group_missed: { [raw]: missed }, group_shots: { [raw]: [{
    id: 'fall', excerpt: raw, estimated_seconds: 5, object_ids: ['prop0', 'prop1', 'young', 'old'],
    visible_result: { state: 'proposal', text: '怀表与实体键条落地' },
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
} finally { await cleanup() }
