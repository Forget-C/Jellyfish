import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { openCanvasCard } from './generationCanvasWorkbench.browser-helpers.mjs'

const calls = []
const discussionCalls = []

export function verifyDiscussion() {
  assert.equal(discussionCalls.length, 2)
  assert.match(JSON.stringify(discussionCalls[0]), /摄影机全程跟拍/)
  assert.equal(discussionCalls[1].at(-1).tool_call_id, 'skill')
}
const manual = '手改保留雨夜和门框'
const revised = manual + '，第三次落手后再转身'
let targetId, segmentId

export async function fixture(port = 25904, planReply) {
  const server = createServer(async (request, response) => {
    const chunks = []
    for await (const chunk of request) chunks.push(chunk)
    const { messages, stream, model } = JSON.parse(Buffer.concat(chunks))
    const planning = planReply || process.argv.includes('--assistant-corridor') && !targetId
    const received = planning ? discussionCalls : calls
    received.push(messages)
    console.log(planning ? '方案讨论实收' : '助手实收', received.length, messages.at(-1).role, messages.at(-1).role === 'tool' ? messages.at(-1).tool_call_id : model)
    const stage = calls.length
    const change = { card_id: targetId, target: { kind: 'model_prompt_segment', segment_id: segmentId, basis_ids: [] }, text: revised }
    const args = stage === 1 ? { view: 'detail', card_ids: [targetId] }
      : { groups: [{ title: '调整转身时机', changes: [{ kind: 'edit_field', change }] }] }
    const message = planning
      ? messages.some(m => m.tool_call_id === 'skill')
        ? { role: 'assistant', content: planReply || '保留全程跟拍，走廊第三声后再转身。' }
        : { role: 'assistant', tool_calls: [{ index: 0, id: 'skill', type: 'function',
            function: { name: 'load_canvas_skill', arguments: JSON.stringify({ skill_id: 'shot-staging' }) } }] }
      : stage < 3 ? { role: 'assistant', tool_calls: [{ index: 0, id: stage === 1 ? 'context' : 'proposal', type: 'function',
      function: { name: stage === 1 ? 'read_canvas' : 'preview_canvas_changes', arguments: JSON.stringify(args) } }] }
      : { role: 'assistant', content: '请核对转身时机' }
    const payload = JSON.stringify({ id: 'optimize', model, object: 'chat.completion', created: 1,
      choices: [{ index: 0, [stream ? 'delta' : 'message']: message, finish_reason: message.tool_calls ? 'tool_calls' : 'stop' }] })
    response.writeHead(200, { 'Content-Type': stream ? 'text/event-stream' : 'application/json' })
    response.end(stream ? 'data: ' + payload + '\n\ndata: [DONE]\n\n' : payload)
  })
  server.listen(port, '127.0.0.1')
  await once(server, 'listening')
  server.unref()
  return { discussionCalls, url: `http://127.0.0.1:${port}/v1`, close: () => server.close() }
}

export async function verifyOptimization({ page, b, read, reports, report, target, checkId = 'check' }) {
  targetId = target
  const segment = cards => cards.find(c => c.id === target).prompt.segments[0]
  const draft = await read(b())
  const openReport = async () => {
    await page.reload()
    await openCanvasCard(page, checkId)
    await page.getByRole('tab', { name: '检查记录' }).click()
  }
  await openReport()
  await page.getByRole('region', { name: '检查报告' }).getByRole('button', { name: /^定位当前卡片/ }).first().click()
  const editor = page.getByRole('textbox', { name: '模型正文', exact: true })
  assert.equal(await editor.textContent(), segment(draft.document.cards).text)
  await page.getByRole('button', { name: '提示词操作', exact: true }).click()
  await page.getByRole('menuitem', { name: '编辑提示词' }).click()
  await page.getByRole('button', { name: '继续编辑' }).click()
  await page.getByRole('dialog', { name: '编辑提示词' }).waitFor({ state: 'hidden' })
  await editor.selectText()
  await page.keyboard.insertText(manual)
  await page.getByRole('button', { name: '保存修改', exact: true }).click()
  for (let i = 0; i < 50 && segment((await read(b())).document.cards).text !== manual; i++) await page.waitForTimeout(100)
  const saved = await read(b())
  const before = saved.document.cards
  assert.equal(segment(before).text, manual)
  segmentId = segment(before).id
  await openReport()
  const issue = page.getByRole('article').filter({ hasText: report.results[0].message })
  const button = name => page.getByRole('button', { name, exact: true })
  assert.equal(calls.length, 0)
  await issue.getByRole('button', { name: '请助手修改 · ' + target }).click({ timeout: 5000 })
  await button('同意').waitFor({ timeout: 12000 })
  const comparison = page.getByRole('region', { name: '正文差异' })
  assert.equal(await comparison.getByRole('textbox', { name: '当前正文' }).textContent({ timeout: 5000 }), manual)
  assert.equal(await comparison.getByRole('textbox', { name: '候选正文' }).textContent(), revised)
  const context = JSON.parse(calls[1].at(-1).content)
  assert.equal(context.revision, saved.revision)
  assert.deepEqual(context.target_card_ids, [target])
  assert.deepEqual(context.cards.map(card => card.id), [target])
  const finding = context.cards[0].check_issue
  assert.equal(finding.report_id, report.id)
  assert.equal(finding.item_id, report.results[0].item_id)
  assert.deepEqual(finding.finding.observed_media, report.results[0].observed_media)
  const received = JSON.stringify(calls)
  for (const text of [manual, report.results[0].message, report.results[0].suggestion]) assert.ok(received.includes(text), text)
  for (const result of report.results.slice(1)) assert.ok(!received.includes(result.message))
  assert.deepEqual((await read(b())).document.cards, before)
  await button('同意').click()
  await page.getByRole('status', { name: '画布执行结果' }).last().waitFor()
  await button('关闭画布助手').click()
  const expected = structuredClone(before)
  segment(expected).text = revised
  const check = async cards => {
    for (let i = 0; i < 50 && segment((await read(b())).document.cards).text !== segment(cards).text; i++) await page.waitForTimeout(100)
    assert.deepEqual((await read(b())).document.cards, cards)
  }
  await check(expected)
  await button('撤销操作').click()
  await check(before)
  await button('重做操作').click()
  await check(expected)
  await page.reload()
  await check(expected)
  assert.deepEqual(await reports(), [report])
  assert.equal(calls.length, 3)
  if (process.argv.includes('--assistant-corridor')) verifyDiscussion()
}
