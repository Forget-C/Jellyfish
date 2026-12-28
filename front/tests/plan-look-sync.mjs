import assert from 'node:assert/strict'

export async function checkSync({ script, edit_token, controls, page, button, target, send, read, reordered, second, evening, studio, buffers, output }) {
  const chapter = studio + '/chapters/' + reordered.chapter_id
  const [first, last] = script.scenes
  const adopt = async scenes => {
    const draft = await send(chapter, { structured_script: { ...script, scenes } }, 'PATCH')
    const basis = draft.structured_script.identity_basis
    if (basis.status === 'confirmed') return draft
    return send(chapter, { confirm_script_identities: basis.assignments.map(row => row.key) }, 'PATCH')
  }
  const open = async plan => {
    await page.reload()
    await button(plan.name).click()
    assert.deepEqual(await read(target), plan)
    await page.getByText('核对剧本差异', { exact: true }).click()
  }
  const sync = async name => {
    const response = page.waitForResponse(r => r.url().endsWith('/sync'))
    await button(name).click()
    const result = await response
    assert.ok(result.ok(), await result.text())
    return (await result.json()).data
  }
  const preview = () => sync('预览同步')
  // 独立授权一项等待中的分镜任务，核对同步不重新授权或调用模型。
  await send(controls, { pause_worker: true })
  const { task_id } = await send(target + '/direction-tasks', {
    edit_token, request_id: crypto.randomUUID(), revision: reordered.revision, storyboard: true, target: first.id,
  })
  const task = studio.replace(/\/studio$/, '/film/tasks/') + task_id + '/status'
  assert.equal((await read(task)).status, 'queued')
  const current = await adopt([last, first])
  await open(reordered)
  const report = await preview()
  await page.screenshot({ path: output + '/order.png' })
  assert.equal(report.active_tasks, 1)
  assert.ok(report.task_impacts.some(row => row.includes(task_id.slice(0, 8))))
  for (const image of [second, evening]) assert.ok(report.retained.some(row => row.includes(image.file_id)))
  await button('取消同步').click()
  assert.deepEqual(await read(target), reordered)
  assert.deepEqual(await preview(), report)
  assert.deepEqual(await sync('确认整套同步'), report)
  const moved = await read(target)
  assert.deepEqual(moved.structured_script, current.structured_script)
  // 拆场、合场、同名新参与者与删除均只预览。后续换稿使原确认失效。
  const split = { ...last, id: 's3' }
  const remainder = { id: 's2', items: [{ id: 'i4', kind: 'action', text: '诊室安静下来' }] }
  const merged = { ...first, participants: [...first.participants, ...last.participants], items: [...first.items, ...last.items] }
  const replacement = { ...last, participants: [{ ...last.participants[0], id: 'p6' }],
    items: [{ ...last.items[0], participant_ids: ['p6'] }] }
  for (const scenes of [[first, remainder, split], [merged], [first, replacement], [first]]) {
    await adopt(scenes)
    await open(moved)
    const impact = await preview()
    assert.ok([...impact.review, ...impact.unavailable].some(row => row.includes(evening.file_id)))
    assert.ok(impact.retained.some(row => row.includes(second.file_id)))
    assert.deepEqual(await read(target), moved)
  }
  const revised = await adopt([last, { ...first, items: [{ ...first.items[0], participant_ids: ['p2'] }, first.items[1]] }])
  const stale = page.waitForResponse(r => r.url().endsWith('/sync'))
  await button('确认整套同步').click()
  assert.equal((await stale).status(), 409)
  assert.deepEqual(await read(target), moved)
  await open(moved)
  const changes = await preview()
  assert.ok(changes.review.some(row => row.includes(second.file_id)))
  assert.ok(changes.retained.some(row => row.includes(evening.file_id)))
  await page.screenshot({ path: output + '/reassigned.png' })
  assert.deepEqual(await sync('确认整套同步'), changes)
  const updated = await read(target)
  assert.deepEqual(updated.structured_script, revised.structured_script)
  assert.equal((await read(task)).status, 'queued')
  assert.ok(updated.sync_reviews.some(row => row.includes(second.file_id)))
  for (const member of [second, evening]) {
    const file = studio + '/files/' + member.file_id
    assert.deepEqual((await read(file)).plan_locations.map(row => row.item_id), member === evening ? ['i3'] : [])
    assert.deepEqual(await (await page.request.get(file + '/download')).body(), buffers.get(member.id))
  }
}
