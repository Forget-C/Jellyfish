import assert from 'node:assert/strict'
import { bindAppearance, runCasting } from './produceCasting.mjs'

export async function linkedCasting(context) {
  const { undoLinked, page, read, send, studio, controls, api, canvasUrl, target, rec, button,
    callsBefore, tasksBefore, young, old, namesakePhoto, replacement, actor, photo, list } = context
  let { cv } = context
  await page.goto(list)
  const openPlan = async () => {
    const pending = page.waitForResponse(r => r.url().endsWith('/editor') && r.request().postDataJSON()?.action === 'open')
    await button('拍摄设计').click()
    return (await pending).request().postDataJSON().edit_token
  }
  let edit_token = await openPlan()
  let plan = await read(target)
  console.log('换角', plan.id, photo.file_id, replacement)
  const put = async change => {
    const { revision, basis_version, name } = plan
    plan = await send(target, { edit_token, revision, basis_version, name, ...change }, 'PUT')
  }
  const [gate, pass, say, jump, land, other] = plan.shots
  const card = shot => rec.added.find(r => r.shot_id === shot.id).card_id
  const endpoint = target + '/apply-design?project_id=canvas-project'
  const apply = (selected, revision = cv.revision) => send(endpoint, { revision: plan.revision, basis_version: plan.basis_version, edit_token, canvas_revision: revision,
    request_id: crypto.randomUUID(), selected })
  const panel = page.getByRole('region', { name: '设计差异' })
  if (!undoLinked) {
    // 窗左的传递、说话和落地继承本场，翻窗单独指定动作替身。
    const keys = [pass, say, land].map(card)
    const all = Object.fromEntries(keys.map(key => [key, ['continuity']]))
    const left = key => cv.document.fixed_source.shot_basis[key].appearances.find(row => row.participant_id === 'left').casting
    const local = left(keys[0])
    assert.equal(local.actor_name, '林雨')
    for (const inherit of [true, false]) {
      await put({ local_cast: { scope: 'scene', scene_id: 'mirror', participant_id: 'left', item_id: 'pass',
        character_id: young.character_id, inherit, actor_id: inherit ? null : local.actor_id } })
      await send(target + '/editor', { edit_token, action: 'release' })
      await page.goto(list)
      edit_token = await openPlan()
      await button('查看设计差异').click()
      const related = panel.locator('article').filter({ hasText: '镜头 2、镜头 3、镜头 5' })
      await related.getByRole('checkbox', { name: '一起采用配套声画' }).waitFor()
      assert.equal(await related.locator(':scope > details').count(), 3)
      await assert.rejects(apply({ [keys[0]]: ['continuity'] }), /409.*一起采用关联镜头/)
      assert.deepEqual(await read(canvasUrl), cv)
      const before = cv.document.fixed_source.shot_basis
      const receipt = await apply(all)
      assert.deepEqual(receipt.applied, all)
      cv = await read(canvasUrl)
      assert.equal(cv.revision, receipt.canvas_revision)
      for (const [key, shot] of Object.entries(before)) {
        if (!keys.includes(key)) assert.deepEqual(cv.document.fixed_source.shot_basis[key], shot)
        else assert.deepEqual([left(key).scope, left(key).actor_id], inherit ? ['plan', actor.id] : ['scene', local.actor_id])
      }
      assert.equal(left(card(jump)).actor_name, '阿武')
      console.log('本场选角', inherit ? '撤销' : '新增', JSON.stringify(receipt))
    }
  }
  await put({ plan_cast: { scene_id: 'gate', item_id: 'give', participant_id: 'young', character_id: young.character_id,
    actor_id: replacement, expected_actor_id: actor.id, expected_default_actor_id: null } })
  for (const participant_id of ['young', 'right']) {
    const use = plan.production_objects.flatMap(o => o.uses).find(u => u.participant_id === participant_id)
    await put({ look_photo: { scene_id: use.scene_id, item_id: use.item_id, participant_id,
      photo: { ...use.look_photo, look_image_id: photo.id, file_id: photo.file_id } } })
  }
  const [a, b] = [gate, pass].map(card)
  const namesake = cv.document.fixed_source.shot_basis[card(other)].appearances.find(r => r.participant_id === 'other')
  assert.equal(namesake.name, '青年林渡')
  assert.equal(namesake.reference_file_id, namesakePhoto.file_id)
  assert.ok(![young.file_id, old.file_id, photo.file_id].includes(namesake.reference_file_id))
  const group = { [a]: ['continuity'], [b]: ['continuity'] }
  const pair = panel.locator('article').filter({ hasText: '夏河' }).filter({ hasText: '镜头 1、镜头 2' })
  const box = pair.getByRole('checkbox', { name: '一起采用配套声画' })
  const compare = async () => {
    await send(target + '/editor', { edit_token, action: 'release' })
    await page.goto(list)
    edit_token = await openPlan()
    await button('查看设计差异').click()
    await box.waitFor()
    assert.equal(await pair.locator(':scope > details').count(), 2)
    assert.equal(await pair.getByText('当前画布 · 暂时保留', { exact: true }).count(), 2)
  }
  await compare()
  // 先只换同一方案选角，再单独核对共享交接物。
  await assert.rejects(apply({ [a]: ['continuity'] }), /409.*一起采用关联镜头/)
  assert.deepEqual(await read(canvasUrl), cv)
  for (const [shot, giver, receiver] of [[gate, 'young', 'old'], [pass, 'left', 'right']]) {
    await put({ edit_shot: { ...shot, staging: { ...shot.staging,
      transfer: { prop: '怀表', moment: '递表', giver, receiver, from_hand: '左手', to_hand: '右手' } } } })
  }
  await put({ edit_shot: { ...jump, duration: 6, staging: { ...jump.staging, audience: '观众认出替身' } } })
  await put({ edit_shot: { ...other, staging: { ...other.staging, audience: '楼下同名人未见怀表' } } })
  await put({ edit_shot: { ...land, technique: '落地特写' } })
  await compare()
  assert.equal((await pair.innerText()).match(/交接物品 · 怀表/g)?.length, 2)
  assert.equal(await panel.getByRole('checkbox', { name: '一起采用配套声画' }).count(), 2)
  assert.match(await panel.innerText(), /请先核对配套镜头的剧本范围与时长/)
  assert.equal(await box.count(), 1)
  for (const selected of [{ [a]: ['continuity'] }, { [b]: ['continuity'] }, { ...group, [card(jump)]: ['continuity'] }]) {
    await assert.rejects(apply(selected), selected[card(jump)] ? /409.*配套镜头/ : /409.*一起采用关联镜头/)
    assert.deepEqual(await read(canvasUrl), cv)
    assert.deepEqual(await read(target), plan)
    assert.deepEqual((await read(studio + '/files/' + photo.file_id)).canvas_locations, [])
  }
  const single = { [card(land)]: ['camera'] }
  const independent = await apply(single)
  assert.deepEqual(independent.applied, single)
  const before = await read(canvasUrl)
  assert.deepEqual(before.document.fixed_source, cv.document.fixed_source)
  await button('收起设计差异').click()
  await button('查看设计差异').click()
  await box.check()
  const wait = page.waitForResponse(r => r.url().includes('/apply-design?'))
  await button('更新画布').click()
  const result = await wait
  assert.ok(result.ok(), await result.text())
  const receipt = (await result.json()).data
  console.log('整组', JSON.stringify(receipt))
  assert.deepEqual(receipt.applied, group)
  const updated = await read(canvasUrl)
  assert.equal(updated.revision, receipt.canvas_revision)
  const basis = updated.document.fixed_source.shot_basis
  for (const [key, value] of Object.entries(before.document.fixed_source.shot_basis)) {
    if (!group[key]) assert.deepEqual(basis[key], value)
  }
  assert.deepEqual(await read(api + '/api/v1/film/tasks'), tasksBefore)
  assert.equal((await read(studio + '/files/' + photo.file_id)).canvas_locations.length, 2)
  assert.deepEqual((await read(controls)).media_calls, callsBefore.media_calls)
  assert.deepEqual((await read(canvasUrl.replace('?', '/runtime?'))).runs, [])
  const document = structuredClone(updated.document)
  const jobs = []
  for (const [key, expected] of [
    [a, [['young', '夏河', photo, '递表'], ['old', null, old, '接表']]],
    [b, [['left', '林雨', young, '手势'], ['right', '夏河', photo, '表情']]],
  ]) {
    const shot = document.cards.find(c => c.id === key)
    const [position] = shot.productions
    const model = document.cards.find(c => c.id === position.model_card_id)
    assert.deepEqual(model.input_bindings, [])
    model.model_id = 'story-image-model'
    const order = []
    let prompt = ''
    for (const [id, performer, member, purpose] of expected) {
      const row = basis[key].appearances.find(r => r.participant_id === id)
      const { casting } = row
      assert.deepEqual([casting.actor_name, casting.photo.look_image_id, row.reference_file_id, casting.photo.purpose, casting.photo.order],
        [performer, member.id, member.file_id, purpose, order.length + 1])
      if (performer === '夏河') assert.deepEqual([casting.actor_id, casting.photo_actor_id], [replacement, replacement])
      console.log('出镜', key, row.name, casting.actor_name, member.file_id)
      const text = row.name + row.position + purpose
      bindAppearance(document, model, order, id, row.reference_file_id, text)
      prompt += text + 'image ' + order.length
    }
    document.input_order[model.id] = { image: order }
    jobs.push({ model, shot, position, prompt, members: expected.map(row => row[2]) })
  }
  const saved = await read(target)
  if (undoLinked) await send(target + '/editor', { edit_token, action: 'release' })
  await page.goto(list)
  await send(canvasUrl, { request_id: crypto.randomUUID(), expected_revision: updated.revision, document }, 'PUT')
  const ready = await read(canvasUrl)
  const runtime = path => canvasUrl.replace('?', path + '?')
  let previous = [], media = callsBefore.media_calls, tasks = tasksBefore
  for (const job of jobs) {
    const result = await runCasting(context, { ...job, ready, media, previous,
      beforeRun: async () => assert.deepEqual(await read(api + '/api/v1/film/tasks'), tasks) })
    previous = result.runs
    media = result.media
    tasks = await read(api + '/api/v1/film/tasks')
  }
  assert.deepEqual(await read(target), saved)
  if (undoLinked) {
    const undo = async () => {
      await page.goto(list)
      await page.getByRole('link', { name: '打开画布', exact: true }).click()
      const pending = page.waitForResponse(r => r.url().includes('/undo-delivery?'))
      await button('撤销本批交付').click()
      const response = await pending
      assert.ok(response.ok(), await response.text())
      const result = (await response.json()).data
      console.log('撤销', JSON.stringify(result))
      return result
    }
    const current = await read(canvasUrl)
    assert.deepEqual(current.document, ready.document)
    const restored = await undo()
    assert.deepEqual(restored.restored.sort(), [a, b].sort())
    assert.deepEqual(restored.skipped, [])
    const original = await read(canvasUrl)
    assert.deepEqual(original.document, { ...current.document, fixed_source: before.document.fixed_source })
    // 手工绑定独立于出镜依据，先确认仍在，再按原人选明确改回两张输入图。
    const manual = structuredClone(original.document)
    for (const { model, shot, members } of jobs) {
      const index = members.indexOf(photo)
      const ref = original.document.fixed_source.shot_basis[shot.id].appearances
        .find(row => row.participant_id === model.input_bindings[index].id)
      assert.deepEqual([ref.casting.actor_id, ref.casting.photo.look_image_id, ref.reference_file_id],
        [actor.id, young.id, young.file_id])
      const input = manual.cards.find(c => c.id === model.input_bindings[index].source.card_id)
      assert.equal(input.file_id, photo.file_id)
      input.file_id = ref.reference_file_id
      members[index] = young
    }
    await send(canvasUrl, { request_id: crypto.randomUUID(), expected_revision: original.revision, document: manual }, 'PUT')
    const rebound = await read(canvasUrl)
    for (const job of jobs) {
      await runCasting(context, { ...job, ready: rebound,
        media, previous, previewOnly: true, beforeRun: async () => assert.deepEqual(await read(api + '/api/v1/film/tasks'), tasks) })
    }
    await page.goto(list)
    edit_token = await openPlan()
    await page.getByText('本窗口正在编辑', { exact: true }).waitFor()
    plan = await read(target)
    await put({ edit_shot: { ...plan.shots.find(s => s.id === land.id), technique: '落地跟拍' } })
    const redo = await apply({ ...group, ...single }, rebound.revision)
    assert.deepEqual(redo.applied, { ...group, ...single })
    const again = await read(canvasUrl)
    assert.deepEqual(again.document.fixed_source, updated.document.fixed_source)
    await send(controls, { offline_media_key: 'files/' + young.file_id + '.png' })
    try {
      const partial = await undo()
      assert.deepEqual(partial.restored, [card(land)])
      assert.equal(partial.skipped.length, 2)
      for (const id of [a, b]) assert.ok(partial.skipped.some(msg => msg.includes(id) && msg.includes('参考图')))
    } finally {
      await send(controls, { offline_media_key: null })
    }
    const final = await read(canvasUrl)
    assert.deepEqual(final.document, { ...rebound.document, fixed_source: again.document.fixed_source })
    assert.deepEqual((await read(runtime('/runtime'))).runs, previous)
    assert.deepEqual(await read(api + '/api/v1/film/tasks'), tasks)
    assert.deepEqual((await read(controls)).media_calls, media)
  }
  const after = await read(controls)
  for (const key of ['analysis_calls', 'direction_calls', 'calls', 'check_calls', 'video_posts'])
    assert.deepEqual(after[key], callsBefore[key])
  assert.equal(after.analysis_calls.length, 1)
  assert.equal(after.media_calls.length, 3)
}
