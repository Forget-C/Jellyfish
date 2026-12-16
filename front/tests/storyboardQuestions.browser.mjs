import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-questions-', port: 5937, apiPort: 9937,
  env: { CANVAS_TEST_CONTEXT: '1', CANVAS_BROWSER_STORYBOARD_RECOVERY: '1', CANVAS_BROWSER_STORYBOARD_VIDEO_FIXTURE: 'unused.mp4' },
})
try {
  const page = await device({ viewport: { width: 1366, height: 768 } })
  const controls = api + '/test/runtime-controls'
  const { send, headers } = storyboardRequests(page, controls)
  const query = '?project_id=canvas-project'
  const raw_text = '甲组。她走到前门。'
  const source_version = Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(raw_text))).toString('hex')
  await send(studio + '/chapters', { id: 'door', project_id: 'canvas-project', title: '到达', index: 1, raw_text })
  const button = name => page.getByRole('button', { name, exact: true })
  let draft
  async function generate(kind) {
    const id = crypto.randomUUID()
    const path = studio + '/chapters/door/storyboard-drafts/' + id + query
    draft = path.split('?')[0]
    await send(path, { revision: 0, stage: 'configure', source_version,
      scenes: [{ id: 'door', title: '门边', span: { start: 0, end: raw_text.length } }] }, 'PUT')
    await send(controls, { storyboard_review_release: 100, question_kind: kind })
    await page.goto(origin + '/projects/canvas-project?tab=chapters&canvases=door&draft=' + id)
    await button('生成分镜（1 场）').click()
    return () => send(path)
  }
  const read = await generate('suggestion')
  await page.getByText('普通建议', { exact: true }).waitFor().catch(async error => {
    console.log(await page.locator('body').innerText())
    throw error
  })
  assert.equal((await read()).runs[0].review_status, 'passed')
  assert.equal(await button('创建画布').isEnabled(), true)
  assert.equal(await button('确认本场警告').count(), 0)
  assert.equal(await page.getByText('本场警告已确认').count(), 0)
  const pending = await generate('conflict')
  await button('同意建议').waitFor()
  const card = page.getByRole('region', { name: '创作取舍' })
  const text = await card.innerText()
  for (const label of ['静止与入场要求冲突', '门边', '镜头 1', raw_text, '推荐方案', '保持静止，切到近景', '不创建画布']) assert.ok(text.includes(label), label)
  assert.equal(text.includes('missing'), false)
  const question = (await pending()).runs[0].question
  assert.equal(question.alternatives.length, 1)
  const calls = (await send(controls)).model_invocations
  await send(controls, { restart_worker: true })
  for (let i = 0; i < 100 && !(await send(controls)).restarts; i++) await page.waitForTimeout(50)
  assert.equal((await send(controls)).restarts, 1)
  await page.reload()
  await button('同意建议').waitFor()
  assert.deepEqual((await pending()).runs[0].question, question)
  assert.equal((await send(controls)).model_invocations, calls)
  await button('拒绝建议').click()
  await button('确认本场警告').waitFor()
  assert.equal(await button('创建画布').count(), 0)
  const run = (await pending()).runs[0]
  assert.ok(run.history.messages.some(message => message.question_id === question.id && message.text.includes('拒绝建议')))
  await page.getByText('待确认事项', { exact: true }).waitFor()
  await button('确认本场警告').click()
  await button('创建画布').waitFor()
  assert.equal(await page.getByText('待确认事项', { exact: true }).count(), 0)
  for (const action of ['同意建议', '提交意见', '采用备选方案 1']) {
    const current = await generate('conflict')
    await button('同意建议').waitFor()
    const before = (await current()).runs[0]
    const invalid = await page.request.post(draft + '/tasks/' + before.task_id + '/answer' + query, {
      headers: headers(), data: { action: 'agree', alternative: 1, question_id: before.question.id, draft_revision: before.question.draft_revision },
    })
    assert.equal(invalid.status(), 409)
    assert.equal((await current()).runs[0].question.id, before.question.id)
    if (action === '提交意见') await page.getByLabel('其他意见').fill('保持水平视角')
    await button(action).click()
    await button(action === '采用备选方案 1' ? '创建画布' : '确认本场警告').waitFor().catch(async error => {
      console.log(await page.locator('body').innerText(), (await send(controls)).approved_camera)
      throw error
    })
    const { history } = (await current()).runs[0]
    const expected = action === '同意建议' ? '保持原地，固定机位切近' : action === '提交意见' ? '保持水平视角' : '保持静止，切到近景'
    assert.ok(history.messages.some(item => item.role === 'user' && item.question_id === before.question.id && item.text.includes(expected)))
  }
  const state = await send(controls)
  assert.equal(state.approved_camera.direction, '保持静止，切到近景')
  assert.deepEqual(state.media_calls, [])
  assert.equal((await send(studio + '/chapters/door/canvases' + query)).pagination.total, 0)
} finally {
  await cleanup()
}
