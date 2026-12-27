import { retryLookAngle } from './retryLookAngle.mjs'
import { assignActor } from './lookConfirmations.mjs'
import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await storyRuntime({
  env: { PORTRAIT_BROWSER_FIXTURE: '1', CHAPTER_IDENTITY_TEST: '1' },
  prefix: 's05a4_t31-', port: 25312, apiPort: 25313,
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const { id: project_id } = await send(studio + '/projects', {
    id: crypto.randomUUID(), name: crypto.randomUUID(), style: '真人都市',
  })
  const create = (kind, name) => send(studio + '/entities/' + kind, {
    id: crypto.randomUUID(), project_id, name, ...(kind === 'character' && { description: '巡夜人' }),
  })
  const a = await create('actor', '江涛')
  const b = await create('actor', '黄浩')
  const c = await create('actor', '张晨')
  const role = await create('character', '林渡')
  const entity = studio + '/entities/character/' + role.id
  await assignActor(send, entity, c.id)
  const looks = entity + '/looks'
  const bytes = new Map()
  const stage = async (color, actor) => {
    await page.setContent('<body style="background:' + color + '"></body>')
    const buffer = await page.screenshot({ clip: { x: 0, y: 0, width: 300, height: 200 } })
    const file = { name: color + '.png', mimeType: 'image/png', buffer }
    const response = await page.request.post(looks + '/uploads', { multipart: { file } })
    assert.ok(response.ok(), await response.text())
    const upload_id = (await response.json()).data
    bytes.set(upload_id, buffer)
    return { upload_id, view_angle: 'FRONT', actual_actor_id: actor?.id }
  }
  const save = (name, images) => send(looks + '/confirm-uploads', { name, images, request_id: crypto.randomUUID() })
  const mixed = await save('工装', [await stage('blue', b), await stage('green', a), await stage('red')])
  const button = name => page.getByRole('button', { name, exact: true })
  page.setDefaultTimeout(8000)
  page.setDefaultNavigationTimeout(60000)
  await page.goto(origin + '/projects/' + project_id + '?tab=roles')
  const open = async look => {
    await button(role.name).click()
    await button('定妆照').click()
    await page.locator('button[aria-pressed]').getByText(look.name, { exact: true }).click()
    await button('生成定妆照').click()
  }
  await assert.rejects(send(looks + '/' + mixed.id + '/tasks', {
    request_id: crypto.randomUUID(), view_angle: 'FRONT', model_id: 'story-image-model',
  }), /422/)
  await open(mixed)
  const generate = button('生成').last()
  await generate.waitFor()
  await button('本次演员 · 未选角').waitFor()
  assert.ok(await generate.isDisabled())
  const source = name => page.getByRole('checkbox', { name: '补图来源 · ' + name })
  await source(a.name).check()
  await source(b.name).check()
  assert.ok(await generate.isDisabled())
  await source(b.name).uncheck()
  await source(a.name).uncheck()
  const unknown = source('实际演员未记录')
  await unknown.check()
  assert.ok(await generate.isDisabled())
  await button('本次留空').click()
  const stale = mixed.images.find(x => !x.actual_actor)
  const path = looks + '/' + mixed.id
  await send(path + '/images/' + stale.id, undefined, 'DELETE')
  const rejected = page.waitForResponse(r => r.url().endsWith('/' + mixed.id + '/tasks'))
  await generate.click()
  assert.equal((await rejected).status(), 409)
  assert.deepEqual((await send(controls)).media_calls, [])
  await unknown.uncheck()
  await source(a.name).check()
  await button('本次演员 · 江涛').waitFor()
  await button('预览提示词').click()
  const prompt = await page.getByLabel('最终提示词').inputValue()
  await send(controls, { media_hold: true })
  const pending = page.waitForResponse(r => r.url().endsWith('/' + mixed.id + '/tasks'))
  await generate.click()
  const accepted = await pending
  assert.ok(accepted.ok(), await accepted.text())
  const selected = mixed.images.find(x => x.actual_actor?.id === a.id)
  assert.equal((await page.request.delete(path + '/images/' + selected.id)).status(), 409)
  await send(controls, { media_hold: false })
  assert.equal(accepted.request().postDataJSON().actual_actor_id, a.id)
  await page.getByText('生成成功', { exact: true }).first().waitFor({ timeout: 30000 })
  await page.reload()
  const [job] = (await send(looks + '?include_pending=true'))[0].tasks
  assert.equal(job.generation.actual_actor.id, a.id)
  const { media_calls } = await send(controls)
  assert.equal(media_calls.length, 1)
  const { body } = media_calls[0]
  assert.equal(body.prompt, prompt)
  assert.equal(body.images.length, 1)
  assert.ok(Buffer.from(body.images[0].image_url.split(',')[1], 'base64').equals(bytes.get(selected.id)))
  process.stdout.write(JSON.stringify({ mixed, job, body }) + '\n')
  assert.deepEqual(job.generation.supplement_sources, [{ image_id: selected.id, actor_id: a.id }])
  const current = (await send(looks)).find(x => x.id === mixed.id)
  assert.equal(current.images.length, 3)
  for (const old of mixed.images.filter(image => image.id !== stale.id)) {
    assert.deepEqual(current.images.find(image => image.id === old.id), old)
  }
  assert.equal((await send(entity)).description, role.description)
  assert.equal(current.images.find(x => x.file_id === job.generation.file_id).actual_actor.id, a.id)
  await button(role.name).click()
  await button('定妆照').click()
  await page.getByText('多人', { exact: true }).first().waitFor()
  const blank = await save('夜班', [await stage('orange')])
  const explicit = await save('晨雾', [await stage('pink')])
  for (const [look, actor, count] of [[blank, null, 2], [explicit, b, 3]]) {
    await page.goto(origin + '/projects/' + project_id + '?tab=roles')
    await open(look)
    await unknown.check()
    assert.ok(await generate.isDisabled())
    if (actor) {
      await button('本次演员 · 未选角').click()
      await page.getByRole('radio', { name: actor.name, exact: true }).check()
      await button('确认选择').click()
    } else await button('本次留空').click()
    await button('预览提示词').click()
    const preview = await page.getByLabel('最终提示词').inputValue()
    const submitted = page.waitForResponse(r => r.url().endsWith('/' + look.id + '/tasks'))
    await generate.click()
    const response = await submitted
    assert.ok(response.ok(), await response.text())
    assert.equal(response.request().postDataJSON().actual_actor_id, actor?.id ?? null)
    await page.getByText('生成成功', { exact: true }).first().waitFor({ timeout: 30000 })
    await page.reload()
    const result = (await send(looks + '?include_pending=true')).find(x => x.id === look.id)
    const [old] = look.images
    assert.deepEqual(result.images.find(x => x.id === old.id), old)
    assert.equal(result.images.length, 2)
    const member = result.images.find(x => x.id !== old.id)
    assert.equal(member.actual_actor?.id, actor?.id)
    const [task] = result.tasks
    assert.equal(task.generation.file_id, member.file_id)
    assert.equal(task.generation.actual_actor?.id, actor?.id)
    assert.equal((await send(entity)).default_actor_id, c.id)
    const runtime = await send(controls)
    assert.deepEqual(runtime.calls, [])
    assert.equal(runtime.media_calls.length, count)
    const sent = runtime.media_calls.at(-1).body
    assert.equal(sent.images.length, 1)
    assert.equal(sent.prompt, preview)
    assert.equal(sent.prompt, task.generation.execution_prompt)
    assert.equal(sent.model, 'gpt-image-1')
    assert.equal(sent.n, 1)
    assert.ok(Buffer.from(sent.images[0].image_url.split(',')[1], 'base64').equals(bytes.get(old.id)))
    process.stdout.write(JSON.stringify({ result, sent }) + '\n')
  }
  // 等待交付期间补记原成员演员。文件仍在，但原核对的人选已变化。
  const original = blank.images[0]
  const target = looks + '/' + blank.id
  await send(controls, { media_hold: true })
  const { task_id } = await send(target + '/tasks', {
    request_id: crypto.randomUUID(), model_id: 'story-image-model', view_angle: 'LEFT', actual_actor_id: null,
    references: [{ file_id: original.file_id, role: 'design' }],
    supplement_sources: [{ image_id: original.id, actor_id: null }],
  })
  for (let i = 0; i < 100 && (await send(controls)).media_calls.length < 4; i++) await page.waitForTimeout(150)
  await send(target + '/images/' + original.id + '/actor', { actor_id: a.id }, 'PUT')
  await send(controls, { media_hold: false })
  const currentTask = async () => (await send(looks + '?include_pending=true')).find(row => row.id === blank.id)
    .tasks.find(task => task.task_id === task_id)
  for (let i = 0; i < 100 && !(await currentTask()).delivery_status; i++) await page.waitForTimeout(150)
  const stopped = await currentTask()
  process.stdout.write(JSON.stringify({ stopped }) + '\n')
  assert.equal(stopped.delivery_status, 'conflicted')
  const delivery = target + '/tasks/' + task_id + '/delivery?file_id=' + stopped.archived_file_id
  assert.equal((await page.request.post(delivery)).status(), 409)
  assert.equal((await send(controls)).media_calls.length, 4)
  assert.equal((await send(looks)).find(row => row.id === blank.id).images.length, 2)
  await retryLookAngle({ device, controls, looks, look: mixed, action: 'append', input: {
    actual_actor_id: a.id, references: [{ file_id: selected.file_id, role: 'design' }],
    supplement_sources: [{ image_id: selected.id, actor_id: a.id }],
  } })
} finally { await cleanup() }
