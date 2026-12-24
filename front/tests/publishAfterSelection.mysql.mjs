import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

const { studio, origin, device, cleanup } = await storyRuntime({
  prefix: 'jellyfish-s05a28-', port: 15128, apiPort: 18128,
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const { send } = storyboardRequests(page)
  const writes = []
  page.on('request', request => {
    if (request.method() === 'POST') writes.push(new URL(request.url()).pathname)
  })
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
  const button = name => page.getByRole('button', { name, exact: true })
  const open = async (name = character.name) => {
    await page.goto(origin + '/projects/' + id + '?tab=roles')
    await button(name).click()
    await button('进入资产库').click()
    await page.getByLabel('副本名称').waitFor()
  }
  const images = async path => (await send(path + '/images')).items
  await open()
  await page.getByText('请先补充有效档案照，再将角色转为演员。').waitFor()
  assert.ok(await button('确认入库').isDisabled())
  await button('返回编辑').click()
  assert.ok(!(await send(role)).library_copy_id)
  await page.goto('about:blank')
  const response = await page.request.post(looks, { multipart: {
    request_id: crypto.randomUUID(), name: '工装', view_angle: 'FRONT', file: await picture('工装', 'gray'),
  } })
  assert.ok(response.ok(), await response.text())
  const look = (await response.json()).data
  const extra = await page.request.post(looks + '/uploads', { multipart: { file: await picture('侧面', 'pink') } })
  const saved = await send(looks + '/' + look.id + '/uploads', {
    images: [{ upload_id: (await extra.json()).data, view_angle: 'LEFT' }],
  })
  const selected = saved.images.find(row => row.view_angle === 'LEFT')
  await open()
  await button('从定妆照补选').click({ timeout: 4000 })
  await page.getByRole('group', { name: /侧面图片/ }).getByText('补入档案照').click()
  await page.getByRole('radio', { name: '正面' }).check()
  await button('确认补入档案').click()
  await button('返回档案照').click()
  await page.getByText('档案照已保存，请核对后确认入库。').waitFor()
  const [portrait] = await images(role)
  assert.equal(portrait.file_id, selected.file_id)
  assert.equal(portrait.view_angle, 'FRONT')
  await page.getByAltText('入库图片 ' + portrait.id).waitFor()
  await button('返回编辑').click()
  assert.ok(!(await send(role)).library_copy_id)
  assert.deepEqual(await images(role), [portrait])
  assert.deepEqual(await send(looks), [saved])
  await open()
  await button('确认入库').click()
  await page.getByText('查看库中资产').first().waitFor()
  const actor = entities + 'actor/' + (await send(role)).library_copy_id
  const copies = await images(actor)
  assert.equal(copies.length, 1)
  assert.equal(copies[0].view_angle, 'FRONT')
  assert.notEqual(copies[0].file_id, selected.file_id)
  const bytes = async file => (await page.request.get(studio + '/files/' + file + '/download')).body()
  assert.deepEqual(await bytes(copies[0].file_id), await bytes(selected.file_id))
  assert.deepEqual(await send(looks), [saved])
  console.log({ role, actor, copy: copies[0].file_id })
  await page.goto('about:blank')
  const subject = await create('actor', '江涛', null)
  const target = entities + 'character/' + (await create('character', '林海')).id
  const upload = async color => {
    const result = await page.request.post(studio + '/files/upload', { multipart: { file: await picture(color, color) } })
    return (await result.json()).data.id
  }
  const orange = await upload('orange')
  const blue = await upload('blue')
  const photo = await send(entities + 'actor/' + subject.id + '/images', { file_id: orange, view_angle: 'FRONT' })
  await send(target, { references: [{ role: 'identity', source_kind: 'actor', source_id: subject.id,
    source_image_id: photo.id, file_id: orange, view_angle: 'FRONT' }] }, 'PATCH')
  await open('林海')
  assert.ok(await button('确认入库').isDisabled())
  await button('从参考图补选').click({ timeout: 4000 })
  await button('长期参考 #' + photo.id).click()
  await page.getByRole('radio', { name: '侧面' }).check()
  await button('确认补入档案').click()
  await page.getByText('档案照已保存，请核对后确认入库。').waitFor()
  const [adopted] = await images(target)
  assert.notEqual(adopted.file_id, orange)
  assert.equal(adopted.view_angle, 'LEFT')
  assert.deepEqual(await bytes(adopted.file_id), await bytes(orange))
  assert.ok(!(await send(target)).library_copy_id)
  const name = page.getByLabel('副本名称')
  await name.fill('林海副本')
  await send(target + '/images/' + adopted.id, { file_id: blue }, 'PATCH')
  await button('确认入库').click()
  await page.getByText('档案照已变化，请重新核对后再入库。').waitFor({ timeout: 4000 })
  assert.equal(await name.inputValue(), '林海副本')
  assert.ok(!(await send(target)).library_copy_id)
  await page.locator('img[src*="' + blue + '"]').first().waitFor()
  await button('确认入库').click()
  await page.getByText('查看库中资产').first().waitFor()
  const library = entities + 'actor/' + (await send(target)).library_copy_id
  assert.equal((await send(library)).name, '林海副本')
  const [replacement] = await images(library)
  assert.deepEqual(await bytes(replacement.file_id), await bytes(blue))
  assert.deepEqual(writes, [role + '/profile-images', role + '/publish-to-library',
    target + '/profile-images', target + '/publish-to-library'].map(url => new URL(url).pathname))
  console.log({ target, library, adopted: adopted.id, replacement: replacement.file_id })
} finally { await cleanup() }
