import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

const { api, studio, device, cleanup } = await storyRuntime({
  env: { PORTRAIT_BROWSER_FIXTURE: '1', CHAPTER_IDENTITY_TEST: '1', LOOK_ANGLE_FIXTURE: '1' },
  prefix: 'jellyfish-s05a37-', port: 15337, apiPort: 18337,
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const project = await send(studio + '/projects', {
    id: crypto.randomUUID(), name: crypto.randomUUID(), style: '真人都市',
  })
  const role = await send(studio + '/entities/character', {
    id: crypto.randomUUID(), project_id: project.id, name: '林渡', description: '短发，绿色衬衣',
  })
  const entity = studio + '/entities/character/' + role.id
  const url = entity + '/looks'
  // 在进入应用前生成可从颜色、编号和宽度区分的合成图。
  await page.setContent('<body style="margin:0">' + ['coral', 'cyan'].map((color, i) =>
    '<div style="height:100px;background:' + color + '">' + (i + 1) + '</div>').join('') + '</body>')
  const files = await Promise.all([80, 90].map(async (width, index) => ({
    name: width + '.png', mimeType: 'image/png',
    buffer: await page.screenshot({ clip: { x: 0, y: index * 100, width, height: 100 } }),
  })))
  const upload = async (file, base = url) => {
    const response = await page.request.post(base + '/uploads', { multipart: { file } })
    assert.equal(response.status(), 200, await response.text())
    return (await response.json()).data
  }
  const second = await upload(files[1])
  const first = await upload(files[0])
  const batch = {
    name: '工装', request_id: crypto.randomUUID(),
    images: [
      { upload_id: first, view_angle: 'LEFT' },
      { upload_id: second, view_angle: 'LEFT' },
    ],
  }
  const look = await send(url + '/confirm-uploads', batch)
  const target = url + '/' + look.id
  const tasks = target + '/tasks'
  const source = look.images.find(image => image.id === second)
  const input = { request_id: crypto.randomUUID(), view_angle: 'LEFT', model_id: 'story-image-model',
    mode: 'edit', look_image_id: second, edit_instruction: '增加银扣' }
  const waitUntil = async read => {
    for (let i = 0; i < 200; i++) {
      const value = await read()
      if (value) return value
      await page.waitForTimeout(100)
    }
    assert.fail('未等到任务或受控提供方回执')
  }
  const terminal = id => waitUntil(async () => {
    const state = (await send(url + '?include_pending=true')).find(item => item.id === look.id)
    return state.tasks.find(item => item.task_id === id && ['succeeded', 'failed'].includes(item.status))
  })
  const calls = async () => (await send(controls)).media_calls
  const peer = await device({ viewport: { width: 1024, height: 768 } })
  const other = await send(studio + '/entities/character', {
    id: crypto.randomUUID(), project_id: project.id, name: '叶青',
  })
  const owner = studio + '/entities/character/' + other.id
  const borrow = owner + '/looks/borrowed'
  const member = target + '/images/' + second
  const file = studio + '/files/' + source.file_id
  const ref = { file_id: source.file_id, role: 'identity' }
  const patch = async references => peer.request.patch(owner, { data: { expected_references: (await send(owner)).references, references } })
  const expect = async (request, status, message) => {
    const response = await request
    assert.equal(response.status(), status, await response.text())
    if (message) assert.match(await response.text(), message)
  }
  const readImage = async path => {
    const response = await page.request.get(path)
    assert.equal(response.status(), 200)
    return response.body()
  }
  const download = async () => assert.deepEqual(await readImage(file + '/download'), files[1].buffer)
  const before = (await send(url))[0]
  const remove = () => page.request.post(target + '/remove', { data: before })
  const selection = { source_character_id: role.id, look_id: look.id, image_id: second,
    file_id: source.file_id, purpose: '袖口细节' }
  await expect(peer.request.post(borrow, { data: selection }), 200)
  await expect(remove(), 409, /叶青.*袖口细节/)
  await expect(patch([ref]), 200)
  await send(controls, { media_hold: true })
  // 丢弃受理回执，另一端仍须读到有效保护。
  await (await peer.request.post(tasks, { data: input })).dispose()
  await expect(page.request.delete(entity), 409, /定妆照/)
  await expect(page.request.delete(member), 409, /叶青.*袖口细节/)
  await expect(page.request.delete(file), 409, /长期参考/)
  await waitUntil(async () => (await calls()).length === 1)
  assert.deepEqual(Buffer.from((await calls())[0].body.images[0].image_url.split(',')[1], 'base64'), files[1].buffer)
  const receipt = await send(tasks, input)
  assert.ok(receipt.reused)
  await expect(peer.request.put(borrow + '/' + second, { data: { ...selection, image_id: first } }), 409)
  assert.equal((await send(borrow))[0].file_id, source.file_id)
  await expect(peer.request.delete(borrow + '/' + second), 200)
  await expect(page.request.delete(file), 409, /长期参考/)
  await expect(patch([]), 200)
  await expect(page.request.delete(member), 409, /局部修改|任务/)
  await expect(remove(), 409, /生成|任务/)
  await expect(page.request.delete(file), 409, /使用/)
  await download()
  await send(controls, { media_hold: false })
  const done = await terminal(receipt.task_id)
  assert.equal(done.status, 'succeeded')
  const result = await send(api + '/api/v1/film/tasks/' + done.task_id + '/result')
  assert.equal(result.outputs[0].delivery_status, 'published')
  assert.equal(result.outputs[0].file_id, done.generation.file_id)
  const output = studio + '/files/' + done.generation.file_id + '/download'
  const generated = await readImage(output)
  assert.equal(generated.readUInt32BE(16), 81)
  const [current] = await send(url)
  assert.ok(current.images.some(item => item.file_id === result.outputs[0].file_id))
  await expect(page.request.delete(file), 409, /使用/)
  await expect(remove(), 409, /变化/)
  await expect(page.request.post(target + '/remove', { data: current }), 200)
  await expect(peer.request.post(tasks, { data: input }), 409)
  assert.deepEqual(await send(url + '?include_pending=true'), [])
  assert.equal((await calls()).length, 1)
  assert.deepEqual((await send(file)).usages.map(item => item.usage_kind), ['generation_upload'])
  await download()
  await expect(page.request.delete(file + '/upload-retention?project_id=' + project.id), 200)
  assert.deepEqual((await send(file)).usages, [])
  await download()

  // 原件只作为另一角色任务的临时输入，验证文件保护独立于套别和长期参考。
  const next = await send(owner + '/looks/confirm-uploads', {
    name: '雨衣', request_id: crypto.randomUUID(),
    images: [{ upload_id: await upload(files[0], owner + '/looks'), view_angle: 'LEFT' }],
  })
  await send(controls, { media_hold: true })
  const nextTasks = owner + '/looks/' + next.id + '/tasks'
  const temporary = await send(nextTasks, {
    view_angle: 'LEFT', model_id: input.model_id, request_id: crypto.randomUUID(), references: [ref],
  })
  await waitUntil(async () => (await calls()).length === 2)
  assert.deepEqual(Buffer.from((await calls())[1].body.images[0].image_url.split(',')[1], 'base64'), files[1].buffer)
  await expect(page.request.delete(file), 409, /活动任务/)
  await download()
  await send(controls, { media_hold: false })
  const taskUrl = api + '/api/v1/film/tasks/' + temporary.task_id
  await waitUntil(async () => (await send(taskUrl + '/status')).status === 'succeeded')
  const [published] = (await send(taskUrl + '/result')).outputs
  assert.equal(published.delivery_status, 'published')
  assert.ok((await send(owner + '/looks'))[0].images.some(item => item.file_id === published.file_id))
  const nextOutput = studio + '/files/' + published.file_id + '/download'
  assert.equal((await readImage(nextOutput)).readUInt32BE(16), 82)
  assert.deepEqual((await send(file)).usages, [])

  // 任务完成后，原件仍是历史输入。没有 S12b 的释放决定，不能按普通闲置文件删除。
  const protectedInput = await send(file)
  assert.equal(protectedInput.usage_status, 'unknown')
  assert.equal(protectedInput.can_request_deletion, false)
  assert.ok(protectedInput.task_locations.some(row =>
    row.task_id === temporary.task_id && row.role === 'input' && row.state === 'history'))
  await expect(page.request.delete(file), 409)
  await download()
  await expect(patch([ref]), 200)
  await expect(page.request.delete(file), 409, /长期参考/)
  await download()
  await expect(patch([]), 200)
  // 用没有任务历史的另一份独立原件保留最后一次写入与删除的竞争验证。
  const fresh = await page.request.post(studio + '/files/upload', { multipart: { file: files[1] } })
  assert.ok(fresh.ok(), await fresh.text())
  const candidate = (await fresh.json()).data.id
  const path = studio + '/files/' + candidate
  assert.equal((await send(path)).can_request_deletion, true)
  const [save, deletion] = await Promise.all([patch([{ ...ref, file_id: candidate }]), page.request.delete(path)])
  const saved = (await send(owner)).references ?? []
  if (save.ok()) {
    assert.equal(deletion.status(), 409, await deletion.text())
    assert.deepEqual(saved.map(item => item.file_id), [candidate])
    assert.deepEqual(await readImage(path + '/download'), files[1].buffer)
    await expect(patch([]), 200)
    await expect(page.request.delete(path), 200)
  } else {
    assert.ok([404, 410].includes(save.status()), await save.text())
    assert.equal(deletion.status(), 200, await deletion.text())
    assert.deepEqual(saved, [])
  }
  assert.equal((await send(path)).deleted, true)
  await expect(page.request.get(path + '/download'), 410)
  await download()
  assert.deepEqual(await send(url), [])
  assert.deepEqual(await readImage(output), generated)
  assert.equal((await calls()).length, 2)
  console.log({ temporary: temporary.task_id, published: published.file_id })
  console.log({ save: save.status(), deletion: deletion.status() })
  console.log({ done: done.task_id, source: source.file_id, output: result.outputs[0].file_id })
} finally { await cleanup() }
