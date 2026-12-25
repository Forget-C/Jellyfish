import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await storyRuntime({
  env: { CHAPTER_IDENTITY_TEST: '1', PORTRAIT_BROWSER_FIXTURE: '1' },
  prefix: 'jellyfish-s05a13-', port: 15113, apiPort: 18113,
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const project = () => send(studio + '/projects', {
    id: crypto.randomUUID(), name: crypto.randomUUID(), style: '真人都市',
  })
  const { id } = await project()
  const entities = studio + '/entities/'
  const create = (kind, name, project_id = id) => send(entities + kind, {
    id: crypto.randomUUID(), name, project_id,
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
  const pick = role + '/profile-images'
  const image = look.images[0]
  const source = { look_id: look.id, image_id: image.id, file_id: image.file_id }
  const request = { source, view_angle: 'LEFT' }
  const actor = await create('actor', '江涛', null)
  const photos = entities + 'actor/' + actor.id + '/images'
  const file = await picture('演员', 'orange')
  const upload = await page.request.post(studio + '/files/upload', { multipart: { file } })
  const photo = await send(photos, { file_id: (await upload.json()).data.id, view_angle: 'FRONT' })
  const ref = { role: 'identity', source_kind: 'actor', source_id: actor.id, source_image_id: photo.id,
    file_id: photo.file_id, view_angle: 'FRONT' }
  const external = { source: ref, view_angle: 'LEFT' }
  const snapshot = () => Promise.all([
    send(role), send(role + '/images'), send(photos), send(looks),
    ...[image, photo].map(item => send(studio + '/files/' + item.file_id)),
  ])
  const before = await snapshot()
  await page.goto(origin + '/projects/' + id + '?tab=roles')
  const button = name => page.getByRole('button', { name, exact: true })
  await button(character.name).click()
  await button('定妆照').click()
  await button('编辑定妆照').waitFor()
  assert.equal(await button('补入档案照').count(), 0)
  for (const data of [request, external, request, external]) {
    await assert.rejects(send(pick, data), /409 .*角色档案照已停写/)
  }
  await page.reload()
  await button(character.name).click()
  await button('默认演员 · 未选角').waitFor()
  assert.deepEqual(await snapshot(), before)
  const download = await page.request.get(studio + '/files/' + photo.file_id + '/download')
  assert.deepEqual(await download.body(), file.buffer)
  assert.deepEqual((await send(controls)).media_calls, [])
} finally { await cleanup() }
