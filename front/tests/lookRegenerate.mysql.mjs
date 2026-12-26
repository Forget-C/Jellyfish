import { editLook } from './lookConfirmations.mjs'
import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await storyRuntime({
  env: { PORTRAIT_BROWSER_FIXTURE: '1' },
  prefix: 's05a4_t40-', port: 25405, apiPort: 25406,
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
  const role = (name, actor) => send(entities + 'character', { id: crypto.randomUUID(), project_id: id,
    name, description: '巡夜人', default_actor_id: actor.id })
  const young = await role('林渡', copy)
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
  const history = entities + 'character/' + young.id + '/looks'
  const read = async () => (await send(history + '?include_pending=true'))[0]
  await button('生成').last().click()
  await page.getByText('生成成功', { exact: true }).first().waitFor({ timeout: 30000 })
  const original = await read()
  const [task] = original.tasks
  const result = id => send(api + '/api/v1/film/tasks/' + id + '/result')
  const initial = await result(task.task_id)
  const file = studio + '/files/' + task.archived_file_id
  const usage = (await send(file)).usage_count
  await send(actors + '/' + copy.id + '/images/' + side.id, { is_primary: true, expected_choice: {
    file_id: side.file_id, view_angle: 'LEFT', primary: main.id,
  } }, 'PATCH')
  await send(actors + '/' + copy.id, { name: '晨风', expected_settings: { name: copy.name } }, 'PATCH')
  await editLook(send, history + '/' + original.id, { description: '雪夜长袍' })
  await page.reload()
  await button('林渡').click()
  await button('定妆照').click()
  await button('本图生成记录').click()
  await button('查看原任务').click()
  const dialog = page.getByRole('dialog', { name: '新任务预览' })
  page.on('response', async response => {
    if (response.url().includes('/regeneration')) process.stdout.write(await response.text() + '\n')
  })
  await button('按原参数再生').click()
  await dialog.getByText(prompt, { exact: true }).waitFor()
  assert.equal((await send(controls)).media_calls.length, 1)
  await button('确认生成新任务').click()
  await dialog.waitFor({ state: 'hidden' })
  const waitCount = async count => {
    for (let retry = 0; retry < 100; retry++) {
      const target = await read()
      if (target.images.length === count) return target
      await new Promise(resolve => setTimeout(resolve, 200))
    }
    assert.fail(JSON.stringify(await read()))
  }
  const second = await waitCount(2)
  assert.notEqual(second.tasks[0].task_id, task.task_id)
  const { media_calls } = await send(controls)
  assert.deepEqual(media_calls[1].body, media_calls[0].body)
  assert.ok(Buffer.from(media_calls[1].body.images[0].image_url.split(',')[1], 'base64').equals(bytes.get(main.file_id)))
  assert.equal((await send(file)).usage_count, usage)
  assert.deepEqual((await result(task.task_id)).look_basis, initial.look_basis)
  process.stdout.write(JSON.stringify({ original, second, media_calls }) + '\n')
  const url = history + '/' + original.id + '/tasks/' + task.task_id + '/regeneration'
  const stale = await send(url + '/preview?mode=latest', {})
  assert.ok(stale.basis.execution_prompt.includes('雪夜长袍'))
  assert.ok(!stale.basis.execution_prompt.includes('黑短发'))
  await editLook(send, history + '/' + original.id, { description: '雨夜长衫' })
  const request = { request_id: crypto.randomUUID(), render_id: stale.render_id }
  await assert.rejects(send(url + '?mode=latest', request), /409/)
  await assert.rejects(send(url + '?mode=original', request), /409/)
  await assert.rejects(send(url + '?mode=latest', { ...request, references: [] }), /422/)
  await send(controls, { unavailable_media_key: 'files/' + main.file_id + '.png' })
  await button('按原参数再生').click()
  await page.getByText(/第 1 张参考图不可用，请重新选择/).first().waitFor()
  await send(controls, { unavailable_media_key: null })
  await button('按最新资料再生').click()
  await dialog.getByText(/雨夜长衫/).first().waitFor()
  assert.ok((await dialog.innerText()).includes('晨风'))
  assert.equal((await send(controls)).media_calls.length, 2)
  const latestPrompt = await dialog.locator('h4 + p').innerText()
  const accepted = page.waitForResponse(r => r.url().endsWith('/regeneration?mode=latest'))
  await button('确认生成新任务').click()
  const response = await accepted
  assert.ok(response.ok(), await response.text())
  const again = await send(response.url(), response.request().postDataJSON())
  assert.equal(again.task_id, (await response.json()).data.task_id)
  assert.equal(again.reused, true)
  await waitCount(3)
  await page.reload()
  await button('林渡').click()
  await button('定妆照').click()
  await page.getByRole('status').filter({ hasText: again.task_id }).first().waitFor()
  const final = await read()
  assert.equal(new Set(final.tasks.map(item => item.task_id)).size, 3)
  assert.equal(new Set(final.images.map(item => item.file_id)).size, 3)
  assert.deepEqual(final.images.find(item => item.id === original.images[0].id), original.images[0])
  assert.deepEqual(final.tasks.find(item => item.task_id === task.task_id), task)
  assert.equal((await send(file)).usage_count, usage)
  const runtime = await send(controls)
  assert.deepEqual(runtime.calls, [])
  assert.equal(runtime.media_calls.length, 3)
  const { body } = runtime.media_calls[2]
  assert.equal(body.prompt, latestPrompt)
  assert.notEqual(body.prompt, prompt)
  assert.deepEqual(body.images, media_calls[0].body.images)
  assert.equal(body.model, media_calls[0].body.model)
  assert.equal(body.n, 1)
  const latest = (await result(again.task_id)).look_basis
  assert.equal(latest.execution_prompt, latestPrompt)
  assert.equal(latest.actual_actor.name, '晨风')
  assert.deepEqual(latest.reference_file_ids, [main.file_id])
  process.stdout.write(JSON.stringify({ latest, final, body }) + '\n')
} finally { await cleanup() }
