import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

const { studio, origin, device, cleanup } = await storyRuntime({
  prefix: 'jellyfish-production-profiles-', port: 15101, apiPort: 18101,
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const { send } = storyboardRequests(page)
  const project = async () => (await send(studio + '/projects', {
    id: crypto.randomUUID(), name: crypto.randomUUID(), style: '真人都市',
  })).id
  const button = name => page.getByRole('button', { name, exact: true })
  const field = name => page.getByRole('textbox', { name, exact: true })
  const editor = name => page.getByRole('dialog', { name, exact: true })
  const start = async name => {
    await button(name).click()
    await page.getByRole('button', { name: /^填写设定/ }).click()
  }
  const save = async (kind, method) => {
    const result = page.waitForResponse(r => r.url().includes('/entities/' + kind) && r.request().method() === method)
    await button('保存设定').click()
    const response = await result
    assert.ok(response.ok(), await response.text())
    return (await response.json()).data
  }
  const reopen = async name => {
    await editor(name).getByRole('button', { name: '返回', exact: true }).click()
    await editor(name).waitFor({ state: 'hidden' })
    await page.reload()
    await button(name).click()
    await page.locator('input[value="' + name + '"]').waitFor()
  }
  const entities = studio + '/entities/'
  const role = async id => {
    const list = async () => (await send(entities + 'character?project_id=' + id)).items
    await page.goto(origin + '/projects/' + id + '?tab=roles')
    await start('新建制作角色')
    await field('名称').fill('  ')
    await button('保存设定').click()
    await page.getByText('请输入名称', { exact: true }).waitFor()
    await field('名称').fill('取消的草稿')
    assert.deepEqual(await list(), [])
    await editor('新建制作角色').getByRole('button', { name: '返回', exact: true }).click()
    await button('放弃修改并离开').click()
    await editor('新建制作角色').waitFor({ state: 'hidden' })
    assert.deepEqual(await list(), [])
    await start('新建制作角色')
    await field('名称').fill('林渡')
    const requirements = '短发，始终露出左眉。'
    await field('角色设定').fill(requirements)
    const saved = await save('character', 'POST')
    assert.equal(saved.project_id, id)
    const url = entities + 'character/' + saved.id
    assert.deepEqual((await send(url + '/images')).items, [])
    await reopen('林渡')
    assert.equal(await field('角色设定').inputValue(), requirements)
    await field('角色设定').clear()
    assert.match(await field('角色设定').getAttribute('placeholder') ?? '', /外貌.*造型要求/)
    await field('角色设定').fill('离家十年的船长。' + requirements)
    await save('character', 'PATCH')
    assert.equal((await list()).length, 1)
    return url
  }

  const empty = await project()
  const existing = await project()
  const identities = id => studio + '/projects/' + id + '/story-identities'
  const chapter = await send(studio + '/chapters', {
    id: crypto.randomUUID(), project_id: existing, index: 0, title: '归航', raw_text: '林渡回来了。',
  })
  await send(identities(existing), {
    request_id: crypto.randomUUID(), expected_revision: 0,
    attributes: { display_name: '林渡', identification: '归来的船长', kind: 'person' },
  })
  const story = async () => Promise.all([send(identities(existing)), send(studio + '/chapters/' + chapter.id)])
  const before = await story()
  const writes = []
  page.on('request', request => {
    if (['POST', 'PATCH', 'PUT', 'DELETE'].includes(request.method())) writes.push(new URL(request.url()).pathname)
  })
  const first = await role(empty)
  await page.goto(origin + '/projects/' + empty + '?tab=actors')
  await start('新建')
  await field('名称').fill('江涛')
  await field('五官特征').fill('深眼窝')
  const actor = await save('actor', 'POST')
  assert.equal(actor.project_id, empty)
  const actorUrl = entities + 'actor/' + actor.id
  const addPhoto = async x => {
    const bytes = await page.screenshot({ clip: { x, y: 0, width: 100, height: 100 } })
    const upload = await page.request.post(studio + '/files/upload', {
      multipart: { file: { name: 'portrait.png', mimeType: 'image/png', buffer: bytes } },
    })
    assert.ok(upload.ok(), await upload.text())
    const file = (await upload.json()).data.id
    const image = await send(actorUrl + '/images', { file_id: file, view_angle: 'FRONT' })
    assert.deepEqual(await (await page.request.get(studio + '/files/' + file + '/download')).body(), bytes)
    return image
  }
  const a = await addPhoto(0)
  const b = await addPhoto(500)
  assert.notEqual(a.file_id, b.file_id)
  const pictures = async () => (await send(actorUrl + '/images')).items.filter(item => item.file_id)
  const previous = (await pictures()).find(item => item.is_primary)
  await reopen('江涛')
  await button('查看多角度图片').click()
  const choice = page.getByRole('button', { name: /^设为主图正面图片/ }).first()
  const updated = page.waitForResponse(r => r.url().includes('/images/') && r.request().method() === 'PATCH')
  await choice.click()
  assert.ok((await updated).ok())
  const current = (await pictures()).find(item => item.is_primary)
  assert.notEqual(current.id, previous?.id)
  await editor('图片集合').getByRole('button', { name: '关闭', exact: true }).last().click()
  assert.equal(await field('五官特征').inputValue(), '深眼窝')
  await field('五官特征').fill('深眼窝，直鼻梁')
  await save('actor', 'PATCH')
  const saved = await send(actorUrl)
  assert.equal(saved.facial_features, '深眼窝，直鼻梁')
  assert.doesNotMatch(saved.description, /船长/)
  assert.equal((await pictures()).find(item => item.is_primary).file_id, current.file_id)
  assert.equal((await send(first)).description, '离家十年的船长。短发，始终露出左眉。')
  assert.deepEqual((await send(identities(empty))).items, [])
  const second = await role(existing)
  assert.notEqual(first, second)
  assert.deepEqual(await story(), before)
  assert.deepEqual(writes, [entities + 'character', first, entities + 'actor', actorUrl + '/images/' + current.id, actorUrl, entities + 'character', second]
    .map(url => new URL(url).pathname))
  for (const scope of [{ project_id: existing }, {}]) {
    const other = await send(entities + 'actor', { id: crypto.randomUUID(), name: '江涛', ...scope })
    assert.notEqual(other.id, actor.id)
    await send(entities + 'actor/' + other.id, { facial_features: '圆脸', expected_settings: { facial_features: other.facial_features } }, 'PATCH')
    assert.equal((await send(actorUrl)).facial_features, '深眼窝，直鼻梁')
  }
  console.log({ first, second, actorUrl, current: current.file_id, writes })
} finally {
  await cleanup()
}
