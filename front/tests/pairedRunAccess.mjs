import assert from 'node:assert/strict'

// 先由原发起人完成一段，再独立核对下一次制作权限与既有结果。
export async function checkRunAccess({ page, b, read, send, controls, tasks, card, submitted, data, runtime }) {
  const subject = ['default', 'admin']
  const control = changes => send(controls, { subject, ...changes })
  const command = async () => {
    const preview = await read(b('/precheck'), { card_id: card })
    assert.equal(preview.can_run, true)
    return { request_id: crypto.randomUUID(), preview_token: preview.preview_token }
  }
  const denied = async (request, status) => {
    const response = await request
    assert.equal(response.status(), status)
    console.log('核权', new URL(response.url()).pathname, status)
  }
  const before = await read(tasks)
  const next = await command()
  await control({ subject: ['default', 'reader'] })
  assert.equal((await read(b())).id, data.canvas_id)
  await denied(page.request.post(b('/runs'), { data: next }), 403)
  await control({ denied_actions: ['execute'] })
  assert.deepEqual(await read(b('/run-receipt'), submitted), data)
  await denied(page.request.post(b('/run-selection'), { data: [{ ...next, card_id: card }] }), 403)
  for (const [scope, status] of [[{ denied_projects: ['canvas-project'] }, 403], [{ subject: ['other', 'admin'] }, 404]]) {
    await control(scope)
    await denied(page.request.get(b()), status)
    await denied(page.request.post(b('/run-receipt'), { data: submitted }), status)
    await denied(page.request.post(b('/runs'), { data: next }), status)
  }
  await control({ pause_worker: true })
  assert.deepEqual(await read(tasks), before)
  assert.deepEqual((await read(b('/runtime'))).runs, runtime.runs)
  assert.equal(await read(b('/run-receipt'), next), null)
  const until = async predicate => {
    for (let i = 0; i < 120; i++) {
      if (await predicate()) return
      await page.waitForTimeout(150)
    }
    assert.fail(String(predicate))
  }
  for (const stage of ['queued', 'claimed']) {
    await control({ pause_worker: true })
    const request = await command()
    const rival = { ...await command(), card_id: card }
    const accepted = await read(b('/runs'), request)
    assert.equal(accepted.task_ids.length, 1)
    const [id] = accepted.task_ids
    const [busy] = await read(b('/run-selection'), [rival])
    assert.equal(busy.status, 'busy')
    assert.equal(busy.receipt, null)
    assert.ok(busy.message.includes(accepted.run_id))
    const result = () => read(tasks + '/' + id + '/result')
    assert.equal((await result()).status, 'queued')
    if (stage === 'claimed') {
      await control({ hold_execution: id, allow_checks: 1, pause_worker: false })
      await until(async () => (await read(controls)).execution_checks === 2)
      assert.equal((await result()).stage, 'submitting')
    }
    await control({ denied_task: id, hold_execution: null, pause_worker: false })
    await until(async () => (await result()).status === 'failed')
    const failed = await result()
    assert.equal(failed.error_code, 'task_access_denied')
    assert.deepEqual(failed.outputs, [])
    assert.deepEqual(await read(b('/run-receipt'), request), accepted)
    const current = await read(b('/runtime'))
    const run = current.runs.find(r => r.id === accepted.run_id)
    assert.deepEqual(run.nodes.map(n => [n.task_id, n.status, n.outputs]), [[id, 'failed', []]])
    assert.deepEqual(current.current_outputs, runtime.current_outputs)
    console.log(stage, accepted.request_id, accepted.run_id, id, failed.error_code, rival.request_id)
  }
  await control({})
  const opened = page.waitForEvent('popup')
  await page.evaluate(() => { window.open('about:blank') })
  const other = await opened
  try {
    await other.goto(page.url())
    const take = other.getByRole('button', { name: '取得编辑权' })
    await take.waitFor({ timeout: 10000 })
    await control({ denied_actions: ['execute'] })
    await take.click()
    await page.getByText('此画布当前只读', { exact: true }).waitFor()
    await take.waitFor({ state: 'hidden' })
    await denied(other.request.post(b('/runs'), { data: next }), 403)
    await control({ subject: ['default', 'limited'], denied_actions: ['execute'] })
    await denied(other.request.post(b('/run-receipt'), { data: submitted }), 409)
    await denied(other.request.post(b('/runs'), { data: next }), 403)
  } finally {
    await other.close()
  }
  await control({})
  const final = await read(b('/runtime'))
  assert.equal(final.runs.length, 3)
  assert.deepEqual(final.runs.find(r => r.id === data.run_id), runtime.runs[0])
  assert.deepEqual(await read(b('/run-receipt'), submitted), data)
}
