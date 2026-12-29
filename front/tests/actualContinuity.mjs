import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'

const suggestion = '首帧红色，衣着与姿态未知'
export async function fixture() {
  const calls = []
  let target
  const provider = createServer(async (request, response) => {
    const chunks = []
    for await (const chunk of request) chunks.push(chunk)
    const body = JSON.parse(Buffer.concat(chunks))
    calls.push(body)
    console.log('助手实收', calls.length, body.model, body.messages.map(m => m.role))
    const reading = body.messages.at(-1).role !== 'tool'
    const message = reading ? { role: 'assistant', tool_calls: [{ index: 0, id: 'continuity-read', type: 'function',
      function: { name: 'read_canvas', arguments: JSON.stringify({ view: 'detail', card_ids: [target] }) } }] }
      : { role: 'assistant', content: suggestion }
    const payload = JSON.stringify({ id: 'observe', model: body.model, object: 'chat.completion', created: 1,
      choices: [{ index: 0, [body.stream ? 'delta' : 'message']: message, finish_reason: reading ? 'tool_calls' : 'stop' }] })
    response.writeHead(200, { 'Content-Type': body.stream ? 'text/event-stream' : 'application/json' })
    response.end(body.stream ? 'data: ' + payload + '\n\ndata: [DONE]\n\n' : payload)
  })
  provider.listen(23804, '127.0.0.1')
  await once(provider, 'listening')
  provider.unref()
  return { url: 'http://127.0.0.1:23804/v1', close: () => provider.close(), verify: args => { target = args.shot.id; return verify(args, calls) } }
}

async function verify({ page, made, shot, b, read, save, controls, after, rear, detail }, calls) {
  const button = name => page.getByRole('button', { name, exact: true })
  const file = made.file_id
  const suffix = ' · ' + file.slice(0, 8)
  const manual = '走廊穿灰衣，右手持表，第三声后仍面向门'
  const remark = '保留第三声，后期调色'
  const basis = await read(detail)
  const original = await read(b())
  const results = page.getByRole('complementary', { name: '画布成果' })
  await button('画布成果').click()
  await button('按分镜').click()
  await button('镜头选片').click()
  await button('试看' + suffix).click()
  await results.getByText('实际连续性', { exact: true }).click()
  await results.getByText('连续性 · 画布共同要求 · 共同要求蓝衣', { exact: true }).waitFor()
  const observation = results.getByLabel('实际观察' + suffix)
  await observation.fill(manual)
  assert.equal(calls.length, 0)
  await button('请求连续性建议').click({ timeout: 4000 })
  const snapshot = b().split('/generation-canvases/')[0] + '/chat/sessions/canvas/' + original.document.id + '/snapshot'
  await results.getByText(suggestion, { exact: true }).or(results.getByRole('alert')).first().waitFor()
  const { history } = await read(snapshot)
  const [turn] = history.turns
  console.log('助手回执', turn?.request_id, turn?.error_code, turn?.attachments, history.pending_progress?.error_code)
  assert.equal(turn?.reply, suggestion)
  assert.deepEqual(turn.read_cards.map(card => card.card_id), [shot.id])
  assert.ok(turn.skills.some(s => s.id === 'footage-review'))
  assert.ok(!turn.proposal && !turn.generation && !turn.error_code)
  assert.equal(turn.attachments[0].observation, 'video_frame')
  await results.getByText(suggestion, { exact: true }).waitFor()
  assert.equal(calls.length, 2)
  assert.equal(await observation.inputValue(), manual)
  assert.deepEqual((await read(b())).document, original.document)
  const user = calls[0].messages.filter(m => m.role === 'user').at(-1)
  const images = user.content.filter(c => c.type === 'image_url')
  assert.equal(images.length, 1)
  assert.equal(turn.attachments[0].at_ms, 0)
  assert.equal(turn.attachments[0].file_id, file)
  const pixel = execFileSync('ffmpeg', ['-v', 'error', '-i', 'pipe:0', '-vf', 'scale=1:1', '-pix_fmt', 'rgb24',
    '-f', 'rawvideo', 'pipe:1'], { input: Buffer.from(images[0].image_url.url.split(',')[1], 'base64') })
  assert.ok(pixel[0] > 230 && pixel[1] < 20 && pixel[2] < 20)
  await results.getByText('直接使用卡片 · 未发现', { exact: true }).waitFor()
  assert.ok(JSON.stringify(user.content).includes(file))
  for (const body of calls) {
    assert.ok(!JSON.stringify(body.messages).includes(manual))
    assert.ok(!JSON.stringify(body.messages).includes('补镜独立备注'))
  }
  await button('加入手记草稿').click()
  const expected = manual + '\n助手建议 · ' + suggestion
  assert.equal(await observation.inputValue(), expected)
  assert.deepEqual((await read(b())).document, original.document)
  await results.getByLabel('后续决定').click()
  await page.locator('.ant-select-dropdown:visible .ant-select-item-option-content').filter({ hasText: /^接受差异$/ }).click()
  await button('确认手记').click()
  await results.getByLabel('素材备注' + suffix).fill(remark)
  const wait = async get => {
    for (let i = 0; i < 100; i++) {
      const result = await get()
      if (result) return result
      await page.waitForTimeout(200)
    }
    assert.fail('未收到画布保存或制作结果')
  }
  await wait(async () => (await read(b())).document.material_notes?.[file] === remark)
  const draft = await read(b())
  assert.deepEqual(draft.document, { ...original.document, material_notes: { [file]: remark },
    continuity_notes: { [shot.id]: { [file]: { observation: expected, decision: '接受差异' } } } })
  const target = draft.document.cards.find(c => c.id === shot.id)
  target.design_exceptions = { continuity: '本镜保留灰衣' }
  await save(b, draft)
  const local = await read(b())
  assert.deepEqual(local.document, draft.document)
  draft.revision = local.revision
  draft.document.design_requirements = { ...draft.document.design_requirements, continuity: '共同要求黑衣' }
  await save(b, draft)
  const changed = await read(b())
  assert.deepEqual(changed.document, draft.document)
  await page.reload()
  await button('画布成果').click()
  if (await results.getByRole('button', { name: '按分镜' }).count()) await button('按分镜').click()
  await results.getByRole('button', { name: '镜头选片' }).click()
  await button('试看' + suffix).click()
  await results.getByText('实际连续性', { exact: true }).click()
  await results.getByText('连续性 · 局部例外 · 本镜保留灰衣', { exact: true }).waitFor()
  assert.equal(await results.getByText(/共同要求黑衣/).count(), 0)
  assert.equal(await results.getByLabel('素材备注' + suffix).inputValue(), remark)
  await button('画布成果').click()
  const control = page.getByRole('complementary', { name: '生成控制' })
  await button('生成控制').click()
  const expand = control.getByRole('button', { name: draft.document.display_titles['card:' + shot.id] || shot.name, exact: true })
  if (await expand.getAttribute('aria-expanded') !== 'true') await expand.click()
  await button('从前段成果选帧').click()
  await results.getByText(/已确认.*走廊穿灰衣.*助手建议.*接受差异/s).waitFor()
  assert.equal(await page.getByLabel('前段视频').inputValue(), file)
  assert.deepEqual((await read(b())).document, draft.document)
  const check = await read(b('/precheck'), { card_id: made.card_id })
  assert.ok(check.preview_token)
  const receipt = await read(b('/runs'), { request_id: crypto.randomUUID(), preview_token: check.preview_token })
  console.log('重做回执', receipt.request_id, receipt.run_id)
  const run = await wait(async () => (await read(b('/runtime'))).runs.find(r => r.id === receipt.run_id && r.lifecycle === 'finished'))
  assert.deepEqual(receipt.task_ids, [run.nodes[0].task_id])
  assert.equal(run.nodes[0].status, 'succeeded')
  console.log('主动重做', run.id, receipt.task_ids, run.nodes[0].outputs[0].file_id)
  assert.notEqual(run.nodes[0].outputs[0].file_id, file)
  const now = await read(controls)
  assert.deepEqual(now.media_calls, [...after.media_calls, after.media_calls.at(-1)])
  for (const key of ['video_posts', 'video_queries', 'video_downloads']) assert.equal(now[key].length, after[key].length + 1)
  assert.equal(calls.length, 2)
  assert.equal((await read(b('/runtime'))).runs.length, 2)
  assert.equal((await read(b('/precheck'), { card_id: rear })).can_run, false)
  assert.deepEqual((await read(b())).document, draft.document)
  assert.deepEqual(await read(detail), basis)
  await page.reload()
  await button('生成控制').click()
  if (await expand.getAttribute('aria-expanded') !== 'true') await expand.click()
  await button('从前段成果选帧').click()
  const versions = results.getByLabel('前段视频')
  await versions.selectOption(run.nodes[0].outputs[0].file_id)
  assert.equal(await results.getByText(/走廊穿灰衣/).count(), 0)
  await versions.selectOption(file)
  await results.getByText(/已确认.*走廊穿灰衣.*助手建议.*接受差异/s).waitFor()
  assert.equal(calls.length, 2)
}
