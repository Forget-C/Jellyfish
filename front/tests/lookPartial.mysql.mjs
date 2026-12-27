import assert from 'node:assert/strict'
import { storyboardRequests } from './browser-runtime.mjs'
import { storyRuntime } from './story-runtime.mjs'

const { api, studio, origin, device, cleanup } = await storyRuntime({
  env: { PORTRAIT_BROWSER_FIXTURE: '1', LOOK_ANGLE_FIXTURE: '1', LOOK_LIMITS: '1' },
  prefix: 's05a4_t38-', port: 25382, apiPort: 25383,
})
try {
  let page = await device({ locale: 'zh-CN', viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send: request } = storyboardRequests(page, controls)
  const send = (path, data) => request(studio + path, data)
  const project_id = crypto.randomUUID()
  await send('/projects', { id: project_id, name: '多角度核验', style: '真人都市' })
  const path = '/entities/character'
  const role = { id: crypto.randomUUID(), name: '林渡', description: '短发，绿色衬衣', project_id }
  await send(path, role)
  const entity = path + '/' + role.id

  await page.goto(origin + '/projects/' + project_id + '?tab=roles')
  const button = name => page.getByRole('button', { name, exact: true })
  page.setDefaultTimeout(20000)
  await button(role.name).click()
  await button('定妆照').click()
  await button('生成新套').click()
  await page.getByLabel('新套名称').fill('雨夜')
  await button('保存并配置生成').click()
  await page.getByLabel('本次附加要求').fill('保留银扣')
  const angles = page.getByRole('group', { name: '本次生成角度' })
  await angles.getByText('侧面').click()
  assert.equal(await angles.locator('input:checked').count(), 2)
  await angles.getByText('背面', { exact: true }).click()
  await page.getByRole('combobox', { name: '图片模型' }).press('ArrowDown')
  await page.locator('.ant-select-dropdown:visible').getByText('gpt-image-1-mini', { exact: true }).click()
  await request(controls, { media_hold: true, media_fail_next: true })
  const submitted = []
  page.on('request', r => {
    if (r.url().includes(entity + '/looks/') && r.url().endsWith('/tasks')) submitted.push(r.postDataJSON().view_angle)
  })
  await button('生成').last().click()
  const peer = await device({ locale: 'zh-CN', viewport: { width: 1440, height: 900 } })
  const { send: read } = storyboardRequests(peer, controls)
  const list = async () => (await read(studio + entity + '/looks?include_pending=true'))[0]
  const calls = async () => (await read(controls)).media_calls
  for (let i = 0; i < 100 && (await calls()).length < 3; i++) await peer.waitForTimeout(200)
  const pending = await list()
  process.stdout.write(JSON.stringify({ submitted, pending, calls: await calls() }) + '\n')
  assert.equal(pending.tasks.length, 3)
  assert.equal((await calls()).length, 3)
  assert.equal(pending.images.length, 0)
  assert.deepEqual(submitted, ['FRONT', 'LEFT', 'BACK'])
  await page.close()
  page = peer
  const reopen = async () => {
    await page.goto(origin + '/projects/' + project_id + '?tab=roles')
    await button(role.name).click()
    await button('定妆照').click()
  }
  await reopen()
  await button('重试此角度').waitFor()
  const running = submitted.map(angle => pending.tasks.find(t => t.view_angle === angle)).filter(t => t.status === 'running')
  assert.equal(running.length, 2)
  await read(controls, { media_hold: false, media_hold_prompts: [running[0].generation.execution_prompt] })
  await page.getByText('生成成功', { exact: true }).first().waitFor()
  const partial = await list()
  assert.deepEqual(partial.images.map(i => i.view_angle), [running[1].view_angle])
  const taskUrl = api + '/api/v1/film/tasks'
  const { items } = await read(taskUrl + '?project_id=' + project_id)
  const failed = pending.tasks.find(task => task.status === 'failed')
  assert.match(failed.error, /400/)
  for (const task of partial.tasks) {
    assert.ok(items.some(item => item.task_id === task.task_id && item.status === task.status && item.target_id === pending.id))
    await page.getByText(task.task_id, { exact: false }).first().waitFor()
  }
  assert.deepEqual((await read(studio + entity + '/looks'))[0].images, partial.images)
  await read(controls, { media_hold_prompts: [] })
  await page.getByText('生成成功', { exact: true }).nth(1).waitFor()
  const delivered = await list()
  assert.ok(partial.images[0].is_primary && partial.images[0].is_view_default)
  assert.deepEqual(delivered.images.find(i => i.is_primary), partial.images[0])
  await reopen()
  await button('重试此角度').click()
  const retry = page.waitForResponse(r => r.url().endsWith('/regeneration?mode=retry'))
  await button('确认生成新任务').click()
  const accepted = await retry
  assert.ok(accepted.ok(), await accepted.text())
  assert.ok(accepted.url().includes(failed.task_id))
  await page.getByText('生成成功', { exact: true }).nth(2).waitFor()
  await reopen()
  await page.getByText('生成成功', { exact: true }).nth(2).waitFor()
  const final = await list()
  const receipts = await calls()
  process.stdout.write(JSON.stringify({ partial, final, receipts }) + '\n')
  assert.equal(final.tasks.length, 4)
  assert.equal(final.images.length, 3)
  assert.equal(receipts.length, 4)
  assert.deepEqual(receipts[3].body, receipts[0].body)
  assert.equal(await button('重试此角度').count(), 0)
  for (const image of delivered.images) assert.deepEqual(final.images.find(i => i.id === image.id), image)
  for (const [index, call] of receipts.entries()) {
    if (!index) continue
    const task = final.tasks.find(t => t.status === 'succeeded' && t.generation.execution_prompt === call.body.prompt)
    const result = await read(taskUrl + '/' + task.task_id + '/result')
    assert.equal(result.look_basis.view_angle, task.view_angle)
    assert.equal(result.outputs[0].delivery_status, 'published')
    assert.equal(result.outputs[0].file_id, task.generation.file_id)
    const img = final.images.find(i => i.file_id === task.generation.file_id)
    assert.equal(img.view_angle, task.view_angle)
    assert.ok(img.is_view_default)
    const file = await page.request.get(studio + '/files/' + img.file_id + '/download')
    assert.equal((await file.body()).readUInt32BE(16), 81 + index)
  }
  // 已归档但目标写入失败，只能查回或补交，不能借重试入口重复生成。
  const source = partial.images[0]
  const endpoint = studio + entity + '/looks/' + pending.id + '/tasks'
  await read(controls, { media_hold: true })
  const { task_id: edit } = await read(endpoint, {
    request_id: crypto.randomUUID(), view_angle: source.view_angle, model_id: 'story-image-model',
    mode: 'edit', look_image_id: source.id, edit_instruction: '增加银扣',
  })
  for (let i = 0; i < 100 && (await calls()).length < 5; i++) await page.waitForTimeout(200)
  assert.equal((await calls()).length, 5)
  await read(controls, { media_hold: false, unavailable_media_key: 'generated/' + running[1].task_id + '/0' })
  const taskById = async id => (await list()).tasks.find(task => task.task_id === id)
  for (let i = 0; i < 100 && !(await taskById(edit)).delivery_status; i++) await page.waitForTimeout(200)
  await read(controls, { unavailable_media_key: null })
  const conflict = await taskById(edit)
  process.stdout.write(JSON.stringify({ conflict }) + '\n')
  assert.equal(conflict.delivery_status, 'conflicted')
  await reopen()
  await page.getByText(edit, { exact: false }).first().waitFor()
  assert.equal(await button('重试此角度').count(), 0)
  assert.deepEqual((await list()).images, final.images)
  assert.equal((await calls()).length, 5)

  // 另一次明确生成在供应商接收后丢失回执。重开仍须保留原任务等待核对。
  await read(controls, { media_submit_reply: 'lost' })
  const { task_id } = await read(endpoint, { model_id: 'story-image-model', view_angle: 'FRONT', actual_actor_id: null, request_id: crypto.randomUUID() })
  for (let i = 0; i < 60; i++) {
    if ((await list()).tasks.find(t => t.task_id === task_id)?.error) break
    await page.waitForTimeout(200)
  }
  await reopen()
  await page.getByText(task_id, { exact: false }).first().waitFor()
  const unknown = await read(taskUrl + '/' + task_id + '/result')
  process.stdout.write(JSON.stringify({ unknown }) + '\n')
  assert.equal(unknown.stage, 'submission_unknown')
  assert.equal(await button('重试此角度').count(), 0)
  await page.getByText(/外发受理未知，请先核实原任务/).first().waitFor()
  assert.equal((await calls()).length, 6)
} finally { await cleanup() }
