import { selectImage, assignActor, editLook } from './lookConfirmations.mjs'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await storyRuntime({
  env: { PORTRAIT_BROWSER_FIXTURE: '1', CHAPTER_IDENTITY_TEST: '1', LOOK_ANGLE_FIXTURE: '1', RECORD_IMAGE_DIGEST: '1' },
  prefix: 's05a4_t41-', port: 25412, apiPort: 25413,
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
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
    const image = await send(actors + '/' + actor.id + '/images', { file_id, view_angle })
    return { ...image, bytes: file.buffer }
  }
  const original = await create('江涛', id)
  const replacement = await create('张晨', id)
  const replacementAlbum = actors + '/' + replacement.id + '/images'
  const initialAlbum = await send(replacementAlbum)
  assert.ok(initialAlbum.items.every(image => !image.file_id))
  const green = await photo(original, 'green', 'FRONT')
  const role = await send(entities + 'character', { id: crypto.randomUUID(), project_id: id,
    name: '林渡', description: '巡夜人', default_actor_id: original.id })
  const entity = entities + 'character/' + role.id
  const looks = entity + '/looks'
  const upload = async (color, view_angle) => {
    const file = await picture(view_angle, color)
    const response = await page.request.post(looks + '/uploads', { multipart: { file } })
    assert.ok(response.ok(), await response.text())
    return { upload_id: (await response.json()).data, view_angle, actual_actor_id: original.id }
  }
  const save = (name, images) => send(looks + '/confirm-uploads', { name, images, request_id: crypto.randomUUID() })
  const work = await save('工装', [await upload('cyan', 'FRONT')])
  const dinner = await save('晚宴', [await upload('gold', 'FRONT')])
  const target = looks + '/' + work.id
  await editLook(send, target, { description: '银色纽扣' })
  const button = name => page.getByRole('button', { name, exact: true })
  const select = name => page.locator('button[aria-pressed]').getByText(name, { exact: true }).click()
  page.setDefaultTimeout(12000)
  page.setDefaultNavigationTimeout(30000)
  const open = async () => {
    await page.goto(origin + '/projects/' + id + '?tab=roles')
    await button(role.name).click()
    await button('定妆照').click()
    await select('工装')
  }
  const waitFor = async read => {
    for (let attempt = 0; attempt < 150; attempt++) {
      const value = await read()
      if (value) return value
      await page.waitForTimeout(150)
    }
    assert.fail('未等到提供方或交付回执')
  }
  const task = taskId => api + '/api/v1/film/tasks/' + taskId
  const calls = async () => (await send(controls)).media_calls
  const read = () => send(looks + '?include_pending=true')
  const current = async () => (await read()).find(row => row.id === work.id)
  const generate = async (instruction, count) => {
    await open()
    await button('生成定妆照').click()
    await button('本次演员 · 江涛').waitFor()
    await page.getByLabel('本次附加要求').fill(instruction)
    await button('预览提示词').click()
    const prompt = await page.getByLabel('最终提示词').inputValue()
    for (const part of [instruction, '银色纽扣']) assert.ok(prompt.includes(part), prompt)
    const receipt = page.waitForResponse(r => r.url().endsWith('/' + work.id + '/tasks'))
    await button('生成').last().click()
    const accepted = await receipt
    assert.ok(accepted.ok(), await accepted.text())
    const input = accepted.request().postDataJSON()
    const { task_id } = (await accepted.json()).data
    const { body } = await waitFor(async () => (await calls())[count - 1])
    assert.equal(body.prompt, prompt)
    assert.equal(body.n, 1)
    assert.equal(body.images.length, 1)
    assert.deepEqual(Buffer.from(body.images[0].image_url.split(',')[1], 'base64'), green.bytes)
    assert.equal(input.actual_actor_id, original.id)
    assert.deepEqual(input.references, [{ source_kind: 'actor', source_id: original.id, source_image_id: green.id,
      role: 'identity', file_id: green.file_id, view_angle: 'FRONT' }])
    process.stdout.write(JSON.stringify({ input, prompt, body, task_id }) + '\n')
    return { task_id, input, prompt, count, model: body.model }
  }
  const delivered = async ({ task_id, input, prompt, count, model }) => {
    await waitFor(async () => (await send(task(task_id) + '/status')).status === 'succeeded')
    const row = await current()
    const job = row.tasks.find(item => item.task_id === task_id)
    const { outputs } = await send(task(task_id) + '/result')
    assert.equal(outputs.length, 1)
    assert.equal(outputs[0].delivery_status, 'published')
    assert.equal(outputs[0].file_id, job.generation.file_id)
    assert.equal(job.generation.execution_prompt, prompt)
    assert.equal(job.generation.model_name, model)
    assert.deepEqual(job.generation.references, input.references)
    const image = row.images.find(item => item.file_id === outputs[0].file_id)
    assert.equal(image.actual_actor.id, original.id)
    const originalFile = await page.request.get(studio + '/files/' + image.file_id + '/download')
    assert.equal(originalFile.status(), 200)
    const digest = createHash('sha256').update(await originalFile.body()).digest('hex')
    assert.equal(digest, (await calls())[count - 1].digest)
    process.stdout.write(JSON.stringify({ task_id, digest }) + '\n')
    assert.deepEqual(image.actual_actor, job.generation.actual_actor)
    process.stdout.write(JSON.stringify({ outputs, row }) + '\n')
    return image
  }
  const early = await delivered(await generate('加长袖口', 1))
  await send(controls, { media_hold: true })
  const pending = await generate('缩短袖口', 2)
  const peer = await device({ viewport: { width: 1440, height: 900 } })
  const { send: update } = storyboardRequests(peer, controls)
  await assignActor(update, entity, replacement.id)
  await editLook(update, target, { description: '金色纽扣' })
  await selectImage(update, target, early.id, 'primary')
  await update(target + '/images/' + early.id + '/retain', { actor_id: replacement.id }, 'PUT')
  const before = await current()
  await select('晚宴')
  await send(controls, { media_hold: false })
  const late = await delivered(pending)
  await page.locator('button[aria-pressed=true]').getByText('晚宴', { exact: true }).waitFor()
  await open()
  await page.getByText('已保留此图', { exact: true }).waitFor()
  assert.equal(await button('保留此图用于当前选角').count(), 2)
  const differences = await send(looks + '/casting-differences')
  assert.equal(differences.find(row => row.image_id === late.id).retained, false)
  assert.equal(differences.find(row => row.image_id === early.id).retained, true)
  const after = await current()
  assert.equal(after.description, '金色纽扣')
  assert.equal(after.images.length, 3)
  assert.deepEqual(after.images.filter(row => row.is_primary).map(row => row.id), [early.id])
  for (const old of before.images) assert.deepEqual(after.images.find(row => row.id === old.id), old)
  assert.equal((await send(entity)).default_actor_id, replacement.id)
  assert.deepEqual((await read()).find(row => row.id === dinner.id).images, dinner.images)
  assert.equal((await calls()).length, 2)
  process.stdout.write(JSON.stringify({ differences, after }) + '\n')

  const subject = ['default', 'admin']
  for (const [index, reason] of ['conflicted', 'failed', 'cancelled'].entries()) {
    await send(controls, { media_hold: true })
    const { task_id } = await send(target + '/tasks', {
      request_id: crypto.randomUUID(), view_angle: early.view_angle, model_id: 'story-image-model',
      mode: 'edit', actual_actor_id: original.id, look_image_id: early.id, edit_instruction: '修改纽扣 ' + index,
    })
    await waitFor(async () => (await calls()).length === index + 3)
    if (reason === 'conflicted') {
      const removal = await peer.request.post(target + '/remove', { data: await current() })
      assert.equal(removal.status(), 409)
      await send(controls, { unavailable_media_key: 'generated/' + after.tasks.find(
        item => item.generation.file_id === early.file_id).task_id + '/0' })
    }
    if (reason === 'failed') await send(controls, { subject, denied_actions: ['execute'] })
    if (reason === 'cancelled') await update(task(task_id) + '/cancel', {})
    await send(controls, { media_hold: false })
    const expected = reason === 'conflicted' ? 'succeeded' : reason
    const job = await waitFor(async () => (await current()).tasks.find(
      item => item.task_id === task_id && item.status === expected))
    await send(controls, { subject, unavailable_media_key: null })
    const result = await send(task(task_id) + '/result')
    process.stdout.write(JSON.stringify({ reason, job, result }) + '\n')
    assert.equal(result.status, expected)
    if (reason === 'conflicted') assert.equal(job.delivery_status, reason)
    assert.ok(result.outputs.every(output => output.delivery_status !== 'published'))
    assert.deepEqual((await current()).images, after.images)
    assert.deepEqual((await read()).find(row => row.id === dinner.id).images, dinner.images)
  }
  await send(target + '/tasks/' + pending.task_id + '/delivery?file_id=' + late.file_id, {})
  assert.deepEqual((await current()).images, after.images)
  assert.deepEqual((await send(entity + '/images')).items, [])
  assert.deepEqual(await send(replacementAlbum), initialAlbum)
  assert.deepEqual((await send(controls)).calls, [])
  const completed = await current()
  const conflict = completed.tasks.find(job => job.delivery_status === 'conflicted')
  assert.ok(conflict.archived_file_id)
  await update(target + '/remove', completed)
  const delivery = target + '/tasks/' + conflict.task_id + '/delivery?file_id=' + conflict.archived_file_id
  const replay = await page.request.post(delivery)
  assert.ok([404, 409].includes(replay.status()), await replay.text())
  process.stdout.write(await replay.text() + '\n')
  assert.deepEqual((await read()).map(row => row.id), [dinner.id])
  assert.deepEqual((await read())[0].images, dinner.images)
  const rebuilt = await save('工装', [await upload('red', 'FRONT')])
  assert.notEqual(rebuilt.id, work.id)
  const beforeRetry = await read()
  const retry = await peer.request.post(delivery)
  assert.ok([404, 409].includes(retry.status()), await retry.text())
  assert.deepEqual(await read(), beforeRetry)
  assert.equal((await page.request.get(task(conflict.task_id) + '/result')).status(), 404)
  const file = await send(studio + '/files/' + conflict.archived_file_id)
  assert.equal(file.id, conflict.archived_file_id)
  console.log({ old: work.id, rebuilt: rebuilt.id, missing: replay.status(), retry: retry.status(), archive: file.id })
  assert.equal((await calls()).length, 5)
} finally { await cleanup() }
