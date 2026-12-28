import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { selectImage } from './lookConfirmations.mjs'

export async function checkLookPhoto({ script, device, page, send, read, studio, controls, target, detail, role, button, output, writes }) {
  const url = studio + '/entities/character/' + role + '/looks'
  const buffers = new Map()
  async function add(color) {
    const buffer = execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=' + color + ':s=96x64',
      '-frames:v', '1', '-f', 'image2pipe', '-c:v', 'png', 'pipe:1'])
    const response = await page.request.post(url + '/uploads', {
      multipart: { file: { name: color + '.png', mimeType: 'image/png', buffer } },
    })
    assert.ok(response.ok(), await response.text())
    const { data } = await response.json()
    buffers.set(data, buffer)
    return { upload_id: data, view_angle: 'RIGHT' }
  }
  const batch = (name, images) => send(url + '/confirm-uploads', { name, images, request_id: crypto.randomUUID() })
  const look = await batch('工装', [await add('red'), await add('green'), await add('blue')])
  const eveningName = process.argv.includes('--selective') ? '晚宴海岸医院急诊室夜班护士长特别出演蓝色礼服' : '晚宴'
  const other = await batch(eveningName, [await add('yellow')])
  if (process.argv.includes('--invalid-look')) await batch('工装', [await add('purple')])
  const base = url + '/' + look.id
  if (process.argv.includes('--bring-look')) await send(base, { description: '蓝色工装', expected: { description: null } }, 'PATCH')
  const [first, second, third] = (await read(url)).find(row => row.id === look.id).images
  await selectImage(send, base, first.id, 'view-default')
  await selectImage(send, base, first.id, 'primary')
  await send(url + '/preferred', { look_id: look.id, expected_look_id: null }, 'PUT')
  const before = await send(controls)
  page.setDefaultTimeout(5000)
  if (process.argv.includes('--wide') || process.argv.includes('--narrow')) {
    const { checkLayouts } = await import('./plan-layouts.mjs')
    return checkLayouts({ page, read, send, target, button, studio, output, role, second, third, base, controls, before, batch, add })
  }
  if (process.argv.includes('--interaction')) {
    const { checkInteraction } = await import('./plan-interaction.mjs')
    return checkInteraction({ page, read, send, target, button, studio, output, role, second, third, base, controls, before })
  }
  const open = () => button(/选用定妆照.*#1 护士/).first().click()
  await open()
  const dialog = page.getByRole('dialog', { name: /选用定妆照/ })
  const capture = async name => {
    await page.waitForTimeout(600) // 等待弹窗入场动画结束，仅用于截图。
    await page.screenshot({ path: output + '/' + name + '.png' })
  }
  if (process.argv.includes('--invalid-look')) return (await import('./plan-invalid-look.mjs')).checkInvalid({
    page, dialog, read, send, target, button, open, capture, controls, before, second, third, base, detail,
  })
  await dialog.getByRole('radio', { name: /晚宴/ }).waitFor()
  await dialog.getByText(eveningName, { exact: true }).waitFor()
  assert.match(await dialog.innerText(), /常用/)
  assert.equal(await dialog.getByRole('radio', { checked: true }).count(), 0)
  await dialog.getByRole('img', { name: /工装.*右侧.*#2/ }).evaluate(img => img.decode())
  if (process.argv.includes('--removal-race')) return (await import('./plan-removal-race.mjs')).checkRemovalRace({
    device, page, dialog, read, send, target, controls, second, third, studio, buffers, output, base, role, other, url,
  })
  if (process.argv.includes('--usage-locations')) return (await import('./plan-usage-locations.mjs')).checkLocations({
    device, page, dialog, read, send, target, button, controls, before, second, third, studio, buffers, writes, output, base, detail,
  })
  await dialog.getByRole('radio', { name: /工装.*右侧.*#2/ }).check()
  await dialog.getByLabel('参考用途').fill('递水姿势')
  const file = studio + '/files/' + second.file_id
  assert.deepEqual((await read(file)).plan_locations, [])
  await capture('selection')
  if (process.argv.includes('--cross-look')) return (await import('./plan-cross-look.mjs')).checkCrossLook({
    script, page, dialog, read, send, target, button, capture, controls, before, look, second, third, other, role, studio, buffers, writes, output,
  })
  if (process.argv.includes('--recover-look')) return (await import('./plan-recover-look.mjs')).checkRecovery({ page, dialog, read, send, target, button, open, capture, controls, before, second, third, studio })
  if (process.argv.includes('--bring-look')) return (await import('./plan-bring-look.mjs')).checkBringLook({ page, dialog, read, send, target, button, open, capture, controls, before, url, look, second })
  const receipt = page.waitForResponse(r => r.url().endsWith('/' + detail.id) && r.request().method() === 'PUT')
  await dialog.getByRole('button', { name: '保存到本次出镜' }).click()
  const response = await receipt
  assert.ok(response.ok(), await response.text())
  const saved = (await response.json()).data
  assert.deepEqual(await read(target), saved)
  const photo = { character_id: role, look_id: look.id, look_image_id: second.id, file_id: second.file_id, purpose: '递水姿势', order: 1 }
  const chosen = view => view.production_objects.flatMap(row => row.uses).filter(use => use.look_photo)
  assert.deepEqual(chosen(saved).map(use => use.look_photo), [photo])
  assert.deepEqual(saved.shared_looks, detail.shared_looks)
  const [position] = (await read(file)).plan_locations
  assert.deepEqual(position, { ...position, ...photo, participant_id: 'p1', scene_id: 's1', item_id: 'i1', plan_id: saved.id })
  assert.deepEqual(await (await page.request.get(file + '/download')).body(), buffers.get(second.id))
  if (process.argv.includes('--dynamic-look')) return (await import('./plan-dynamic-look.mjs')).checkDynamic({
    device, page, send, read, studio, controls, target, role, button, output, before, saved, second, third, other, base, url, add, capture,
  })
  if (process.argv.includes('--atomic-look')) return (await import('./plan-atomic-look.mjs')).checkAtomic({
    page, read, send, studio, controls, target, url, base, second, third, buffers, response, saved, capture, button,
  })
  await send(url + '/preferred', { look_id: other.id, expected_look_id: look.id }, 'PUT')
  await selectImage(send, base, third.id, 'view-default')
  await selectImage(send, base, third.id, 'primary')
  const body = response.request().postDataJSON()
  const headers = { 'X-Storyboard-Window': response.request().headers()['x-storyboard-window'] }
  const write = async (data, status) => {
    const result = await page.request.put(target, { headers, data })
    assert.equal(result.status(), status, await result.text())
    return (await result.json()).data
  }
  const next = { ...body, revision: saved.revision }
  const reject = (patch, status) => write({ ...next, look_photo: { ...body.look_photo, photo: { ...photo, ...patch } } }, status)
  await reject({ look_id: other.id }, 409)
  await reject({ character_id: crypto.randomUUID() }, 422)
  await reject({ look_image_id: crypto.randomUUID() }, 409)
  await reject({ file_id: first.file_id }, 409)
  await reject({ purpose: ' ' }, 422)
  await reject({ order: true }, 422)
  await send(controls, { subject: ['other', 'admin'] })
  await write(next, 404)
  await send(controls, { subject: ['default', 'admin'] })
  assert.deepEqual(await read(target), saved)
  const remove = async () => {
    const attempt = await page.request.delete(base + '/images/' + second.id)
    assert.equal(attempt.status(), 409)
    assert.match(await attempt.text(), /拍摄方案/)
  }
  await remove()
  const both = await write({ ...next, look_photo: { ...body.look_photo, item_id: 'i2' } }, 200)
  assert.deepEqual(chosen(await read(target)), chosen(both))
  assert.equal((await read(file)).plan_locations.length, 2)
  await button('返回画布列表').click()
  await button(saved.name).click()
  await page.getByText(/递水姿势/).first().waitFor({ state: 'attached' })
  await page.screenshot({ path: output + '/reopened.png' })
  assert.deepEqual(chosen(await read(target)), chosen(both))
  await page.setViewportSize({ width: 390, height: 844 })
  await open()
  await dialog.getByRole('radio', { name: /工装.*右侧.*#2/ }).waitFor()
  assert.ok(await dialog.getByRole('radio', { name: /工装.*右侧.*#2/ }).isChecked())
  await capture('narrow')
  await dialog.getByRole('button', { name: /取.*消/ }).click()
  await dialog.waitFor({ state: 'hidden' })
  const after = await send(controls)
  for (const key of ['analysis_calls', 'direction_calls', 'media_calls']) assert.deepEqual(after[key], before[key])
  assert.deepEqual(writes, [])
  await open()
  const releaseReceipt = page.waitForResponse(r => r.url().endsWith('/' + detail.id) && r.request().method() === 'PUT')
  await dialog.getByRole('button', { name: '解除引用' }).click()
  const release = (await (await releaseReceipt).json()).data
  assert.deepEqual(await read(target), release)
  assert.deepEqual((await read(file)).plan_locations.map(row => row.item_id), ['i2'])
  await remove()
  assert.deepEqual(await (await page.request.get(file + '/download')).body(), buffers.get(second.id))
  console.log(position, other.id, [saved.revision, both.revision, release.revision])
}
