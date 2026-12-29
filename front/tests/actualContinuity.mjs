import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'

const suggestion = '首帧红色，衣着与姿态未知'
export async function fixture() {
  const calls = []
  const provider = createServer(async (request, response) => {
    const chunks = []
    for await (const chunk of request) chunks.push(chunk)
    const body = JSON.parse(Buffer.concat(chunks))
    calls.push(body)
    const payload = JSON.stringify({ id: 'observe', model: body.model, object: 'chat.completion', created: 1,
      choices: [{ index: 0, [body.stream ? 'delta' : 'message']: { role: 'assistant', content: suggestion }, finish_reason: 'stop' }] })
    response.writeHead(200, { 'Content-Type': body.stream ? 'text/event-stream' : 'application/json' })
    response.end(body.stream ? 'data: ' + payload + '\n\ndata: [DONE]\n\n' : payload)
  })
  provider.listen(23804, '127.0.0.1')
  await once(provider, 'listening')
  provider.unref()
  return { url: 'http://127.0.0.1:23804/v1', close: () => provider.close(), verify: args => verify(args, calls) }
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
  const observation = results.getByLabel('实际观察' + suffix)
  await observation.fill(manual)
  assert.equal(calls.length, 0)
  await button('请求连续性建议').click({ timeout: 4000 })
  await results.getByText(suggestion, { exact: true }).waitFor()
  assert.equal(calls.length, 1)
  assert.equal(await observation.inputValue(), manual)
  assert.deepEqual((await read(b())).document, original.document)
  const user = calls[0].messages.filter(m => m.role === 'user').at(-1)
  assert.equal(user.content.filter(c => c.type === 'image_url').length, 1)
  assert.ok(JSON.stringify(user.content).includes(file))
  assert.ok(!JSON.stringify(user.content).includes(manual))
  await button('加入手记草稿').click()
  const expected = manual + '\n助手建议 · ' + suggestion
  assert.equal(await observation.inputValue(), expected)
  assert.deepEqual((await read(b())).document, original.document)
  await results.getByLabel('后续决定').click()
  await page.locator('.ant-select-dropdown:visible').getByText('接受差异', { exact: true }).click()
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
  draft.document.design_requirements = { continuity: '共同要求蓝衣' }
  await save(b, draft)
  await page.reload()
  const control = page.getByRole('complementary', { name: '生成控制' })
  await button('生成控制').click()
  const expand = control.getByRole('button', { name: draft.document.display_titles['card:' + shot.id] || shot.name, exact: true })
  if (await expand.getAttribute('aria-expanded') !== 'true') await expand.click()
  await button('从前段成果选帧').click()
  await control.getByText(/已确认.*走廊穿灰衣.*助手建议.*接受差异/s).waitFor()
  assert.equal(await control.getByLabel('前段视频').inputValue(), file)
  assert.deepEqual((await read(b())).document, draft.document)
  const check = await read(b('/precheck'), { card_id: made.card_id })
  assert.ok(check.preview_token)
  const receipt = await read(b('/runs'), { request_id: crypto.randomUUID(), preview_token: check.preview_token })
  const run = await wait(async () => (await read(b('/runtime'))).runs.find(r => r.id === receipt.run_id && r.lifecycle === 'finished'))
  assert.deepEqual(receipt.task_ids, [run.nodes[0].task_id])
  assert.equal(run.nodes[0].status, 'succeeded')
  console.log('主动重做', run.id, receipt.task_ids, run.nodes[0].outputs[0].file_id)
  assert.notEqual(run.nodes[0].outputs[0].file_id, file)
  const now = await read(controls)
  assert.deepEqual(now.media_calls, [...after.media_calls, after.media_calls.at(-1)])
  for (const key of ['video_posts', 'video_queries', 'video_downloads']) assert.equal(now[key].length, after[key].length + 1)
  assert.equal(calls.length, 1)
  assert.equal((await read(b('/runtime'))).runs.length, 2)
  assert.equal((await read(b('/precheck'), { card_id: rear })).can_run, false)
  assert.deepEqual((await read(b())).document, draft.document)
  assert.deepEqual(await read(detail), basis)
}
