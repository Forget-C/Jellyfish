import assert from 'node:assert/strict'

// 只核对送审前的事实。保留默认旅程中历史入口的原始断言。
export async function verifyPendingProposal({
  page, panel, open, admission, canvas, url, canvasChatApi, readCanvasChat, requests, decision, entry,
}) {
  const accepted = await admission
  assert.equal(accepted.status(), 202)
  const { session_id, turn_id: id } = (await accepted.json()).data
  assert.equal(session_id, canvas.id)
  assert.ok(id)
  const checkDecision = async () => {
    for (const label of ['当前问题', '模型建议', '影响范围']) {
      await decision.getByText(label, { exact: true }).waitFor()
    }
    assert.equal(await entry.count(), 0)
  }
  await checkDecision()
  const readTurn = async () => (await readCanvasChat(canvas.id)).turns.find(turn => turn.request_id === id)
  const turn = await readTurn()
  assert.equal(turn.text, '把这张卡的推近放慢')
  assert.equal(requests.length, 3)
  const tools = messages => messages.filter(message => message.role === 'tool')
  assert.deepEqual(requests.map(messages => tools(messages).map(tool => tool.name)),
    [[], ['read_canvas'], ['read_canvas', 'preview_canvas_changes']])
  const read = JSON.parse(tools(requests[1])[0].content)
  assert.equal(read.revision, turn.context.revision)
  assert.equal(read.cards.find(card => card.id === 'target').prompt.segments[0].text, '已保存正文')
  const preview = JSON.parse(tools(requests[2])[1].content)
  assert.deepEqual(preview.issues, [])
  assert.deepEqual(preview.proposal, turn.proposal)
  const edits = turn.proposal.groups.flatMap(group => {
    assert.equal(group.state, 'pending')
    assert.deepEqual(group.review_cards, ['target'])
    return group.edits
  })
  assert.deepEqual(edits.map(edit => [edit.card_id, edit.before, edit.after]), [
    ['target', '已保存正文', '缓慢推近'],
    ...(canvas.project_id ? [['target', '沿走廊', '直线'], ['target', '从窗边开始', '走廊入口']] : []),
  ])
  const response = await fetch(canvasChatApi + '/' + canvas.id + '/events?follow=false')
  assert.ok(response.ok)
  const events = (await response.text()).split('\n').filter(line => line.startsWith('data: '))
    .map(line => JSON.parse(line.slice(6))).filter(event => event.turn_id === id)
  assert.ok(events.every(event => event.session_id === canvas.id))
  assert.equal(events[0].type, 'turn.accepted')
  assert.deepEqual(events.slice(-2).map(event => event.type), ['turn.completed', 'proposal.created'])
  assert.deepEqual(events.at(-1).detail.proposal, turn.proposal)
  const marked = page.locator('[data-card-id="target"]')
  assert.equal(await marked.getAttribute('data-selected'), 'true')
  await panel.getByRole('button', { name: '查看影响范围', exact: true }).last().click()
  assert.equal(await marked.getAttribute('data-assistant-highlight'), 'true')
  assert.equal(await marked.getAttribute('data-selected'), 'true')
  assert.notEqual(await page.locator('[data-card-id="other"]').getAttribute('data-assistant-highlight'), 'true')
  const readCard = async () => (await (await fetch(url)).json()).data.document.cards.find(card => card.id === 'target')
  const card = await readCard()
  assert.equal(card.prompt.segments[0].text, '已保存正文')
  await page.reload()
  await open()
  await checkDecision()
  assert.deepEqual((await readTurn()).proposal, turn.proposal)
  assert.deepEqual(await readCard(), card)
  assert.equal(requests.length, 3)
  console.log(canvas.id, id, turn.proposal.groups.map(group => group.id))
}
