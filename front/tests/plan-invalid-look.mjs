import assert from 'node:assert/strict'

export async function checkInvalid({ page, dialog, read, send, target, button, open, capture, controls, before, second, third, base, detail }) {
  await dialog.getByRole('radio', { name: /晚宴/ }).waitFor()
  await capture('ambiguous')
  await dialog.getByText(/同名套别.*多张/).waitFor()
  assert.equal(await dialog.getByRole('radio', { checked: true }).count(), 0)
  const radio = image => dialog.locator('figure').filter({ has: page.locator('img[src*="' + image.file_id + '"]') }).getByRole('radio')
  let request
  const apply = async (status, name = '保存到本次出镜') => {
    const pending = page.waitForResponse(r => r.url().endsWith('/' + detail.id) && r.request().method() === 'PUT')
    await dialog.getByRole('button', { name }).click()
    const response = await pending
    request = response.request()
    assert.equal(response.status(), status, await response.text())
    if (status === 200) {
      const saved = (await response.json()).data
      assert.deepEqual(await read(target), saved)
      await dialog.waitFor({ state: 'hidden' })
      return saved
    }
  }
  const position = plan => plan.production_objects.flatMap(row => row.uses).find(use => use.item_id === 'i1' && use.participant_id === 'p1')
  await dialog.getByText('尚未指定定妆照').waitFor()
  const none = await apply(200, '本次不用定妆照')
  assert.ok(position(none).no_look_photo && !position(none).look_photo)
  await open()
  await dialog.getByText('已明确不用定妆照').waitFor()
  await capture('explicit-none')
  const cleared = await apply(200, '解除不用决定')
  assert.ok(!position(cleared).no_look_photo && !position(cleared).look_photo)
  await open()
  await radio(second).check()
  await dialog.getByLabel('参考用途').fill('递水姿势')
  const saved = await apply(200)
  await open()
  const data = request.postDataJSON()
  data.revision = saved.revision
  data.look_photo.no_look_photo = true
  const bad = await page.request.put(target, { data, headers: { 'X-Storyboard-Window': request.headers()['x-storyboard-window'] } })
  assert.equal(bad.status(), 422, await bad.text())
  assert.deepEqual(await read(target), saved)
  await radio(third).check()
  await send(base + '/images/' + third.id, undefined, 'DELETE')
  await apply(409)
  await dialog.getByRole('button', { name: '重新核实套内图片' }).click()
  await dialog.getByText(/所选成员已失效/).waitFor()
  await capture('invalid')
  assert.equal(await dialog.getByRole('radio', { checked: true }).count(), 0)
  assert.deepEqual(await read(target), saved)
  const replacement = dialog.getByRole('radio', { name: /晚宴/ })
  await replacement.check()
  const id = await replacement.inputValue()
  const changed = await apply(200)
  assert.equal(position(changed).look_photo.look_image_id, id)
  assert.equal(position(changed).look_photo.purpose, '递水姿势')
  assert.ok(!position(changed).look_actor)
  const expected = structuredClone(saved)
  expected.revision++
  Object.assign(position(expected), { look_photo: position(changed).look_photo, look_photo_name: '晚宴' })
  assert.deepEqual(changed, expected)
  await button('返回画布列表').click()
  await button(saved.name).click()
  await page.setViewportSize({ width: 390, height: 844 })
  await open()
  await replacement.waitFor()
  assert.ok(await replacement.isChecked())
  await capture('reopened')
  const cancel = async () => {
    await dialog.getByRole('button', { name: /取.*消/ }).click()
    await dialog.waitFor({ state: 'hidden' })
  }
  await radio(second).check()
  await cancel()
  assert.deepEqual(await read(target), changed)
  const file = position(changed).look_photo.file_id
  await send(controls, { unavailable_media_key: 'files/' + file + '.png' })
  try {
    const unavailable = position(await read(target))
    assert.ok(unavailable.look_photo_unavailable)
    assert.ok(!unavailable.look_photo && !unavailable.look_photo_name && !unavailable.look_actor)
  } finally { await send(controls, { unavailable_media_key: '' }) }
  assert.deepEqual(await read(target), changed)
  const voice = async index => {
    await button(/^安排.*#1 护士/).nth(index).click()
    await page.getByRole('checkbox', { name: '仅出声' }).check()
    const pending = page.waitForResponse(r => r.url().endsWith('/' + detail.id) && r.request().method() === 'PUT')
    await button('保存参与安排').click()
    const response = await pending
    assert.ok(response.ok(), await response.text())
    const plan = (await response.json()).data
    assert.deepEqual(await read(target), plan)
    return plan
  }
  await send(controls, { subject: ['other', 'admin'] })
  try {
    await open()
    await dialog.getByText(/无权查看或套别已移除/).waitFor()
    assert.equal(await dialog.getByRole('radio').count(), 0)
    assert.equal(await dialog.getByLabel('参考用途').count(), 0)
    assert.equal(await dialog.getByText('查看选图依据').count(), 0)
    await capture('restricted')
  } finally { await send(controls, { subject: ['default', 'admin'] }) }
  await cancel()
  assert.deepEqual(await read(target), changed)
  const voiceOnly = await voice(0)
  assert.ok(position(voiceOnly).look_photo_unavailable && !position(voiceOnly).look_photo)
  await page.getByText('本次无需图片，原定妆照用途不符').first().scrollIntoViewIfNeeded()
  await capture('incompatible')
  await voice(1)
  await page.getByText(/本次无需图片$/).first().scrollIntoViewIfNeeded()
  await capture('voice')
  const after = await send(controls)
  for (const key of ['calls', 'analysis_calls', 'direction_calls', 'media_calls']) assert.deepEqual(after[key], before[key])
  console.log({ plan: saved.id, old: second.id, removed: third.id, replacement: id, revision: changed.revision })
}
