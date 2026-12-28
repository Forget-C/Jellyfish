import assert from 'node:assert/strict'

export async function checkCopy({ page, dialog, send, read, target, button, studio, role, both, open, radio,
  capture, controls, before, second, third, other, writes, shared, edit_token, script, buffers }) {
  page.setDefaultTimeout(30000)
  const actor = name => send(studio + '/entities/actor', { id: crypto.randomUUID(), project_id: 'canvas-project', name })
  const local = await actor('林雨')
  const stunt = await actor('阿武')
  const base = { scene_id: 's1', participant_id: 'p1', character_id: role }
  const put = async (url, current, change) => {
    const { name, basis_version, revision } = current
    const result = await send(url, { name, basis_version, revision, edit_token, ...change }, 'PUT')
    assert.deepEqual(await read(url), result)
    return result
  }
  const cast = (actor_id, expected_actor_id) => ({ plan_cast: { ...base, item_id: 'i1', actor_id,
    expected_default_actor_id: null, expected_actor_id } })
  const action = actor_id => ({ local_cast: { ...base, scope: 'action', item_id: 'i2', inherit: false, actor_id } })
  let source = await put(target, both, cast(local.id, null))
  source = await put(target, source, action(stunt.id))
  const excluded = { ...base, participant_id: 'p3', item_id: 'i1' }
  source = await put(target, source, { scene_character: excluded })
  const request = { revision: source.revision, basis_version: source.basis_version, name: '检查范围',
    requirements: false, statement: false, designs: false, objects: true, target_id: crypto.randomUUID() }
  for (const object_ids of [['missing'], [], [shared.object_id, shared.object_id]]) {
    const refused = await page.request.post(target + '/copies', { data: { ...request, object_ids } })
    assert.equal(refused.status(), 422)
  }
  assert.deepEqual(await read(target), source)
  // 明确受理后暂停的分镜任务归原方案，复制不获执行权。
  await send(controls, { pause_worker: true })
  const { task_id } = await send(target + '/direction-tasks', {
    edit_token, request_id: crypto.randomUUID(), revision: source.revision, storyboard: true, target: 's1',
  })
  const tasks = async path => (await read(path + '/discard-preview')).plan.tasks
  assert.ok((await tasks(target)).some(row => row.id === task_id && row.status === 'queued'))
  await button('返回画布列表').click()
  await button('复制方案 ' + source.name).click()
  const modal = page.getByRole('dialog', { name: '复制拍摄方案' })
  await modal.getByText('沿用原方案剧本和拍摄范围').click()
  await modal.getByText('制作对象及适用形象').click()
  await modal.getByRole('checkbox', { name: '护士', exact: true }).check({ timeout: 5000 })
  await modal.getByText('核对造型与引用').click()
  await modal.getByText(/护士离开.*阿武/).waitFor()
  await capture('preview')
  await page.setViewportSize({ width: 390, height: 844 })
  assert.ok(await modal.evaluate(el => el.scrollWidth <= el.clientWidth + 1))
  await capture('preview-narrow')
  await page.setViewportSize({ width: 1280, height: 860 })
  const creates = page.waitForResponse(r => r.url().endsWith('/copies'))
  const tokens = new Map()
  page.on('request', r => {
    if (r.url().endsWith('/editor') && r.method() === 'POST') tokens.set(r.url().split('/').at(-2), r.postDataJSON().edit_token)
  })
  await modal.getByText('创建副本').click()
  const response = await creates
  assert.ok(response.ok(), await response.text())
  let copy = (await response.json()).data
  const url = target.replace(source.id, copy.id)
  assert.deepEqual(await read(url), copy)
  assert.deepEqual(await tasks(url), [])
  const omitted = plan => plan.production_objects.flatMap(o => o.uses).find(u => u.participant_id === 'p3')
  assert.equal(omitted(source).character_id, role)
  assert.ok(!omitted(copy).character_id)
  assert.deepEqual(copy.shared_looks, [shared])
  const nurse = plan => plan.production_objects.find(o => o.id === shared.object_id)
  assert.deepEqual(nurse(copy), nurse(source))
  assert.deepEqual(copy.plan_cast, source.plan_cast)
  assert.deepEqual(copy.adopted_drafts ?? {}, {})
  assert.deepEqual(copy.position_prompts ?? [], [])
  const locations = async image => (await read(studio + '/files/' + image.file_id)).plan_locations.map(x => x.plan_id).sort()
  assert.deepEqual(await locations(second), [copy.id, source.id].sort())
  const change = async (path, current, image, name, replacement) => {
    await button(/选用定妆照.*第 1 场 · 1 · #1 护士/).waitFor()
    edit_token = tokens.get(current.id)
    const alternate = await actor(name)
    const recast = await put(path, current, cast(alternate.id, local.id))
    const changed = await put(path, recast, action(replacement.id))
    const photo = { look_id: image.look_id, look_image_id: image.id, file_id: image.file_id,
      character_id: role, purpose: name, order: 1 }
    const result = await put(path, changed, { look_photo: { scene_id: 's1', participant_id: 'p1', item_id: 'i1', photo } })
    assert.equal(result.plan_cast[role].id, alternate.id)
    assert.equal(nurse(result).uses.find(u => u.item_id === 'i2').action_cast.actor_id, replacement.id)
    assert.deepEqual(nurse(result).uses.find(u => u.item_id === 'i1').look_photo, photo)
    await button('返回画布列表').click()
    return result
  }
  copy = await change(url, copy, other.images[0], '副本演员', local)
  assert.deepEqual(await read(target), source)
  assert.deepEqual(await locations(second), [source.id])
  await button(source.name).click()
  source = await change(target, source, third, '原稿演员', await actor('原稿替身'))
  assert.deepEqual(await locations(second), [])
  assert.deepEqual(await locations(other.images[0]), [copy.id])
  for (const [path, plan, label] of [[url, copy, /晚宴/], [target, source, /工装.*右侧.*#3/]]) {
    await button(plan.name).click()
    await open(1)
    await radio(label).waitFor()
    assert.ok(await radio(label).isChecked())
    await capture(plan.id)
    assert.deepEqual(await read(path), plan)
    await dialog.getByRole('button', { name: /取.*消/ }).click()
    await button('返回画布列表').click()
  }
  for (const image of [other.images[0], third]) {
    assert.deepEqual(await (await page.request.get(studio + '/files/' + image.file_id + '/download')).body(), buffers.get(image.id))
  }
  // 另存改派后的剧本，旧动作不再属于护士。仅核对副本预览，不修改已有方案。
  const chapter = studio + '/chapters/' + source.chapter_id
  const [first, last] = script.scenes
  const scenes = [last, { ...first, items: [{ ...first.items[0], participant_ids: ['p2'] }, first.items[1]] }]
  let revised = await send(chapter, { structured_script: { ...script, scenes } }, 'PATCH')
  const basis = revised.structured_script.identity_basis
  if (basis.status !== 'confirmed') revised = await send(chapter, { confirm_script_identities: basis.assignments.map(row => row.key) }, 'PATCH')
  const preview = await send(target + '/copies?preview=true', { ...request, revision: source.revision,
    object_ids: [shared.object_id], chapter_version: revised.basis_version })
  assert.deepEqual(preview.structured_script, revised.structured_script)
  assert.deepEqual(nurse(preview).uses.filter(u => u.look_photo).map(u => u.item_id), ['i3'])
  assert.deepEqual(nurse(preview).uses.find(u => u.item_id === 'i2').action_cast,
    nurse(source).uses.find(u => u.item_id === 'i2').action_cast)
  assert.deepEqual(await read(url), copy)
  assert.deepEqual(await read(target), source)
  const after = await send(controls)
  for (const key of ['analysis_calls', 'direction_calls', 'media_calls']) assert.deepEqual(after[key], before[key])
  assert.deepEqual(writes, [])
}
