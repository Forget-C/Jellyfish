import assert from 'node:assert/strict'

export async function checkBorrowDiscussion({ page, button, send, read, studio, controls, path, target, baseline,
  otherChapter, received, create }) {
  const makePlan = async chapterPath => {
    const endpoint = chapterPath + '/shooting-plans/' + crypto.randomUUID()
    const edit_token = crypto.randomUUID()
    await send(endpoint, { ...create, edit_token, name: '同名备选',
      basis_version: (await read(chapterPath)).basis_version }, 'PUT')
    await send(endpoint + '/editor', { edit_token, action: 'release' })
    return { endpoint, plan: await read(endpoint) }
  }
  const same = await makePlan(path)
  const other = await makePlan(studio + '/chapters/' + otherChapter.id)
  const history = await send(same.endpoint + '/assistant', { text: '问答蓝伞', request_id: crypto.randomUUID(),
    revision: same.plan.revision, scene_id: 's2', department: 'camera' })
  received.splice(0)
  const canvas = await send(path + '/canvases?project_id=canvas-project&request_id=' + crypto.randomUUID(), {})
  const endpoint = studio + '/generation-canvases/' + canvas.id + '?project_id=canvas-project'
  await send(endpoint, { request_id: crypto.randomUUID(), expected_revision: canvas.revision,
    document: { ...canvas.document, cards: [...canvas.document.cards,
      { id: 'trial', type: 'content.text', text: '试拍雨声' },
      { id: 'unused', type: 'content.text', text: '未选轰鸣' }] } }, 'PUT')
  const snapshot = await read(endpoint)
  await button('编辑摄影方向').click()
  await button('打开方案助手').click()
  await page.getByLabel('摄影场次').selectOption('s1')
  await page.getByLabel('给方案助手发消息').fill('切换场次')
  await page.getByLabel('借用资料').selectOption('scene')
  assert.ok(await button('发送消息').isDisabled())
  await page.getByLabel('摄影场次').selectOption('s2')
  assert.equal(await page.getByLabel('借用资料').inputValue(), '')
  assert.ok(await button('发送消息').isEnabled())
  await page.getByLabel('@专业与场次').selectOption('camera:s1')
  const ask = async (text, borrow) => {
    const picker = page.getByLabel('借用资料')
    assert.equal(await picker.inputValue(), '')
    if (borrow) {
      await picker.selectOption(borrow.kind)
      await page.getByLabel('来源章节').selectOption(borrow.chapter_id)
      await page.getByLabel(borrow.canvas_id ? '来源画布' : '来源方案').selectOption(borrow.canvas_id ?? borrow.plan_id)
      assert.ok(await button('发送消息').isDisabled())
      await page.getByLabel('所选资料').selectOption(borrow.kind === 'scene' ? '1' : '0')
    }
    await page.getByLabel('给方案助手发消息').fill(text)
    const post = page.waitForResponse(r => r.url().endsWith('/assistant') && r.request().method() === 'POST')
    await button('发送消息').click()
    const response = await post
    assert.ok(response.ok(), await response.text())
    const exchange = (await response.json()).data
    assert.deepEqual(exchange.command.borrow, borrow)
    await page.getByText(exchange.label, { exact: true }).last().waitFor()
    return exchange
  }
  await ask('讨论本场')
  assert.equal(received.length, 2)
  for (const message of received.splice(0)) assert.doesNotMatch(message, /试拍雨声|未选轰鸣|问答蓝伞|护士回头|同名备选|夜班交接/)
  const turn = await ask('如何让前两场更紧凑', { kind: 'card', chapter_id: baseline.chapter_id,
    canvas_id: canvas.id, revision: snapshot.revision, card_id: 'trial' })
  assert.equal(received.length, 2)
  for (const message of received.splice(0)) {
    assert.match(message, /试拍雨声/)
    assert.match(message, /诊室/)
    assert.doesNotMatch(message, /未选轰鸣|护士回头/)
  }
  assert.deepEqual(await read(endpoint), snapshot)
  const scene = plan => ({ kind: 'scene', chapter_id: plan.chapter_id, plan_id: plan.id, revision: plan.revision, scene_id: 's2' })
  for (const [ref, required, forbidden] of [
    [scene(same.plan), /初判短章.*同名备选.*护士回头/, /问答蓝伞|夜班交接/],
    [scene(other.plan), /夜班交接.*同名备选.*护士回头/, /问答蓝伞/],
    [{ kind: 'exchange', chapter_id: same.plan.chapter_id, plan_id: same.plan.id,
      request_id: history.command.request_id }, /问答蓝伞/, /护士回头|夜班交接/],
  ]) {
    const exchange = await ask('参考指定资料', ref)
    assert.ok(exchange.skills.some(skill => skill.id === 'shot-staging'))
    assert.equal(received.length, 2)
    for (const message of received.splice(0)) {
      assert.match(message, required)
      assert.doesNotMatch(message, forbidden)
      assert.doesNotMatch(message, /试拍雨声|未选轰鸣|讨论本场/)
    }
  }
  const interrupted = await page.request.post(target + '/assistant', { data: {
    ...turn.command, request_id: crypto.randomUUID(), text: '首轮后撤权',
  } })
  assert.ok(!interrupted.ok(), await interrupted.text())
  assert.equal(received.length, 1)
  assert.match(received.pop(), /试拍雨声/)
  for (const request_id of [turn.command.request_id, crypto.randomUUID()]) {
    const response = await page.request.post(target + '/assistant', { data: { ...turn.command, request_id } })
    assert.equal(response.status(), 403, await response.text())
  }
  assert.ok(!(await read(target + '/assistant')).some(item => item.command.request_id === turn.command.request_id))
  assert.equal(received.length, 0)
  await send(controls, { denied_production_project: '' })
  await send(endpoint, { request_id: crypto.randomUUID(), expected_revision: snapshot.revision,
    document: { ...snapshot.document, cards: snapshot.document.cards.map(c => c.id === 'trial' ? { ...c, text: '同名替代' } : c) } }, 'PUT')
  const stale = await page.request.post(target + '/assistant', { data: { ...turn.command, request_id: crypto.randomUUID() } })
  assert.equal(stale.status(), 409, await stale.text())
  assert.equal(received.length, 0)
  const latest = await read(endpoint)
  await send(path + '/canvases/' + canvas.id + '?project_id=canvas-project&expected_revision=' + latest.revision,
    undefined, 'DELETE')
  assert.equal((await page.request.get(endpoint)).status(), 404)
  await ask('继续本场')
  assert.equal(received.length, 2)
  for (const message of received.splice(0)) assert.doesNotMatch(message, /试拍雨声|未选轰鸣|同名替代|问答蓝伞|护士回头|同名备选|夜班交接|如何让前两场更紧凑|受限问答摘要/)
  for (const row of [same, other]) assert.deepEqual(await read(row.endpoint), row.plan)
  assert.deepEqual(await read(same.endpoint + '/assistant'), [history])
  assert.deepEqual(await read(target), baseline)
  const preview = await read(same.endpoint + '/discard-preview')
  await send(same.endpoint + '?token=' + preview.token, undefined, 'DELETE')
  const visible = await read(target + '/assistant')
  assert.deepEqual(visible.filter(row => row.command.borrow).map(row => row.command.borrow), [scene(other.plan)])
  assert.deepEqual(await read(other.endpoint), other.plan)
  await button('收起方案助手').click()
  await button('打开方案助手').click()
  await page.getByText('继续本场', { exact: true }).waitFor()
  assert.equal(await page.getByText('受限问答摘要', { exact: true }).count(), 1)
  assert.equal(received.length, 0)
}
