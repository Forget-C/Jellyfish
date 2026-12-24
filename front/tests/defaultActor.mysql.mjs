import { assignActor } from './lookConfirmations.mjs'
import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

const { studio, origin, device, cleanup } = await storyRuntime({
  prefix: 'jellyfish-default-actor-', port: 15103, apiPort: 18103,
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const { send } = storyboardRequests(page)
  const project = async () => (await send(studio + '/projects', {
    id: crypto.randomUUID(), name: crypto.randomUUID(), style: '真人都市',
  })).id
  const id = await project()
  const entities = studio + '/entities/'
  const create = (kind, name, project_id = id) => send(entities + kind, {
    id: crypto.randomUUID(), name, project_id,
    ...(kind === 'character' ? { description: name + '短发' } : {}),
  })
  const a = await create('actor', '江涛')
  const first = await create('character', '林渡')
  const second = await create('character', '林海')
  const role = r => entities + 'character/' + r.id
  const cast = (r, actor_id) => assignActor(send, role(r), actor_id)
  for (const r of [first, second]) {
    assert.equal((await send(role(r))).default_actor_id, null)
    await cast(r, a.id)
    const saved = await send(role(r))
    assert.equal(saved.default_actor_id, a.id)
    assert.equal(saved.description, r.name + '短发')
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
  const b = await create('actor', '吴凡')
  const chapter = await send(studio + '/chapters', {
    id: crypto.randomUUID(), project_id: id, index: 0, title: '归航', raw_text: '林渡回来了。',
  })
  const upload = await page.request.post(studio + '/files/upload', {
    multipart: { file: { name: 'portrait.png', mimeType: 'image/png', buffer: await page.screenshot() } },
  })
  assert.ok(upload.ok())
  await send(role(first) + '/images', { file_id: (await upload.json()).data.id, view_angle: 'FRONT' })
  const unaffected = () => Promise.all([actor(a), actor(b), role(second), role(first) + '/images',
    studio + '/chapters/' + chapter.id].map(url => send(url)))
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
    const response = page.waitForResponse(r => r.url().endsWith('/default-actor') && r.request().method() === 'PUT')
    await button('保存选角').click()
    assert.ok((await response).ok())
    assert.equal((await send(role(first))).default_actor_id, expected)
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
  await save(null)
  await open('未选角')
  assert.deepEqual(await unaffected(), before)
  await choose('未选角', a.name)
  await save(a.id)
  await open(a.name)
  assert.deepEqual(writes, Array(4).fill(new URL(role(first) + '/default-actor').pathname))
  await send(studio + '/projects/' + id, undefined, 'DELETE')
  console.log({ first: first.id, second: second.id, actor: a.id })
} finally {
  await cleanup()
}
