import { assignActor } from './lookConfirmations.mjs'
import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

process.env.S05A_NO_GENERATION = '1'
const { api, studio, origin, device, cleanup } = await storyRuntime({
  prefix: 's05a1_t10-', port: 28110, apiPort: 29110, env: { CHAPTER_IDENTITY_TEST: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const project = async () => (await send(studio + '/projects', {
    id: crypto.randomUUID(), name: crypto.randomUUID(), style: '真人都市',
  })).id
  const id = await project()
  const entities = studio + '/entities/'
  const create = (kind, name, project_id = id) => send(entities + kind, {
    id: crypto.randomUUID(), name, project_id,
    ...(kind === 'character' ? { description: '二十二岁' } : { age_appearance: '二十八岁' }),
  })
  const a = await create('actor', '江涛')
  const first = await create('character', '青年林渡')
  const second = await create('character', '林海')
  const role = r => entities + 'character/' + r.id
  const cast = (r, actor_id) => assignActor(send, role(r), actor_id)
  for (const r of [first, second]) {
    assert.equal((await send(role(r))).default_actor_id, null)
    await cast(r, a.id)
    const saved = await send(role(r))
    assert.equal(saved.default_actor_id, a.id)
    assert.equal(saved.description, '二十二岁')
  }
  const actor = r => entities + 'actor/' + r.id
  const other = await create('actor', '江涛', await project())
  const library = await create('actor', '江涛', null)
  const retired = await create('actor', '退场')
  await send(actor(retired) + '?review=' + (await send(actor(retired) + '/removal')).review, undefined, 'DELETE')
  for (const candidate of [other, library, retired, first]) {
    await assert.rejects(cast(first, candidate.id), /^AssertionError.*422/)
    assert.equal((await send(role(first))).default_actor_id, a.id)
  }
  await assert.rejects(send(actor(a), undefined, 'DELETE'), /^AssertionError.*409/)
  const b = await create('actor', '张晨')
  const chapter = await send(studio + '/chapters', {
    id: crypto.randomUUID(), project_id: id, index: 0, title: '归航', raw_text: '林渡回来了。',
  })
  const endpoint = role(first) + '/default-actor'
  const reject = async (data, statuses) => {
    const response = await page.request.put(endpoint, { data })
    assert.ok(statuses.includes(response.status()), await response.text())
  }
  await reject({ actor_id: b.id }, [422])
  await reject({ actor_id: b.id, expected_actor_id: null }, [409])
  await send(controls, { subject: ['default', 'member'], denied_projects: [id] })
  await reject({ actor_id: b.id, expected_actor_id: a.id }, [403, 404])
  await send(controls, { subject: ['default', 'admin'] })
  assert.equal((await send(role(first))).default_actor_id, a.id)
  await page.setContent('<body style="background:coral">Jiang 28</body>')
  const buffer = await page.screenshot({ clip: { x: 0, y: 0, width: 150, height: 100 } })
  const upload = await page.request.post(studio + '/files/upload', {
    multipart: { project_id: id, file: { name: 'portrait.png', mimeType: 'image/png', buffer } },
  })
  assert.ok(upload.ok())
  const file_id = (await upload.json()).data.id
  const file = studio + '/files/' + file_id
  await send(actor(a) + '/images', { file_id, view_angle: 'FRONT' })
  const usages = (await send(file)).usages
  assert.ok(usages.length)
  const unaffected = () => Promise.all([actor(a), actor(b), role(second), actor(a) + '/images',
    studio + '/chapters/' + chapter.id, studio + '/projects/' + id + '/story-identities',
    api + '/api/v1/film/tasks', role(first) + '/looks'].map(url => send(url)))
  const before = await unaffected()
  const button = name => page.getByRole('button', { name, exact: true })
  const open = async current => {
    await page.goto(origin + '/projects/' + id + '?tab=roles')
    await button(first.name).click()
    await button('默认演员 · ' + current).waitFor()
  }
  const choose = async (current, next) => {
    await button('默认演员 · ' + current).click()
    await page.getByRole('radio', { name: next, exact: true }).check()
  }
  const save = async expected => {
    await page.getByText('请选择有效的本项目演员', { exact: true }).waitFor({ state: 'hidden', timeout: 3000 })
    const response = page.waitForResponse(r => r.url().endsWith('/default-actor') && r.request().method() === 'PUT')
    await button('保存选角').click({ timeout: 4000 })
    assert.ok((await response).ok())
    const saved = await send(role(first))
    assert.equal(saved.default_actor_id, expected)
    assert.equal(saved.description, '二十二岁')
    assert.deepEqual(saved.references, [])
    assert.equal((await send(actor(a))).age_appearance, '二十八岁')
    await page.goto('about:blank')
  }
  const writes = []
  page.on('request', request => {
    if (['POST', 'PATCH', 'PUT', 'DELETE'].includes(request.method())) writes.push(new URL(request.url()).pathname)
  })
  await open(a.name)
  await choose(a.name, b.name)
  await page.getByRole('button', { name: /^取\s*消$/ }).click()
  assert.equal((await send(role(first))).default_actor_id, a.id)
  const unavailable = await create('actor', '临时演员')
  await choose(a.name, unavailable.name)
  await send(actor(unavailable) + '?review=' + (await send(actor(unavailable) + '/removal')).review, undefined, 'DELETE')
  const failed = page.waitForResponse(r => r.url().endsWith('/default-actor') && r.request().method() === 'PUT')
  await button('保存选角').click()
  assert.equal((await failed).status(), 422)
  await page.getByText('请选择有效的本项目演员', { exact: true }).waitFor()
  assert.equal((await send(role(first))).default_actor_id, a.id)
  await page.getByRole('radio', { name: b.name, exact: true }).check()
  await page.getByText('默认演员 · ' + b.name, { exact: true }).waitFor()
  await save(b.id)
  await open(b.name)
  await choose(b.name, '解除选角')
  await page.getByText('保存后将解除选角，演员和照片仍会保留。', { exact: true }).waitFor({ timeout: 3000 })
  await save(null)
  await open('未选角')
  assert.deepEqual(await unaffected(), before)
  await reject({ actor_id: a.id }, [422])
  assert.equal((await send(role(first))).default_actor_id, null)
  await choose('未选角', a.name)
  await save(a.id)
  await open(a.name)
  assert.deepEqual(await unaffected(), before)
  assert.deepEqual((await send(file)).usages, usages)
  assert.deepEqual(await (await page.request.get(file + '/download')).body(), buffer)
  assert.deepEqual(writes, Array(4).fill(new URL(role(first) + '/default-actor').pathname))
  await send(studio + '/projects/' + id, undefined, 'DELETE')
  console.log({ first: first.id, second: second.id, actor: a.id })
} finally {
  await cleanup()
}
