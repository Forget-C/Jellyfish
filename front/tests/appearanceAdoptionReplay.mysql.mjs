import { raceReceipt } from './personReceipt.mjs'
// 样本 L：服务端已返回成功后只丢弃浏览器响应，独立公开读取核实每一步。
import { recordEvidence } from './appearance-evidence.mjs'
import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'
import { assignActor } from './lookConfirmations.mjs'
import { appearanceSelection } from './appearance-selection.mjs'

const { api, studio, origin, device, cleanup } = await storyRuntime({
  prefix: 's05a3_t33-', port: 28333, apiPort: 29333,
  env: { PORTRAIT_BROWSER_FIXTURE: '1', CHAPTER_IDENTITY_TEST: '1', CANDIDATE_VIEWS: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const client = await device({ viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(client, controls)
  const project = await send(studio + '/projects', { id: crypto.randomUUID(), name: '潮汐', style: '真人都市' })
  const actors = studio + '/entities/actor'
  const roles = studio + '/entities/character'
  const create = (url, name) => send(url, { id: crypto.randomUUID(), project_id: project.id, name })
  const original = await create(actors, '江河')
  const role = await create(roles, '林渡')
  const other = await create(roles, '林海')
  const entity = roles + '/' + role.id
  const cast = entity + '/default-actor'
  await assignActor(send, entity, original.id)
  const button = name => page.getByRole('button', { name, exact: true })
  const enter = async () => {
    await page.goto(origin + '/projects/' + project.id + '?tab=roles')
    await button('林渡').click()
    await button('默认演员 · 江河').click()
    await button('智能创建演员').click()
  }
  const drop = async (url, action, expected) => {
    const path = url.replace(api, origin)
    let route
    await page.route(path, current => { route = current }, { times: 1 })
    await button(action).click()
    for (let i = 0; i < 100 && !route; i++) await page.waitForTimeout(50)
    assert.ok(route, JSON.stringify(writes))
    await raceReceipt(route, client, api, expected, data =>
      expected === 200 ? data === null : Array.isArray(data) ? data.map(row => row.id) : data.id)
    const body = route.request().postDataJSON()
    recordEvidence({ dropping: url, status: expected, request: body.request_id ?? body.id })
    await route.abort('failed')
    if (expected === 201) await page.getByText(/未收到采用回执/).waitFor({ timeout: 4000 })
    return body
  }
  const writes = []
  page.on('request', r => {
    if (/\/(image-source|default-actor|candidate-photos)$/.test(r.url())) writes.push(r.postDataJSON())
  })
  const photos = async id => (await send(actors + '/' + id + '/images')).items.filter(row => row.file_id)
  const list = async () => (await send(actors + '?project_id=' + project.id)).items.map(row => row.id).sort()
  await enter()
  const { submit, status } = appearanceSelection({ page, api, studio, send, button })
  const [front, spare] = await submit('清瘦，短发', ['正面', '侧面'])
  await status(front.task).getByRole('button', { name: '选用这张图片' }).click()
  await page.getByRole('textbox', { name: '演员姓名' }).fill('江涛')
  const both = page.getByRole('checkbox', { name: '同时选用为「林渡」的默认演员' })
  await both.check()
  const source = actors + '/image-source'
  const artifacts = async () => ({
    tasks: (await send(api + '/api/v1/film/tasks?project_id=' + project.id)).items.map(row => row.task_id).sort(),
    files: (await send(studio + '/files?project_id=' + project.id)).items.map(row => row.id).sort(),
    received: (await send(controls)).media_calls.length,
  })
  const created = await drop(source, '创建并选用', 201)
  const beforeReplay = await artifacts()
  assert.deepEqual(beforeReplay.tasks, [front.task, spare.task].sort())
  assert.equal(beforeReplay.received, 2)
  assert.deepEqual(await list(), [original.id, created.id].sort())
  assert.deepEqual((await photos(created.id)).map(row => row.file_id), [front.file])
  assert.equal((await send(entity)).default_actor_id, original.id)
  await enter()
  await button('恢复本机草稿').click({ timeout: 5000 })
  await button('核对建档').click()
  assert.equal(await both.isChecked(), false)
  await both.check()
  const assigned = await drop(cast, '创建并选用', 200)
  assert.deepEqual(writes[1], created)
  assert.equal(assigned.actor_id, created.id)
  assert.equal((await send(entity)).default_actor_id, created.id)
  assert.deepEqual(await list(), [original.id, created.id].sort())
  assert.deepEqual(await artifacts(), beforeReplay)
  recordEvidence({ beforeReplay })
  const changed = (url, data) => client.request.put(url, { data }).then(r => r.status())
  const post = (url, data) => client.request.post(url, { data }).then(r => r.status())
  assert.equal(await changed(cast, { ...assigned, actor_id: original.id }), 409)
  assert.equal(await changed(roles + '/' + other.id + '/default-actor', assigned), 409)
  assert.equal(await post(source, { ...created, primary_file_id: spare.file,
    images: [{ ...created.images[0], file_id: spare.file }] }), 409)
  await page.getByText(/未收到选角回执/).waitFor({ timeout: 4000 })
  // 先把人选换回原演员。此时旧请求的 expected_actor_id 再次吻合，重发必须沿用原确认。
  await assignActor(send, entity, original.id)
  const castResponse = page.waitForResponse(r => r.url().endsWith('/default-actor') && r.request().method() === 'PUT')
  await button('保存选角').click()
  assert.equal((await castResponse).status(), 200)
  assert.deepEqual(writes[3], assigned)
  await button('默认演员 · 江河').waitFor({ timeout: 5000 })
  assert.equal((await send(entity)).default_actor_id, original.id)
  await assignActor(send, entity, null)
  assert.equal(await changed(cast, assigned), 200)
  assert.equal((await send(entity)).default_actor_id, null)
  const entry = origin + '/projects/' + project.id + '?tab=actors'
  await page.goto(entry + '&candidateTask=' + front.task)
  await status(front.task).getByRole('button', { name: '另行采用' }).click()
  await button('补入已有档案').click()
  const choose = () => page.getByRole('radio', { name: /江河/ }).check()
  await choose()
  const append = actors + '/' + original.id + '/candidate-photos'
  const added = await drop(append, '确认补入档案', 201)
  const [member] = await photos(original.id)
  assert.equal(member.file_id, front.file)
  await page.goto(entry)
  await button('新建').first().click()
  await page.getByRole('button', { name: /^智能创建/ }).click()
  await button('恢复本机草稿').click({ timeout: 5000 })
  await button('核对建档').click()
  await choose()
  const appendResponse = page.waitForResponse(r => r.url().endsWith('/candidate-photos') && r.request().method() === 'POST')
  await button('确认补入档案').click()
  const replay = await appendResponse
  assert.deepEqual(replay.request().postDataJSON(), added)
  assert.equal(replay.status(), 201, await replay.text())
  assert.equal((await replay.json()).data[0].id, member.id)
  assert.deepEqual(await photos(original.id), [member])
  assert.equal(await post(actors + '/' + created.id + '/candidate-photos', added), 409)
  assert.equal(await post(append, { ...added, images: [{ ...added.images[0], task_id: spare.task, file_id: spare.file }] }), 409)
  const locations = async () => (await send(studio + '/files/' + front.file)).asset_locations.map(row => row.asset_id).sort()
  assert.deepEqual(await locations(), [original.id, created.id].sort())
  for (const denial of [{ subject: ['default', 'artist'] }, { subject: ['another', 'admin'] },
    { subject: ['default', 'admin'], denied_projects: [project.id] }]) {
    await send(controls, denial)
    const statuses = [await post(source, created), await changed(cast, assigned), await post(append, added)]
    recordEvidence({ denial, statuses })
    assert.ok(statuses.every(code => [403, 404, 409, 422].includes(code)))
  }
  await send(controls, { subject: ['default', 'admin'] })
  const actorUrl = actors + '/' + created.id
  const removal = await send(actorUrl + '/removal')
  const removed = await client.request.delete(actorUrl + '?review=' + removal.review)
  assert.ok(removed.ok(), await removed.text())
  assert.equal(await post(source, created), 404)
  assert.equal(await changed(cast, assigned), 422)
  assert.equal((await send(entity)).default_actor_id, null)
  assert.deepEqual(await list(), [original.id])
  assert.deepEqual(await locations(), [original.id])
  assert.deepEqual(await photos(original.id), [member])
  const memberUrl = actors + '/' + original.id + '/images/' + member.id
  const review = await send(memberUrl + '/removal')
  const deleted = await client.request.delete(memberUrl + '?review=' + review.review)
  assert.equal(deleted.status(), 200, await deleted.text())
  const afterRemoval = await post(append, added)
  recordEvidence({ afterRemoval })
  assert.ok([404, 409].includes(afterRemoval))
  assert.deepEqual(await photos(original.id), [])
  assert.deepEqual(await locations(), [])
  assert.deepEqual(await artifacts(), beforeReplay)
  const { media_calls, calls } = await send(controls)
  assert.deepEqual(media_calls.map(row => row.body.n), [1, 1])
  assert.deepEqual(calls, [])
  recordEvidence({ created, assigned, append: added.request_id, member: member.id, images: media_calls.length, calls })
} finally {
  await cleanup()
}
