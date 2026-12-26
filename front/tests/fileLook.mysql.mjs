import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

process.env.S05A_NO_GENERATION = '1'
const { api, studio, origin, device, cleanup } = await storyRuntime({
  prefix: 's05a4_filelook-', port: 25132, apiPort: 25133, env: { CHAPTER_IDENTITY_TEST: '1' },
})
try {
  const page = await device({ viewport: { width: 1366, height: 768 } })
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const project = () => send(studio + '/projects', {
    id: crypto.randomUUID(), name: crypto.randomUUID(), style: '真人都市',
  })
  const { id } = await project()
  const role = await send(studio + '/entities/character', {
    id: crypto.randomUUID(), project_id: id, name: '林渡',
  })
  const url = studio + '/entities/character/' + role.id + '/looks'
  await page.setContent('<body style="background:teal">造型</body>')
  const file = { name: 'teal.png', mimeType: 'image/png', buffer: await page.screenshot() }
  const upload = async (project_id, extra = {}) => {
    const result = await page.request.post(studio + '/files/upload', { multipart: { file, ...(project_id ? { project_id } : {}), ...extra } })
    assert.ok(result.ok(), await result.text())
    return (await result.json()).data.id
  }
  const fileId = await upload(id)
  const path = studio + '/files/' + fileId
  const home = () => page.goto(origin + '/projects/' + id + '?tab=roles')
  const click = name => page.getByRole('button', { name, exact: true }).click({ timeout: 12000 })
  await home()
  await click('林渡')
  await click('定妆照')
  await click('新建定妆照')
  await page.getByRole('textbox', { name: '套名' }).fill('工装')
  const pick = async () => {
    await click('从文件管理选择')
    await page.locator('.file-library-image-picker button[title*="teal"]').click({ timeout: 5000 })
  }
  await pick()
  await page.locator('fieldset').getByRole('button', { name: /移\s*除/ }).click()
  assert.equal((await send(path)).usage_count, 0)
  assert.deepEqual(await send(url), [])
  await pick()
  const receipt = page.waitForResponse(r => r.url().endsWith('/confirm-uploads'), { timeout: 8000 })
  await click('保存定妆照')
  const response = await receipt
  assert.ok(response.ok(), await response.text())
  const look = (await response.json()).data
  assert.deepEqual(await send(url), [look])
  assert.equal(look.images.length, 1)
  const [image] = look.images
  assert.equal(image.file_id, fileId)
  assert.equal(image.actual_actor, null)
  assert.equal(image.is_primary, true)
  assert.equal(image.source, 'file')
  assert.deepEqual(await (await page.request.get(path + '/download')).body(), file.buffer)
  assert.equal((await send(path)).asset_locations[0].look_id, look.id)
  await home()
  await click('林渡')
  await page.locator('figure img[alt="工装"]').evaluate(img => img.decode(), undefined, { timeout: 8000 })
  await page.goto(origin + '/files')
  await page.getByRole('button', { name: /预览teal/ }).click({ timeout: 7000 })
  await page.getByRole('link', { name: /林渡.*定妆照.*工装/ }).waitFor({ timeout: 5000 })
  const append = url + '/' + look.id + '/uploads'
  const choice = file_id => ({ file_id, upload_id: crypto.randomUUID(), view_angle: 'FRONT' })
  const denied = async (source, status) => {
    const result = await page.request.post(append, { data: { images: [choice(fileId), choice(source)] } })
    assert.equal(result.status(), status, await result.text())
    assert.deepEqual(await send(url), [look])
    console.log(source, status)
  }
  const another = await upload((await project()).id)
  assert.deepEqual(await (await page.request.get(studio + '/files/' + another + '/download')).body(), file.buffer)
  await denied(another, 403)
  const unassigned = await upload(undefined)
  assert.deepEqual(await (await page.request.get(studio + '/files/' + unassigned + '/download')).body(), file.buffer)
  await denied(unassigned, 403)
  await send(controls, { subject: ['other', 'admin'] })
  const foreign = await upload((await project()).id)
  await send(controls, { subject: ['default', 'admin'] })
  await denied(foreign, 404)
  const unknown = await upload(id, { usage_kind: 'legacy_unknown', source_ref: 'old' })
  await denied(unknown, 409)
  const broken = await upload(id)
  await send(controls, { unavailable_media_key: 'files/' + broken + '.png' })
  await denied(broken, 409)
  await send(controls, { unavailable_media_key: null })
  const stage = await page.request.post(url + '/uploads', { multipart: { file } })
  assert.ok(stage.ok(), await stage.text())
  const data = { images: [choice(fileId), { upload_id: (await stage.json()).data, view_angle: 'LEFT' }] }
  const updated = await send(append, data)
  assert.deepEqual(await send(append, data), updated)
  assert.equal(updated.images.length, 3)
  assert.deepEqual(updated.images.find(row => row.id === image.id), image)
  const copy = updated.images.find(row => row.id === data.images[0].upload_id)
  assert.equal(copy.file_id, fileId)
  assert.equal(copy.is_primary, false)
  assert.equal(copy.is_view_default, false)
  assert.equal((await send(path)).asset_locations.length, 2)
  console.log({ id, fileId, look: look.id, image, copy })
} finally {
  await cleanup()
}
