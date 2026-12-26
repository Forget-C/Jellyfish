import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await storyRuntime({
  env: { PORTRAIT_BROWSER_FIXTURE: '1', CHAPTER_IDENTITY_TEST: '1' },
  prefix: 's05a4_t11-', port: 25112, apiPort: 25113,
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const bytes = new Map()
  const project = () => send(studio + '/projects', {
    id: crypto.randomUUID(), name: crypto.randomUUID(), style: '真人都市',
  })
  const { id } = await project()
  const entities = studio + '/entities/'
  const picture = async (name, color) => {
    await page.setContent(`<body style="background:${color};font-size:40px">${name}</body>`)
    return { name: name + '.png', mimeType: 'image/png', buffer: await page.screenshot({ clip: { x: 0, y: 0, width: 300, height: 200 } }) }
  }
  const actors = entities + 'actor'
  const create = (name, project_id) => send(actors, { id: crypto.randomUUID(), name, project_id })
  const photo = async (actor, color, view_angle) => {
    const file = await picture(actor.name, color)
    const upload = await page.request.post(studio + '/files/upload', { multipart: { file } })
    assert.ok(upload.ok(), await upload.text())
    const file_id = (await upload.json()).data.id
    bytes.set(file_id, file.buffer)
    return send(actors + '/' + actor.id + '/images', { file_id, view_angle })
  }
  const library = await create('张晨')
  const front = await photo(library, 'blue', 'FRONT')
  const side = await photo(library, 'coral', 'LEFT')
  const foreign = await create('外地', (await project()).id)
  const other = await photo(foreign, 'orange', 'FRONT')
  const actor = await create('江涛', id)
  await photo(actor, 'green', 'FRONT')
  const role = await send(entities + 'character', { id: crypto.randomUUID(), project_id: id,
    name: '林渡', description: '巡夜人', default_actor_id: actor.id })
  const entity = entities + 'character/' + role.id
  const state = () => Promise.all([entity, actors + '?project_id=' + id, actors + '/' + library.id + '/images',
    entity + '/images'].map(url => send(url)))
  const before = await state()
  const original = studio + '/files/' + side.file_id
  const uses = (await send(original)).usages
  const foreignUrl = studio + '/files/' + other.file_id + '/download'
  assert.ok((await page.request.get(foreignUrl)).ok())
  for (const person of [foreign, library]) {
    await assert.rejects(send(entity + '/default-actor', { actor_id: person.id, expected_actor_id: actor.id }, 'PUT'), /422/)
  }
  const name = '雨夜'
  const button = name => page.getByRole('button', { name, exact: true })
  page.setDefaultTimeout(15000)
  const visitLibrary = async () => {
    await page.goto(origin + '/assets?tab=actor')
    await page.getByRole('link', { name: '张晨', exact: true }).click()
    await page.locator('input[value="张晨"]').waitFor()
    assert.deepEqual(await (await page.request.get(original + '/download')).body(), bytes.get(side.file_id))
  }
  await visitLibrary()
  await page.goto(origin + '/projects/' + id + '?tab=roles')
  await button(role.name).click()
  await button('定妆照').click()
  await button('生成新套').click()
  await page.getByLabel('新套名称').fill(name)
  await button('保存并配置生成').click()
  await page.getByText(role.name + ' · 定妆照 · ' + name, { exact: true }).waitFor()

  const choose = async () => {
    await button('本次演员 · 江涛').click()
    await button('借库图试妆').click()
    await button('选择参考资源 张晨').click()
    await button('正面 #' + front.id).click()
    await button('侧面 #' + side.id).click()
    await page.getByText(side.file_id, { exact: true }).waitFor()
    await page.locator('.reference-picture').filter({ hasText: side.id }).locator('.ant-image').click()
    await page.locator('.ant-image-preview-img').waitFor()
    await page.keyboard.press('Escape')
  }
  await choose()
  await button('返回生成').click()
  await button('本次演员 · 江涛').waitFor()
  assert.deepEqual(await state(), before)
  assert.deepEqual((await send(original)).usages, uses)
  await choose()
  await button('仅本次外貌参考').click()
  await button('本次演员 · 未选角').waitFor()
  assert.deepEqual(await state(), before)
  assert.deepEqual((await send(original)).usages, uses)
  assert.equal((await send(controls)).media_calls.length, 0)
  await page.getByLabel('本次附加要求').fill('深色工装')
  await button('预览提示词').click()
  const prompt = await page.getByLabel('最终提示词').inputValue()
  for (const part of [name, '巡夜人', '深色工装']) assert.ok(prompt.includes(part), prompt)
  const index = (await send(controls)).media_calls.length
  const pending = page.waitForResponse(r => r.url().includes(role.id + '/looks/') && r.url().endsWith('/tasks'))
  await button('生成').last().click()
  const accepted = await pending
  assert.ok(accepted.ok(), await accepted.text())
  const input = accepted.request().postDataJSON()
  const refs = [{ file_id: side.file_id, source_kind: 'actor', source_id: library.id,
    source_image_id: side.id, role: 'identity', view_angle: side.view_angle }]
  assert.deepEqual(input.references, refs)
  assert.equal(input.actual_actor_id, null)
  assert.equal(input.model_id, 'story-image-model')
  const task = (await accepted.json()).data.task_id
  await page.getByText('生成成功', { exact: true }).first().waitFor({ timeout: 30000 })
  await page.reload()
  await button(role.name).click()
  await button('定妆照').click()
  const looks = await send(entity + '/looks?include_pending=true')
  const target = looks.find(item => item.name === name)
  assert.ok(accepted.url().endsWith('/' + target.id + '/tasks'))
  assert.equal(target.tasks[0].task_id, task)
  const record = target.tasks[0].generation
  assert.deepEqual(record.references, refs)
  assert.equal(record.execution_prompt, prompt)
  assert.ok(looks.every(item => item.images.length === 1 && item.tasks.length === 1))
  const member = target.images[0]
  assert.equal(member.file_id, record.file_id)
  assert.deepEqual(member.actual_actor, record.actual_actor)
  assert.equal(member.actual_actor?.id, undefined)
  assert.equal((await send(entity)).default_actor_id ?? null, actor.id)
  const calls = (await send(controls)).media_calls
  assert.equal(calls.length, index + 1)
  const { body } = calls[index]
  assert.equal(body.prompt, prompt)
  assert.equal(body.model, record.model_name)
  assert.equal(body.model, 'gpt-image-1')
  assert.equal(body.n, 1)
  assert.equal(body.images?.length ?? 0, refs.length)
  assert.ok(Buffer.from(body.images[0].image_url.split(',')[1], 'base64').equals(bytes.get(side.file_id)))
  await visitLibrary()
  const reject = (ref, status) => assert.rejects(send(accepted.url(), {
    ...input, request_id: crypto.randomUUID(), references: [ref],
  }), status)
  await reject({ ...refs[0], source_image_id: front.id }, /400/)
  const foreignRef = { ...refs[0], source_id: foreign.id, source_image_id: other.id,
    file_id: other.file_id, view_angle: other.view_angle }
  await reject(foreignRef, /400/)
  await reject({ file_id: other.file_id, role: 'identity' }, /403/)
  await send(controls, { subject: ['default', 'member'], denied_projects: [foreign.project_id] })
  assert.ok([403, 404].includes((await page.request.get(foreignUrl)).status()))
  await reject(foreignRef, /400|403|404/)
  await send(controls, { subject: ['default', 'admin'], denied_projects: [] })
  assert.equal((await send(controls)).media_calls.length, 1)
  assert.deepEqual(await send(entity + '/looks?include_pending=true'), looks)
  process.stdout.write(JSON.stringify({ name, task, target: target.id, actor: null,
    file: member.file_id, input, prompt, body }) + '\n')
  assert.deepEqual(await state(), before)
} finally { await cleanup() }
