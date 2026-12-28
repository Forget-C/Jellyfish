import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'

export async function checkOutputs({ page, api, studio, read, send, output, button, first, looks, controls, empty,
  generate, project, open, uploaded, before, dialog }) {
  const control = data => send(controls, data)
  const list = () => read(looks + '?include_pending=true')
  const look = async () => (await list()).find(item => item.id === empty.id)
  const calls = async () => (await control()).media_calls.slice(before.media_calls.length)
  const result = id => read(api + '/api/v1/film/tasks/' + id + '/result')
  const capture = name => page.screenshot({ path: output + '/' + name + '.png' })
  const wait = async condition => {
    for (let i = 0; i < 120; i++) {
      if (await condition()) return
      await page.waitForTimeout(200)
    }
    assert.fail(JSON.stringify(await look()))
  }
  const angles = dialog.getByRole('group', { name: '本次生成角度' })
  await angles.getByText('侧面').click()
  await angles.getByText('背面', { exact: true }).click()
  await button('预览提示词').click()
  await dialog.getByText(/共 3 张/).waitFor()
  await wait(() => generate.isEnabled())
  await capture('preview')
  await control({ media_hold: true, media_fail_next: true })
  // 中断最后一张受理回执，先从原套查证每个任务，避免整组重发。
  const receipts = []
  await page.route('**/' + empty.id + '/tasks', async route => {
    const response = await route.fetch()
    const body = await response.json()
    console.log(JSON.stringify({ body, input: route.request().postDataJSON() }))
    receipts.push(body.data.task_id)
    if (receipts.length === 3) await route.abort()
    else await route.fulfill({ response })
  })
  await generate.click()
  await wait(async () => receipts.length === 3 && (await calls()).length === 3)
  const pending = await look()
  assert.deepEqual(pending.tasks.map(t => t.task_id).sort(), [...receipts].sort())
  const held = pending.tasks.filter(t => t.status === 'running')
  assert.equal(held.length, 2)
  await page.getByLabel('本次附加要求').fill('尚未提交的金色背景')
  await capture('interrupted')
  await page.evaluate(() => { localStorage.clear(); sessionStorage.clear() })
  await page.goto('about:blank')
  await control({ media_hold: false, media_hold_prompts: [held[0].generation.execution_prompt] })
  await wait(async () => (await look()).images.length === 1)
  await control({ unavailable_media_key: 'files/' + uploaded + '.png', media_hold_prompts: [] })
  await wait(async () => (await look()).tasks.every(t => ['succeeded', 'failed'].includes(t.status)))
  await control({ unavailable_media_key: null })
  const partial = await look()
  console.log(JSON.stringify({ partial }))
  const failed = partial.tasks.find(t => t.status === 'failed')
  const conflict = partial.tasks.find(t => t.delivery_status === 'conflicted')
  assert.ok(conflict?.archived_file_id)
  assert.equal(partial.images.length, 1)
  for (const task of partial.tasks) {
    const detail = await result(task.task_id)
    assert.equal(detail.status, task.status)
    assert.equal(detail.look_basis.look_id, empty.id)
    assert.equal(detail.outputs?.[0]?.file_id ?? null, task.archived_file_id ?? null)
    assert.ok((await calls()).some(c => c.body.prompt === detail.look_basis.execution_prompt))
  }
  const reopen = async () => {
    await page.goto('about:blank')
    await page.goto(project + '?tab=chapters&canvases=' + first.plan.chapter_id)
    await button(first.plan.name).click()
    const claim = button('接管方案')
    await claim.or(page.locator('button[aria-label^="选用定妆照"]:enabled')).first().waitFor()
    if (await claim.isVisible()) await claim.click()
    await open()
    await button('生成记录').first().click()
  }
  await reopen()
  const row = task => page.getByRole('status').filter({ hasText: task.task_id })
  await row(failed).getByText('生成失败').waitFor()
  await row(conflict).getByText('已归档，未写入套别').waitFor()
  await row(held[1]).getByText('生成成功').waitFor()
  assert.doesNotMatch(JSON.stringify(partial), /尚未提交的金色背景/)
  assert.doesNotMatch(await page.locator('body').innerText(), /尚未提交的金色背景/)
  await capture('partial')
  const archived = conflict.archived_file_id
  const base = looks + '/' + empty.id + '/tasks/'
  const delivery = base + conflict.task_id + '/delivery?file_id=' + archived
  const adopt = base + conflict.task_id + '/adopt'
  const target = (await list()).find(item => item.name === '试妆')
  const file = studio + '/files/' + archived
  const subject = ['default', 'admin']
  const action = (task, name) => row(task).getByRole('button', { name, exact: true })
  assert.equal((await read(file)).usage_count, 0)
  await action(conflict, '另行采用').click()
  assert.ok(await button('确认采用').isDisabled())
  await page.getByLabel('目标套别').selectOption(target.id)
  await capture('adopt')
  const body = { file_id: archived, request_id: crypto.randomUUID(), target_look_id: target.id }
  for (const denied of ['execute', 'update']) {
    await control({ subject, denied_actions: [denied] })
    assert.equal((await page.request.post(delivery)).status(), 403)
    assert.equal((await page.request.post(adopt, { data: body })).status(), 403)
  }
  await control({ subject: ['default', 'artist'], denied_projects: [project.split('/').at(-1)] })
  for (const path of [looks, file + '/download', api + '/api/v1/film/tasks/' + conflict.task_id + '/result']) {
    assert.ok([403, 404].includes((await page.request.get(path)).status()), path)
  }
  await control({ subject })
  assert.equal((await read(file)).usage_count, 0)
  const accepted = page.waitForResponse(r => r.url().endsWith(new URL(adopt).pathname))
  await button('确认采用').click()
  assert.ok((await accepted).ok())
  assert.equal((await read(file)).usage_count, 1)
  assert.deepEqual((await look()).images, partial.images)
  await reopen()
  await action(conflict, '补交原套').click()
  await button('确认补交').click()
  await wait(async () => (await look()).images.length === 2)
  assert.equal((await read(file)).usage_count, 2)
  assert.equal((await calls()).length, 3)
  await reopen()
  assert.equal(await button('重试此角度').count(), 1)
  await action(failed, '重试此角度').click()
  await button('确认生成新任务').waitFor()
  await capture('retry')
  await control({ subject, denied_actions: ['execute'] })
  const retry = () => page.waitForResponse(r => r.url().endsWith('/regeneration?mode=retry') && r.request().method() === 'POST')
  const denied = retry()
  await button('确认生成新任务').click()
  assert.equal((await denied).status(), 403)
  await control({ subject })
  assert.equal((await calls()).length, 3)
  const permitted = retry()
  await button('确认生成新任务').click()
  const response = await permitted
  assert.ok(response.ok(), await response.text())
  const newId = (await response.json()).data.task_id
  await wait(async () => (await look()).images.length === 3)
  const final = await look()
  const received = await calls()
  assert.equal(received.length, 4)
  assert.deepEqual(received[3].body, received[0].body)
  assert.equal(final.tasks.length, 4)
  assert.equal(final.tasks.find(t => t.task_id === newId).view_angle, failed.view_angle)
  assert.equal(new Set(final.images.map(i => i.file_id)).size, 3)
  assert.equal(new Set(final.images.map(i => i.view_angle)).size, 3)
  assert.ok((await list()).find(item => item.id === target.id).images.some(i => i.file_id === archived))
  for (const task of final.tasks.filter(t => t.status === 'succeeded')) {
    const detail = await result(task.task_id)
    assert.equal(detail.outputs.length, 1)
    assert.equal(detail.outputs[0].delivery_status, 'published')
    const id = detail.outputs[0].file_id
    assert.equal(final.images.find(i => i.view_angle === task.view_angle).file_id, id)
    const bytes = await (await page.request.get(studio + '/files/' + id + '/download')).body()
    assert.equal(createHash('sha256').update(bytes).digest('hex'),
      received.findLast(c => c.body.prompt === detail.look_basis.execution_prompt).digest)
  }
  await reopen()
  await row({ task_id: newId }).getByText('生成成功').waitFor()
  assert.equal(await button('重试此角度').count(), 0)
  assert.deepEqual(await read(first.target), first.plan)
  await capture('final')
  console.log(JSON.stringify({ final, received }))
}
