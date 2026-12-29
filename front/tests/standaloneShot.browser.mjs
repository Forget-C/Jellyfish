import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
import { renameFreeCanvas } from './generationCanvasWorkbench.browser-helpers.mjs'

assert.match(process.env.CANVAS_BROWSER_DATABASE_URL ?? '', /^mysql\+aiomysql:\/\/[^/]+@127\.0\.0\.1:\d+\/jellyfish_check_\w+$/)
const received = []
let description
const provider = createServer(async (req, res) => {
  const chunks = []
  for await (const chunk of req) chunks.push(chunk)
  const { messages, model, stream } = JSON.parse(Buffer.concat(chunks))
  received.push({ model, messages })
  const calls = [
    ['read_canvas', {}],
    ['load_canvas_skill', { skill_id: 'shot-staging' }],
    ['preview_canvas_changes', { groups: [{ title: description, changes: [
      { kind: 'add_card', reference: 'new-shot', display_title: description,
        card: { kind: 'add_catalog_card', card_type: 'direction.shot' } },
      { kind: 'edit_field', change: { card_id: 'new-shot',
        target: { kind: 'design_text_field', field_name: 'visible_result' }, text: description } },
    ] }] }],
  ]
  const next = calls.find(([name]) => !messages.some(m => m.tool_call_id === name))
  const answer = next ? { role: 'assistant', tool_calls: [{ id: next[0], index: 0, type: 'function',
    function: { name: next[0], arguments: JSON.stringify(next[1]) } }] } : { role: 'assistant', content: '请核对补镜' }
  const payload = JSON.stringify({ id: 'standalone-shot', model, object: 'chat.completion', created: 1, choices: [{
    index: 0, [stream ? 'delta' : 'message']: answer, finish_reason: next ? 'tool_calls' : 'stop',
  }] })
  res.writeHead(200, { 'Content-Type': stream ? 'text/event-stream' : 'application/json' })
  res.end(stream ? 'data: ' + payload + '\n\ndata: [DONE]\n\n' : payload)
})
provider.listen(0, '127.0.0.1')
await once(provider, 'listening')
const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'standalone-shot-', port: 19402, apiPort: 18402, env: {
    CANVAS_BROWSER_ASSISTANT_PROVIDER: 'http://127.0.0.1:' + provider.address().port + '/v1',
    CANVAS_BROWSER_STORYBOARD_VIDEO_FIXTURE: 'unused.mp4',
  },
}).catch(error => { provider.close(); throw error })
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  page.on('pageerror', console.error)
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const button = name => page.getByRole('button', { name, exact: true })
  const canvas = query => {
    const url = page.url()
    const id = url.split('/').at(-1)
    const path = studio + '/generation-canvases/' + id
    const history = async () => (await send(studio + '/chat/sessions/canvas/' + id + '/snapshot' + query)).history
    return { id, url, history, read: () => send(path + query),
      setting: (name, data) => send(path + '/assistant/' + name + query, data, 'PATCH') }
  }
  const model = 'canvas-project-text'
  await send(studio + '/projects', { id: 'twin-project', name: '文本流画布项目', style: '真人都市' })
  await send(studio + '/chapters', { id: 'twin', project_id: 'twin-project', title: '试拍', index: 1, raw_text: '紫色雨伞暗号' })
  await send(studio + '/chapters', { id: 'trial', project_id: 'canvas-project', title: '试拍', index: 1, raw_text: '' })
  await page.goto(origin + '/projects/twin-project?tab=chapters')
  await button('1. 试拍 · 编辑章节').click()
  await page.getByText(/紫色雨伞暗号/).first().waitFor()
  await page.goto(origin + '/projects/canvas-project?tab=chapters')
  await page.getByRole('row').filter({ hasText: '试拍' }).getByRole('button', { name: '画布', exact: true }).click()
  await button('新建画布').click()
  await page.getByRole('menuitem', { name: '直接创建' }).click()
  await page.waitForURL(/chapters\/trial\/canvases\/[^/]+$/)
  const trial = canvas('?project_id=canvas-project')
  await page.getByLabel('画布保存状态').filter({ hasText: '已保存' }).waitFor()
  await trial.setting('model', { model_id: model })
  await trial.setting('approval', { approval_mode: 'automatic' })
  await page.goto(origin + '/')
  await page.getByRole('link', { name: '画布', exact: true }).click()
  await page.waitForURL(/\/canvases$/)
  await page.getByRole('button', { name: /新建画布/ }).click()
  await page.waitForURL(/\/canvases\/[^/]+$/)
  await renameFreeCanvas(page, '自由试拍')
  await page.getByLabel('画布保存状态').filter({ hasText: '已保存' }).waitFor()
  const free = canvas('')
  assert.equal((await free.history()).model_id, null)
  assert.equal((await free.history()).approval_mode, 'manual')
  assert.equal((await trial.history()).approval_mode, 'automatic')
  await trial.setting('approval', { approval_mode: 'manual' })
  await free.setting('model', { model_id: model })
  const decision = page.getByRole('region', { name: '修改建议', exact: true })
  for (const [target, other, title, forbidden] of [
    [trial, free, '风筝掠过塔顶', /自由试拍|蓝鲸潜入深海/],
    [free, trial, '蓝鲸潜入深海', /风筝掠过塔顶|canvas-project(?!-text)/],
  ]) {
    const proposals = []
    const before = await target.read()
    const untouched = await other.read()
    await page.goto(target.url)
    await button('打开画布助手').click()
    for (const approve of [false, true]) {
      description = title + (approve ? '远景' : '近景')
      const text = '只在当前画布补镜，新增一张镜头卡，可见结果为' + description
      const start = received.length
      await page.getByRole('textbox', { name: '给画布助手发消息' }).fill(text)
      await button('发送消息').click()
      await decision.getByText('模型建议', { exact: true }).waitFor()
      const calls = received.slice(start)
      assert.equal(calls.length, 4)
      assert.ok(calls.every(call => call.model === model))
      assert.ok(!/紫色雨伞暗号|twin-project/.test(JSON.stringify(calls)))
      assert.ok(!forbidden.test(JSON.stringify(calls)), 'Received data outside the canvas')
      assert.ok(!JSON.stringify(calls).includes(other.id))
      const tools = calls.at(-1).messages.filter(message => message.role === 'tool')
      assert.deepEqual(tools.map(tool => tool.name), ['read_canvas', 'load_canvas_skill', 'preview_canvas_changes'])
      assert.doesNotMatch(tools[1].content, /\"error\":/)
      assert.deepEqual(JSON.parse(tools.at(-1).content).issues, [])
      assert.deepEqual((await target.read()).document, before.document)
      const pending = (await target.history()).turns.at(-1)
      proposals.push(pending.request_id)
      assert.equal(pending.text, text)
      assert.equal(pending.proposal.groups[0].state, 'pending')
      await decision.getByRole('button', { name: approve ? '同意' : '拒绝', exact: true }).click()
      await page.getByRole('status', { name: '画布执行结果' }).last().filter({
        hasText: approve ? /已写入 1 张/ : /已拒绝 1 张/,
      }).waitFor()
      if (!approve) assert.deepEqual((await target.read()).document, before.document)
      assert.deepEqual((await other.read()).document, untouched.document)
    }
    await page.reload()
    await page.locator('article[data-card-id]').getByText(description, { exact: true }).first().waitFor()
    const saved = await target.read()
    assert.deepEqual(saved.document.cards.filter(card => card.type === 'direction.shot').map(card => card.visible_result.text), [description])
    const history = await target.history()
    assert.equal(history.model_id, model)
    assert.equal(history.approval_mode, 'manual')
    const decisions = history.turns.filter(turn => turn.proposal)
    assert.deepEqual(decisions.map(turn => turn.proposal.groups[0].state), ['rejected', 'applied'])
    assert.deepEqual(decisions.map(turn => turn.request_id), proposals)
    console.log(target.id, proposals, saved.revision)
  }
  const receipts = await send(controls)
  assert.deepEqual(receipts.media_calls, [])
  assert.deepEqual(receipts.check_calls, [])
} finally { await cleanup().finally(() => provider.close()) }
