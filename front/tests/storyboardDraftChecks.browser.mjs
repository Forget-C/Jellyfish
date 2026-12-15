import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-draft-checks-', port: 5429, apiPort: 9429,
  env: { CANVAS_TEST_CONTEXT: '1', CANVAS_BROWSER_STORYBOARD_VIDEO_FIXTURE: 'unused.mp4',
    CANVAS_BROWSER_STORYBOARD_REEXTRACT: '1', CANVAS_BROWSER_STORYBOARD_RECOVERY: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const button = name => page.getByRole('button', { name, exact: true })
  const chapters = studio + '/chapters'
  const path = chapters + '/planning/storyboard-drafts/' + crypto.randomUUID()
  const query = '?project_id=canvas-project'
  const read = () => send(path + query)
  const gaze = '甲组。老年的林渡站在镜前。走吧！走吧！'
  const reflection = '镜中却映出少年时期的自己。'
  const together = '两人同时抬手。走吧！'
  const raw = gaze + reflection + together
  const llm = api + '/api/v1/llm/model-settings'
  await send(llm, { default_text_model_id: (await send(llm)).default_text_model_id,
    default_video_model_id: 'story-video-model' }, 'PUT')
  await send(chapters, { id: 'planning', project_id: 'canvas-project', title: '分镜规划', index: 0, raw_text: raw })
  await send(path + query, { revision: 0, stage: 'configure', name: '按确认依据生成',
    source_version: createHash('sha256').update(raw).digest('hex'),
    scenes: [{ id: 's0', title: '镜前', span: { start: 0, end: raw.length } }] }, 'PUT')

  await send(controls, { group_shots: { [raw]: [
    { id: 'mirror', excerpt: gaze, object_ids: ['unknown'], estimated_seconds: 5,
      beat: { state: 'fact', text: '林渡背对镜子', excerpt: gaze },
      narrative_role: { state: 'fact', text: '走吧！', excerpt: '走吧！' } },
    { id: 'reflection', excerpt: reflection, estimated_seconds: 5,
      visible_result: { state: 'fact', text: '两人同时抬手。', excerpt: together } },
    { id: 'hands', excerpt: together, estimated_seconds: 5 },
  ] } })
  await page.goto(origin + '/projects/canvas-project?tab=dashboard')
  await button('画布').click()
  await page.getByRole('region', { name: '创建中' }).getByText('按确认依据生成').click()
  await button('生成本场分镜').click()
  const failure = async () => (await read()).runs[0]?.history.failure
  for (let i = 0; i < 60 && !await failure(); i++) await page.waitForTimeout(200)
  const report = await failure()
  assert.equal(report?.shot_count, 3, JSON.stringify(report))
  assert.equal(report.draft_retained, true)
  assert.equal(report.issues.length, 4)
  await page.reload()
  await page.getByText('已保留分镜草案，尚未写入画布。').waitFor()
  for (const title of ['镜头 01 · 对象关联', '镜头 01 · 节拍', '镜头 01 · 叙事作用', '镜头 02 · 可见结果']) {
    await page.getByText(title, { exact: true }).waitFor()
  }
  assert.deepEqual(await failure(), report)
  assert.equal(await button('创建画布').count(), 0)
  const retry = async shots => {
    const previous = (await read()).runs[0].task_id
    await send(controls, { group_shots: { [raw]: shots } })
    await button('重试本场').click()
    for (let i = 0; i < 80; i++) {
      const run = (await read()).runs[0]
      if (run.task_id !== previous && run.history.failure) return run.history.failure
      await page.waitForTimeout(200)
    }
    assert.fail('未收到失败草案回执')
  }
  const missing = await retry([
    { id: 'bad', excerpt: '走吧！', estimated_seconds: 5 },
    { id: 'hands', excerpt: together, object_ids: ['unknown'], estimated_seconds: 5 },
  ])
  assert.equal(missing.issues.length, 2, JSON.stringify(missing))
  assert.match(missing.issues[0].title, /镜头 01 · 原文出处/)
  assert.match(missing.issues[1].title, /镜头 02 · 对象关联/)
  const partial = await retry([
    { id: 'mirror', excerpt: gaze, estimated_seconds: 5, beat: '机位不动' },
    { id: 'hands', excerpt: together, estimated_seconds: 5 },
  ])
  assert.equal(partial.shot_count, 2, JSON.stringify(partial))
  assert.match(partial.issues[0].title, /镜头 01 · 节拍/)
  assert.match(partial.issues[0].explanation, /格式/)
  const unreadable = await retry([{ excerpt: raw, beat: '机位不动' }])
  assert.equal(unreadable.draft_retained, false)
  assert.match(unreadable.diagnostics.join(' '), /shots.0.id/)
  assert.equal(await button('创建画布').count(), 0)
  assert.deepEqual((await send(controls)).media_calls, [])
} finally { await cleanup() }
