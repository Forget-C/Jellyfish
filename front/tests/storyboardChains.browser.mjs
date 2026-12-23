import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-chains-', port: 5941, apiPort: 9941,
  env: { CANVAS_TEST_CONTEXT: '1', CANVAS_BROWSER_STORYBOARD_RECOVERY: '1', CANVAS_BROWSER_STORYBOARD_VIDEO_FIXTURE: 'unused.mp4' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const query = '?project_id=canvas-project'
  const raw_text = '起身。转身。站定。穿衣。出门。挥手。'
  const source_version = createHash('sha256').update(raw_text).digest('hex')
  const scenes = [null, '1', '2', null, '4', null].map((predecessor_id, i) => ({
    id: String(i+1), title: '第' + (i+1) + '场', predecessor_id, span: { start: i*3, end: i*3+3 },
  }))
  await send(studio + '/chapters', { id: 'chain', project_id: 'canvas-project', title: '承接', index: 1, raw_text })
  const button = name => page.getByRole('button', { name, exact: true })
  const open = async () => {
    const id = crypto.randomUUID()
    const path = studio + '/chapters/chain/storyboard-drafts/' + id
    await send(path + query, { revision: 0, stage: 'configure', source_version, scenes }, 'PUT')
    await page.goto(origin + '/projects/canvas-project?tab=chapters&canvases=chain&draft=' + id)
    await button('生成分镜（6 场）').waitFor()
    return path
  }
  const wait = async (path, check) => {
    let state
    for (let i = 0; i < 100; i++) {
      state = await send(path + query)
      if (check(state)) return state
      await page.waitForTimeout(150)
    }
    assert.fail(JSON.stringify(state.runs.map(r => [r.scene_id, r.status, r.review_status, r.error_message])))
  }
  const path = await open()
  assert.deepEqual((await send(path + query)).waiting_scene_ids, [])
  await send(controls, { pause_worker: true })
  await button('生成分镜（6 场）').click()
  const queued = await wait(path, d => d.runs.length === 3)
  assert.deepEqual(queued.runs.map(r => r.scene_id), ['1', '4', '6'])
  assert.deepEqual(queued.waiting_scene_ids, ['2', '3', '5'])
  const llm = api + '/api/v1/llm'
  const first = (await send(llm + '/model-settings')).default_text_model_id
  const second = await send(llm + '/models', {
    id: 'replacement-id', name: 'replacement-text', category: 'text', provider_id: 'canvas-runtime-provider',
  })
  await send(llm + '/model-settings', { default_text_model_id: second.id }, 'PUT')
  await send(controls, { pause_worker: false })
  const settled = await wait(path, d => d.runs.filter(r => r.status === 'succeeded').length === 6)
  assert.deepEqual(settled.waiting_scene_ids, [])
  assert.deepEqual(settled.runs.filter(r => r.continuity).map(r => r.continuity.text), ['起身。', '转身。', '穿衣。'])
  assert.deepEqual([...new Set((await send(controls)).model_names)], ['controlled-text'])
  await send(llm + '/model-settings', { default_text_model_id: first }, 'PUT')
  // 逐场发起只有本场，用户另行批准剩余范围后，待答只暂停它直接或间接驱动的场次。
  const pending = await open()
  const next = (await send(controls)).storyboard_review_calls + 1
  await send(controls, { storyboard_review_conflict_on: next })
  await button('查看场次 · 第1场').click()
  await button('生成本场分镜').click()
  await button('拒绝建议').waitFor()
  const solo = await send(pending + query)
  assert.deepEqual(solo.waiting_scene_ids, [])
  assert.equal(solo.runs.length, 1)
  await button('生成剩余分镜（5 场）').click()
  const partial = await wait(pending, d => d.runs.filter(r => r.status === 'succeeded').length === 3)
  assert.deepEqual(partial.waiting_scene_ids, ['2', '3'])
  assert.deepEqual(partial.runs.map(r => r.scene_id), ['1', '4', '5', '6'])
  await button('待办（1）').waitFor()
  const progress = page.getByRole('navigation', { name: '场次进度' })
  await progress.getByRole('button').filter({ hasText: '第3场' }).click()
  await button('前往「第1场」处理待答复').click({ timeout: 3500 })
  await button('拒绝建议').click()
  await button('确认本场警告').click()
  const completed = await wait(pending, d => d.runs.filter(r => r.status === 'succeeded').length === 6)
  assert.deepEqual(completed.waiting_scene_ids, [])
  assert.deepEqual(completed.runs.slice(3), partial.runs.slice(1))
  assert.equal((await send(controls)).storyboard_review_calls, next + 5)
  // 单场取消或失败均保留原等待，明确重试才推进，重放同一请求不再启动。
  for (const status of ['cancelled', 'failed']) {
    const current = await open()
    const { revision } = await send(current + query)
    const generate = current + '/generate' + query
    const stop = current + '/stop' + query
    await send(controls, { pause_worker: true })
    const batch = await send(generate, { revision, scene_ids: ['1', '2', '3'], request_id: crypto.randomUUID() })
    const task = batch.runs[0].task_id
    if (status === 'cancelled') await send(stop, { revision, task_id: task })
    else await send(controls, { storyboard_review_fail_on: (await send(controls)).storyboard_review_calls + 1 })
    await send(controls, { pause_worker: false })
    const interrupted = await wait(current, d => d.runs[0].status === status)
    assert.deepEqual(interrupted.waiting_scene_ids, ['2', '3'])
    assert.equal(interrupted.runs.length, 1)
    const retry = { revision, scene_id: '1', retry_task_id: task, request_id: crypto.randomUUID() }
    await send(generate, retry)
    const done = await wait(current, d => d.runs.filter(r => r.status === 'succeeded').length === 3)
    const replay = await send(generate, retry)
    assert.deepEqual(replay.runs.map(r => r.task_id), done.runs.map(r => r.task_id))
  }
  // 处理完中间场次仍留在本场，主动继续时按场次顺序前往下一项。
  const multiple = await open()
  for (const number of [1, 4, 6]) {
    await send(controls, { storyboard_review_conflict_on: (await send(controls)).storyboard_review_calls + 1 })
    if (number === 1) await button('查看场次 · 第1场').click()
    else await progress.getByRole('button').filter({ hasText: '第' + number + '场' }).click()
    await button('生成本场分镜').click()
    await button('拒绝建议').waitFor()
  }
  await progress.getByRole('button').filter({ hasText: '第4场' }).click()
  await button('拒绝建议').click()
  await button('确认本场警告').click()
  await wait(multiple, d => d.runs.find(run => run.scene_id === '4').review_status === 'passed')
  await button('处理待办（2）').waitFor()
  assert.equal(new URL(page.url()).searchParams.get('scene'), '4')
  await button('处理待办（2）').click()
  await button('拒绝建议').waitFor()
  assert.equal(new URL(page.url()).searchParams.get('scene'), '6')
  const last = await open()
  await send(controls, { pause_worker: true })
  await button('生成分镜（6 场）').click()
  await button('停止后续生成').click()
  const remaining = await wait(last, d => !d.waiting_scene_ids.length && d.runs.length === 3)
  assert.ok(remaining.runs.every(run => run.status === 'queued'))
  for (const run of remaining.runs) {
    await send(last + '/stop' + query, { revision: remaining.revision, task_id: run.task_id })
  }
  await wait(last, d => d.runs.every(run => run.status === 'cancelled'))
  await send(controls, { pause_worker: false })
  // 只授权后场时也固定模型。原接入被停用后不能借用前场的新授权。
  const changed = await open()
  const { revision } = await send(changed + query)
  await send(llm + '/model-settings', { default_text_model_id: second.id }, 'PUT')
  const authorize = await send(changed + '/generate' + query, { revision, scene_ids: ['2', '3'], request_id: crypto.randomUUID() })
  assert.deepEqual(authorize.waiting_scene_ids, ['2', '3'])
  await send(llm + '/model-settings', { default_text_model_id: first }, 'PUT')
  await send(llm + '/models/' + second.id, { capability_profile: { tool_results: false } }, 'PATCH')
  await send(changed + '/generate' + query, { revision, scene_id: '1' })
  const expired = await wait(changed, d => d.runs[0].status === 'succeeded')
  assert.deepEqual(expired.runs.map(r => r.scene_id), ['1'])
  assert.deepEqual(expired.waiting_scene_ids, [])
} finally { await cleanup() }
