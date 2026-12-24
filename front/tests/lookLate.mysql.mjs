import { assignActor, editLook } from './lookConfirmations.mjs'
import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await storyRuntime({
  env: { PORTRAIT_BROWSER_FIXTURE: '1', CHAPTER_IDENTITY_TEST: '1', LOOK_ANGLE_FIXTURE: '1' },
  prefix: 'jellyfish-s05a26-', port: 15126, apiPort: 18126,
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
  const upload = async (file, status = 200) => {
    const response = await page.request.post(url + '/uploads', { multipart: { file } })
    assert.equal(response.status(), status, await response.text())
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
  await send(controls, { media_hold: true })
  const edit = await send(tasks, input)
  await waitUntil(async () => (await calls()).length === 1)
  assert.deepEqual(Buffer.from((await calls())[0].body.images[0].image_url.split(',')[1], 'base64'), files[1].buffer)
  await send(controls, { unavailable_media_key: 'files/' + source.file_id + '.png', media_hold: false })
  const stopped = await terminal(edit.task_id)
  await send(controls, { unavailable_media_key: null })
  assert.equal(stopped.status, 'succeeded')
  assert.equal(stopped.delivery_status, 'conflicted')
  assert.equal(stopped.generation.file_id, null)
  assert.equal((await send(api + '/api/v1/film/tasks/' + stopped.task_id + '/status')).status, 'succeeded')
  assert.deepEqual(await send(url), [look])
  const profile = await send(entity + '/images', { file_id: source.file_id, view_angle: 'LEFT' })
  const reference = { source_kind: 'character', source_id: role.id, source_image_id: profile.id,
    file_id: source.file_id, view_angle: 'LEFT', role: 'identity' }
  const generate = { view_angle: 'LEFT', model_id: input.model_id, request_id: crypto.randomUUID(), references: [reference] }
  await send(controls, { media_hold: true })
  const pending = await send(tasks, generate)
  await waitUntil(async () => (await calls()).length === 2)
  const removed = await page.request.delete(entity + '/images/' + profile.id)
  await send(controls, { media_hold: false })
  assert.ok(removed.ok(), await removed.text())
  const stale = await terminal(pending.task_id)
  assert.equal(stale.status, 'succeeded')
  assert.equal(stale.delivery_status, 'conflicted')
  assert.equal(stale.generation.file_id, null)
  assert.equal((await send(api + '/api/v1/film/tasks/' + stale.task_id + '/status')).status, 'succeeded')
  assert.deepEqual(await send(url), [look])
  const actor = async name => send(studio + '/entities/actor', {
    id: crypto.randomUUID(), project_id: project.id, name,
  })
  const original = await actor('江涛')
  const replacement = await actor('吴凡')
  await assignActor(send, entity, original.id)
  const oldRef = { file_id: source.file_id, role: 'design' }
  await editLook(send, target, { references: [oldRef] })
  const request = { request_id: crypto.randomUUID(), model_id: input.model_id, view_angle: 'LEFT',
    actual_actor_id: original.id, references: [oldRef], additional_instruction: '雪夜' }
  await send(controls, { media_hold: true })
  // 首次请求不读取回执，在提供方收到请求后以原请求找回。
  const unanswered = await page.request.post(tasks, { data: request })
  await unanswered.dispose()
  await waitUntil(async () => (await calls()).length === 3)
  const recovered = await send(tasks, request)
  assert.ok(recovered.reused)
  await assignActor(send, entity, replacement.id)
  await editLook(send, target, { references: [] })
  for (const choice of ['primary', 'view-default']) {
    const selected = await page.request.put(target + '/images/' + second + '/selection/' + choice)
    assert.ok(selected.ok(), await selected.text())
  }
  await page.goto(origin + '/projects/' + project.id + '?tab=roles')
  const button = name => page.getByRole('button', { name, exact: true })
  await button(role.name).click()
  await button('定妆照').click()
  await button('返回档案照').click()
  const before = (await send(url))[0]
  const changed = await page.request.post(tasks, { data: { ...request, actual_actor_id: replacement.id } })
  assert.equal(changed.status(), 409)
  await send(controls, { media_hold: false })
  const done = await terminal(recovered.task_id)
  assert.equal(done.status, 'succeeded')
  assert.equal(done.generation.actual_actor.id, original.id)
  assert.equal(done.generation.references[0].file_id, source.file_id)
  const result = api + '/api/v1/film/tasks/' + done.task_id + '/result'
  const outputs = (await send(result)).outputs
  assert.equal(outputs.length, 1)
  assert.equal(outputs[0].delivery_status, 'published')
  assert.equal(outputs[0].file_id, done.generation.file_id)
  const output = await page.request.get(studio + '/files/' + outputs[0].file_id + '/download')
  assert.equal((await output.body()).readUInt32BE(16), 83)
  const replayed = await Promise.all([send(tasks, request), send(tasks, request)])
  assert.deepEqual(replayed.map(item => item.task_id), [done.task_id, done.task_id])
  assert.deepEqual((await send(result)).outputs, outputs)
  const [after] = await send(url)
  assert.equal(after.images.length, 3)
  assert.deepEqual(after.references, [])
  for (const old of before.images) assert.deepEqual(after.images.find(i => i.id === old.id), old)
  const member = after.images.find(i => i.file_id === outputs[0].file_id)
  assert.ok(!member.is_primary && !member.is_view_default)
  assert.equal(member.actual_actor.id, original.id)
  assert.equal((await send(entity)).default_actor_id, replacement.id)
  const remove = async (id, status) => {
    const response = await page.request.delete(target + '/images/' + id, { data: (await send(url)).find(row => row.id === look.id) })
    assert.equal(response.status(), status, await response.text())
  }
  await remove(member.id, 200)
  await remove(first, 200)
  await send(controls, { media_hold: true })
  const last = await send(tasks, { ...input, request_id: crypto.randomUUID() })
  await waitUntil(async () => (await calls()).length === 4)
  await remove(second, 409)
  await send(controls, { media_hold: false })
  const edited = await terminal(last.task_id)
  assert.equal(edited.status, 'succeeded')
  const [remaining] = await send(url)
  assert.equal(remaining.images.length, 2)
  await remove(remaining.images.find(i => i.id !== second).id, 200)
  await remove(second, 200)
  assert.deepEqual(await send(url), [])
  const rebuilt = await send(url + '/confirm-uploads', {
    name: batch.name, request_id: crypto.randomUUID(),
    images: [{ upload_id: await upload(files[0]), view_angle: 'LEFT' }],
  })
  assert.notEqual(rebuilt.id, look.id)
  const replay = await page.request.post(tasks, { data: request })
  assert.equal(replay.status(), 409)
  assert.deepEqual(await send(url + '?include_pending=true'), [rebuilt])
  assert.equal((await calls()).length, 4)
  await send(controls, { media_hold: true })
  const denied = await send(url + '/' + rebuilt.id + '/tasks', { ...request, request_id: crypto.randomUUID() })
  await waitUntil(async () => (await calls()).length === 5)
  const admin = ['default', 'admin']
  await send(controls, { subject: admin, denied_actions: ['execute'], media_hold: false })
  const failed = await waitUntil(async () => {
    const [current] = await send(url + '?include_pending=true')
    return current.tasks.find(item => item.task_id === denied.task_id && item.status === 'failed')
  })
  assert.ok(failed.error)
  await send(controls, { subject: admin })
  assert.deepEqual(await send(url), [rebuilt])

  // 档案照有可手填的空位，定妆照生成只追加新成员。
  await page.reload()
  await button(role.name).click()
  await button('生成图片').click()
  await send(controls, { media_hold: true })
  const receipt = page.waitForResponse(r => r.url().includes('/slots/') && r.url().endsWith('/tasks'))
  await button('生成').last().click()
  const profileTask = (await (await receipt).json()).data.task_id
  await waitUntil(async () => (await calls()).length === 6)
  const gallery = async () => (await send(entity + '/images')).items
  const [slot] = await gallery()
  assert.equal(slot.file_id, null)
  const manual = rebuilt.images[0].file_id
  await send(entity + '/images/' + slot.id, { file_id: manual }, 'PATCH')
  await send(controls, { media_hold: false })
  const taskUrl = api + '/api/v1/film/tasks/' + profileTask
  await waitUntil(async () => (await send(taskUrl + '/status')).status === 'succeeded')
  assert.equal((await send(taskUrl + '/result')).outputs[0].delivery_status, 'conflicted')
  assert.deepEqual((await gallery()).map(i => i.file_id), [manual])
  assert.equal((await calls()).length, 6)
  // 在途时禁止移除，任务终结后重建同名角色，重投旧请求不能改投新身份。
  const roles = studio + '/entities/character'
  const create = () => send(roles, { id: crypto.randomUUID(), name: '林海', description: '短发', project_id: project.id })
  const old = roles + '/' + (await create()).id
  const prepared = await send(old + '/looks/prepare', { name: '风衣', request_id: crypto.randomUUID() })
  const submit = old + '/looks/' + prepared.id + '/tasks'
  const seed = { request_id: crypto.randomUUID(), model_id: input.model_id, view_angle: 'LEFT' }
  await send(controls, { media_hold: true })
  const accepted = await send(submit, seed)
  await waitUntil(async () => (await calls()).length === 7)
  const review = async () => old + '?review=' + (await send(old + '/removal')).review
  assert.equal((await page.request.delete(await review())).status(), 409)
  await send(controls, { media_hold: false })
  await waitUntil(async () => (await send(api + '/api/v1/film/tasks/' + accepted.task_id + '/status')).status === 'succeeded')
  const [published] = await send(old + '/looks')
  await send(old + '/looks/' + prepared.id + '/remove', published)
  await send(await review(), undefined, 'DELETE')
  const sameName = roles + '/' + (await create()).id
  assert.notEqual(sameName, old)
  assert.equal((await page.request.post(submit, { data: seed })).status(), 404)
  assert.deepEqual(await send(sameName + '/looks?include_pending=true'), [])
  assert.equal((await calls()).length, 7)
  console.log({ old, sameName, task: accepted.task_id })
  console.log({ denied, reason: failed.error, profileTask })
  console.log({ stopped: stopped.task_id, stale: stale.task_id, done: done.task_id, member, edited: edited.task_id, rebuilt: rebuilt.id })
} finally { await cleanup() }
