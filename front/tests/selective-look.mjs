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
  const reopening = page.waitForRequest(r => r.url().endsWith('/' + both.id + '/editor') && r.postDataJSON()?.action === 'open')
  await button(both.name).click()
  base.edit_token = (await reopening).postDataJSON().edit_token
  const review = page.getByRole('dialog', { name: '跨场统一更新', exact: true })
  let session = 0
  const start = async (image = /晚宴/) => {
    session++
    await open(1)
    await radio(image).check()
    await dialog.getByRole('button', { name: '跨场统一更新' }).click()
    assert.equal(await review.getByText(/保留冷色灯/).count(), 0)
    const overview = review.getByRole('button', { name: '逐项核对' })
    const viewport = page.viewportSize()
    await page.setViewportSize({ width: 390, height: 844 })
    await overview.click({ timeout: 3000 })
    await review.getByText('1 / 3', { exact: true }).waitFor()
    assert.ok(await review.getByRole('heading', { name: /1 \/ 3/ }).evaluate(el => el === document.activeElement))
    await pick('护士递水').check()
    await review.getByRole('button', { name: '下一项' }).click()
    await review.getByText('2 / 3', { exact: true }).waitFor()
    assert.equal(await review.getByRole('checkbox').count(), 1)
    await capture('single-' + session)
    await review.getByRole('button', { name: '返回总览' }).click()
    assert.ok(await overview.evaluate(el => el === document.activeElement))
    assert.ok(await review.evaluate(el => el.scrollWidth <= el.clientWidth + 1))
    await capture('summary-' + session)
    for (const status of ['采用新图', '保留原选择']) {
      const bounds = await review.getByText(new RegExp(status + '$')).first().evaluate((node, text) => {
        const range = document.createRange()
        const last = node.lastChild
        range.setStart(last, last.length - text.length)
        range.setEnd(last, last.length)
        const rect = range.getBoundingClientRect()
        return { end: rect.right, limit: node.getBoundingClientRect().right }
      }, status)
      assert.ok(bounds.end <= bounds.limit + 1, JSON.stringify({ status, bounds }))
    }
    await page.setViewportSize(viewport)
    const details = review.getByRole('button', { name: '查看明细' })
    for (let i = await details.count(); i > 0; i--) await details.first().click()
    assert.ok(await pick('护士递水').isChecked())
    await pick('护士递水').uncheck()
    await review.getByText(/保留冷色灯/).first().waitFor()
    const text = await review.innerText()
    for (const name of [...plan.revision === both.revision + 3 ? ['林雨'] : [], '阿武', plan.shared_looks[0].description, '窗边微光']) assert.ok(text.includes(name), text)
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
  if (process.argv.includes('--recheck')) {
    const use = (data, id) => data.production_objects.find(o => o.id === 'script:n').uses.find(u => u.item_id === id)
    const reject = async name => {
      const pending = page.waitForResponse(r => r.url().endsWith('/' + both.id) && r.request().method() === 'PUT')
      await review.getByRole('button', { name: /应用所选/ }).click()
      const response = await pending
      assert.ok([409, 422].includes(response.status()), await response.text())
      assert.deepEqual(await read(target), plan)
      await review.getByText(/之前所见/).first().waitFor()
      await capture(name)
    }
    await start()
    await pick('护士递水').check()
    await pick('护士回头').check()
    const input = review.getByRole('textbox', { name: /护士递水/ })
    await input.fill('手写用途')
    await put({ local_cast: { ...position, scope: 'scene', item_id: 'i1', actor_id: stunt.id } })
    await reject('target')
    assert.ok(!await pick('护士递水').isChecked())
    assert.ok(await pick('护士回头').isChecked())
    await pick('护士递水').check()
    assert.equal(await input.inputValue(), '手写用途')
    const { id, object_id, name } = plan.shared_looks[0]
    await put({ shared_look: { id, object_id, name, description: '新的手写工装' } })
    await reject('description')
    await review.getByText(/新的手写工装/).first().waitFor()
    assert.equal(await review.getByRole('checkbox', { checked: true }).count(), 0)
    await pick('护士递水').check()
    assert.equal(await input.inputValue(), '手写用途')
    const final = await save(() => review.getByRole('button', { name: /应用所选/ }).click())
    assert.deepEqual(final.shared_looks, plan.shared_looks)
    assert.deepEqual(final.direction, plan.direction)
    assert.deepEqual(use(final, 'i2'), use(plan, 'i2'))
    assert.deepEqual(use(final, 'i3'), use(plan, 'i3'))
    assert.deepEqual(use(final, 'i1').scene_cast, use(plan, 'i1').scene_cast)
    assert.equal(use(final, 'i1').look_photo.purpose, '手写用途')
    const locations = async member => (await read(studio + '/files/' + member.file_id)).plan_locations.map(p => p.item_id)
    assert.deepEqual(await locations(other.images[0]), ['i1'])
    assert.deepEqual(await locations(third), ['i3'])
    assert.deepEqual(await locations(second), [])
    plan = final
    await start(/工装.*#2/)
    await pick('护士递水').check()
    const remove = await page.request.fetch(studio + '/entities/character/' + role + '/looks/' + second.look_id + '/images/' + second.id, { method: 'DELETE' })
    assert.ok(remove.ok(), await remove.text())
    await reject('source')
    await review.getByText(/来源图片已不可用/).first().waitFor()
    assert.ok(await review.getByRole('button', { name: /应用所选/ }).isDisabled())
    await cancel()
    assert.deepEqual(await read(alt), untouched)
    const after = await send(controls)
    for (const key of ['analysis_calls', 'direction_calls', 'media_calls']) assert.deepEqual(after[key], before[key])
    assert.deepEqual(writes, [])
    console.log({ plan: plan.id, alt, role, revision: plan.revision })
    return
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
  Object.assign(use(expected, 'i1'), { look_photo_name: other.name, look_photo: { ...use(expected, 'i1').look_photo,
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
