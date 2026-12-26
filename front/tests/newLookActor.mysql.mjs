import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await storyRuntime({
  env: { PORTRAIT_BROWSER_FIXTURE: '1', CHAPTER_IDENTITY_TEST: '1' },
  prefix: 's05a4_t27-', port: 25272, apiPort: 25273,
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
  const review = ({ id, file_id, view_angle, is_primary, is_view_default }) =>
    ({ id, file_id, view_angle, is_primary, is_view_default })
  const copy = await send(actors + '/image-source', { id: crypto.randomUUID(), project_id: id,
    name: '张晨', source_id: library.id, expected_actor_fields: {}, expected_profile_images: [review(front)] })
  const [main] = (await send(actors + '/' + copy.id + '/images')).items.filter(row => row.file_id)
  assert.notEqual(main.file_id, front.file_id)
  bytes.set(main.file_id, bytes.get(front.file_id))
  const side = await photo(copy, 'coral', 'LEFT')
  const character = await send(entities + 'character', { id: crypto.randomUUID(), project_id: id,
    name: '林渡', description: '巡夜人', default_actor_id: copy.id })
  const other = await send(actors, { id: crypto.randomUUID(), project_id: id, name: '江涛', hair: '卷发' })
  const alternate = await photo(other, 'green', 'FRONT')
  const uncast = await send(entities + 'character', { id: crypto.randomUUID(), project_id: id,
    name: '小安', description: '巡夜人' })
  const button = name => page.getByRole('button', { name, exact: true })
  page.setDefaultTimeout(20000)
  const make = async (name, role, actor, image) => {
    const entity = entities + 'character/' + role.id
    await page.goto('about:blank')
    await page.goto(origin + '/projects/' + id + '?tab=roles')
    await button(role.name).click()
    await button('定妆照').click()
    await button('生成新套').click()
    await page.getByLabel('新套名称').fill(name)
    await button('保存并配置生成').click()
    await page.getByText(role.name + ' · 定妆照 · ' + name, { exact: true }).waitFor()
    const initial = role === character ? copy : null
    const current = actor => button('本次演员 · ' + (actor?.name ?? '未选角'))
    await current(initial).waitFor()
    if (initial) await button('移除参考：张晨').waitFor()
    if (initial !== actor) {
      await current(initial).click()
      await page.getByRole('radio', { name: actor?.name ?? '未选角', exact: true }).check()
      await button('确认选择').click()
      await current(actor).waitFor()
    }
    if (actor === copy) {
      await button('添加参考图片').click()
      await page.getByRole('menuitem', { name: '选择参考主体' }).click()
      await button('选择参考资源 张晨').click()
      await button('正面 #' + main.id).click()
      await button('侧面 #' + side.id).click()
      await button('应用参考').click()
    }
    if (actor === other) {
      await button('移除参考：江涛').waitFor()
      await page.getByRole('checkbox', { name: /卷发/ }).check()
    }
    assert.equal(await page.getByRole('button', { name: /^移除参考：/ }).count(), image ? 1 : 0)
    await page.getByLabel('本次附加要求').fill('深色工装')
    await button('预览提示词').click()
    const prompt = await page.getByLabel('最终提示词').inputValue()
    for (const part of [name, '巡夜人', '深色工装']) assert.ok(prompt.includes(part), prompt)
    assert.equal(prompt.includes('卷发'), actor === other)
    const index = (await send(controls)).media_calls.length
    const pending = page.waitForResponse(r => r.url().includes(role.id + '/looks/') && r.url().endsWith('/tasks'))
    await button('生成').last().click()
    const accepted = await pending
    assert.ok(accepted.ok(), await accepted.text())
    const input = accepted.request().postDataJSON()
    const refs = image ? [{ file_id: image.file_id, source_kind: 'actor', source_id: actor.id,
      source_image_id: image.id, role: 'identity', view_angle: image.view_angle }] : []
    assert.deepEqual(input.references, refs)
    assert.equal(input.actual_actor_id, actor?.id ?? null)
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
    assert.equal(member.actual_actor?.id, actor?.id)
    assert.equal((await send(entity)).default_actor_id ?? null, initial?.id ?? null)
    const calls = (await send(controls)).media_calls
    assert.equal(calls.length, index + 1)
    const { body } = calls[index]
    assert.equal(body.prompt, prompt)
    assert.equal(body.model, record.model_name)
    assert.equal(body.model, 'gpt-image-1')
    assert.equal(body.n, 1)
    assert.equal(body.images?.length ?? 0, refs.length)
    if (image) assert.ok(Buffer.from(body.images[0].image_url.split(',')[1], 'base64').equals(bytes.get(image.file_id)))
    process.stdout.write(JSON.stringify({ name, task, target: target.id, actor: actor?.id ?? null,
      file: member.file_id, input, prompt, body }) + '\n')
  }
  await make('雨夜', character, copy, side)
  await make('清晨', character, other, alternate)
  await make('午后', character, null, null)
  // 小安已明确保存林渡的定妆图，未选入本次时图片和用途都不能进入请求。
  const loanUrl = entities + 'character/' + uncast.id + '/looks/borrowed'
  const source = (await send(entities + 'character/' + character.id + '/looks')).find(row => row.name === '雨夜')
  const [image] = source.images
  await send(loanUrl, { source_character_id: character.id, look_id: source.id, image_id: image.id,
    file_id: image.file_id, purpose: '袖口针脚' })
  const loans = await send(loanUrl)
  assert.equal(loans[0].file_id, image.file_id)
  await make('黄昏', uncast, null, null)
  assert.deepEqual(await send(loanUrl), loans)
  assert.ok(!(await send(controls)).media_calls[3].body.prompt.includes('袖口针脚'))
  process.stdout.write(JSON.stringify({ loans }) + '\n')
  assert.equal((await send(controls)).media_calls.length, 4)
  const formal = async () => Promise.all([character, uncast].map(role => send(entities + 'character/' + role.id + '/looks')))
  const before = await formal()
  await page.goto(origin + '/projects/' + id + '?tab=actors')
  await button('新建').first().click()
  await page.getByRole('button', { name: /^智能创建/ }).click()
  await page.getByRole('textbox', { name: '外貌要求' }).fill('短发，鼻梁有痣')
  const pending = page.waitForResponse(r => r.url().endsWith('/appearance-candidates') && r.request().method() === 'POST')
  await button('生成候选').click()
  const { data: { task_id } } = await (await pending).json()
  await page.getByText('已归档，待采用', { exact: true }).waitFor()
  const result = await send(api + '/api/v1/film/tasks/' + task_id + '/result')
  assert.equal(result.outputs[0].delivery_reason, 'appearance_candidate')
  assert.deepEqual(await formal(), before)
  assert.equal((await send(controls)).media_calls.length, 5)
  process.stdout.write(JSON.stringify({ candidate: task_id }) + '\n')
} finally { await cleanup() }
