import { assignActor, editLook } from './lookConfirmations.mjs'
import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await storyRuntime({
  env: { PORTRAIT_BROWSER_FIXTURE: '1', CHAPTER_IDENTITY_TEST: '1', LOOK_LIMITS: '1' },
  prefix: 's05a4_t36-', port: 25362, apiPort: 25363,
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
  const identities = studio + '/projects/' + id + '/story-identities'
  const chapter = await send(studio + '/chapters', {
    id: crypto.randomUUID(), project_id: id, index: 0, title: '归来', raw_text: '青年林渡遇见了老年的自己。',
  })
  await send(identities, {
    request_id: crypto.randomUUID(), expected_revision: 0,
    attributes: { display_name: '林渡', identification: '巡夜人', kind: 'person' },
  })
  const story = () => Promise.all([send(identities), send(studio + '/chapters/' + chapter.id)])
  const before = await story()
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
  const role = (name, actor) => send(entities + 'character', { id: crypto.randomUUID(), project_id: id,
    name, description: '巡夜人', default_actor_id: actor.id })
  const young = await role('林渡', copy)
  const actorBefore = await send(actors + '/' + copy.id)
  const button = name => page.getByRole('button', { name, exact: true })
  page.setDefaultTimeout(15000)
  page.setDefaultNavigationTimeout(45000)
  const start = async (character, name, actor = copy) => {
    await page.goto('about:blank')
    await page.goto(origin + '/projects/' + id + '?tab=roles')
    await button(character.name).click()
    await button('定妆照').click()
    await button('生成新套').click()
    await page.getByLabel('新套名称').fill(name)
    await button('保存并配置生成').click()
    await button('移除参考：' + actor.name).waitFor()
  }
  await start(young, '青年')
  const preview = async () => {
    await button('预览提示词').click()
    return page.getByLabel('最终提示词').inputValue()
  }
  const fields = { 本次演员外貌: '外观三十岁', 本次角色要求: '二十岁巡夜人', 本次造型说明: '黑短发', 本次附加要求: '年轻化' }
  for (const [label, value] of Object.entries(fields)) await page.getByLabel(label, { exact: true }).fill(value)
  const prompt = await preview()
  for (const value of Object.values(fields)) assert.ok(prompt.includes(value), prompt)
  assert.ok(!prompt.includes('保持同一人物的年龄'))
  const path = character => entities + 'character/' + character.id
  const submit = async (character, name, actor, expected, text) => {
    const pending = page.waitForResponse(r => r.url().includes(character.id + '/looks/') && r.url().endsWith('/tasks'))
    await button('生成').last().click()
    const response = await pending
    assert.ok(response.ok(), await response.text())
    const input = response.request().postDataJSON()
    if (name === '老年') assert.ok(input.expected_render_id)
    assert.equal(input.model_id, 'story-image-model')
    assert.equal(input.view_angle, 'FRONT')
    assert.equal(input.actual_actor_id, actor.id)
    assert.deepEqual(input.references.map(ref => [ref.file_id, ref.role]), expected)
    const task = (await response.json()).data.task_id
    await page.getByText('生成成功', { exact: true }).first().waitFor({ timeout: 30000 })
    await page.reload()
    await button(character.name).click()
    await button('定妆照').click()
    const target = (await send(path(character) + '/looks?include_pending=true')).find(row => row.name === name)
    assert.equal(target.tasks.length, 1)
    assert.equal(target.images.length, 1)
    assert.equal(target.tasks[0].task_id, task)
    const record = target.tasks[0].generation
    assert.deepEqual(record.references, input.references.map(ref =>
      ({ source_kind: null, source_id: null, source_image_id: null, ...ref })))
    assert.equal(record.execution_prompt, text)
    assert.equal(record.file_id, target.images[0].file_id)
    assert.equal(target.images[0].actual_actor.id, actor.id)
    assert.equal(target.images[0].view_angle, 'FRONT')
    const { body } = (await send(controls)).media_calls.at(-1)
    assert.equal(body.model, 'gpt-image-1')
    assert.equal(body.prompt, text)
    assert.equal(body.n, 1)
    assert.equal(body.images.length, expected.length)
    body.images.forEach((image, i) => assert.ok(Buffer.from(image.image_url.split(',')[1], 'base64').equals(bytes.get(expected[i][0]))))
    process.stdout.write(JSON.stringify({ task, input, body, target }) + '\n')
    const result = await send(api + '/api/v1/film/tasks/' + task + '/result')
    const basis = result.look_basis
    assert.equal(basis.character_id, character.id)
    assert.equal(basis.character_name, character.name)
    assert.equal(basis.look_id, target.id)
    assert.equal(basis.look_name, name)
    assert.equal(basis.action, 'create')
    assert.equal(basis.actual_actor.id, actor.id)
    assert.equal(basis.view_angle, input.view_angle)
    assert.equal(basis.execution_prompt, body.prompt)
    assert.equal(basis.model_name, body.model)
    assert.equal(basis.count, body.n)
    assert.deepEqual(basis.reference_file_ids, expected.map(([file]) => file))
    assert.deepEqual(basis.references, record.references)
    if (name === '青年') {
      await button('本图生成记录').click()
      await button('查看原任务').click()
      const detail = page.getByRole('dialog', { name: '任务结果' })
      await detail.getByText(input.additional_instruction, { exact: true }).waitFor()
      assert.ok((await detail.innerText()).includes(task))
      assert.match(await detail.locator('img[src*="' + main.file_id + '"]').first().getAttribute('alt'), /^身份参考/)
    }
    return { task, basis, file: target.images[0].file_id }
  }
  await button('收起提示词预览').click()
  const angles = page.getByRole('group', { name: '本次生成角度' })
  await angles.getByText('侧面').click()
  assert.ok(await button('收起提示词预览').isVisible(), '新增角度须重新核对')
  await angles.getByText('侧面').click()
  assert.equal(await page.getByLabel('最终提示词').inputValue(), prompt)
  await submit(young, '青年', copy, [[main.file_id, 'identity']], prompt)
  const source = await role('小安', copy)
  const loanUrl = path(young) + '/looks/borrowed'
  const borrow = async (purpose, color) => {
    const file = await picture(purpose, color)
    const result = await page.request.post(path(source) + '/looks', { multipart: {
      request_id: crypto.randomUUID(), name: purpose, view_angle: 'FRONT', file,
    } })
    assert.ok(result.ok(), await result.text())
    const look = (await result.json()).data
    const [image] = look.images
    bytes.set(image.file_id, file.buffer)
    await send(loanUrl, { source_character_id: source.id, look_id: look.id, image_id: image.id, file_id: image.file_id, purpose })
    return image.file_id
  }
  const loan = await borrow('发髻', 'gold')
  await borrow('未选袖口', 'black')
  const resource = async (kind, name, color) => {
    const item = await send(entities + kind, { id: crypto.randomUUID(), name })
    const file = await picture(name, color)
    const upload = await page.request.post(studio + '/files/upload', { multipart: { file } })
    const file_id = (await upload.json()).data.id
    bytes.set(file_id, file.buffer)
    await send(entities + kind + '/' + item.id + '/images', { file_id, view_angle: 'FRONT' })
    return file_id
  }
  const coat = await resource('costume', '大衣', 'pink')
  const glasses = await resource('prop', '眼镜', 'lime')
  await start(young, '老年')
  const choose = async purpose => {
    await button('添加参考图片').click()
    await page.getByRole('menuitem', { name: '选择参考' + purpose }).click()
  }
  await choose('主体')
  await button('选择参考资源 张晨').click()
  await button('正面 #' + main.id).click()
  await button('侧面 #' + side.id).click()
  await button('应用参考').click()
  await choose('主体')
  await page.locator('.resource-reference-toolbar').getByText('资产库', { exact: true }).click()
  await button('选择参考资源 张晨').click()
  await button('正面 #' + front.id).click()
  await button('应用参考').click()
  await page.getByRole('checkbox', { name: /发髻/ }).check()
  for (const [kind, name] of [['服装', '大衣'], ['道具', '眼镜']]) {
    await choose(kind)
    await button('选择参考资源 ' + name).click()
    await button('应用参考').click()
  }
  await button('前移 5').click()
  await page.getByLabel('本次附加要求').fill('老年化，雨夜')
  const rendered = page.waitForResponse(r => r.url().endsWith('/assets/draft/render'))
  const aged = await preview()
  const response = await rendered
  const draft = response.request().postDataJSON()
  const { render_id } = (await response.json()).data
  const { references } = draft
  const submitUrl = path(young) + '/looks/' + draft.look_id + '/tasks'
  const rejected = async (url, data, status, reason) => {
    const result = await page.request.post(url, { data })
    const message = await result.text()
    process.stdout.write(JSON.stringify({ status: result.status(), message }) + '\n')
    assert.equal(result.status(), status, message)
    assert.match(message, reason)
  }
  for (const change of [
    { references: [{ ...references[0], file_id: main.file_id, source_image_id: main.id, view_angle: 'FRONT' }, ...references.slice(1)] },
    { references: [...references].reverse() },
    { additional_instruction: '新要求' },
    { view_angle: 'LEFT' },
  ]) {
    await rejected(submitUrl, { request_id: crypto.randomUUID(), actual_actor_id: copy.id,
      expected_render_id: render_id, model_id: draft.model_id, references, view_angle: draft.view_angle,
      additional_instruction: draft.additional_instruction, ...change }, 409, /重新预览/)
  }
  const restricted = await page.request.patch(api + '/api/v1/llm/models/single-image', { data: {
    capability_profile: { image_modes: { edit: {
      max_reference_images: 1, look_angles: ['FRONT'], look_reference_roles: ['identity'],
    } } },
  } })
  assert.ok(restricted.ok(), await restricted.text())
  const limits = [
    [{ model_id: 'single-image', references: [references[3]] }, 422, /不支持.*道具/],
    [{ model_id: 'single-image', references: [references[0]], view_angle: 'LEFT' }, 422, /不支持.*视角/],
    [{ view_angle: 'DETAIL' }, 422, /视角/],
    [{ references: [references[0], { ...references[1], source_image_id: side.id }] }, 400, /第 2 张.*重新选择/],
    [{ references: [{ ...references[0], role: 'layout' }] }, 400, /第 1 张.*用途/],
    [{ model_id: 'single-image' }, 422, /最多.*1.*5/],
  ]
  const checks = await Promise.allSettled(limits.map(([change, status, reason]) =>
    rejected(response.url(), { ...draft, ...change }, status, reason)))
  for (const check of checks) if (check.status === 'rejected') throw check.reason
  const selectModel = async name => {
    await page.getByRole('combobox', { name: '图片模型' }).press('ArrowDown')
    await page.locator('.ant-select-dropdown:visible').getByText(name, { exact: true }).click()
  }
  await selectModel('gpt-image-1-mini')
  await page.getByText(/最多.*1.*5/).first().waitFor()
  assert.ok(await button('生成').last().isDisabled())
  assert.equal(await page.getByLabel('本次附加要求').inputValue(), '老年化，雨夜')
  await rejected(submitUrl, { request_id: crypto.randomUUID(), actual_actor_id: copy.id,
    model_id: 'single-image', references, view_angle: 'FRONT' }, 422, /最多.*1.*5/)
  assert.equal((await send(controls)).media_calls.length, 1)
  await selectModel('gpt-image-1')
  assert.equal(await page.getByLabel('最终提示词').inputValue(), aged)
  await page.getByText('生成参数', { exact: true }).click()
  const params = await page.getByRole('region', { name: '生成参数' }).innerText()
  assert.match(params, /gpt-image-1/)
  assert.match(params, /正面.*1 张/)
  for (const part of ['图 1：身份参考', '图 2：身份参考', '图 3：设计参考', '图 4：道具参考', '图 5：服装参考', '图 3 造型参考：发髻']) {
    assert.ok(aged.includes(part), aged)
  }
  assert.ok(aged.includes('老年化，雨夜') && aged.includes('发髻') && !aged.includes('未选袖口'), aged)
  const archive = await submit(young, '老年', copy, [[side.file_id, 'identity'], [front.file_id, 'identity'], [loan, 'design'], [glasses, 'prop'], [coat, 'costume']], aged)
  assert.deepEqual(await send(actors + '/' + copy.id), actorBefore)
  assert.equal((await send(path(young))).description, '巡夜人')
  assert.equal((await send(loanUrl)).length, 2)
  const looks = await send(path(young) + '/looks')
  assert.deepEqual(looks.map(item => item.name).sort(), ['青年', '老年'].sort())
  assert.ok(looks.every(item => !item.description && !item.requirements && item.images[0].actual_actor.id === copy.id))

  const older = await role('老年林渡', copy)
  await start(older, '同一演员')
  await submit(older, '同一演员', copy, [[main.file_id, 'identity']], await preview())
  const alternate = await create('江涛', id)
  const portrait = await photo(alternate, 'green', 'FRONT')
  await assignActor(send, path(older), alternate.id)
  await start(older, '另一演员', alternate)
  await submit(older, '另一演员', alternate, [[portrait.file_id, 'identity']], await preview())
  assert.equal((await send(path(young))).default_actor_id, copy.id)
  assert.equal((await send(path(older))).default_actor_id, alternate.id)
  const cast = Object.fromEntries((await send(path(older) + '/looks')).map(item => [item.name, item.images[0].actual_actor.id]))
  assert.deepEqual(cast, { 同一演员: copy.id, 另一演员: alternate.id })
  assert.deepEqual(await story(), before)
  const history = path(young) + '/looks?include_pending=true'
  const taskUrl = api + '/api/v1/film/tasks/' + archive.task + '/result'
  await assignActor(send, path(young), alternate.id)
  await send(actors + '/' + copy.id, { name: '张晨新名', expected_settings: { name: copy.name } }, 'PATCH')
  await editLook(send, path(young) + '/looks/' + archive.basis.look_id, { name: '旧雨夜', description: '改成雪夜' })
  const reopen = async () => {
    await page.reload()
    await button('林渡').click()
    await button('定妆照').click()
    await page.locator('button[aria-pressed]').getByText('旧雨夜', { exact: true }).click()
    await page.locator('img[src*="' + archive.file + '"]').first().waitFor()
  }
  await reopen()
  assert.equal((await send(path(young))).default_actor_id, alternate.id)
  assert.equal((await send(history)).find(row => row.id === archive.basis.look_id).description, '改成雪夜')
  assert.deepEqual((await send(taskUrl)).look_basis, archive.basis)
  await button('本图生成记录').click()
  await button('查看原任务').click()
  const dialog = page.getByRole('dialog', { name: '任务结果' })
  await dialog.getByRole('button', { name: '查看资料 · 张晨新名' }).waitFor()
  await dialog.getByText('林渡 · 老年 · 生成新套 · 正面', { exact: true }).waitFor()
  await dialog.getByText(aged, { exact: true }).waitFor()
  const images = dialog.locator('img[alt^="参考"], img[alt^="造型参考"], img[alt^="身份参考"]')
  assert.deepEqual(await images.evaluateAll(rows => rows.map(row => row.alt.split(' ')[0])),
    ['身份参考', '身份参考', '造型参考', '参考道具', '参考服装'])
  for (const [i, file] of archive.basis.reference_file_ids.entries()) {
    await images.nth(i).locator('..').click()
    const preview = page.locator('.ant-image-preview-img')
    await preview.waitFor()
    const url = await preview.getAttribute('src')
    assert.ok(url.includes(file))
    assert.deepEqual(await (await page.request.get(url)).body(), bytes.get(file))
    await page.keyboard.press('Escape')
    await preview.waitFor({ state: 'hidden' })
  }
  await send(controls, { subject: ['default', 'reader'] })
  await reopen()
  assert.equal(await button('本图生成记录').count(), 0)
  const shared = await send(taskUrl)
  assert.equal(shared.outputs[0].file_id, archive.file)
  assert.equal(shared.look_basis, undefined)
  assert.ok((await page.request.get(studio + '/files/' + archive.file + '/download')).ok())
  const readOnly = await send(history)
  assert.ok(readOnly.every(row => row.tasks.every(task => !task.generation)))
  for (const value of [aged, side.file_id, glasses, '老年化，雨夜']) {
    assert.ok(!JSON.stringify([shared, readOnly]).includes(value))
  }
  process.stdout.write(JSON.stringify({ archive, shared }) + '\n')
  assert.equal((await send(controls)).media_calls.length, 4)
  assert.deepEqual((await send(controls)).calls, [])
} finally { await cleanup() }
