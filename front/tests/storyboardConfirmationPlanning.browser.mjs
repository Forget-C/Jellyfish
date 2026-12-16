import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-confirmation-planning-', port: 5093, apiPort: 9093,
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
  const parts = ['甲组。小张。老李。', '乙组。', '乙组。小王。']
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
  await send(controls, { fail_object_text: parts[2], storyboard_release: 100 })
  await send(path + '/object-batch' + query, { revision: draft.revision, request_id: crypto.randomUUID(),
    targets: { s0: null, s1: null, s2: null } })
  for (let i = 0; i < 100; i++) {
    const state = await read()
    if (state.object_task_statuses.s2 === 'failed' && state.object_review_states.s1 === 'empty' &&
        state.object_review_states.s0 === 'pending') break
    await delay(150)
  }
  await page.goto(origin + '/projects/canvas-project?tab=dashboard')
  await button('画布').click()
  await page.getByRole('region', { name: '创建中' }).getByText('按确认依据生成').click()
  const pending = await read()
  assert.equal(pending.blocked_scenes.s0, '请确认对象或跳过')
  assert.equal(pending.blocked_scenes.s1, undefined)
  assert.equal(pending.blocked_scenes.s2, '对象提取失败，请重试或跳过对象参考')
  await button('请确认对象或跳过').waitFor()
  const range = page.getByRole('navigation', { name: '场次范围' })
  assert.match(await range.getByRole('button', { name: '查看场次 · 场景0' }).innerText(), /待确认/)
  await page.getByRole('article', { name: '小张 · 待确认' }).getByRole('button', { name: '确认', exact: true }).click()
  await page.getByRole('tab', { name: '已确认 1', selected: true }).waitFor()
  await send(controls, { fail_object_text: parts[0] })
  await button('重新提取').click()
  await button('重试提取 · 场景0').waitFor()
  const retry = await read()
  assert.equal(retry.object_task_statuses.s0, 'failed')
  assert.equal(retry.blocked_scenes.s0, undefined)
  await button('生成本场分镜').click()
  const progress = page.getByRole('navigation', { name: '场次进度' })
  await progress.getByRole('button').filter({ hasText: '场景0' }).getByText('已完成').waitFor()
  const first = await read()
  assert.deepEqual(first.runs.map(run => run.context.objects.map(item => item.name)), [['小张']])
  assert.equal(first.object_review_states.s0, 'pending')
  assert.deepEqual((await send(controls)).media_calls, [])
  await button('拍摄准备').click()
  await button('查看场次 · 场景2').click()
  await page.getByRole('toolbar', { name: '本场操作' }).getByRole('button', { name: '对象提取失败' }).click()
  await page.getByRole('menuitem', { name: '跳过对象参考' }).click()
  await button('生成剩余分镜（2 场）').click()
  await button('创建画布').waitFor()
  const result = await read()
  assert.equal(result.contexts.s2.skipped_objects, true)
  assert.deepEqual(result.runs.map(run => run.context.objects.map(item => item.name)), [['小张'], [], []])
  const { group_designs, media_calls } = await send(controls)
  assert.equal(group_designs.length, 3)
  for (const design of group_designs) {
    assert.deepEqual(design.objects.map(item => item.name), design.script_text === parts[0] ? ['小张'] : [])
    assert.equal(design.video_timing.model_id, 'story-video-model')
    assert.equal(design.video_timing.video_modes.text_to_video.supported, true)
  }
  assert.deepEqual(media_calls, [])
} finally {
  await cleanup()
}
