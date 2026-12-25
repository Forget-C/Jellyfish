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
  await page.getByText('角色档案照已停写，请前往演员详情维护档案照。').waitFor()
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
  await page.getByText('角色档案照已停写，请前往演员详情维护档案照。').waitFor()
  assert.ok(await button('确认入库').isDisabled())
  assert.equal(await button('从定妆照补选').count(), 0)
  const source = { look_id: look.id, image_id: selected.id, file_id: selected.file_id }
  await assert.rejects(send(role + '/profile-images', { source, view_angle: 'FRONT' }), /409 .*角色档案照已停写/)
  await button('返回编辑').click()
  await open()
  assert.ok(await button('确认入库').isDisabled())
  assert.deepEqual(await images(role), [])
  assert.ok(!(await send(role)).library_copy_id)
  assert.deepEqual((await send(looks))[0].images, saved.images)
  assert.deepEqual(writes.filter(url => /profile-images|publish-to-library/.test(url)), [])
} finally { await cleanup() }
