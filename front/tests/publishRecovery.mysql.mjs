import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

const { api, studio, origin, device, output, cleanup } = await storyRuntime({
  env: { PORTRAIT_BROWSER_FIXTURE: '1', CHAPTER_IDENTITY_TEST: '1' },
  prefix: 'jellyfish-s05a30-', port: 15130, apiPort: 18130,
})
try {
  const page = await device()
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const { id: project_id } = await send(studio + '/projects', {
    id: crypto.randomUUID(), name: crypto.randomUUID(), style: '真人都市',
  })
  const entities = studio + '/entities/'
  const { id } = await send(entities + 'character', { id: crypto.randomUUID(), name: '林渡', project_id })
  const role = entities + 'character/' + id
  const publish = role + '/publish-to-library'
  const originals = new Map()
  const upload = async color => {
    await page.setContent('<body style="background:' + color + '">')
    const buffer = await page.screenshot({ clip: { x: 0, y: 0, width: 100, height: 100 } })
    const result = await page.request.post(studio + '/files/upload', {
      multipart: { file: { buffer, name: color + '.png', mimeType: 'image/png' } },
    })
    const file = (await result.json()).data
    originals.set(file.id, buffer)
    return file.id
  }
  const first = await send(role + '/images', { file_id: await upload('red'), view_angle: 'FRONT' })
  const second = await send(role + '/images', { file_id: await upload('blue'), view_angle: 'FRONT' })
  await send(role + '/images', { file_id: await upload('green'), view_angle: 'LEFT' })
  const images = async path => (await send(path + '/images')).items
  const preview = async () => ({
    name: '林渡副本',
    expected_profile_images: (await images(role)).map(({ id, file_id, view_angle, is_primary, is_view_default }) =>
      ({ id, file_id, view_angle, is_primary, is_view_default })),
  })
  for (const data of [{ name: '未核对' }, { expected_profile_images: null }]) {
    assert.equal((await page.request.post(publish, { data })).status(), 422)
    assert.ok(!(await send(role)).library_copy_id)
  }
  const stale = async (image, changes) => {
    const data = await preview()
    await send(role + '/images/' + image.id, changes, 'PATCH')
    const response = await page.request.post(publish, { data })
    assert.equal(response.status(), 409)
    assert.ok(!(await send(role)).library_copy_id)
  }
  await stale(second, { is_view_default: true })
  await stale(second, { is_primary: true })
  await stale(first, { file_id: await upload('purple') })
  const data = await preview()
  await page.goto(origin + '/projects/' + project_id + '?tab=roles')
  const button = name => page.getByRole('button', { name, exact: true })
  await button('林渡').click()
  await button('进入资产库').click()
  const name = page.getByLabel('副本名称')
  await name.fill(data.name)
  await page.getByAltText(/^入库图片 /).nth(2).waitFor()
  const subject = ['default', 'admin']
  await send(controls, { subject, read_only: true })
  const denied = page.waitForResponse(response => response.url().endsWith('/publish-to-library'))
  await button('确认入库').click()
  assert.equal((await denied).status(), 403)
  assert.equal(await name.inputValue(), data.name)
  await send(controls, { subject: ['default', 'member'] })
  assert.equal((await page.request.post(publish, { data })).status(), 403)
  await send(controls, { subject })
  assert.ok(!(await send(role)).library_copy_id)
  const before = await readdir(join(output, 'media'))
  await send(controls, { unavailable_media_key: 'files/' + second.file_id + '.png' })
  const pending = page.waitForResponse(response => response.url().endsWith('/publish-to-library'))
  await page.getByRole('button', { name: /确认入库/ }).click()
  const failure = await pending
  assert.deepEqual(failure.request().postDataJSON(), {
    ...data, expected_profile_images: [...data.expected_profile_images].sort((a, b) => a.id - b.id),
  })
  assert.equal(failure.status(), 503, await failure.text())
  assert.equal(await name.inputValue(), data.name)
  await send(controls, { unavailable_media_key: null })
  assert.ok(!(await send(role)).library_copy_id)
  const orphan = (await readdir(join(output, 'media'))).filter(name => !before.includes(name))
  assert.equal(orphan.length, 1)
  const download = file => studio + '/files/' + file + '/download'
  assert.equal((await page.request.get(download(orphan[0].split('.')[0]))).status(), 404)
  for (const image of data.expected_profile_images) {
    assert.deepEqual(await (await page.request.get(download(image.file_id))).body(), originals.get(image.file_id))
  }
  const other = storyboardRequests(await device())
  const [ignored, saved] = await Promise.all([page.request.post(publish, { data }), other.send(publish, data)])
  assert.equal(ignored.status(), 201)
  const fresh = storyboardRequests(await device())
  const retry = await fresh.send(publish, data)
  assert.equal(retry.id, saved.id)
  assert.equal((await fresh.send(role)).library_copy_id, saved.id)
  const actor = entities + 'actor/' + saved.id
  const result = (await fresh.send(actor + '/images')).items
  assert.equal(result.length, 3)
  for (const image of result) {
    const source = data.expected_profile_images.find(item =>
      item.view_angle === image.view_angle && item.is_view_default === image.is_view_default)
    assert.equal(image.is_primary, source.is_primary)
    assert.ok(!originals.has(image.file_id))
    assert.deepEqual(await (await page.request.get(download(image.file_id))).body(), originals.get(source.file_id))
  }
  await send(role + '/images/' + first.id, { is_primary: true }, 'PATCH')
  assert.equal((await send(publish, { ...data, name: '另一个名称' })).id, saved.id)
  assert.equal((await fresh.send(actor)).name, data.name)
  assert.deepEqual(await images(actor), result)
  assert.equal((await readdir(join(output, 'media'))).length, before.length + 4)
  assert.deepEqual((await send(controls)).media_calls, [])
  console.log({ id, orphan, actor: saved.id, files: result.map(image => image.file_id) })
} finally {
  await cleanup()
}
