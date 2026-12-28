import assert from 'node:assert/strict'
import { appendFileSync } from 'node:fs'

export async function checkCrossLook({
  script, page, dialog, read, send, target, button, capture, controls, before, look, second, third, other, role, studio, buffers, writes, output,
}) {
  let edit_token
  const save = async action => {
    const pending = page.waitForResponse(r => r.url().endsWith(new URL(target).pathname) && r.request().method() === 'PUT')
    await action()
    const response = await pending
    edit_token = response.request().postDataJSON().edit_token
    const saved = (await response.json()).data
    const reread = await read(target)
    appendFileSync(output + '/receipts.jsonl', JSON.stringify({ saved, reread }) + '\n')
    assert.ok(response.ok(), await response.text())
    assert.deepEqual(reread, saved)
    await dialog.waitFor({ state: 'hidden' })
    return saved
  }
  const bring = () => dialog.getByLabel('带入方案形象').check()
  const apply = () => save(() => dialog.getByRole('button', { name: '保存到本次出镜' }).click())
  const open = n => button(new RegExp('选用定妆照.*第 ' + n + ' 场 · 1 · #1 护士')).click()
  const radio = name => dialog.getByRole('radio', { name })
  const purpose = dialog.getByLabel('参考用途')
  await bring()
  const first = await apply()
  const [shared] = first.shared_looks
  assert.equal(shared.description, '蓝色工装')
  assert.equal(shared.imported_from.look_id, look.id)
  await button(/选用制作角色.*第 2 场.*#1 护士/).click()
  await page.getByText('急诊服', { exact: true }).click()
  await save(() => button('本场选用').click())
  await open(2)
  const original = process.argv.includes('--shared-original')
  await radio(original ? /工装.*右侧.*#2/ : /工装.*右侧.*#3/).check()
  await purpose.fill('回头侧面')
  await bring()
  assert.equal(await dialog.getByLabel('复用形象').inputValue(), shared.id)
  const both = await apply()
  if (process.argv.includes('--copy-look')) return (await import('./plan-look-copy.mjs')).checkCopy({
    page, read, send, target, button, capture, controls, before, second, third, other, role, studio, writes,
    both, open, radio, shared, edit_token, dialog, script, buffers,
  })
  if (original) return (await import('./plan-shared-original.mjs')).checkOriginal({
    page, dialog, read, send, target, capture, controls, before, second, third, role, studio, buffers, writes, both, open, save,
  })
  const verify = async (plan, image, label) => {
    assert.deepEqual(plan.shared_looks, [shared])
    const obj = plan.production_objects.find(row => row.id === shared.object_id)
    const chosen = obj.uses.filter(use => use.look_photo)
    assert.equal(chosen.length, 2)
    for (const [scene_id, participant_id, item_id, member, useLabel] of [
      ['s1', 'p1', 'i1', second, '递水姿势'], ['s2', 'p5', 'i3', image, label],
    ]) {
      const row = chosen.find(use => use.scene_id === scene_id && use.participant_id === participant_id && use.item_id === item_id)
      assert.equal(row.look_id, shared.id)
      assert.equal(row.character_id, role)
      const photo = { character_id: role, look_id: member.look_id, look_image_id: member.id, file_id: member.file_id, purpose: useLabel, order: 1 }
      assert.deepEqual(row.look_photo, photo)
      const file = studio + '/files/' + member.file_id
      const locations = (await read(file)).plan_locations
      assert.deepEqual(locations, [{ ...locations[0], ...photo, scene_id, participant_id, item_id, plan_id: plan.id }])
      assert.deepEqual(await (await page.request.get(file + '/download')).body(), buffers.get(member.id))
    }
  }
  if (process.argv.includes('--selective')) return (await import('./selective-look.mjs')).checkSelective({
    page, dialog, read, send, target, button, capture, controls, before, second, third, other, role, studio, writes,
    both, open, radio, save, shared, output, edit_token,
  })
  await verify(both, third, '回头侧面')
  await open(2)
  await radio(/晚宴/).check()
  await purpose.fill('晚宴回头')
  await bring()
  assert.match(await dialog.innerText(), /第 1 场 · 1 · 护士/)
  await dialog.getByLabel('复用形象').selectOption('new')
  assert.equal(await dialog.getByLabel('形象名称').inputValue(), '晚宴')
  await dialog.getByLabel('复用形象').selectOption(shared.id)
  await dialog.getByText('若造型差异明显，建议另建形象。仅换参考图可继续复用。').waitFor()
  await capture('reuse')
  const switched = await apply()
  const [evening] = other.images
  await verify(switched, evening, '晚宴回头')
  assert.deepEqual((await read(studio + '/files/' + third.file_id)).plan_locations, [])
  const reordered = await save(() => page.getByRole('combobox', { name: '第 2 场拍摄顺序' }).selectOption('1'))
  assert.deepEqual(reordered.shooting_order, ['s2', 's1'])
  await button('返回画布列表').click()
  if (process.argv.includes('--sync-look')) {
    page.on('request', r => {
      if (r.url().endsWith('/editor') && r.method() === 'POST') edit_token = r.postDataJSON().edit_token
    })
  }
  await button(first.name).click()
  for (const [n, name, label, member] of [[1, /工装.*右侧.*#2/, '递水姿势', second], [2, /晚宴/, '晚宴回头', evening]]) {
    await open(n)
    await radio(name).waitFor()
    assert.ok(await radio(name).isChecked())
    assert.equal(await purpose.inputValue(), label)
    await capture('scene-' + n)
    await dialog.getByRole('button', { name: /取.*消/ }).click()
    await dialog.waitFor({ state: 'hidden' })
    const attempt = await page.request.delete(studio + '/entities/character/' + role + '/looks/' + member.look_id + '/images/' + member.id)
    assert.equal(attempt.status(), 409)
    assert.match(await attempt.text(), /拍摄方案/)
  }
  assert.deepEqual(await read(target), reordered)
  await verify(reordered, evening, '晚宴回头')
  if (process.argv.includes('--sync-look')) {
    const { checkSync } = await import('./plan-look-sync.mjs')
    await checkSync({ script, edit_token, controls, page, button, target, send, read, reordered, second, evening, studio, buffers, output })
  }
  const after = await send(controls)
  for (const key of ['analysis_calls', 'direction_calls', 'media_calls']) assert.deepEqual(after[key], before[key])
  assert.deepEqual(writes, [])
  console.log({ plan: first.id, shared, order: reordered.shooting_order })
}
