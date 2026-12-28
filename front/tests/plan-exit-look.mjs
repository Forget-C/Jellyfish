import assert from 'node:assert/strict'

export async function checkExitLook({ script, first, second, page, button, read, send, target, file, look, url, buffer,
  projectView, put, capture, select, action }) {
  const chapter = target.split('/shooting-plans/')[0]
  const other = chapter + '/shooting-plans/' + second.id
  const list = page.url()
  const save = async operation => {
    const pending = put()
    await operation()
    const response = await pending
    assert.ok(response.ok(), await response.text())
    const plan = (await response.json()).data
    assert.deepEqual(await read(response.url()), plan)
    return plan
  }
  const again = async (scene, purpose) => {
    await button(new RegExp('选用定妆照.*第 ' + scene + ' 场 · 1 · #1 护士')).click()
    await select(purpose)
    return save(() => action('保存到本次出镜').click())
  }
  const backup = await save(() => page.getByLabel('方案名称', { exact: true }).fill('留档方案'))
  await button('返回画布列表').click()
  await button(first.name).click()
  await button(/选用制作角色.*第 2 场.*#1 护士/).click()
  await page.getByText('急诊服', { exact: true }).click()
  await save(() => button('本场选用').click())
  const both = await again(2, '回头参考')
  const verify = async (source, retained, alternate) => {
    const [image] = look.images
    assert.deepEqual(await read(url), [look])
    assert.deepEqual(await (await page.request.get(file + '/download')).body(), buffer)
    const locations = (await read(file)).plan_locations
    const expected = [[first.id, 's2', 'p5', 'i3', retained], [second.id, 's1', 'p1', 'i1', alternate]]
    if (source) expected.push([first.id, 's1', 'p1', 'i1', '递水立绘'])
    assert.equal(locations.length, expected.length)
    for (const [plan_id, scene_id, participant_id, item_id, purpose] of expected) {
      const photo = { character_id: look.character_id, look_id: look.id, look_image_id: image.id, file_id: image.file_id, purpose, order: 1 }
      const row = locations.find(loc => loc.plan_id === plan_id && loc.scene_id === scene_id)
      assert.deepEqual(row, { ...row, ...photo, participant_id, item_id })
      const plan = await read(plan_id === first.id ? target : other)
      const use = plan.production_objects.flatMap(o => o.uses).find(u => u.scene_id === scene_id && u.item_id === item_id && u.participant_id === participant_id)
      assert.deepEqual(use.look_photo, photo)
    }
  }
  await verify(true, '回头参考', '夜班参考')
  const reduced = await save(async () => {
    await page.getByRole('checkbox', { name: '纳入第 1 场', exact: true }).click()
  })
  assert.deepEqual(reduced.shooting_order, ['s2'])
  assert.deepEqual(reduced.structured_script, both.structured_script)
  await verify(true, '回头参考', '夜班参考')
  await capture('reduced')
  const draft = await send(chapter, { structured_script: { ...script, scenes: [script.scenes[1]] } }, 'PATCH')
  const basis = draft.structured_script.identity_basis
  const current = basis.status === 'confirmed' ? draft :
    await send(chapter, { confirm_script_identities: basis.assignments.map(row => row.key) }, 'PATCH')
  await page.reload()
  await button(first.name).click()
  assert.deepEqual(await read(target), reduced)
  await page.getByText('核对剧本差异', { exact: true }).click()
  const sync = async name => {
    const pending = page.waitForResponse(r => r.url().endsWith('/sync'))
    await button(name).click()
    const response = await pending
    assert.ok(response.ok(), await response.text())
    return (await response.json()).data
  }
  const report = await sync('预览同步')
  await capture('preview')
  assert.deepEqual(await sync('确认整套同步'), report)
  const updated = await read(target)
  assert.deepEqual(updated.structured_script, current.structured_script)
  assert.deepEqual(updated.structured_script.scenes.map(s => s.id), ['s2'])
  assert.ok(updated.production_objects.every(o => o.uses.every(u => u.scene_id !== 's1')))
  assert.deepEqual(await read(other), backup)
  await verify(false, '回头参考', '夜班参考')
  await projectView(page)
  await capture('after-exit')
  await page.goto(list)
  await button(first.name).click()
  const reused = await again(1, '重新选用回头')
  assert.equal(reused.id, first.id)
  await capture('retained')
  await button('返回画布列表').click()
  await button(backup.name).click()
  const reusedOther = await again(1, '重新选用留档')
  assert.equal(reusedOther.id, second.id)
  assert.deepEqual(await read(target), reused)
  await verify(false, '重新选用回头', '重新选用留档')
  await capture('alternate')
}
