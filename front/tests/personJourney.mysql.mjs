import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

process.env.S05A_NO_GENERATION = '1'
const { api, studio, origin, device, cleanup } = await storyRuntime({
  prefix: 's05a1_t40-', port: 28140, apiPort: 29140, env: { CHAPTER_IDENTITY_TEST: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const project = async () => (await send(studio + '/projects', {
    id: crypto.randomUUID(), name: crypto.randomUUID(), style: '真人都市',
  })).id
  const button = name => page.getByRole('button', { name, exact: true })
  const field = name => page.getByRole('textbox', { name, exact: true })
  const actors = studio + '/entities/actor'
  const enter = id => page.goto(origin + (id ? '/projects/' + id + '?tab=actors' : '/assets?tab=actor'))
  const start = async id => {
    await button(id ? '新建' : '新建演员').first().click()
    await page.getByRole('button', { name: /^填写设定/ }).click()
  }
  const save = async method => {
    const result = page.waitForResponse(r => r.url().includes('/entities/actor') && r.request().method() === method)
    await button('保存设定').click()
    return result
  }
  const create = async id => {
    await enter(id)
    await start(id)
    await field('名称').fill('江涛')
    const response = await save('POST')
    assert.ok(response.ok(), await response.text())
    const { data } = await response.json()
    assert.equal(data.project_id ?? null, id)
    return data
  }
  const empty = await project()
  const existing = await project()
  const identities = id => studio + '/projects/' + id + '/story-identities'
  const chapter = await send(studio + '/chapters', {
    id: crypto.randomUUID(), project_id: existing, index: 0, title: '归航', raw_text: '外景 渡口 日。江涛回来了。林渡：师父！', condensed_text: '江涛回到渡口，林渡迎接。',
  })
  const identity = await send(identities(existing), {
    request_id: crypto.randomUUID(), expected_revision: 0,
    attributes: { display_name: '江涛', identification: '船长', kind: 'person' },
  })
  const student = await send(identities(existing), {
    request_id: crypto.randomUUID(), expected_revision: 0,
    attributes: { display_name: '林渡', identification: '学徒', kind: 'person' },
  })
  await send(studio + '/projects/' + existing + '/story-relations', {
    source_id: identity.id, target_id: student.id, semantic: 'mentor', scope: '全剧', evidence: '师徒关系',
    expected_revision: 0, confirmed_setting: true, request_id: crypto.randomUUID(),
  })
  const untouched = () => Promise.all([
    send(identities(existing)), send(identities(empty)), send(studio + '/chapters/' + chapter.id),
    send(studio + '/projects/' + existing + '/story-relations/' + identity.id),
    send(api + '/api/v1/film/tasks'),
  ])
  const before = await untouched()
  assert.ok(before[2].raw_text && before[2].condensed_text)
  page.setDefaultTimeout(9000)
  const writes = []
  page.on('request', r => {
    if (r.method() !== 'GET' && r.url().includes('/entities/')) writes.push(r.method() + ' ' + r.url().split('/entities/')[1])
  })
  await page.setContent('<body style="margin:0">' + ['coral', 'cyan', 'lime', 'gold', 'pink', 'blue'].map((color, i) =>
    '<div style="height:100px;background:' + color + '">' + (i + 1) + '</div>').join('') + '</body>')
  const files = await Promise.all([80, 90, 100, 110, 120, 130].map(async (width, index) => ({
    name: width + '.png', mimeType: 'image/png',
    buffer: await page.screenshot({ clip: { x: 0, y: index * 100, width, height: 100 } }),
  })))
  const actor = await create(empty)
  const other = await create(existing)
  const library = await create(null)
  const roles = studio + '/entities/character'
  const home = (id = empty) => page.goto(origin + '/projects/' + id + '?tab=roles')
  const click = name => button(name).click()
  const radio = name => page.getByRole('radio', { name, exact: true }).check()
  const write = async (suffix, action, method = 'POST') => {
    const result = page.waitForResponse(r => r.url().endsWith(suffix) && r.request().method() === method)
    await click(action)
    const response = await result
    assert.ok(response.ok(), await response.text())
    return (await response.json()).data
  }
  const draft = async (name, id) => {
    await home(id)
    await click('新建制作角色')
    await page.getByRole('button', { name: /^填写设定/ }).click()
    await field('名称').fill(name)
  }
  const discard = async () => {
    const dialog = page.getByRole('dialog', { name: '新建制作角色' })
    await dialog.getByRole('button', { name: '返回', exact: true }).click()
    await click('放弃修改并离开')
    await dialog.waitFor({ state: 'hidden' })
  }
  await draft('江涛', existing)
  const same = await write('/character', '保存设定')
  await enter(empty)
  await click('江涛')
  await click('用此演员新建制作角色')
  await button('默认演员 · 江涛').waitFor()
  await discard()
  await draft('取消的角色')
  await click('新建项目演员并待选')
  const drawer = page.getByRole('dialog', { name: '新建演员' })
  await drawer.getByRole('textbox', { name: '名称', exact: true }).fill('张晨')
  const actorSaved = page.waitForResponse(r => r.url().endsWith('/actor') && r.request().method() === 'POST')
  await drawer.getByRole('button', { name: '保存设定' }).click()
  const second = (await (await actorSaved).json()).data
  await button('上传档案照').waitFor()
  await page.getByRole('dialog', { name: '张晨' }).getByRole('button', { name: '返回', exact: true }).click()
  await button('默认演员 · 张晨').waitFor()
  await discard()
  const list = async (path, id) => (await send(path + (id ? '?project_id=' + id : ''))).items.map(row => row.id).sort()
  assert.deepEqual(await list(roles, empty), [])
  assert.deepEqual(await list(actors, empty), [actor.id, second.id].sort())
  await draft('青年林渡')
  await field('角色设定').fill('二十岁')
  const role = await write('/character', '保存设定')
  const entity = roles + '/' + role.id
  const url = entity + '/looks'
  const open = async () => {
    await home()
    await click('青年林渡')
    await click('定妆照')
  }
  await open()
  const batches = [['工装', files.slice(0, 3)], ['晚宴', files.slice(3, 5)]]
  for (const [i, [name, batch]] of batches.entries()) {
    await click('新建定妆照')
    await page.getByRole('textbox', { name: '套名' }).fill(name)
    await page.getByLabel('上传图片', { exact: true }).setInputFiles(batch)
    await page.getByText('已上传，尚未应用', { exact: true }).nth(batch.length - 1).waitFor()
    await page.getByRole('radio', { name: '侧面' }).last().check()
    await click('保存定妆照')
    await page.getByRole('button', { name, pressed: true }).waitFor()
    if (i) continue
    await page.getByRole('group', { name: /图片/ }).filter({ has: page.getByText('主图', { exact: true }) })
      .getByRole('button', { name: '记录实际演员' }).click()
    await page.getByRole('radio', { name: actor.name, exact: true }).check()
    await click('确认记录')
    await page.getByText('实际演员 · ' + actor.name, { exact: true }).waitFor()
  }
  const saved = await send(url)
  const primary = name => saved.find(item => item.name === name).images.find(item => item.is_primary).file_id
  const work = primary('工装')
  const dinner = primary('晚宴')
  const cover = async (source, key) => {
    await home()
    const card = page.locator('article').filter({ hasText: '青年林渡' })
    await card.getByText(source, { exact: true }).waitFor()
    await card.locator('img[src*="' + key + '"]').evaluate(node => node.decode())
  }
  const prefer = async name => {
    await open()
    await page.locator('button[aria-pressed]').getByText(name, { exact: true }).click()
    await write('/preferred', '设为常用造型', 'PUT')
  }
  await prefer('晚宴')
  await cover('常用 · 晚宴 · 实际演员未记录', dinner)
  await prefer('工装')
  await cover('常用 · 工装 · 江涛', work)
  const original = await send(url)
  await draft('林海')
  await click('默认演员 · 未选角')
  await radio('江涛')
  await click('随建档保存')
  const companion = await write('/character', '创建并选用')
  await draft('周青')
  const borrowed = await write('/character', '保存设定')
  const edit = async name => {
    await home()
    await click(name)
    await button('选择参考主体').waitFor()
  }
  const cast = async (from, to) => {
    await edit('青年林渡')
    await click('默认演员 · ' + from)
    await radio(to || '解除选角')
    await write('/default-actor', '保存选角', 'PUT')
    await button('默认演员 · ' + (to || '未选角')).waitFor()
  }
  await cast('未选角', '江涛')
  await field('角色设定').fill('放弃的文字')
  await click('管理江涛的档案照')
  const appearances = page.getByRole('region', { name: '当前出演' })
  await appearances.getByText('林海').waitFor()
  await appearances.getByText('青年林渡').waitFor()
  assert.equal(await appearances.getByRole('button').count(), 2)
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), click('上传档案照')])
  await chooser.setFiles(files[5])
  await page.getByText('正面', { exact: true }).last().click()
  const photo = await write('/images', '确认加入档案')
  await page.getByRole('dialog', { name: '江涛', exact: true }).getByRole('button', { name: '返回', exact: true }).click()
  await button('管理江涛的档案照').waitFor()
  assert.equal(await field('角色设定').inputValue(), '放弃的文字')
  await page.getByRole('dialog', { name: '江涛', exact: true }).waitFor({ state: 'hidden' })
  await click('返回')
  await click('放弃修改并离开')
  for (const [name, text] of [['青年林渡', '二十岁'], ['林海', '']]) {
    await edit(name)
    await button('管理江涛的档案照').waitFor()
    await page.locator('img[src*="' + photo.file_id + '"]:visible').first().evaluate(node => node.decode())
    assert.equal(await field('角色设定').inputValue(), text)
  }
  for (const target of [borrowed, role]) {
    await edit(target.name)
    await button('选择参考主体').click()
    const picker = page.locator('.resource-reference-page')
    await picker.getByText('项目资源', { exact: true }).first().click()
    await page.getByLabel('参考主体类别').click()
    await page.locator('.ant-select-item-option').getByText('演员', { exact: true }).click()
    await button('选择参考资源 江涛').click()
    await page.getByRole('button', { name: '正面 #' + photo.id }).click()
    await write('/character/' + target.id, '保存长期参考', 'PATCH')
    await button('保存长期参考').waitFor({ state: 'hidden' })
  }
  const reference = [{ role: 'identity', source_kind: 'actor', source_id: actor.id,
    source_image_id: photo.id, file_id: photo.file_id, view_angle: 'FRONT' }]
  const verify = async expected => {
    assert.equal((await send(entity)).default_actor_id, expected)
    assert.equal((await send(roles + '/' + companion.id)).default_actor_id, actor.id)
    assert.equal((await send(roles + '/' + borrowed.id)).default_actor_id, null)
    for (const target of [role, borrowed]) assert.deepEqual((await send(roles + '/' + target.id)).references, reference)
    assert.deepEqual(await send(url), original)
  }
  await verify(actor.id)
  await cast('江涛', '张晨')
  await cover('人选不同 · 常用 · 工装 · 江涛', work)
  await verify(second.id)
  await cast('张晨', null)
  await cover('常用 · 工装 · 江涛', work)
  await verify(null)
  assert.deepEqual(await list(actors, empty), [actor.id, second.id].sort())
  assert.deepEqual(await list(actors, existing), [other.id])
  assert.deepEqual(await list(actors), [library.id])
  assert.deepEqual(await list(roles, existing), [same.id])
  assert.deepEqual(await list(roles, empty), [role.id, companion.id, borrowed.id].sort())
  const matched = new Set()
  for (const key of [photo.file_id, ...saved.flatMap(item => item.images.map(image => image.file_id))]) {
    const path = studio + '/files/' + key
    const detail = await send(path)
    const locations = detail.asset_locations.map(row => row.asset_id).sort()
    assert.deepEqual(locations, key === photo.file_id ? [role.id, borrowed.id, actor.id].sort() : [role.id])
    const bytes = await (await page.request.get(path + '/download')).body()
    matched.add(files.findIndex(file => file.buffer.equals(bytes)))
  }
  assert.deepEqual(matched, new Set([0, 1, 2, 3, 4, 5]))
  assert.deepEqual(await untouched(), before)
  console.log({ empty, existing, photo: photo.file_id, work, dinner, writes })
} finally { await cleanup() }
