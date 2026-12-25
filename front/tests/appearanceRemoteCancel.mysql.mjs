// 样本 O。真实 Worker 对本地受控远端任务发起创建、查询及取消。
import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

const vidu = !process.env.S05A3_KLING_ONLY
const { api, studio, origin, device, cleanup } = await storyRuntime({
  prefix: 's05a3_t37-', port: 28337, apiPort: 29337,
  env: { PORTRAIT_BROWSER_FIXTURE: '1', CHAPTER_IDENTITY_TEST: '1', PORTRAIT_CUTOVER: vidu ? 'vidu' : 'kling' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const project = await send(studio + '/projects', { id: crypto.randomUUID(), name: '潮汐', style: '真人都市' })
  const button = name => page.getByRole('button', { name, exact: true })
  const until = async read => {
    for (let i = 0; i < 180; i++) {
      if (await read()) return
      await page.waitForTimeout(150)
    }
    assert.fail(String(read))
  }
  const history = async portrait => {
    await page.goto(origin)
    await button('任务中心').click()
    await page.getByRole('dialog', { name: '任务中心' }).getByRole('button', { name: /历\s*史/ }).click()
    return page.getByRole('dialog', { name: '任务历史' }).getByRole('row').filter({ hasText: portrait ? '演员补图' : '外貌候选' }).first()
  }
  const actors = studio + '/entities/actor'
  const actor = await send(actors, { id: crypto.randomUUID(), project_id: project.id, name: '江涛', hair: '黑发' })
  const images = actors + '/' + actor.id + '/images'
  const submit = async portrait => {
    await page.goto(origin + '/projects/' + project.id + '?tab=actors')
    if (portrait) {
      await button(actor.name).first().click()
      await page.locator('input[value="江涛"]').waitFor()
      await button('直接补图').click()
      await page.getByRole('textbox', { name: '外貌要求', exact: true }).fill('黑发青年')
      await page.getByRole('combobox', { name: '视角 1' }).click()
      await page.locator('.ant-select-item-option:visible').getByText('侧面', { exact: true }).click()
    } else {
      await button('新建').first().click()
      await page.getByRole('button', { name: /^智能创建/ }).click()
      await page.getByRole('textbox', { name: '外貌要求' }).fill('青年短发，鼻梁有一颗小痣')
    }
    const posted = page.waitForResponse(r => r.request().method() === 'POST' &&
      (portrait ? r.url().includes('/actor-portraits/') : r.url().endsWith('/appearance-candidates')))
    await button(portrait ? '生成并补入档案' : '生成候选').click()
    const response = await posted
    assert.equal(response.status(), 201, await response.text())
    return response
  }
  const run = async (mode, status, notice, portrait = false) => {
    const before = await send(images)
    await send(controls, { media_hold: true, media_cancel_reply: mode })
    const response = await submit(portrait)
    const { data: { task_id } } = await response.json()
    const task = api + '/api/v1/film/tasks/' + task_id
    const read = () => send(task + '/result')
    await until(async () => (await read()).metadata.appearance_candidate.external_status === 'accepted')
    const remote = (await send(controls)).media_calls.findLast(c => c.submit).submit
    await until(async () => (await send(controls)).media_calls.some(c => c.poll === remote))
    const row = await history(portrait)
    const cancel = page.waitForResponse(r => r.url().endsWith('/' + task_id + '/cancel'))
    await row.getByRole('button', { name: /取\s*消/ }).click()
    const receipt = (await (await cancel).json()).data
    assert.ok(receipt.cancel_requested)
    assert.equal(receipt.effective_immediately, false)
    if (vidu) await until(async () => (await send(controls)).media_calls.some(c => c.cancel === remote))
    if (mode === 'accepted') {
      await until(async () => (await read()).remote_cancellation === 'accepted')
      await row.getByRole('button', { name: '查看结果' }).click()
      await page.getByRole('dialog', { name: '任务结果' }).getByText('远端取消已受理', { exact: false }).waitFor()
    }
    await send(controls, { media_hold: false })
    await until(async () => (await read()).status === 'cancelled')
    const result = await read()
    process.stdout.write(JSON.stringify({ task_id, receipt, status: result.remote_cancellation }) + '\n')
    assert.equal(result.remote_cancellation, status)
    assert.deepEqual(result.outputs, [])
    assert.equal((await send(task + '/cancel', {})).status, 'cancelled')
    const request = response.request()
    const replay = await page.request.post(request.url(), {
      headers: { 'Idempotency-Key': request.headers()['idempotency-key'] }, data: request.postDataJSON(),
    })
    assert.equal(replay.status(), 201, await replay.text())
    assert.equal((await replay.json()).data.task_id, task_id)
    assert.deepEqual(await send(images), before)
    const calls = (await send(controls)).media_calls
    assert.equal(calls.filter(c => c.cancel === remote).length, vidu ? 1 : 0)
    if (mode === 'lost' || mode === 'accepted') {
      assert.ok(calls.some(c => c.poll === remote && c.ready))
      assert.equal(result.metadata.appearance_candidate.external_status, 'succeeded')
    }
    const after = await history(portrait)
    await after.getByRole('button', { name: '查看结果' }).click()
    const detail = page.getByRole('dialog', { name: '任务结果' })
    await detail.getByText('#' + task_id, { exact: false }).waitFor()
    await detail.getByText(notice, { exact: false }).waitFor({ timeout: 3000 })
    if (portrait) await detail.getByText('已取消，不再补入档案').waitFor({ timeout: 3000 })
    await detail.getByText('已发出的请求可能产生费用。').waitFor({ timeout: 3000 })
  }
  if (vidu) {
    await run('confirmed', 'confirmed', '远端已取消')
    await run('lost', 'unconfirmed', '远端取消未确认')
    await send(controls, { media_hold: false })
    const completed = (await (await submit(true)).json()).data.task_id
    const original = api + '/api/v1/film/tasks/' + completed
    await until(async () => (await send(original + '/result')).status === 'succeeded')
    assert.equal((await send(original + '/cancel', {})).status, 'succeeded')
    assert.equal((await send(original + '/result')).outputs[0].delivery_status, 'published')
    assert.equal((await send(images)).items.filter(i => i.file_id).length, 1)
    await run('accepted', 'unconfirmed', '远端取消未确认', true)
  } else {
    await run('unsupported', 'unsupported', '远端不支持取消')
  }
  const { calls, media_calls } = await send(controls)
  assert.deepEqual(calls, [])
  assert.equal(media_calls.filter(c => c.submit).length, vidu ? 4 : 1)
  assert.equal(media_calls.filter(c => c.download).length, vidu ? 1 : 0)
  assert.equal(media_calls.filter(c => c.cancel).length, vidu ? 3 : 0)
  process.stdout.write(JSON.stringify({ project: project.id, actor: actor.id, media_calls, calls }) + '\n')
} finally {
  await cleanup()
}
