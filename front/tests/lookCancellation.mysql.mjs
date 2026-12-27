import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

const provider = process.env.LOOK_CANCEL_VIDU ? 'vidu' : 'kling'
const { api, studio, origin, device, cleanup } = await storyRuntime({
  prefix: 's05a4_t42-', port: provider === 'kling' ? 25422 : 25424, apiPort: provider === 'kling' ? 25423 : 25425,
  env: { PORTRAIT_BROWSER_FIXTURE: '1', CHAPTER_IDENTITY_TEST: '1', PORTRAIT_CUTOVER: provider },
})
const record = data => process.stdout.write(JSON.stringify(data) + '\n')
try {
  const browser = () => device({ viewport: { width: 1440, height: 900 } })
  const page = await browser()
  const peer = await browser()
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const project = await send(studio + '/projects', { id: crypto.randomUUID(), name: '潮汐', style: '真人都市' })
  const role = await send(studio + '/entities/character', {
    id: crypto.randomUUID(), project_id: project.id, name: '林渡', description: '巡夜人',
  })
  const url = studio + '/entities/character/' + role.id + '/looks'

  const button = (view, name) => view.getByRole('button', { name, exact: true })
  const open = async view => {
    await view.goto(origin + '/projects/' + project.id + '?tab=roles')
    await button(view, role.name).click()
    await button(view, '定妆照').click()
  }
  const submit = async name => {
    await open(page)
    await button(page, '生成新套').click()
    await page.getByLabel('新套名称').fill(name)
    await button(page, '保存并配置生成').click()
    await button(page, '预览提示词').click()
    const pending = page.waitForResponse(r => r.url().includes(role.id + '/looks/') && r.url().endsWith('/tasks'))
    await button(page, '生成').last().click()
    const response = await pending
    assert.ok(response.ok(), await response.text())
    return (await response.json()).data.task_id
  }
  const row = id => peer.getByRole('status').filter({ hasText: id })
  const control = data => send(controls, data)
  const task = id => api + '/api/v1/film/tasks/' + id
  const result = id => send(task(id) + '/result')
  const cancel = id => send(task(id) + '/cancel', {})
  const until = async predicate => {
    for (let i = 0; i < 160; i++) {
      if (await predicate()) return
      await page.waitForTimeout(150)
    }
    record(await control())
    assert.fail(String(predicate))
  }
  const details = async id => {
    await open(peer)
    await button(peer, (await result(id)).look_basis.look_name).and(peer.locator('button[aria-pressed]')).click()
    await button(row(id), '生成记录').click()
    await button(peer, '查看原任务').click()
    return peer.getByRole('dialog', { name: '任务结果' })
  }
  const media = async () => (await control()).media_calls
  const takeover = async () => {
    const subject = ['default', 'admin']
    await control({ hold_first_poll: true, media_hold: false })
    const id = await submit('接管')
    await until(async () => (await media()).some(call => call.held))
    const before = await result(id)
    assert.equal(before.status, 'running')
    const sent = await media()
    assert.equal(sent.length, 2)
    assert.equal(sent[0].submit, sent[1].poll)
    assert.equal(sent[0].body.contents[0].text, before.look_basis.execution_prompt)
    await control({ subject, restart_worker: 'takeover', unavailable_actions: ['execute'] })
    await until(async () => (await control()).unavailable_checks >= 2)
    assert.deepEqual(await media(), sent)
    await control({ subject })
    await until(async () => (await result(id)).status === 'succeeded')
    const delivered = await result(id)
    assert.equal(delivered.outputs.length, 1)
    assert.equal(delivered.outputs[0].delivery_status, 'published')
    const read = async () => (await send(url + '?include_pending=true'))[0]
    const original = await read()
    assert.deepEqual(original.images.map(image => image.file_id), [delivered.outputs[0].file_id])
    await control({ hold_first_poll: false })
    await until(async () => (await control()).late_worker_done)
    assert.deepEqual((await result(id)).outputs, delivered.outputs)
    assert.deepEqual((await read()).images, original.images)
    const receipts = await media()
    record({ before, delivered, receipts })
    assert.equal(receipts.length, 4)
    assert.equal(receipts[2].poll, sent[0].submit)
    assert.ok(receipts[1].returned)
    assert.equal(receipts[3].download, '/' + sent[0].submit + '.png')

    const edit = async instruction => (await send(url + '/' + original.id + '/tasks', {
      request_id: crypto.randomUUID(), view_angle: 'FRONT', model_id: 'story-image-model',
      mode: 'edit', look_image_id: original.images[0].id, edit_instruction: instruction,
    })).task_id
    await control({ media_hold: true })
    const conflict = await edit('增加银扣')
    await until(async () => (await media()).filter(call => call.submit).length === 2)
    await control({ unavailable_media_key: 'generated/' + id + '/0', media_hold: false })
    await until(async () => (await result(conflict)).status === 'succeeded')
    await control({ unavailable_media_key: null })
    assert.equal((await result(conflict)).outputs[0].delivery_status, 'conflicted')

    await control({ hold_first_poll: true })
    const late = await edit('增加腰带')
    await until(async () => (await media()).filter(call => call.held).length === 2)
    assert.equal((await cancel(late)).effective_immediately, false)
    await control({ restart_worker: 'takeover' })
    await until(async () => (await result(late)).status === 'cancelled')
    await control({ hold_first_poll: false })
    await until(async () => (await control()).late_worker_done)
    assert.deepEqual((await result(late)).outputs, [])
    assert.equal((await result(late)).remote_cancellation, 'unsupported')
    assert.ok((await media()).filter(call => call.held).every(call => call.returned))

    const source = studio + '/files/' + original.images[0].file_id
    const assertPendingInput = async taskId => {
      const { task_locations } = await send(source)
      assert.deepEqual(task_locations.filter(row => row.task_id === taskId),
        [{ task_id: taskId, role: 'input', state: 'unknown' }])
    }
    const unknown = []
    for (const reply of ['lost', 'missing']) {
      await control({ media_submit_reply: reply })
      const pending = await edit(reply === 'lost' ? '增加领花' : '增加袖扣')
      await until(async () => (await result(pending)).stage === 'submission_unknown')
      await assertPendingInput(pending)
      unknown.push(pending)
    }
    await control({ restart_worker: true })
    await until(async () => (await control()).restarts === 3)
    await open(peer)
    await button(row(conflict), '补交原套').waitFor()
    await row(late).getByText('已取消', { exact: true }).waitFor()
    await row(id).getByText('生成成功', { exact: true }).waitFor()
    for (const pending of unknown) {
      await assertPendingInput(pending)
      await row(pending).getByText('外发受理未知', { exact: false }).waitFor()
      assert.equal((await result(pending)).stage, 'submission_unknown')
      assert.equal(await row(pending).getByRole('button', { name: /重试|补交|取回|采用/ }).count(), 0)
    }
    const final = await read()
    const calls = await media()
    record({ final, calls, late: await result(late), unknown })
    assert.deepEqual(final.images, original.images)
    assert.equal(final.tasks.length, 5)
    assert.equal(calls.filter(call => call.submit).length, 5)
    assert.equal(calls.filter(call => call.download).length, 2)
    assert.deepEqual((await control()).calls, [])
  }
  const cancellation = async () => {
    await control({ pause_worker: true })
    const queued = await submit('未发')
    assert.equal((await result(queued)).status, 'queued')
    await page.goto(origin)
    await button(page, '任务中心').click()
    await page.getByRole('dialog', { name: '任务中心' }).getByRole('button', { name: /历\s*史/ }).click()
    const receipt = page.waitForResponse(r => r.url().endsWith('/' + queued + '/cancel'))
    await page.getByRole('dialog', { name: '任务历史' }).getByRole('button', { name: /取\s*消/ }).click()
    assert.equal((await (await receipt).json()).data.status, 'cancelled')
    await control({ pause_worker: false })
    record(await result(queued))
    assert.deepEqual((await control()).media_calls, [])
    await (await details(queued)).getByText('尚未发出请求').waitFor({ timeout: 4000 })

    await control({ media_hold: true, media_cancel_reply: 'confirmed' })
    const sent = await submit('已发')
    await until(async () => (await control()).media_calls.some(call => call.poll))
    assert.equal((await cancel(sent)).effective_immediately, false)
    await until(async () => (await result(sent)).status === 'cancelled')
    const stopped = await result(sent)
    record({ stopped, calls: (await control()).media_calls })
    assert.equal(stopped.remote_cancellation, 'confirmed')
    assert.deepEqual(stopped.outputs, [])
    const detail = await details(sent)
    await detail.getByText('远端已取消').waitFor({ timeout: 4000 })
    await detail.getByText('已发出的请求可能产生费用。').waitFor()
    const first = (await media())[0].submit
    assert.deepEqual((await media()).filter(call => call.cancel).map(call => call.cancel), [first])
    await control({ media_cancel_reply: 'lost' })
    const unconfirmed = await submit('取消待核')
    await until(async () => (await media()).some(call => call.poll && call.poll !== first))
    await cancel(unconfirmed)
    await until(async () => (await media()).filter(call => call.cancel).length === 2)
    await control({ media_hold: false })
    await until(async () => (await result(unconfirmed)).status === 'cancelled')
    assert.equal((await result(unconfirmed)).remote_cancellation, 'unconfirmed')
    await (await details(unconfirmed)).getByText('远端取消未确认', { exact: false }).waitFor()
    const receipts = await media()
    record({ unconfirmed, receipts })
    assert.ok(receipts.some(call => call.ready && call.poll === receipts.find(c => c.reply === 'lost').cancel))
    assert.deepEqual((await result(unconfirmed)).outputs, [])
    assert.deepEqual((await control()).calls, [])
    assert.equal(receipts.filter(call => call.submit).length, 2)
    assert.equal(receipts.filter(call => call.cancel).length, 2)
    assert.equal(receipts.filter(call => call.download).length, 0)
  }
  if (provider === 'kling') await takeover()
  else await cancellation()
} finally {
  await cleanup()
}
