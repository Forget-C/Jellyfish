import assert from 'node:assert/strict'
import { storyboardRequests } from './browser-runtime.mjs'

/** 在新浏览器核对失败角度的原始依据，确认后只多一次相同实收。 */
export async function retryLookAngle({ device, controls, looks, look, input, action, correct }) {
  const page = await device()
  const { send } = storyboardRequests(page, controls)
  const target = looks + '/' + look.id
  const calls = async () => (await send(controls)).media_calls
  const start = (await calls()).length
  const wait = async (id, status) => {
    for (let i = 0; i < 120; i++) {
      const row = (await send(looks + '?include_pending=true')).find(item => item.id === look.id)
      const task = row.tasks.find(item => item.task_id === id)
      if (task?.status === status) return task
      await page.waitForTimeout(200)
    }
    assert.fail(id + ' did not reach ' + status)
  }
  await send(controls, { media_fail_next: true })
  const { task_id } = await send(target + '/tasks', {
    model_id: 'story-image-model', view_angle: 'FRONT', request_id: crypto.randomUUID(), ...input,
  })
  const original = await wait(task_id, 'failed')
  const endpoint = target + '/tasks/' + task_id + '/regeneration'
  const preview = endpoint + '/preview?mode=retry'
  const { basis, render_id } = await send(preview, {})
  assert.equal(basis.action, action)
  assert.equal(basis.execution_prompt, original.generation.execution_prompt)
  assert.deepEqual(basis.supplement_sources, input.supplement_sources ?? [])
  assert.equal((await calls()).length, start + 1)
  const body = { request_id: crypto.randomUUID(), render_id }
  if (correct) {
    await send(target + '/images/' + input.look_image_id + '/angle', correct, 'PUT')
    await assert.rejects(send(endpoint + '?mode=retry', body), /422/)
    assert.equal((await calls()).length, start + 1)
    return
  }
  const accepted = await send(endpoint + '?mode=retry', body)
  const result = await wait(accepted.task_id, 'succeeded')
  assert.equal(result.delivery_status, 'published')
  assert.deepEqual(result.generation.supplement_sources, basis.supplement_sources)
  assert.equal((await send(endpoint + '?mode=retry', body)).task_id, accepted.task_id)
  const receipts = (await calls()).slice(start)
  assert.equal(receipts.length, 2)
  assert.deepEqual(receipts[1].body, receipts[0].body)
  process.stdout.write(JSON.stringify({ basis, result, receipts }) + '\n')
}
