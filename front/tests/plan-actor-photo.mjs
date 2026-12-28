import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'

/** 同一方案从剧本和画布列表接续，按使用处独立核对具体成员。 */
export async function checkActorPhoto({ page, send, studio, path, url, controls }) {
  const button = name => page.getByRole('button', { name, exact: true })
  const chapter = await send(path)
  const actor = randomUUID()
  const actors = studio + '/entities/actor'
  await send(actors, { id: actor, project_id: chapter.project_id, name: '档案照样本' })
  const images = actors + '/' + actor + '/images'
  const files = studio + '/files/'
  const add = async color => {
    const buffer = execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=' + color + ':s=96x64',
      '-frames:v', '1', '-f', 'image2pipe', '-c:v', 'png', 'pipe:1'])
    const response = await page.request.post(files + 'upload', {
      multipart: { project_id: chapter.project_id, file: { name: color + '.png', mimeType: 'image/png', buffer } },
    })
    assert.ok(response.ok(), await response.text())
    const { id } = (await response.json()).data
    const photo = await send(images, { file_id: id })
    return { ...photo, buffer }
  }
  const red = await add('red')
  const blue = await add('blue')
  const green = await add('green')
  assert.ok(red.is_primary && !blue.is_primary && !green.is_primary)
  const detail = files + blue.file_id
  const locations = async () => (await send(detail)).plan_locations
  const before = await send(controls)
  const calls = []
  page.on('request', request => {
    if (request.method() === 'POST' && /tasks|generat|candidate/.test(request.url())) calls.push(request.url())
  })
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(url + '&canvases=' + chapter.id)
  await button('新建拍摄方案').click()
  await page.getByLabel('方案名称', { exact: true }).fill('档案照核对')
  await button('保存方案').click()
  const open = page.getByRole('button', { name: /^选用档案照 · .*林渡/ }).first()
  await open.click()
  const [created] = await send(path + '/shooting-plans')
  const plan = path + '/shooting-plans/' + created.id
  const dialog = page.getByRole('dialog', { name: /^选用档案照/ })
  const pick = async () => {
    await dialog.getByRole('radio', { name: /档案照样本/ }).check()
    const label = '档案照 #' + blue.id
    await dialog.getByRole('img', { name: label, exact: true }).evaluate(image => image.decode())
    await dialog.getByRole('radio', { name: label, exact: true }).check()
    await dialog.getByLabel('参考用途').fill('递出姿态')
  }
  await pick()
  assert.deepEqual(await locations(), [])
  await dialog.getByRole('button', { name: /取\s*消/ }).click()
  await dialog.waitFor({ state: 'hidden' })
  assert.deepEqual(await locations(), [])
  await open.click()
  await pick()
  let body
  const write = async label => {
    const receipt = page.waitForResponse(r => r.url().endsWith('/' + created.id) && r.request().method() === 'PUT')
    await dialog.getByRole('button', { name: label }).click()
    const response = await receipt
    assert.ok(response.ok(), await response.text())
    await dialog.waitFor({ state: 'hidden' })
    body = response.request().postDataJSON()
    const view = (await response.json()).data
    assert.deepEqual(view, await send(plan))
    return view
  }
  const saved = await write('保存到本次出镜')
  const uses = saved.production_objects.flatMap(row => row.uses).filter(row => row.actor_photo)
  assert.equal(uses.length, 1)
  const [use] = uses
  assert.deepEqual(use.actor_photo, { actor_id: actor, file_id: blue.file_id, image_id: blue.id, purpose: '递出姿态' })
  const positions = await locations()
  assert.equal(positions.length, 1)
  assert.deepEqual(positions[0], { ...positions[0], ...use.actor_photo, scene_id: use.scene_id,
    participant_id: use.participant_id, item_id: use.item_id, plan_id: saved.id })
  assert.ok((await send(images + '/' + blue.id + '/removal')).blockers.length)
  const subject = ['default', 'admin']
  const update = { ...body, revision: saved.revision }
  const denied = async (request, statuses) => {
    const response = await request
    assert.ok(statuses.includes(response.status()), response.status() + ' ' + (await response.text()).slice(0, 250))
  }
  const put = data => page.request.put(plan, { data })
  await send(controls, { subject: ['other', 'admin'] })
  await denied(page.request.get(plan), [404])
  await denied(page.request.get(detail), [404])
  await denied(put(update), [404])
  await send(controls, { subject, denied_actions: ['update'] })
  await denied(put(update), [403])
  await send(controls, { subject: ['default', 'member'], denied_chapter: chapter.id })
  const hidden = await send(detail)
  assert.deepEqual(hidden.plan_locations, [])
  assert.equal(hidden.usage_count, null)
  assert.ok((await send(images + '/' + blue.id + '/removal')).blockers.length)
  await send(controls, { subject, unavailable_media_key: 'files/' + blue.file_id + '.png' })
  await denied(put(update), [409])
  assert.ok((await send(plan)).production_objects.some(obj => obj.uses.some(row => row.photo_unavailable && !row.actor_photo)))
  await send(controls, { subject, unavailable_media_key: '' })
  assert.deepEqual(await send(plan), saved)
  assert.deepEqual(await locations(), positions)
  console.log('other tenant, withdrawn update, hidden chapter, missing file protected')
  await send(images + '/' + green.id, { is_primary: true,
    expected_choice: { file_id: green.file_id, view_angle: green.view_angle, primary: red.id } }, 'PATCH')
  await button('返回画布列表').click()
  await button(created.name).click()
  await page.getByText(/递出姿态/).first().waitFor()
  assert.deepEqual((await send(plan)).production_objects, saved.production_objects)
  assert.deepEqual(await locations(), positions)
  await page.setViewportSize({ width: 390, height: 844 })
  await open.click()
  await dialog.waitFor()
  const box = await dialog.getByRole('button', { name: '解除引用' }).boundingBox()
  assert.ok(box && box.x >= 0 && box.x + box.width <= 390 && box.y + box.height <= 844)
  const released = await write('解除引用')
  assert.deepEqual(await locations(), [])
  assert.deepEqual(await (await page.request.get(detail + '/download')).body(), blue.buffer)
  const removal = images + '/' + blue.id
  const { review } = await send(removal + '/removal')
  const [chosen, removed] = await Promise.all([
    put({ ...body, revision: released.revision, actor_photo: update.actor_photo }),
    page.request.delete(removal, { params: { review } }),
  ])
  assert.ok((chosen.ok() && removed.status() === 409) || (removed.ok() && chosen.status() === 409),
    [chosen.status(), removed.status()].join('/'))
  assert.deepEqual(await locations(), chosen.ok() ? positions : [])
  assert.equal((await send(images)).items.some(row => row.id === blue.id), chosen.ok())
  console.log('choose/remove', chosen.status(), removed.status())
  const after = await send(controls)
  assert.deepEqual(after.media_calls, before.media_calls)
  assert.deepEqual(calls, [])
  assert.deepEqual(after.direction_calls, before.direction_calls)
  assert.deepEqual(after.analysis_calls, before.analysis_calls)
  console.log('actor-photo', positions[0], { revisions: [created.revision, saved.revision, released.revision], calls })
}
