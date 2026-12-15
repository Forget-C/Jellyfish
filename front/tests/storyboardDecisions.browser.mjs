import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-decisions-', port: 5439, apiPort: 9439,
  env: { CANVAS_TEST_CONTEXT: '1', CANVAS_BROWSER_STORYBOARD_VIDEO_FIXTURE: 'unused.mp4',
    CANVAS_BROWSER_STORYBOARD_REEXTRACT: '1', CANVAS_BROWSER_STORYBOARD_RECOVERY: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send, headers } = storyboardRequests(page, controls)
  const button = name => page.getByRole('button', { name, exact: true })
  const chapters = studio + '/chapters'
  const title = '合并答复'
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
  await send(path + query, { revision: 0, stage: 'configure', name: title,
    source_version: createHash('sha256').update(raw).digest('hex'),
    scenes: [{ id: 's0', title: '镜前', span: { start: 0, end: raw.length } }] }, 'PUT')

  const camera = { kind: 'conflict', shot_ids: ['mirror'], requirements: '固定机位与动作冲突', suggestion: '固定机位' }
  const voice = { kind: 'conflict', shot_ids: ['hands'], requirements: '旁白与动作冲突', suggestion: '保留旁白' }
  await send(controls, { storyboard_repair_release: true, local_review: {
    batch: true, initial: [camera, { ...camera, shot_ids: ['reflection'] }, voice], recheck: [],
  }, group_shots: { [raw]: ['mirror', 'reflection', 'hands'].map((id, i) => ({
    id, excerpt: [gaze, reflection, together][i], estimated_seconds: 5,
    visible_result: { state: 'proposal', text: ['林渡站在镜前', '倒影里是少年', '两人同时抬手'][i] },
  })) } })
  await page.goto(origin + '/projects/canvas-project?tab=dashboard')
  await button('画布').click()
  await page.getByRole('region', { name: '创建中' }).getByText(title).click()
  await button('生成本场分镜').click()
  await button('拒绝建议').first().waitFor()
  const [run] = (await read()).runs
  assert.deepEqual(run.question.shot_ids, ['mirror', 'reflection'])
  assert.equal(await button('拒绝建议').count(), 2)
  const invalid = await page.request.post(path + '/tasks/' + run.task_id + '/answer' + query, {
    headers: headers(), data: { action: 'agree', question_id: run.question.id, draft_revision: run.question.draft_revision },
  })
  assert.equal(invalid.status(), 409)
  const deep = new URL(page.url())
  const second = run.question.independent[0]
  deep.searchParams.set('question', second.id)
  await page.goto(deep.href)
  await button('拒绝建议').last().waitFor({ timeout: 5000 })
  assert.ok(await page.evaluate(label => document.activeElement.innerText.startsWith(label), second.question))
  await button('拒绝建议').first().click()
  await button('同意建议').last().click()
  assert.equal((await read()).runs[0].question.id, run.question.id)
  await button('提交全部答复').click()
  await button('拒绝建议').first().waitFor({ state: 'hidden' })
  for (let i = 0; i < 60 && (await read()).runs[0].status !== 'succeeded'; i++) await page.waitForTimeout(200)
  const [after] = (await read()).runs
  assert.ok(!after.question)
  assert.equal(after.review_status, 'blocked')
  assert.equal(after.descriptions.length, 3)
  assert.ok(after.history.messages.some(item => item.text.includes('取舍已被拒绝')))
  const decisions = after.history.messages.filter(item => item.role === 'user')
  assert.equal(decisions.length, 2)
  assert.match(decisions[0].text, /拒绝建议/)
  assert.match(decisions[1].text, /同意建议.*保留旁白/)
  const plain = new URL(page.url())
  plain.searchParams.delete('scene')
  plain.searchParams.delete('step')
  const panel = page.locator('#storyboard-config .app-workspace-scroll:visible').last()
  await page.getByText('镜头草案', { exact: true }).scrollIntoViewIfNeeded()
  const offset = await panel.evaluate(element => { element.scrollTop = 32; return element.scrollTop })
  assert.ok(offset > 0)
  await page.waitForTimeout(100)
  await page.goto(plain.href)
  await page.getByText('镜头草案', { exact: true }).waitFor()
  assert.equal(await panel.evaluate(element => element.scrollTop), offset)
  await page.goto(deep.href)
  await page.getByText('指定问题已答复或已不属于当前任务').waitFor()
  await button('返回当前进度').click()
  await page.getByText('镜头草案', { exact: true }).waitFor()
} finally { await cleanup() }
