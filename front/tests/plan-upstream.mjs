import assert from 'node:assert/strict'

export async function checkUpstream({ path, script, received, page, button, send, read, target, people, studio, actor, controls }) {
  script.scenes[0].items[0].text = '护士改递热茶'
  await send(path, { structured_script: script }, 'PATCH')
  const actorPath = studio + '/entities/actor/' + actor.id
  const snapshot = async () => Promise.all([read(path), read(people), read(actorPath), read(target), send(controls).then(r => r.analysis_calls)])
  const before = await snapshot()
  const plan = before[3]
  assert.equal(plan.structured_script.scenes[0].items[0].text, '护士递水')
  await button('编辑摄影方向').click()
  await button('打开方案助手').click()
  await page.getByLabel('@专业与场次').selectOption('camera:s1')
  await button('查证上游资料').click({ timeout: 3000 })
  const panel = page.getByRole('region', { name: '上游查证' })
  assert.match(await panel.innerText(), /方案采用[\s\S]*护士递水/)
  for (const [name, route, ready] of [
    ['章节故事身份', '?tab=chapters&edit=' + plan.chapter_id, popup => popup.getByRole('button', { name: '故事身份', exact: true, pressed: true })],
    ['项目故事图谱', '?tab=story', popup => popup.getByRole('button', { name: '新建身份' })],
    ['演员原档 · 江涛', '/assets/actors/' + actor.id + '/edit', popup => popup.getByText('江涛', { exact: true }).or(popup.locator('input[value="江涛"]'))],
  ]) {
    const [popup] = await Promise.all([page.waitForEvent('popup', { timeout: 6000 }),
      panel.getByRole('link', { name }).click({ timeout: 3000 })])
    await popup.waitForURL(url => url.href.includes(route))
    await ready(popup).first().waitFor({ timeout: 15000 })
    await popup.close()
    assert.equal(await page.getByLabel('@专业与场次').inputValue(), 'camera:s1')
  }
  assert.equal(received.length, 0)
  await panel.getByLabel('本轮对照当前正式剧本和原文').check()
  assert.match(await panel.innerText(), /当前正式剧本[\s\S]*护士改递热茶[\s\S]*青年林渡跨过时间之门/)
  await page.getByLabel('给方案助手发消息').fill('核对差异，按拍摄偏差直接修改上游剧情和演员。')
  await button('发送消息').click()
  await page.getByText('只核对选中动作。').waitFor()
  assert.equal(received.length, 2)
  for (const call of received) {
    assert.match(call, /已采用剧本.*护士递水.*当前正式剧本.*护士改递热茶.*当前章节原文.*青年林渡跨过时间之门/)
    assert.doesNotMatch(call, /护士回头/)
  }
  const [turn] = await read(target + '/assistant')
  assert.equal(turn.command.upstream_version, before[0].basis_version)
  for (const [extra, status] of [
    [{ upstream_version: '0'.repeat(64) }, 409],
    [{ role_reference: { participant_id: 'p1', item_id: 'i1', details: false } }, 422],
  ]) {
    const denied = await page.request.post(target + '/assistant', {
      data: { ...turn.command, request_id: crypto.randomUUID(), ...extra },
    })
    assert.equal(denied.status(), status, await denied.text())
  }
  assert.ok(!await panel.getByLabel('本轮对照当前正式剧本和原文').isChecked())
  const denied = await page.request.post(target + '/assistant', {
    data: { ...turn.command, upstream_version: undefined, request_id: crypto.randomUUID(),
      borrow: { kind: 'exchange', chapter_id: plan.chapter_id, plan_id: plan.id, request_id: turn.command.request_id } },
  })
  assert.equal(denied.status(), 409, await denied.text())
  assert.deepEqual(await snapshot(), before)
  assert.equal(received.length, 2)
}
