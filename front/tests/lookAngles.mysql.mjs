import assert from 'node:assert/strict'
import { storyboardRequests } from './browser-runtime.mjs'
import { storyRuntime } from './story-runtime.mjs'

const { api, studio, origin, device, cleanup } = await storyRuntime({
  env: { PORTRAIT_BROWSER_FIXTURE: '1', LOOK_ANGLE_FIXTURE: '1' },
  prefix: 's05a24-', port: 15124, apiPort: 18124,
})
try {
  const page = await device({ locale: 'zh-CN', viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send: request } = storyboardRequests(page, controls)
  const send = (path, data) => request(studio + path, data)
  const project_id = crypto.randomUUID()
  await send('/projects', { id: project_id, name: '档案照核验', style: '真人都市' })
  const path = '/entities/character'
  const role = { id: crypto.randomUUID(), name: '林渡', description: '短发，绿色衬衣', project_id }
  await send(path, role)
  const entity = path + '/' + role.id

  await page.goto(origin + '/projects/' + project_id + '?tab=roles')
  const button = name => page.getByRole('button', { name, exact: true })
  page.setDefaultTimeout(6000)
  await button(role.name).click()
  await button('定妆照').click()
  await button('生成新套').click()
  await page.getByLabel('新套名称').fill('雨夜')
  await button('保存并配置生成').click()
  const angles = page.getByRole('group', { name: '本次生成角度' })
  await angles.getByText('侧面').click()
  assert.equal(await angles.locator('input:checked').count(), 2)
  await request(controls, { media_fail_next: true })
  const list = async () => {
    const all = await send(entity + '/looks?include_pending=true')
    assert.equal(all.length, 1)
    return all[0]
  }
  const submissions = []
  page.on('request', r => {
    if (r.url().includes(entity + '/looks/') && r.url().endsWith('/tasks')) submissions.push(r.postDataJSON())
  })
  await button('生成').last().click()
  await page.getByText('生成失败', { exact: true }).first().waitFor({ timeout: 20000 })
  await page.getByText('生成成功', { exact: true }).first().waitFor({ timeout: 20000 })
  const initial = await list()
  const failed = initial.tasks.find(t => t.status === 'failed')
  const success = initial.tasks.find(t => t.status === 'succeeded')
  assert.ok(failed.error)
  assert.notEqual(failed.view_angle, success.view_angle)
  assert.equal(initial.images.length, 1)
  assert.equal(initial.images[0].view_angle, success.view_angle)
  assert.equal((await request(controls)).media_calls.length, 2)
  await page.reload()
  await button(role.name).click()
  await button('定妆照').click()
  await button('重试此角度').click()
  await button('确认生成新任务').click()
  await page.getByText('生成成功', { exact: true }).nth(1).waitFor({ timeout: 20000 })
  const after = await list()
  assert.equal(after.id, initial.id)
  assert.equal(after.images.length, 2)
  assert.ok(after.images.every(img => img.is_view_default))
  assert.deepEqual(after.images.find(img => img.is_primary), initial.images[0])
  assert.equal(submissions.length, 2)
  assert.equal(after.tasks[0].view_angle, failed.view_angle)
  assert.equal((await request(controls)).media_calls.length, 3)
  assert.equal(await button('重试此角度').count(), 0)

  // 明确另做一张同角度备选。丢弃首次回执，重开后只凭公开历史和原请求找回。
  const url = entity + '/looks/' + after.id + '/tasks'
  const body = { ...submissions.find(item => item.view_angle === failed.view_angle), request_id: crypto.randomUUID() }
  await request(controls, { media_hold: true })
  await (await page.request.post(studio + url, { data: body })).dispose()
  await page.reload()
  await button(role.name).click()
  await button('定妆照').click()
  await page.getByText('生成中', { exact: true }).first().waitFor({ timeout: 15000 })
  const pending = await list()
  assert.equal(pending.tasks.length, 4)
  const running = pending.tasks.find(task => task.status === 'running')
  const replay = await send(url, body)
  assert.equal(replay.task_id, running.task_id)
  assert.equal(replay.reused, true)
  const conflict = await page.request.post(studio + url, { data: { ...body, view_angle: 'BACK' } })
  assert.equal(conflict.status(), 409)
  await request(controls, { media_hold: false })
  await page.getByText('生成成功', { exact: true }).nth(2).waitFor({ timeout: 20000 })
  assert.equal((await send(url, body)).task_id, running.task_id)
  const final = await list()
  assert.equal(final.tasks.length, 4)
  assert.equal(final.images.length, 3)
  for (const img of after.images) assert.deepEqual(final.images.find(item => item.id === img.id), img)
  const calls = (await request(controls)).media_calls
  assert.equal(calls.length, 4)
  const ids = [success.task_id, after.tasks.find(task => task.status === 'succeeded' && task.view_angle === failed.view_angle).task_id, running.task_id]
  for (const [index, id] of ids.entries()) {
    const task = final.tasks.find(item => item.task_id === id)
    assert.equal(task.generation.execution_prompt, calls[index + 1].body.prompt)
    const result = await request(api + '/api/v1/film/tasks/' + id + '/result')
    assert.equal(result.outputs[0].delivery_status, 'published')
    const img = final.images.find(item => item.file_id === result.outputs[0].file_id)
    assert.equal(img.view_angle, task.view_angle)
    const file = await page.request.get(studio + '/files/' + img.file_id + '/download')
    assert.equal((await file.body()).readUInt32BE(16), 82 + index)
  }
  const other = await send(entity + '/looks/prepare', { name: '清晨', request_id: crypto.randomUUID() })
  const same = { ...body, request_id: crypto.randomUUID() }
  const attempts = await Promise.all([after, other].map(async look => {
    const peer = await device()
    return peer.request.post(studio + entity + '/looks/' + look.id + '/tasks', { data: same })
  }))
  assert.deepEqual(attempts.map(response => response.status()).sort(), [200, 409])
  for (let n = 0; n < 100 && (await request(controls)).media_calls.length < 5; n++) {
    await new Promise(resolve => setTimeout(resolve, 200))
  }
  assert.equal((await request(controls)).media_calls.length, 5)
  // 只延迟浏览器收取回执，首角度已受理后通过公开接口停用模型提供方。
  await button('生成新套').click()
  await page.getByLabel('新套名称').fill('局部受理')
  await button('保存并配置生成').click()
  await angles.getByText('侧面').click()
  const currentLook = async () => (await send(entity + '/looks?include_pending=true')).find(row => row.name === '局部受理')
  const endpoint = origin + new URL(studio).pathname + entity + '/looks/' + (await currentLook()).id + '/tasks'
  const { provider_id } = await request(api + '/api/v1/llm/models/story-image-model')
  const provider = api + '/api/v1/llm/providers/' + provider_id
  const network = await page.context().newCDPSession(page)
  await network.send('Network.enable')
  await network.send('Network.emulateNetworkConditionsByRule', { offline: false, matchedNetworkConditions: [
    { urlPattern: endpoint, latency: 3500, downloadThroughput: -1, uploadThroughput: -1 },
  ] })
  const begin = submissions.length
  await button('生成').last().click()
  for (let n = 0; n < 80 && !(await currentLook()).tasks.length; n++) {
    await new Promise(resolve => setTimeout(resolve, 50))
  }
  assert.equal((await currentLook()).tasks.length, 1)
  await request(provider, { status: 'disabled' }, 'PATCH')
  await page.getByText(/设定已保存，生成提交失败/).first().waitFor({ timeout: 16000 })
  await network.detach()
  const accepted = submissions[begin].view_angle
  const rejected = submissions[begin + 1].view_angle
  assert.notEqual(accepted, rejected)
  const checkbox = angles.getByRole('checkbox', { name: accepted === 'FRONT' ? '正面' : '侧面' })
  assert.ok(await checkbox.isDisabled())
  assert.ok(!await checkbox.isChecked())
  await request(provider, { status: 'active' }, 'PATCH')
  const retry = page.waitForResponse(response => response.url() === endpoint)
  await button('生成').last().click()
  assert.ok((await retry).ok())
  assert.deepEqual(submissions.slice(begin).map(item => item.view_angle), [accepted, rejected, rejected])
  assert.equal((await currentLook()).tasks.length, 2)
  console.log({ project_id, role: role.id, look: after.id, submissions, tasks: final.tasks })
} finally { await cleanup() }
