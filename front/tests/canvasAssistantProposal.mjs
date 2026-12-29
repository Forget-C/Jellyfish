import assert from 'node:assert/strict'
import { chromium } from 'playwright'

// saved 专项在重开后继续批准。保留默认旅程中历史入口的原始断言。
export async function verifyPendingProposal({
  page, panel, open, admission, canvas, url, canvasChatApi, readCanvasChat, requests, decision, entry, namedEdit, singleCard, durationRequest, beforeApproval,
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
  const original = singleCard && singleCard !== 'saved' ? '快速推近' : '已保存正文'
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
    assert.ok((await decision.innerText()).includes(original + ' → 缓慢推近'))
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
  if (singleCard === 'saved') {
    await decision.locator('summary').filter({ hasText: '查看差异' }).click()
    const details = await decision.innerText()
    for (const value of ['已保存正文', '缓慢推近']) assert.ok(details.includes(value), details)
    await beforeApproval()
    const [response] = await Promise.all([
      page.waitForResponse(r => r.url().includes('/proposals/' + id) && r.request().method() === 'POST'),
      decision.getByRole('button', { name: '同意', exact: true }).click(),
    ])
    assert.equal(response.status(), 200)
    await panel.getByRole('status', { name: '画布执行结果' }).getByText('已写入 1 张', { exact: true }).waitFor()
    const saved = await readTurn()
    assert.equal(saved.proposal.groups[0].state, 'applied')
    assert.deepEqual(saved.approval_audit.map(item => [item.mode, item.outcome, item.group_ids]),
      [['manual', 'applied', ['1']]])
    assert.equal(requests.length, requestCount)
    const { proposal, receipt } = (await response.json()).data
    assert.deepEqual(proposal, saved.proposal)
    console.log(canvas.id, id, receipt.revision, saved.approval_audit[0].outcome)
    return receipt
  }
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

export async function verifyApproval({ page, panel, open, admission, canvas, requests, readCanvasChat, decision, url, canvasChatApi }) {
  const accepted = await admission
  assert.equal(accepted.status(), 202)
  const { turn_id: id } = (await accepted.json()).data
  const inspect = async () => (await readCanvasChat(canvas.id)).turns.find(item => item.request_id === id)
  await decision.getByText('第 1 / 3 张').waitFor()
  const turn = await inspect()
  assert.equal(requests.length, 3)
  const preview = JSON.parse(requests[2].findLast(item => item.role === 'tool').content)
  assert.deepEqual(preview.proposal, turn.proposal)
  const groups = turn.proposal.groups
  assert.deepEqual(groups.map(group => [group.title, group.state, group.edits.length]),
    [['推近速度', 'pending', 1], ['节奏备注', 'pending', 1], ['镜头连线', 'pending', 3]])
  if (process.env.CANVAS_ASSISTANT_REJECT_REVISE) {
    const reader = await page.context().browser().newContext()
    try {
      const query = canvas.project_id ? '?project_id=' + canvas.project_id : ''
      const endpoint = canvasChatApi + '/' + canvas.id + '/proposals/' + id + query
      const post = data => reader.request.post(endpoint, { data })
      const body = { action: 'reject', group_ids: [groups[0].id], decision_id: 'decline',
        expected_revision: accepted.request().postDataJSON().context.revision }
      const refusal = await post(body)
      assert.equal(refusal.status(), 200, await refusal.text())
      assert.deepEqual(await (await post(body)).json(), await refusal.json())
      const source = await inspect()
      assert.deepEqual(source.proposal.groups.map(item => item.state), ['rejected', 'pending', 'pending'])
      assert.equal(requests.length, 3)
      const revise = request_id => reader.request.post(accepted.url(), { data: {
        ...accepted.request().postDataJSON(), request_id, revises: id,
        revises_group_id: groups[0].id, revises_card_id: 'target', text: '改成极慢推近',
      } })
      const replacement = await revise('revision')
      assert.equal(replacement.status(), 202, await replacement.text())
      const snapshot = async () => (await (await reader.request.get(canvasChatApi + '/' + canvas.id + '/snapshot')).json()).data.history.turns
      let updated
      for (let n = 0; n < 40 && !updated; n++) {
        updated = (await snapshot()).find(item => item.request_id === 'revision')
        if (!updated) await new Promise(resolve => setTimeout(resolve, 250))
      }
      assert.equal(updated?.proposal?.state, 'pending', JSON.stringify(updated))
      assert.equal((await revise('second-revision')).status(), 409)
      assert.equal(updated.revises, id)
      assert.equal(updated.revises_group_id, groups[0].id)
      assert.equal(requests.length, 6)
      assert.equal((await post({ ...body, action: 'approve', decision_id: 'late' })).status(), 409)
      const independent = { ...body, action: 'approve', group_ids: [groups[1].id], decision_id: 'independent' }
      const written = await post(independent)
      assert.equal(written.status(), 200, await written.text())
      assert.ok((await written.json()).data.receipt)
      assert.deepEqual(await (await post(independent)).json(), await written.json())
      const original = (await snapshot()).find(item => item.request_id === id)
      assert.deepEqual(original.proposal.groups.map(item => item.state), ['rejected', 'applied', 'pending'])
      assert.deepEqual(original.approval_audit[0], source.approval_audit[0])
      const document = (await (await reader.request.get(url)).json()).data.document
      assert.equal(document.cards.find(card => card.id === 'target').prompt.segments[0].text, '快速推近')
      assert.equal(document.cards.filter(card => card.text === '先停顿').length, 1)
      assert.equal(requests.length, 6)
      const closed = await post({ ...body, group_ids: [groups[2].id], decision_id: 'decline-last' })
      assert.equal(closed.status(), 200, await closed.text())
      const restarted = await chromium.launch({ headless: true, channel: process.env.PLAYWRIGHT_CHANNEL })
      try {
        const fresh = await restarted.newPage({ viewport: { width: 1440, height: 960 } })
        fresh.setDefaultTimeout(8000)
        await fresh.addInitScript(() => { window.__ENV = { BACKEND_URL: window.location.origin } })
        await fresh.goto(page.url())
        await fresh.getByRole('button', { name: '打开画布助手', exact: true }).click()
        await fresh.locator('summary[title="revision"]').click()
        await fresh.getByText('极慢推近', { exact: true }).first().waitFor()
        const late = await fresh.request.post(endpoint, { data: { ...body, action: 'approve', decision_id: 'after-restart' } })
        assert.equal(late.status(), 409)
        const replay = (await (await fresh.request.post(endpoint, { data: independent })).json()).data
        assert.deepEqual(replay.receipt, (await written.json()).data.receipt)
        assert.equal(replay.graph_resumed, false)
        assert.deepEqual(replay.proposal.groups.map(item => item.state), ['rejected', 'applied', 'rejected'])
      } finally {
        await restarted.close()
      }
      assert.equal(requests.length, 6)
      console.log(canvas.id, id, original.approval_audit.map(entry => entry.outcome))
    } finally {
      await reader.close()
    }
    return
  }
  const language = process.env.CANVAS_ASSISTANT_LANGUAGE
  const composer = panel.getByRole('textbox', { name: '给画布助手发消息' })
  const agree = async () => {
    await composer.fill('')
    await composer.fill('全部同意')
    await composer.press('Enter')
  }
  if (language) {
    await agree()
    await panel.getByText('请在当前确认卡中选择，完成核对后统一提交。', { exact: true }).waitFor()
    assert.deepEqual((await inspect()).proposal, turn.proposal)
    assert.equal(requests.length, 3)
  }
  let submitted
  const actions = ['同意', '拒绝', '同意']
  for (const [index, group] of groups.entries()) {
    await decision.getByText(`第 ${index + 1} / 3 张`).waitFor()
    const summary = decision.locator('summary').filter({ hasText: '查看差异' })
    assert.equal(await summary.count(), 1, await decision.innerText())
    assert.ok((await summary.innerText()).includes(id.slice(0, 8)))
    assert.ok((await summary.innerText()).includes(group.edits.length + ' 项'))
    if (index === 2) {
      await page.setViewportSize({ width: 390, height: 844 })
      await page.getByRole('dialog', { name: '视频生成卡' }).getByRole('button', { name: '关闭详情' }).click()
    }
    if (index === 0) await summary.press('Enter')
    else await summary.click()
    const visible = await decision.innerText()
    for (const text of [['快速推近', '缓慢推近'], ['先停顿'], ['窗前', '近景', '建立候选连线']][index]) {
      assert.ok(visible.includes(text), visible)
    }
    assert.deepEqual((await inspect()).proposal, turn.proposal)
    if (language && index === 1) await composer.fill('全部同意')
    if (language && index === 2) {
      // The text still refers to the card just rejected, even with this card fully expanded.
      await composer.press('Enter')
      await panel.getByText('请在当前确认卡中选择，完成核对后统一提交。', { exact: true }).waitFor()
      assert.deepEqual((await inspect()).proposal, turn.proposal)
    }
    const button = decision.getByRole('button', { name: actions[index], exact: true })
    if (index === 2) {
      [submitted] = await Promise.all([
        page.waitForResponse(response => response.url().includes('/proposals/' + id) && response.request().method() === 'POST'),
        language ? agree() : button.click(),
      ])
    } else if (language && index === 0) {
      // 「确认」记录逐卡选择，「全部同意」会独立提交已经展开的首卡。
      await composer.fill('确认')
      await composer.press('Enter')
    } else await button.click()
  }
  assert.equal(submitted.status(), 200)
  assert.deepEqual(submitted.request().postDataJSON().confirmation_choices.map(choice => [choice.group_id, choice.action]),
    [[groups[0].id, 'approve'], [groups[1].id, 'reject'], [groups[2].id, 'approve']])
  await page.setViewportSize({ width: 1440, height: 960 })
  const result = panel.getByRole('status', { name: '画布执行结果' }).last().locator(':scope > p')
  await result.filter({ hasText: /已写入 3 张/ }).waitFor()
  await page.reload()
  await open()
  await result.filter({ hasText: /已拒绝 1 张/ }).waitFor()
  const reader = await page.context().browser().newContext()
  try {
    const history = (await (await reader.request.get(canvasChatApi + '/' + canvas.id + '/snapshot')).json()).data.history
    const saved = history.turns.find(item => item.request_id === id)
    assert.deepEqual(saved.proposal.groups.map(group => group.state), ['applied', 'rejected', 'applied'])
    const document = (await (await reader.request.get(url)).json()).data.document
    assert.equal(document.cards.find(card => card.id === 'target').prompt.segments[0].text, '缓慢推近')
    assert.ok(!document.cards.some(card => card.text === '先停顿'))
    const source = document.cards.find(card => card.text === '窗前')
    const target = document.cards.find(card => card.prompt?.segments[0]?.text === '近景')
    assert.ok(document.edges.some(edge => edge.source_card === source.id && edge.target_card === target.id))
    assert.equal(requests.length, 3)
    console.log(canvas.id, id, saved.approval_audit.map(entry => entry.outcome))
  } finally {
    await reader.close()
  }
}
