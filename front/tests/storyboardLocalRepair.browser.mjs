import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-local-repair-', port: 5431, apiPort: 9431,
  env: { CANVAS_TEST_CONTEXT: '1', CANVAS_BROWSER_STORYBOARD_VIDEO_FIXTURE: 'unused.mp4',
    CANVAS_BROWSER_STORYBOARD_REEXTRACT: '1', CANVAS_BROWSER_STORYBOARD_RECOVERY: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const button = name => page.getByRole('button', { name, exact: true })
  const chapters = studio + '/chapters'
  for (const [independent, exhausted] of [[false, false], [true, false], [true, true]]) {
    const title = exhausted ? '额度耗尽保留草稿' : independent ? '保留其他镜头的问题' : '放弃产生新问题的修正'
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
    if (!independent) await send(chapters, { id: 'planning', project_id: 'canvas-project', title: '分镜规划', index: 0, raw_text: raw })
    await send(path + query, { revision: 0, stage: 'configure', name: title,
      source_version: createHash('sha256').update(raw).digest('hex'),
      scenes: [{ id: 's0', title: '镜前', span: { start: 0, end: raw.length } }] }, 'PUT')

    const conflict = { kind: 'conflict', shot_ids: ['mirror'], requirements: '拍摄要求固定机位', suggestion: '固定机位',
      repair_targets: [{ shot_id: 'mirror', field_id: 'visible_result' }] }
    const newIssue = { kind: 'conflict', shot_ids: ['reflection'], requirements: '切近导致画面缺失', suggestion: '保留全景' }
    const descriptions = ['林渡站在镜前', '倒影里是少年', '两人同时抬手']
    const advice = { ...conflict, kind: 'suggestion', requirements: '可再弱化反光', repair_targets: [] }
    await send(controls, { storyboard_repair_release: true, local_review: {
      deplete: exhausted ? { input_tokens: 100, output_tokens: 65536, total_tokens: 65636 } : null,
      initial: independent ? [conflict, newIssue] : [conflict], recheck: independent ? [advice] : [newIssue],
    },
      group_shots: { [raw]: ['mirror', 'reflection', 'hands'].map((id, i) => ({
        id, excerpt: [gaze, reflection, together][i], estimated_seconds: 5,
        visible_result: { state: 'proposal', text: descriptions[i] },
      })) } })
    await page.goto(origin + '/projects/canvas-project?tab=dashboard')
    await button('画布').click()
    await page.getByRole('region', { name: '创建中' }).getByText(title).click()
    await button('生成本场分镜').click()
    if (exhausted) {
      await button('查看本场限额').click()
      const scope = page.getByRole('dialog', { name: '本场达到限额' })
      assert.match(await scope.innerText(), /拍摄要求固定机位/)
      assert.match(await scope.innerText(), /重试不会增加额度/)
      assert.equal(await scope.getByRole('button', { name: '追加额度并继续' }).count(), 0)
      const stopped = (await read()).runs[0]
      const prior = await send(controls)
      await scope.getByRole('button', { name: '结束本次处理' }).click()
      await page.reload()
      await button('查看本场限额').waitFor()
      assert.equal((await read()).runs[0].task_id, stopped.task_id)
      assert.equal((await send(controls)).storyboard_repair_calls, prior.storyboard_repair_calls)
      continue
    }
    for (let i = 0; i < 100; i++) {
      const run = (await read()).runs[0]
      if (run && !['pending', 'running', 'queued'].includes(run.status)) break
      await page.waitForTimeout(200)
    }
    await page.reload()
    const [run] = (await read()).runs
    const stats = await send(controls)
    assert.equal(run.status, 'succeeded', JSON.stringify(run))
    assert.equal(stats.storyboard_repair_calls, independent ? 2 : 1, JSON.stringify(run))
    assert.deepEqual(stats.local_checks.slice(-2), [[], ['mirror', 'reflection']])
    assert.deepEqual(run.descriptions, independent ? ['保持原地，固定机位切近', ...descriptions.slice(1)] : descriptions)
    assert.deepEqual(run.issues.map(i => i.requirements), independent ? [newIssue.requirements, '可再弱化反光'] : [conflict.requirements])
    assert.deepEqual(stats.media_calls, [])
  }
} finally { await cleanup() }
