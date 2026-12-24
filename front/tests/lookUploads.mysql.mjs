import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

const { studio, origin, device, cleanup } = await storyRuntime({
  prefix: 'jellyfish-s05a09-', port: 15109, apiPort: 18109,
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const { send } = storyboardRequests(page)
  const project = await send(studio + '/projects', {
    id: crypto.randomUUID(), name: crypto.randomUUID(), style: '真人都市',
  })
  const role = await send(studio + '/entities/character', {
    id: crypto.randomUUID(), project_id: project.id, name: '林渡',
  })
  const entity = studio + '/entities/character/' + role.id
  const url = entity + '/looks'
  const files = await Promise.all([80, 90, 100, 110, 120].map(async width => ({
    name: width + '.png', mimeType: 'image/png',
    buffer: await page.screenshot({ clip: { x: 0, y: 0, width, height: 100 } }),
  })))
  const upload = async (file, status = 200) => {
    const response = await page.request.post(url + '/uploads', { multipart: { file } })
    assert.equal(response.status(), status, await response.text())
    return (await response.json()).data
  }
  const second = await upload(files[1])
  await upload({ ...files[0], buffer: Buffer.from('broken') }, 422)
  assert.deepEqual(await send(url), [])
  const first = await upload(files[0])
  const third = await upload(files[2])
  const confirm = url + '/confirm-uploads'
  const batch = {
    name: '工装', request_id: crypto.randomUUID(),
    images: [
      { upload_id: first, view_angle: 'FRONT' },
      { upload_id: second, view_angle: 'FRONT' },
      { upload_id: third, view_angle: 'LEFT' },
    ],
  }
  const saved = await send(confirm, batch)
  const verify = async (look, expected) => {
    assert.equal(look.images.length, expected.length)
    for (const [index, [angle, primary, preferred]] of expected.entries()) {
      const file = files[index]
      const matches = []
      for (const image of look.images) {
        const content = await (await page.request.get(studio + '/files/' + image.file_id + '/download')).body()
        if (content.equals(file.buffer)) matches.push([image.view_angle, image.is_primary, image.is_view_default])
      }
      assert.deepEqual(matches, [[angle, primary, preferred]])
    }
  }
  const initial = [['FRONT', true, true], ['FRONT', false, false], ['LEFT', false, true]]
  await verify(saved, initial)
  assert.deepEqual(await send(confirm, batch), saved)
  assert.deepEqual(await send(url), [saved])
  const append = url + '/' + saved.id + '/uploads'
  const additions = { images: [
    { upload_id: await upload(files[3]), view_angle: 'FRONT' },
    { upload_id: await upload(files[4]), view_angle: 'BACK' },
  ] }
  const extra = await send(append, additions)
  const expected = [...initial, ['FRONT', false, false], ['BACK', false, true]]
  await verify(extra, expected)
  assert.deepEqual(await send(append, additions), extra)
  assert.deepEqual(await send(url), [extra])
  for (const images of [[], additions.images.slice(0, 1).concat(additions.images[0]), [{ upload_id: first, view_angle: 'other' }]]) {
    assert.equal((await page.request.post(append, { data: { images } })).status(), 422)
  }
  assert.equal((await page.request.post(append, { data: { images: [
    { upload_id: await upload(files[0]), view_angle: 'TOP' },
    { upload_id: crypto.randomUUID(), view_angle: 'BACK' },
  ] } })).status(), 404)
  assert.deepEqual(await send(url), [extra])
  for (const image of extra.images) {
    assert.equal((await page.request.delete(studio + '/files/' + image.file_id)).status(), 409)
  }
  console.log({ saved, extra })
} finally {
  await cleanup()
}
