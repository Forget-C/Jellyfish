import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

const { studio, origin, device, cleanup } = await storyRuntime({
  prefix: 'jellyfish-s05a27-', port: 15127, apiPort: 18127,
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const { send } = storyboardRequests(page)
  const project = () => send(studio + '/projects', {
    id: crypto.randomUUID(), name: crypto.randomUUID(), style: '真人都市',
  })
  const { id } = await project()
  const entities = studio + '/entities/'
  const create = (kind, name, project_id = id) => send(entities + kind, {
    id: crypto.randomUUID(), name, project_id, ...(kind === 'character' ? { description: '人物设定' } : {}),
  })
  const character = await create('character', '林渡')
  const role = entities + 'character/' + character.id
  const looks = role + '/looks'
  const picture = async (name, color) => {
    await page.setContent(`<body style="background:${color};font-size:40px">${name}</body>`)
    return { name: name + '.png', mimeType: 'image/png', buffer: await page.screenshot({ clip: { x: 0, y: 0, width: 300, height: 200 } }) }
  }
  const response = await page.request.post(looks, { multipart: {
    request_id: crypto.randomUUID(), name: '工装', view_angle: 'FRONT', file: await picture('工装', 'gray'),
  } })
  assert.ok(response.ok(), await response.text())
  const look = (await response.json()).data
  const button = name => page.getByRole('button', { name, exact: true })
  const open = async () => {
    await page.goto(origin + '/projects/' + id + '?tab=roles')
    await button('林渡').click()
    await button('进入资产库').click()
    await page.getByLabel('副本名称').waitFor()
  }
  await open()
  await page.getByText('请先补充有效档案照，再将角色转为演员。').waitFor({ timeout: 3000 })
  assert.ok(await button('确认入库').isDisabled())
  assert.ok(!(await send(role)).library_copy_id)
  await page.goto('about:blank')
  const conflict = await create('actor', character.name, null)
  const originals = new Map()
  for (const [view_angle, color] of [['FRONT', 'red'], ['FRONT', 'orange'], ['LEFT', 'blue']]) {
    const file = await picture(color, color)
    const upload = await page.request.post(studio + '/files/upload', { multipart: { file } })
    const file_id = (await upload.json()).data.id
    originals.set(file_id, file.buffer)
    await send(role + '/images', { file_id, view_angle })
  }
  const images = async path => (await send(path + '/images')).items
  const rows = await images(role)
  const alternate = rows.find(row => !row.is_view_default)
  const side = rows.find(row => row.view_angle === 'LEFT')
  await send(role + '/images/' + alternate.id, { is_view_default: true }, 'PATCH')
  await send(role + '/images/' + side.id, { is_primary: true }, 'PATCH')
  // 已上传但尚未采用的候选与空槽都不能进入入库清单。
  const staged = await page.request.post(looks + '/uploads', { multipart: { file: await picture('候选', 'lime') } })
  assert.ok(staged.ok(), await staged.text())
  const empty = await send(role + '/images', { view_angle: 'BACK' })
  assert.equal(empty.file_id, null)
  const all = await images(role)
  assert.equal(all.length, 4)
  const before = all.filter(image => image.file_id)
  assert.equal(before.find(row => row.is_primary).id, side.id)
  assert.ok(before.find(row => row.id === alternate.id).is_view_default)
  const writes = []
  page.on('request', r => { if (r.method() === 'POST') writes.push(new URL(r.url()).pathname) })
  await open()
  const name = page.getByLabel('副本名称')
  assert.equal(await name.inputValue(), character.name)
  const cards = page.getByAltText(/^入库图片 /)
  await cards.nth(2).waitFor()
  assert.equal(await cards.count(), 3)
  for (const member of before) {
    const card = page.getByAltText('入库图片 ' + member.id, { exact: true }).locator('../..')
    const text = await card.innerText()
    assert.ok(text.includes(member.view_angle === 'LEFT' ? '侧面' : '正面'), text)
    assert.equal(text.includes('主图'), member.is_primary)
    assert.equal(text.includes('视角默认'), member.is_view_default)
  }
  await button('返回编辑').click()
  assert.ok(!(await send(role)).library_copy_id)
  await button('进入资产库').click()
  await button('确认入库').click()
  await page.getByText(/资产库中已存在同名对象/).first().waitFor()
  await name.fill('林渡副本')
  await page.getByRole('button', { name: /确认入库/ }).click()
  await page.getByText('查看库中资产').first().waitFor()
  const saved = await send(role)
  assert.equal(saved.name, character.name)
  const actor = entities + 'actor/' + saved.library_copy_id
  const copy = await send(actor)
  assert.equal(copy.name, '林渡副本')
  assert.equal(copy.source_character_id, character.id)
  assert.ok(!copy.description && !copy.references?.length && !copy.project_id)
  assert.equal((await send(entities + 'actor/' + conflict.id)).name, character.name)
  const result = await images(actor)
  assert.equal(result.length, 3)
  for (const member of result) {
    const source = before.find(row => row.view_angle === member.view_angle && row.is_view_default === member.is_view_default)
    assert.equal(member.is_primary, source.is_primary)
    assert.ok(!originals.has(member.file_id))
    const download = await page.request.get(studio + '/files/' + member.file_id + '/download')
    assert.deepEqual(await download.body(), originals.get(source.file_id))
  }
  assert.deepEqual(await images(role), all)
  assert.deepEqual(await send(looks), [look])
  const link = page.getByRole('link', { name: '查看库中资产' }).first()
  await page.goto(new URL(await link.getAttribute('href'), origin).href)
  await page.getByText('从角色转化 · 详情只读').first().waitFor()
  await page.goto(origin + '/projects/' + id + '?tab=roles')
  await button('林渡').click()
  await link.waitFor()
  const publish = new URL(role + '/publish-to-library').pathname
  assert.deepEqual(writes, [publish, publish])
  console.log({ role, actor, files: result.map(row => row.file_id) })
} finally { await cleanup() }
