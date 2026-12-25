import { assignActor, editLook } from './lookConfirmations.mjs'
import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await storyRuntime({
  env: { PORTRAIT_BROWSER_FIXTURE: '1' },
  prefix: 'jellyfish-s05a23-', port: 15123, apiPort: 18123,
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
  const create = (kind, name, project_id = id) => send(entities + kind, {
    id: crypto.randomUUID(), name, project_id,
  })
  const character = await create('character', '林渡')
  const role = entities + 'character/' + character.id
  const looks = role + '/looks'
  const picture = async (name, color) => {
    await page.setContent(`<body style="background:${color};font-size:40px">${name}</body>`)
    return { name: name + '.png', mimeType: 'image/png', buffer: await page.screenshot({ clip: { x: 0, y: 0, width: 300, height: 200 } }) }
  }
  const response = await page.request.post(looks, { multipart: {
    request_id: crypto.randomUUID(), name: '工装', view_angle: 'FRONT', file: await picture('工装', 'gray'),
  } })
  assert.ok(response.ok(), await response.text())
  const look = (await response.json()).data
  const reference = async (source_kind, resource, color, view_angle = 'FRONT') => {
    const file = await picture(resource.name + view_angle, color)
    const upload = await page.request.post(studio + '/files/upload', { multipart: { file } })
    assert.ok(upload.ok(), await upload.text())
    const file_id = (await upload.json()).data.id
    bytes.set(file_id, file.buffer)
    const member = await send(entities + source_kind + '/' + resource.id + '/images', { file_id, view_angle })
    return { file_id, role: ['character', 'actor'].includes(source_kind) ? 'identity' : source_kind,
      source_kind, source_id: resource.id, source_image_id: member.id, view_angle }
  }
  const actor = await create('actor', '江涛')
  const other = await create('actor', '吴凡')
  const profile = await reference('character', character, 'blue')
  const alternate = await reference('character', character, 'purple')
  const subject = await reference('actor', actor, 'yellow')
  const coat = await reference('costume', await create('costume', '大衣'), 'orange')
  const glasses = await reference('prop', await create('prop', '眼镜'), 'lime')
  const target = looks + '/' + look.id
  const saved = [profile, coat, glasses]
  await editLook(send, target, { references: saved, requirements: '雨夜' })
  await assignActor(send, role, other.id)
  await page.goto(origin + '/projects/' + id + '?tab=roles')
  const button = name => page.getByRole('button', { name, exact: true })
  page.setDefaultTimeout(7000)
  await button('林渡').click()
  await button('定妆照').click()
  await button('生成定妆照').click()
  await button('本次演员 · 未选角').click()
  await page.getByRole('radio', { name: actor.name, exact: true }).check()
  await button('确认选择').click()
  await button('本次演员 · 江涛').waitFor()
  assert.equal((await send(role)).default_actor_id, other.id)
  const instruction = page.getByLabel('本次附加要求')
  await instruction.fill('雪夜')
  await button('取消').last().click()
  await button('定妆照').click()
  await button('生成定妆照').click()
  await button('本次演员 · 江涛').waitFor()
  assert.equal(await instruction.inputValue(), '雪夜')
  await button('预览提示词').click()
  const prompt = await page.getByLabel('最终提示词').inputValue()
  for (const fragment of ['工装', '雨夜', '雪夜', '图 1：身份参考', '图 2：服装参考', '图 3：道具参考']) {
    assert.ok(prompt.includes(fragment), prompt)
  }
  const submit = async () => {
    const accepted = page.waitForResponse(r => r.url().endsWith('/tasks') && r.url().includes(look.id))
    await button('生成').last().click()
    return accepted
  }
  await send(controls, { unavailable_media_key: 'files/' + glasses.file_id + '.png' })
  const invalid = await submit()
  assert.equal(invalid.status(), 400, await invalid.text())
  assert.equal(await instruction.inputValue(), '雪夜')
  assert.deepEqual((await send(controls)).media_calls, [])
  await send(controls, { unavailable_media_key: null })
  const first = await submit()
  assert.ok(first.ok(), await first.text())
  const submitted = first.request().postDataJSON()
  assert.equal(submitted.actual_actor_id, actor.id)
  assert.equal(submitted.model_id, 'story-image-model')
  assert.deepEqual(submitted.references, saved)
  const task = (await first.json()).data.task_id
  await page.getByText('生成成功', { exact: true }).waitFor({ timeout: 20000 })
  const history = async () => (await send(looks + '?include_pending=true'))[0]
  const verify = async (taskId, index, actor, refs, prompt) => {
    const batch = await history()
    const record = batch.tasks.find(item => item.task_id === taskId)
    const input = record.generation
    assert.equal(record.view_angle, 'FRONT')
    assert.equal(input.actual_actor.id, actor.id)
    assert.equal(input.actual_actor.name, actor.name)
    assert.deepEqual(input.references, refs)
    assert.equal(input.execution_prompt, prompt)
    const result = await send(api + '/api/v1/film/tasks/' + taskId + '/result')
    assert.equal(result.outputs[0].delivery_status, 'published')
    assert.equal(result.outputs[0].file_id, input.file_id)
    const member = batch.images.find(image => image.file_id === input.file_id)
    assert.deepEqual(member.actual_actor, input.actual_actor)
    assert.equal(member.source, 'generation')
    const { path, body } = (await send(controls)).media_calls[index]
    assert.match(path, /images\/edits$/)
    assert.equal(body.prompt, prompt)
    assert.equal(body.model, 'gpt-image-1')
    assert.equal(body.model, input.model_name)
    assert.equal(body.n, 1)
    assert.match(prompt, /视角：正面。/)
    assert.equal(body.images.length, refs.length)
    body.images.forEach(({ image_url }, i) => {
      assert.ok(Buffer.from(image_url.split(',')[1], 'base64').equals(bytes.get(refs[i].file_id)))
    })
    const output = await page.request.get(studio + '/files/' + input.file_id + '/download')
    assert.ok(output.ok())
    assert.equal((await output.body()).readUInt32BE(16), index ? 64 : 72)
    console.log({ taskId, file: input.file_id, actor: actor.name, refs: refs.map(ref => ref.file_id) })
  }
  await verify(task, 0, actor, saved, prompt)
  await page.getByText('本图生成记录', { exact: true }).click()
  await page.getByRole('dialog', { name: '生成记录' }).getByText(prompt, { exact: true }).waitFor()
  const temporary = [subject, glasses, coat]
  await editLook(send, target, { requirements: '晴日' })
  const config = { references: temporary, model_id: 'story-image-model', view_angle: 'FRONT', additional_instruction: '金色背景' }
  const preview = await send(studio + '/generation-prompts/assets/draft/render', {
    ...config, asset_type: 'character', resource: { id: character.id, name: character.name, project_id: id }, look_id: look.id,
  })
  for (const fragment of ['晴日', '金色背景', '图 1：身份参考', '图 2：道具参考', '图 3：服装参考']) {
    assert.ok(preview.execution_prompt.includes(fragment), preview.execution_prompt)
  }
  await send(controls, { media_hold: true })
  const second = await send(target + '/tasks', { ...config, actual_actor_id: other.id, request_id: crypto.randomUUID() })
  await assignActor(send, role, actor.id)
  await send(role + '/images/' + alternate.source_image_id, { is_primary: true, is_view_default: true }, 'PATCH')
  await editLook(send, target, { requirements: '雾天' })
  await send(entities + 'actor/' + other.id, { name: '吴凡新名', expected_settings: { name: other.name } }, 'PATCH')
  await send(entities + 'prop/' + glasses.source_id, { name: '已改名眼镜' }, 'PATCH')
  await send(controls, { media_hold: false })
  await page.reload()
  await button('林渡').click()
  await button('定妆照').click()
  await page.getByText('本图生成记录', { exact: true }).nth(1).waitFor({ timeout: 20000 })
  assert.equal(await page.getByText('本图生成记录', { exact: true }).count(), 2)
  await verify(second.task_id, 1, other, temporary, preview.execution_prompt)
  await verify(task, 0, actor, saved, prompt)
  const final = await history()
  for (const task of final.tasks) assert.equal(task.generation.reference_names['prop:' + glasses.source_id], '眼镜')
  assert.equal(final.images.length, 3)
  assert.equal(final.images.find(item => item.source === 'upload').actual_actor, null)
  const portraits = (await send(role + '/images')).items
  assert.ok(portraits.some(item => item.file_id === alternate.file_id && item.is_primary && item.is_view_default))
  assert.equal(final.requirements, '雾天')
  assert.deepEqual(final.references, saved)
  assert.equal((await send(role)).default_actor_id, actor.id)
  assert.equal((await send(controls)).media_calls.length, 2)
} finally { await cleanup() }
