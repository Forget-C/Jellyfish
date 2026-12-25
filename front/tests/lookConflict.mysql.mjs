import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

const { studio, origin, device, cleanup } = await storyRuntime({
  prefix: 'jellyfish-s05a31-', port: 15331, apiPort: 18331,
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const { send } = storyboardRequests(page)
  const project = await send(studio + '/projects', {
    id: crypto.randomUUID(), name: crypto.randomUUID(), style: '真人都市',
  })
  const role = async name => {
    const character = await send(studio + '/entities/character', {
      id: crypto.randomUUID(), project_id: project.id, name,
    })
    return studio + '/entities/character/' + character.id + '/looks'
  }
  const first = await role('林渡')
  const create = async (url, name, color) => {
    await page.setContent('<body style="background:' + color + '"></body>')
    const buffer = await page.screenshot({ clip: { x: 0, y: 0, width: 80, height: 100 } })
    const response = await page.request.post(url, { multipart: {
      request_id: crypto.randomUUID(), name, view_angle: 'FRONT',
      file: { name: 'look.png', mimeType: 'image/png', buffer },
    } })
    assert.ok(response.ok(), await response.text())
    return (await response.json()).data
  }
  const work = await create(first, '工装', 'blue')
  const dinner = await create(first, '晚宴', 'red')
  const actor = name => send(studio + '/entities/actor', { id: crypto.randomUUID(), project_id: project.id, name })
  const a = await actor('江涛')
  const b = await actor('吴凡')
  const peer = await device({ viewport: { width: 1440, height: 900 } })
  const home = origin + '/projects/' + project.id + '?tab=roles'
  const click = (p, name) => p.getByRole('button', { name, exact: true }).click()
  const open = async p => {
    await p.goto(home, { timeout: 60000 })
    await click(p, '林渡')
  }
  const choose = async (p, name) => {
    await open(p)
    await click(p, '默认演员 · 未选角')
    await p.getByRole('radio', { name }).check()
  }
  const save = async (p, name, path, status) => {
    const reply = p.waitForResponse(r => r.url().endsWith(path) && ['PUT', 'PATCH'].includes(r.request().method()))
    reply.catch(() => {})
    await click(p, name)
    assert.equal((await reply).status(), status)
  }
  await choose(page, a.name)
  await choose(peer, b.name)
  await save(page, '保存选角', '/default-actor', 200)
  await save(peer, '保存选角', '/default-actor', 409)
  assert.equal((await send(first.slice(0, -6))).default_actor_id, a.id)
  assert.ok(await peer.getByRole('radio', { name: b.name }).isChecked())
  await peer.getByRole('alert').filter({ hasText: a.name }).waitFor()
  await save(peer, '核对后保存', '/default-actor', 200)
  assert.equal((await send(first.slice(0, -6))).default_actor_id, b.id)
  const text = p => p.getByRole('textbox', { name: '造型说明', exact: true })
  const edit = async (p, look, value) => {
    await open(p)
    await click(p, '定妆照')
    await p.locator('button[aria-pressed]').getByText(look.name, { exact: true }).click()
    await click(p, '编辑定妆照')
    await text(p).fill(value)
  }
  const read = async look => (await send(first)).find(row => row.id === look.id).description
  await Promise.all([edit(page, work, '蓝色'), edit(peer, work, '灰色')])
  await save(page, '保存定妆照', work.id, 200)
  await save(peer, '保存定妆照', work.id, 409)
  assert.equal(await read(work), '蓝色')
  await peer.getByRole('alert').filter({ hasText: '蓝色' }).waitFor()
  assert.equal(await text(peer).inputValue(), '灰色')
  await save(peer, '核对后保存', work.id, 200)
  assert.equal(await read(work), '灰色')
  await Promise.all([edit(page, work, '旧工装'), edit(peer, dinner, '礼服')])
  await Promise.all([save(page, '保存定妆照', work.id, 200), save(peer, '保存定妆照', dinner.id, 200)])
  assert.equal(await read(work), '旧工装')
  assert.equal(await read(dinner), '礼服')
  await edit(page, work, '初稿')
  const network = await page.context().newCDPSession(page)
  await network.send('Network.enable')
  const latency = value => network.send('Network.emulateNetworkConditions', {
    offline: false, latency: value, downloadThroughput: -1, uploadThroughput: -1,
  })
  await latency(1400)
  const reply = page.waitForResponse(r => r.request().method() === 'PATCH')
  reply.catch(() => {})
  await click(page, '保存定妆照')
  assert.ok(await text(page).isEditable())
  await text(page).fill('新稿')
  assert.ok((await reply).ok())
  await latency(0)
  await page.getByRole('button', { name: '保存定妆照', exact: true }).waitFor()
  assert.equal(await read(work), '初稿')
  assert.equal(await text(page).inputValue(), '新稿')
  assert.ok(await text(page).evaluate(el => document.activeElement === el))
  await page.context().setOffline(true)
  const failure = page.waitForEvent('requestfailed', r => r.method() === 'PATCH')
  failure.catch(() => {})
  await click(page, '保存定妆照')
  await failure
  await page.context().setOffline(false)
  assert.equal(await text(page).inputValue(), '新稿')
  await save(page, '保存定妆照', work.id, 200)
  assert.equal(await read(work), '新稿')
  await network.send('Network.setCacheDisabled', { cacheDisabled: true })
  await latency(1500)
  const imagePending = page.waitForRequest(r => r.url().includes(dinner.images[0].file_id))
  await page.locator('button[aria-pressed]').getByText('晚宴', { exact: true }).click()
  const image = await imagePending
  let received = false
  const imageReply = image.response().then(r => { received = true; return r })
  await click(page, '编辑定妆照')
  await text(page).fill('白色礼服')
  assert.equal(received, false)
  assert.equal((await imageReply)?.status(), 200)
  await latency(0)
  assert.equal(await text(page).inputValue(), '白色礼服')
  assert.ok(await text(page).evaluate(el => document.activeElement === el))
  await save(page, '保存定妆照', dinner.id, 200)
  assert.equal(await read(dinner), '白色礼服')
  assert.equal(await read(work), '新稿')
  await open(page)
  await click(page, '默认演员 · 吴凡')
  await page.getByRole('radio', { name: '江涛' }).check()
  await latency(1400)
  const castReply = page.waitForResponse(r => r.url().endsWith('/default-actor'))
  castReply.catch(() => {})
  await click(page, '保存选角')
  const newChoice = page.getByRole('radio', { name: '解除选角' })
  await newChoice.check()
  assert.ok((await castReply).ok())
  await latency(0)
  await page.getByRole('button', { name: '默认演员 · 江涛', exact: true }).waitFor()
  assert.ok(await newChoice.isChecked())
  assert.ok(await newChoice.evaluate(el => document.activeElement === el))
  await save(page, '保存选角', '/default-actor', 200)
  const roleUrl = first.slice(0, -6)
  assert.equal((await send(roleUrl)).default_actor_id, null)
  const other = await role('周青')
  await page.goto(home.replace('roles', 'actors'), { timeout: 60000 })
  const roles = page.getByRole('link', { name: '制作角色', exact: true })
  await roles.click()
  await click(page, '林渡')
  await click(page, '默认演员 · 未选角')
  await page.getByRole('radio', { name: a.name }).check()
  await network.send('Network.emulateNetworkConditionsByRule', { offline: false, matchedNetworkConditions: [
    { urlPattern: origin + new URL(roleUrl).pathname + '/default-actor', latency: 4500, downloadThroughput: -1, uploadThroughput: -1 },
  ] })
  let done = false
  const old = page.waitForResponse(r => r.url().endsWith('/default-actor')).then(r => { done = true; return r })
  old.catch(() => {})
  await click(page, '保存选角')
  await page.goBack({ waitUntil: 'commit' })
  await page.waitForURL(/tab=actors/)
  await roles.click()
  await click(page, '周青')
  await click(page, '默认演员 · 未选角')
  const selected = page.getByRole('radio', { name: b.name })
  await selected.check()
  assert.equal(done, false)
  assert.ok((await old).ok())
  await network.detach()
  assert.ok(await selected.isChecked())
  await save(page, '保存选角', '/default-actor', 200)
  assert.equal((await send(other.slice(0, -6))).default_actor_id, b.id)
  assert.equal((await send(roleUrl)).default_actor_id, a.id)
  await send(roleUrl + '/default-actor', { actor_id: null, expected_actor_id: a.id }, 'PUT')
  const race = await Promise.all([a, b].map(candidate => page.request.put(roleUrl + '/default-actor', {
    data: { actor_id: candidate.id, expected_actor_id: null },
  })))
  assert.deepEqual(race.map(r => r.status()).sort(), [200, 409])
  assert.equal((await send(roleUrl)).default_actor_id, race[0].ok() ? a.id : b.id)
  const missing = await Promise.all([
    page.request.put(roleUrl + '/default-actor', { data: { actor_id: null } }),
    page.request.patch(first + '/' + work.id, { data: { description: '无原值的旧输入' } }),
  ])
  assert.deepEqual(missing.map(response => response.status()), [422, 422])
  assert.equal((await send(roleUrl)).default_actor_id, race[0].ok() ? a.id : b.id)
  assert.equal(await read(work), '新稿')
  const invalid = await page.request.patch(first + '/' + work.id, {
    data: { description: '不应写入', expected: { name: work.name } },
  })
  assert.equal(invalid.status(), 422)
  assert.equal(await read(work), '新稿')
  const badActor = await page.request.put(roleUrl + '/default-actor', {
    data: { actor_id: null, expected_actor_id: '' },
  })
  assert.equal(badActor.status(), 422)
  assert.equal((await send(roleUrl)).default_actor_id, race[0].ok() ? a.id : b.id)
  console.log({ character: work.character_id, work: work.id, dinner: dinner.id })
} finally {
  await cleanup()
}
