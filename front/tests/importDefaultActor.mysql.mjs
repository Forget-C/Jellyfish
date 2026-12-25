import { assignActor } from './lookConfirmations.mjs'
import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

const { studio, origin, device, cleanup } = await storyRuntime({
  prefix: 'jellyfish-s05a06-', port: 15106, apiPort: 18106,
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
  const library = await create('actor', a.name, null)
  const role = entities + 'character/' + first.id
  const actor = entities + 'actor/'
  const cast = actor_id => assignActor(send, role, actor_id)
  await cast(a.id)
  await create('actor', a.name, await project())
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
  assert.equal((await actors()).length, 3)
  await page.getByText(/林渡.*新演员/).first().waitFor()
  await page.getByText(/已导入.*江涛副本/).first().waitFor()
  await button('重试指定').click()
  await button('默认演员 · 江涛副本').waitFor()
  await open(copy.name)
  assert.equal((await send(role)).default_actor_id, copy.id)
  assert.equal((await send(actor + 'image-source', payload)).id, copy.id)
  assert.equal((await actors()).length, 3)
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
  await send(actor + library.id, { name: '更名后', expected_settings: { name: library.name } }, 'PATCH')
  assert.equal((await send(actor + copy.id)).name, copy.name)
  assert.deepEqual(await members(), saved)
  assert.equal((await actors()).length, 4)
  console.log({ character: first.id, actor: copy.id, source: library.id, writes })
} finally {
  await cleanup()
}
