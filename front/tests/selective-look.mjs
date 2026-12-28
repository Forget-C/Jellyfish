import assert from 'node:assert/strict'

export async function checkSelective({ page, dialog, send, read, target, button, studio, role, both, open, radio,
  capture, controls, before, second, third, other, writes, save, edit_token }) {
  const actor = name => send(studio + '/entities/actor', { id: crypto.randomUUID(), project_id: 'canvas-project', name })
  const local = await actor('林雨')
  const stunt = await actor('阿武')
  const base = { name: both.name, basis_version: both.basis_version, edit_token }
  let plan = both
  const put = async data => {
    plan = await send(target, { ...base, revision: plan.revision, ...data }, 'PUT')
    assert.deepEqual(await read(target), plan)
  }
  const position = { scene_id: 's1', participant_id: 'p1', character_id: role, inherit: false }
  await put({ local_cast: { ...position, scope: 'scene', item_id: 'i1', actor_id: local.id } })
  await put({ local_cast: { ...position, scope: 'action', item_id: 'i2', actor_id: stunt.id } })
  await put({ direction: { art: { s1: { text: '保留冷色灯' }, s2: { text: '窗边微光' } } } })
  const alt = target.replace(/[^/]+$/, crypto.randomUUID())
  const untouched = await send(alt, { ...base, edit_token: crypto.randomUUID(), name: '备用', revision: 0 }, 'PUT')
  await button('返回画布列表').click()
  await button(both.name).click()
  const review = page.getByRole('dialog', { name: '跨场统一更新', exact: true })
  const start = async (image = /晚宴/) => {
    await open(1)
    await radio(image).check()
    await dialog.getByRole('button', { name: '跨场统一更新' }).click()
    await review.getByText(/保留冷色灯/).first().waitFor()
    const text = await review.innerText()
    for (const name of ['林雨', '阿武', '蓝色工装', '窗边微光']) assert.ok(text.includes(name), text)
    assert.ok(await review.evaluate(el => el.scrollWidth <= el.clientWidth + 1))
    assert.equal(await review.getByRole('checkbox', { checked: true }).count(), 0)
  }
  const pick = action => review.getByRole('checkbox', { name: new RegExp(action) })
  const cancel = async () => {
    await review.getByRole('button', { name: '取消更新' }).click()
    await review.waitFor({ state: 'hidden' })
    await dialog.getByRole('button', { name: /取.*消/ }).click()
    await dialog.waitFor({ state: 'hidden' })
    assert.deepEqual(await read(target), plan)
  }
  await start()
  await pick('护士递水').check()
  await capture('cancel')
  await cancel()
  await start()
  await pick('护士递水').check()
  await pick('护士回头').check()
  await pick('护士回头').uncheck()
  await review.getByRole('textbox', { name: /护士递水/ }).fill('晚宴递水')
  const apply = () => save(() => review.getByRole('button', { name: /应用所选/ }).click())
  const writing = page.waitForRequest(r => r.method() === 'PUT' && r.url().endsWith('/' + both.id))
  const updated = await apply()
  const request = await writing
  const body = request.postDataJSON()
  const photo = body.look_photo
  const headers = { 'X-Storyboard-Window': request.headers()['x-storyboard-window'] }
  const position2 = { scene_id: 's2', participant_id: 'p5', item_id: 'i3', purpose: '回头侧面', order: 1 }
  for (const [patch, status] of [
    [{ additional: [position2, position2] }, 422],
    [{ additional: [position2, { ...position2, item_id: 'i2' }] }, 422],
    [{ object_id: 'another' }, 422],
    [{ source_name: '已经改名' }, 409],
    [{ additional: [{ ...position2, purpose: '  ' }] }, 422],
  ]) {
    const response = await page.request.put(target, { headers, data: { ...body, revision: updated.revision,
      look_photo: { ...photo, photo: { ...photo.photo, purpose: '未批准' }, update: { ...photo.update, ...patch } } } })
    assert.equal(response.status(), status, await response.text())
    assert.deepEqual(await read(target), updated)
  }
  const use = (data, id) => data.production_objects.find(o => o.id === 'script:n').uses.find(u => u.item_id === id)
  const [evening] = other.images
  const expected = structuredClone(plan)
  expected.revision++
  Object.assign(use(expected, 'i1'), { look_photo_name: '晚宴', look_photo: { ...use(expected, 'i1').look_photo,
    look_id: other.id, look_image_id: evening.id, file_id: evening.file_id, purpose: '晚宴递水' } })
  assert.deepEqual(updated, expected)
  const locations = async member => (await read(studio + '/files/' + member.file_id)).plan_locations.map(p => p.item_id).sort()
  assert.deepEqual(await locations(evening), ['i1'])
  assert.deepEqual(await locations(second), [])
  assert.deepEqual(await locations(third), ['i3'])
  await page.setViewportSize({ width: 390, height: 844 })
  await start(/工装.*#2/)
  await pick('护士递水').check()
  await review.getByRole('textbox', { name: /护士递水/ }).fill('递水姿势')
  await capture('return')
  assert.deepEqual(await apply(), { ...plan, revision: plan.revision + 2 })
  await start()
  await pick('护士递水').check()
  await pick('护士回头').check()
  const batch = await apply()
  assert.deepEqual(await locations(evening), ['i1', 'i3'])
  assert.deepEqual(use(batch, 'i2'), use(plan, 'i2'))
  assert.deepEqual(batch.direction, plan.direction)
  assert.deepEqual(batch.design_reviews, plan.design_reviews)
  assert.deepEqual(await read(alt), untouched)
  const after = await send(controls)
  for (const key of ['analysis_calls', 'direction_calls', 'media_calls']) assert.deepEqual(after[key], before[key])
  assert.deepEqual(writes, [])
  console.log({ plan: plan.id, alt, role, local: local.id, stunt: stunt.id, revision: batch.revision })
}
