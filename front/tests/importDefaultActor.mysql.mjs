import { assignActor } from './lookConfirmations.mjs'
import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

process.env.S05A_NO_GENERATION = '1'
const { api, studio, origin, device, cleanup } = await storyRuntime({
  prefix: 's05a2_t14-', port: 38414, apiPort: 39414, env: { CHAPTER_IDENTITY_TEST: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const { send } = storyboardRequests(page, api + '/test/runtime-controls')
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
  const library = await create('actor', a.name, null)
  const role = entities + 'character/' + first.id
  const actor = entities + 'actor/'
  const cast = actor_id => assignActor(send, role, actor_id)
  await cast(a.id)
  const foreign = await create('actor', a.name, await project())
  for (let i = 0; i < 12; i++) await create('actor', '备选' + i, null)
  const images = []
  for (const view_angle of ['FRONT', 'LEFT']) {
    const bytes = await page.screenshot({ clip: { x: 0, y: 0, width: images.length ? 200 : 100, height: 100 } })
    const upload = await page.request.post(studio + '/files/upload', {
      multipart: { file: { name: 'portrait.png', mimeType: 'image/png', buffer: bytes } },
    })
    assert.ok(upload.ok())
    const file_id = (await upload.json()).data.id
    await send(actor + library.id + '/images', { file_id, view_angle })
    images.push({ file_id, view_angle, bytes })
  }
  const button = name => page.getByRole('button', { name, exact: true })
  const open = async current => {
    await page.goto(origin + '/projects/' + id + '?tab=roles')
    await button(first.name).click()
    await button('默认演员 · ' + current).waitFor()
  }
  const writes = []
  page.on('request', r => {
    if (['POST', 'PATCH', 'PUT', 'DELETE'].includes(r.method())) writes.push(new URL(r.url()).pathname)
  })
  await open(a.name)
  const second = await create('character', '青年林渡')
  const other = entities + 'character/' + second.id
  await assignActor(send, other, a.id)
  const looks = role + '/looks'
  const upload = await page.request.post(looks + '/uploads', { multipart: {
    file: { name: 'look.png', mimeType: 'image/png', buffer: images[0].bytes },
  } })
  const look = await send(looks + '/confirm-uploads', { name: '工装', request_id: crypto.randomUUID(),
    images: [{ upload_id: (await upload.json()).data, view_angle: 'FRONT' }] })
  await send(looks + '/' + look.id + '/images/' + look.images[0].id + '/actor', { actor_id: a.id }, 'PUT')
  const before = await send(looks)
  await button('默认演员 · 江涛').click()
  await button('衍生所选演员').click({ timeout: 5000 })
  const form = page.getByRole('dialog', { name: '衍生演员', exact: true })
  await form.getByRole('textbox', { name: '名称', exact: true }).fill('江川')
  const derived = page.waitForResponse(r => r.url().endsWith('/derive'))
  await form.getByRole('button', { name: '确认衍生' }).click()
  const child = (await (await derived).json()).data
  await page.getByText(/已建档.*江川.*取消/).waitFor()
  assert.equal((await send(role)).default_actor_id, a.id)
  await page.keyboard.press('Escape')
  await open(a.name)
  await button('默认演员 · 江涛').click()
  await page.getByRole('radio', { name: '江川' }).check()
  await cast(null)
  await button('保存选角').click()
  await button('核对后保存').waitFor()
  assert.equal((await send(role)).default_actor_id, null)
  const receiptRequest = page.waitForRequest(r => r.url().endsWith('/default-actor'))
  await button('核对后保存').click()
  const original = (await receiptRequest).postDataJSON()
  await button('默认演员 · 江川').waitFor()
  assert.equal((await send(role)).default_actor_id, child.id)
  assert.equal((await send(other)).default_actor_id, a.id)
  assert.deepEqual(await send(looks), before)
  await cast(null)
  await send(role + '/default-actor', original, 'PUT')
  assert.equal((await send(role)).default_actor_id, null)
  await cast(a.id)
  await send(role + '/default-actor', original, 'PUT')
  assert.equal((await send(role)).default_actor_id, a.id)
  await assert.rejects(cast(foreign.id), /422/)
  await send(api + '/test/runtime-controls', { subject: ['default', 'member'], denied_actions: ['update'] })
  await assert.rejects(cast(child.id), /403/)
  await send(api + '/test/runtime-controls', { subject: ['default', 'admin'] })
  assert.equal((await send(role)).default_actor_id, a.id)
  assert.equal(writes.filter(url => url.endsWith('/derive')).length, 1)
  writes.length = 0
  await open(a.name)
  const choose = async current => {
    await button('默认演员 · ' + current).click()
    await button('从资产库导入演员').click()
    const search = page.getByLabel('搜索来源资产', { exact: true })
    await search.fill(a.name)
    await search.press('Enter')
    await button('选择江涛').click()
  }
  const name = page.getByLabel('副本名称', { exact: true })
  await button('默认演员 · ' + a.name).click()
  await button('从资产库导入演员').click()
  const browse = page.locator('.resource-selection-drawer')
  await browse.locator('.ant-pagination-item-2').click()
  await browse.getByRole('button', { name: '返回', exact: true }).click()
  await browse.waitFor({ state: 'hidden' })
  assert.equal(await button('放弃修改并离开').count(), 0)
  await choose(a.name)
  await name.fill('取消导入')
  await page.getByLabel('搜索来源资产', { exact: true }).fill('')
  const drawer = page.locator('.resource-selection-drawer')
  await drawer.locator('.ant-pagination-item-2').click()
  const image = drawer.locator('.resource-import-pictures img').first()
  const source = await image.getAttribute('src')
  await drawer.locator('.resource-import-pictures [role=button]').first().click()
  await page.locator('.ant-image-preview-img').waitFor()
  await page.keyboard.press('Escape')
  await page.locator('.ant-image-preview-img').waitFor({ state: 'hidden' })
  assert.equal(await image.getAttribute('src'), source)
  assert.equal(await name.inputValue(), '取消导入')
  await drawer.getByRole('button', { name: '返回', exact: true }).click()
  await button('放弃修改并离开').click()
  await drawer.waitFor({ state: 'hidden' })
  await choose(a.name)
  await name.fill('江涛副本')
  await page.getByText(/林渡.*江涛/).first().waitFor()
  assert.deepEqual(writes, [])
  assert.equal((await send(role)).default_actor_id, a.id)
  const actors = async () => (await send(actor + '?project_id=' + id)).items
  const b = await create('actor', '新演员')
  await cast(b.id)
  const response = page.waitForResponse(r => r.url().endsWith('/actor/image-source'))
  await button('导入并指定').click()
  const receipt = await response
  assert.ok(receipt.ok(), await receipt.text())
  const payload = receipt.request().postDataJSON()
  const copy = (await receipt.json()).data
  assert.equal(copy.project_id, id)
  assert.equal(copy.source_id, library.id)
  assert.equal(copy.name, '江涛副本')
  await button('重试指定').waitFor({ timeout: 5000 })
  assert.equal((await send(role)).default_actor_id, b.id)
  assert.equal((await actors()).length, 4)
  await page.getByText(/林渡.*新演员/).first().waitFor()
  await page.getByText(/已导入.*江涛副本/).first().waitFor()
  await button('重试指定').click()
  await button('默认演员 · 江涛副本').waitFor()
  await open(copy.name)
  assert.equal((await send(role)).default_actor_id, copy.id)
  assert.equal((await send(actor + 'image-source', payload)).id, copy.id)
  assert.equal((await actors()).length, 4)
  assert.deepEqual(writes, [actor + 'image-source', role + '/default-actor'].map(url => new URL(url).pathname))
  const members = async () => (await send(actor + copy.id + '/images')).items.filter(item => item.file_id)
  const saved = await members()
  assert.equal(saved.length, 2)
  for (const image of images) {
    const member = saved.find(item => item.view_angle === image.view_angle)
    assert.notEqual(member.file_id, image.file_id)
    assert.equal(member.is_view_default, true)
    assert.equal(member.is_primary, image.view_angle === 'FRONT')
    const download = await page.request.get(studio + '/files/' + member.file_id + '/download')
    assert.deepEqual(await download.body(), image.bytes)
  }
  await assert.rejects(send(actor + 'image-source', { ...payload, id: crypto.randomUUID() }), /^AssertionError.*409/)
  await choose(copy.name)
  await button('再次导入').click()
  await name.fill('另一份项目演员')
  await button('导入并指定').click()
  await button('默认演员 · 另一份项目演员').waitFor()
  await open('另一份项目演员')
  const next = (await send(role)).default_actor_id
  assert.notEqual(next, copy.id)
  assert.equal((await send(actor + next)).source_id, library.id)
  assert.equal((await send(actor + 'image-source', payload)).id, copy.id)
  assert.equal((await send(role)).default_actor_id, next)
  assert.deepEqual(writes.slice(2), writes.slice(0, 2))
  await choose('另一份项目演员')
  await button('再次导入').click()
  await name.fill('失效选图')
  const sourcePhotos = actor + library.id + '/images'
  const selected = (await send(sourcePhotos)).items.find(row => row.file_id === images[1].file_id)
  const selectedUrl = sourcePhotos + '/' + selected.id
  const { review } = await send(selectedUrl + '/removal')
  const removed = await page.request.delete(selectedUrl + '?review=' + review)
  assert.ok(removed.ok(), await removed.text())
  const stale = page.waitForResponse(r => r.url().endsWith('/actor/image-source') && r.request().method() === 'POST')
  await button('导入并指定').click()
  const invalid = await stale
  assert.equal(invalid.status(), 409, await invalid.text())
  assert.equal((await send(role)).default_actor_id, next)
  assert.equal((await actors()).length, 5)
  assert.ok(writes.at(-1).endsWith('/image-source'))
  const indirect = await send(actor + copy.id + '/derive', {
    id: crypto.randomUUID(), project_id: id, name: '副本衍生', hair: '短发',
  })
  assert.equal(indirect.derived_from_id, copy.id)
  const controls = api + '/test/runtime-controls'
  await send(controls, { subject: ['other', 'admin'] })
  await assert.rejects(send(actor + library.id), /404/)
  await send(controls, { subject: ['default', 'member'], denied_actions: ['create'] })
  assert.equal((await send(actor + library.id)).id, library.id)
  await assert.rejects(send(actor + 'image-source', {
    ...payload, id: crypto.randomUUID(), name: '无权复制', reimport_actor: true,
  }), /403/)
  await open('另一份项目演员')
  await choose('另一份项目演员')
  await button('再次导入').waitFor()
  assert.equal(await drawer.getByRole('radio', { name: /^复用/ }).count(), 2)
  await page.getByRole('radio', { name: '复用江涛副本', exact: true }).check()
  assert.equal((await send(role)).default_actor_id, next)
  await button('选用项目演员').click()
  await button('默认演员 · 江涛副本').waitFor()
  await send(controls, { subject: ['default', 'admin'] })
  await open(copy.name)
  assert.equal((await send(role)).default_actor_id, copy.id)
  assert.equal((await actors()).length, 6)
  await choose(copy.name)
  await button('再次导入').click()
  await name.fill('只导入的演员')
  const count = writes.length
  await button('仅导入').click({ timeout: 5000 })
  await drawer.waitFor({ state: 'hidden' })
  assert.deepEqual(writes.slice(count), [new URL(actor + 'image-source').pathname])
  const only = (await actors()).find(row => row.name === '只导入的演员')
  assert.equal(only.source_id, library.id)
  await open(copy.name)
  assert.equal((await send(role)).default_actor_id, copy.id)
  await send(actor + library.id, { name: '更名后', expected_settings: { name: library.name } }, 'PATCH')
  assert.equal((await send(actor + copy.id)).name, copy.name)
  assert.deepEqual(await members(), saved)
  assert.equal((await actors()).length, 7)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(origin + '/projects/' + id + '?tab=roles')
  await button('新建制作角色').click()
  await page.getByRole('button', { name: /^填写设定/ }).click()
  await button('默认演员 · 未选角').click()
  const picker = page.getByRole('dialog', { name: '选择本项目演员', exact: true })
  await picker.getByText(/放弃角色会保留演员/).waitFor()
  assert.ok(await picker.evaluate(node => node.scrollWidth <= node.clientWidth))
  await picker.getByRole('radio', { name: '江川' }).check()
  await button('随建档保存').click()
  await button('默认演员 · 江川').waitFor()
  await page.getByRole('dialog', { name: '新建制作角色', exact: true }).getByRole('button', { name: '返回', exact: true }).click()
  await button('放弃修改并离开').click()
  assert.equal((await send(entities + 'character?project_id=' + id)).pagination.total, 2)
  assert.equal((await send(actor + child.id)).name, child.name)
  assert.equal((await send(other)).default_actor_id, a.id)
  assert.deepEqual(await send(looks), before)
  console.log({ character: first.id, actor: copy.id, source: library.id, writes })
} finally {
  await cleanup()
}
