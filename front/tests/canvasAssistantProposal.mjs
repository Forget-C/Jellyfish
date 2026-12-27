import assert from 'node:assert/strict'

// 只核对送审前的事实。保留默认旅程中历史入口的原始断言。
export async function verifyPendingProposal({
  page, panel, open, admission, canvas, url, canvasChatApi, readCanvasChat, requests, decision, entry, namedEdit, singleCard, durationRequest,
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
  const duration = singleCard === 'duration'
  assert.equal(turn.text, duration ? durationRequest : namedEdit || '把这张卡的推近放慢')
  const attempts = ['attempts', 'cycle'].includes(singleCard)
  const text = singleCard === 'text'
  const requestCount = attempts ? 6 : text ? 1 : 3
  const original = singleCard ? '快速推近' : '已保存正文'
  assert.equal(requests.length, requestCount)
  const tools = messages => messages.filter(message => message.role === 'tool')
  assert.deepEqual(requests.slice(0, 3).map(messages => tools(messages).map(tool => tool.name)),
    text ? [[]] : [[], ['read_canvas'], ['read_canvas', 'preview_canvas_changes']])
  const read = JSON.parse(text
    ? requests[0].findLast(item => item.role === 'user').content.match(/本轮画布参考数据：\n(.+)\n\n用户请求：/)[1]
    : tools(requests[1])[0].content)
  if (namedEdit || singleCard) {
    assert.deepEqual(read.target_card_ids, ['target'])
    assert.deepEqual(read.cards.map(card => card.id), ['target'])
    assert.deepEqual(turn.context.target_card_ids, ['target'])
    assert.equal(turn.automatic_approval, false)
    assert.ok(!turn.generation)
    if (namedEdit) assert.match(turn.reply, /只预演窗边特写/)
  }
  assert.equal(read.revision, turn.context.revision)
  assert.equal(read.cards.find(card => card.id === 'target').prompt.segments[0].text, original)
  if (!text) {
    const preview = JSON.parse(tools(requests.at(-1)).at(-1).content)
    if (attempts) {
      const receipts = tools(requests.at(-1)).slice(1).map(tool => JSON.parse(tool.content))
      const reports = receipts.map(item => item.preview_attempts[0])
      assert.deepEqual(reports.map(item => [item.used, item.remaining]), [[1, 2], [2, 1], [3, 0], [3, 0]])
      assert.equal(new Set(reports.map(item => item.scope)).size, 1)
      assert.deepEqual(preview.issues, turn.proposal_issues)
      assert.equal(preview.issues[0].message, receipts[2].issues[0].message)
      if (singleCard === 'cycle') assert.match(preview.issues[0].message, /无效候选间往返/)
      assert.match(await panel.innerText(), /已预演 3 次，其中自动修正 2 次/)
    } else if (duration) {
      assert.deepEqual(preview.issues, turn.proposal_issues)
      assert.deepEqual(preview.preview_attempts.map(item => [item.group, item.remaining]), [[1, 2], [3, 2]])
      assert.deepEqual(preview.issues.map(item => [item.group, item.operation, item.field]), [
        [1, 1, 'edit_field.change.text'], [3, 1, 'add_card.card.add_model_card.seconds'],
      ])
      const visible = await panel.locator('.canvas-assistant-evidence[open]').allInnerTexts()
      assert.match(visible.join(' '), /edit_field.change.text/)
      assert.match(visible.join(' '), /正整数秒.*暂缓.*2\.5/)
    } else assert.deepEqual(preview.issues, [])
    assert.deepEqual(preview.proposal, turn.proposal)
  }
  if (singleCard && !duration && !attempts) {
    assert.deepEqual(turn.approval_audit ?? [], [])
    assert.deepEqual(turn.proposal_issues ?? [], [])
    assert.match(await decision.innerText(), /快速推近 → 缓慢推近/)
    await decision.getByText('本卡', { exact: true }).waitFor()
  }
  const edits = turn.proposal.groups.flatMap(group => {
    assert.equal(group.state, 'pending')
    assert.deepEqual(group.review_cards, ['target'])
    return group.edits
  })
  assert.deepEqual(edits.map(edit => [edit.card_id, edit.before, edit.after]), [
    duration ? ['target', '8', '3'] : ['target', original, '缓慢推近'],
    ...(!singleCard && canvas.project_id ? [['target', '沿走廊', '直线'], ['target', '从窗边开始', '走廊入口']] : []),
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
  const selected = namedEdit ? page.locator('[data-card-id="other"]') : marked
  assert.equal(await selected.getAttribute('data-selected'), 'true')
  await panel.getByRole('button', { name: '查看影响范围', exact: true }).last().click()
  assert.equal(await marked.getAttribute('data-assistant-highlight'), 'true')
  assert.equal(await selected.getAttribute('data-selected'), 'true')
  assert.notEqual(await page.locator('[data-card-id="other"]').getAttribute('data-assistant-highlight'), 'true')
  const readCard = async () => (await (await fetch(url)).json()).data.document.cards.find(card => card.id === 'target')
  const card = await readCard()
  assert.equal(card.prompt.segments[0].text, original)
  await page.reload()
  await open()
  await checkDecision()
  assert.deepEqual((await readTurn()).proposal, turn.proposal)
  if (duration || attempts) assert.deepEqual((await readTurn()).proposal_issues, turn.proposal_issues)
  assert.deepEqual(await readCard(), card)
  assert.equal(requests.length, requestCount)
  console.log(canvas.id, id, turn.proposal.groups.map(group => group.id))
}

export async function verifyIntent(input) {
  const { page, panel, canvas, url, requests, readCanvasChat, namedEdit } = input
  const get = async () => (await (await fetch(url)).json()).data
  const send = async text => {
    await panel.getByRole('textbox', { name: '给画布助手发消息' }).fill(text)
    await panel.getByRole('button', { name: '发送消息' }).click()
  }
  requests.length = 0
  await send('分析窗边特写，修改追逐的标题')
  const chooser = panel.getByRole('form', { name: '创作问题' })
  await chooser.getByRole('button', { name: /街尾追逐/ }).waitFor()
  assert.equal(requests.length, 2)
  const read = JSON.parse(requests[1].find(item => item.tool_call_id === 'context').content)
  assert.deepEqual(read.cards.map(item => item.id), ['target', 'race-a', 'race-b'])
  assert.deepEqual(read.target_card_ids, ['target'])
  assert.equal(read.cards[0].prompt.segments[0].text, '已保存正文')
  const saved = await get()
  const document = saved.document
  document.cards = document.cards.filter(item => item.id !== 'race-a')
  delete document.display_titles['card:race-a']
  const removed = await fetch(url, {
    method: 'PUT', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ request_id: 'remove-race', expected_revision: saved.revision, document }),
  })
  assert.ok(removed.ok, await removed.clone().text())
  await chooser.getByRole('button', { name: /巷口追逐/ }).click()
  await panel.getByText('原追逐卡已移除，未处理。').waitFor()
  assert.match(JSON.stringify(requests.at(-1)), /race-a 已不存在或不在允许范围/)
  const latest = (await readCanvasChat(canvas.id)).turns.at(-1)
  assert.ok(!latest.proposal && !latest.generation)
  assert.deepEqual(latest.context.target_card_ids, ['target'])
  assert.equal(requests.length, 3)
  console.log('removed', canvas.id, latest.request_id, requests.length)
  const before = await get()
  requests.length = 0
  const admission = page.waitForResponse(response =>
    response.request().method() === 'POST' && response.url().includes('/' + canvas.id + '/turns'))
  await send(namedEdit)
  await verifyPendingProposal({ ...input, admission })
  assert.deepEqual((await get()).document, before.document)
}

export async function verifyBatch({ page, panel, open, admission, canvas, requests, readCanvasChat, singleCard, designDelivery }) {
  const accepted = await admission
  assert.equal(accepted.status(), 202)
  const { turn_id: id } = (await accepted.json()).data
  const mixed = singleCard === 'mixed'
  const verify = async () => {
    await panel.getByText(/请核对镜头设计。/).last().waitFor()
    const turn = (await readCanvasChat(canvas.id)).turns.find(item => item.request_id === id)
    assert.equal(requests.length, 3)
    const tools = requests.at(-1).filter(item => item.role === 'tool')
    assert.deepEqual(tools.map(item => item.name), ['read_canvas', 'preview_canvas_changes'])
    const read = JSON.parse(tools[0].content)
    assert.equal(read.revision, turn.context.revision)
    assert.equal(read.cards[0].prompt.segments[0].text, '快速推近')
    const preview = JSON.parse(tools[1].content)
    assert.deepEqual(preview.issues, turn.proposal_issues)
    assert.deepEqual(preview.issues.map(i => [i.group, i.operation, i.source_card, i.target_card]),
      [[mixed ? 3 : 1, 3, 'script', 'shot']])
    assert.deepEqual(preview.proposal ?? null, turn.proposal ?? null)
    assert.equal(turn.reply.split(designDelivery).length, 2)
    const visible = await panel.innerText()
    assert.ok(visible.includes(designDelivery), visible)
    assert.ok(visible.includes(preview.issues[0].message), visible)
    if (mixed) {
      await panel.locator('.canvas-assistant-decision-slot').getByText('模型建议', { exact: true }).first().waitFor()
      assert.deepEqual(turn.proposal.groups.map(group => [group.title, group.state, group.edits.length]),
        [['推近速度', 'pending', 1], ['节奏备注', 'pending', 1]])
    } else {
      assert.ok(!turn.proposal)
      assert.match(turn.reply, /尚未生成可审批的修改/)
    }
  }
  await verify()
  await page.reload()
  await open()
  await verify()
  console.log(singleCard, canvas.id, id)
}
