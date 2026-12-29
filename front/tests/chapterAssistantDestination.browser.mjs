import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const received = []
const provider = createServer(async (req, res) => {
  const chunks = []
  for await (const chunk of req) chunks.push(chunk)
  const { messages, model, stream } = JSON.parse(Buffer.concat(chunks))
  received.push(messages)
  const calls = [
    ['read_canvas', {}],
    ['load_canvas_skill', { skill_id: 'shot-staging' }],
    ['preview_canvas_structure', { change: { kind: 'chapter_scene', title: '晨光', excerpt: '天亮了。',
      shots: [{ description: '远景看天边微光' }] } }],
  ]
  const next = calls.find(([name]) => !messages.some(m => m.tool_call_id === name))
  const answer = next ? { role: 'assistant', tool_calls: [{ id: next[0], index: 0, type: 'function',
    function: { name: next[0], arguments: JSON.stringify(next[1]) } }] } : { role: 'assistant', content: '请核对晨光空镜' }
  const payload = JSON.stringify({ id: 'morning', model, object: 'chat.completion', created: 1, choices: [{
    index: 0, [stream ? 'delta' : 'message']: answer, finish_reason: next ? 'tool_calls' : 'stop',
  }] })
  res.writeHead(200, { 'Content-Type': stream ? 'text/event-stream' : 'application/json' })
  res.end(stream ? 'data: ' + payload + '\n\ndata: [DONE]\n\n' : payload)
})
provider.listen(0, '127.0.0.1')
await once(provider, 'listening')
const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'chapter-assistant-', port: 19305, apiPort: 18305, env: {
    CANVAS_BROWSER_ASSISTANT_PROVIDER: 'http://127.0.0.1:' + provider.address().port + '/v1',
    CANVAS_BROWSER_STORYBOARD_VIDEO_FIXTURE: 'unused.mp4',
  },
}).catch(error => { provider.close(); throw error })
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  page.on('pageerror', console.error)
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const chapter = studio + '/chapters/morning'
  await send(studio + '/chapters', { id: 'morning', project_id: 'canvas-project', index: 1, title: '晨光', raw_text: '天亮了。' })
  const query = '?project_id=canvas-project'
  const create = () => send(chapter + '/canvases' + query + '&request_id=' + crypto.randomUUID(), undefined, 'POST')
  const a = await create()
  const b = await create()
  const url = studio + '/generation-canvases/' + a.id
  const read = () => send(url + query)
  const other = () => send(studio + '/generation-canvases/' + b.id + query)
  const before = await other()
  await send(url + '/assistant/model' + query, { model_id: process.env.CANVAS_BROWSER_DATABASE_URL ? 'canvas-project-text' : 'canvas-runtime-text' }, 'PATCH')
  await page.goto(origin + '/projects/canvas-project/chapters/morning/canvases/' + a.id)
  await page.getByLabel('画布保存状态').filter({ hasText: '已保存' }).waitFor()
  const button = name => page.getByRole('button', { name, exact: true })
  await button('打开画布助手').click()
  const input = page.getByRole('textbox', { name: '给画布助手发消息' })
  const ask = async text => {
    await input.fill(text)
    await button('发送消息').click()
  }
  let submitted = 0
  page.on('request', request => {
    if (request.method() === 'POST' && request.url().endsWith('/turns')) submitted++
  })
  const ambiguous = '给这章补个镜头'
  await ask(ambiguous)
  await button('在当前画布补充').waitFor()
  const plan = page.getByRole('link', { name: '另建正式拍摄方案' })
  await plan.waitFor()
  await page.keyboard.press('Escape')
  await plan.waitFor({ state: 'hidden' })
  assert.equal(await input.inputValue(), ambiguous)
  assert.equal(submitted, 0)
  assert.equal(received.length, 0)
  assert.deepEqual((await read()).document, a.document)
  await ask('给本章加一个空镜，远景看天边微光')
  await button('在当前画布补充').click()
  await plan.waitFor({ state: 'hidden' })
  assert.equal(await input.inputValue(), '当前画布 · 给本章加一个空镜，远景看天边微光')
  assert.equal(submitted, 0)
  assert.equal(received.length, 0)
  await ask('只在当前画布围绕天亮了。补镜，远景看天边微光，场次名为晨光')
  const approval = page.getByRole('region', { name: '修改建议', exact: true })
  await approval.getByRole('button', { name: '同意', exact: true }).waitFor()
  assert.deepEqual((await read()).document, a.document)
  await approval.getByRole('button', { name: '同意', exact: true }).click()
  await page.getByRole('status', { name: '画布执行结果' }).last().waitFor()
  const saved = await read()
  const [shot] = saved.document.storyboard.shots
  assert.equal(saved.document.storyboard.shots.length, 1)
  assert.equal(saved.document.cards.find(c => c.id === shot.card_id).visible_result.text, '远景看天边微光')
  assert.deepEqual(saved.document.fixed_source, a.document.fixed_source)
  assert.ok(!JSON.stringify(received).includes(b.id))
  const count = received.length
  assert.ok(count >= 3)
  const receivedTools = received.flat().filter(m => m.role === 'tool')
  for (const id of ['read_canvas', 'load_canvas_skill']) {
    const result = receivedTools.find(m => m.tool_call_id === id)
    assert.ok(result)
    assert.doesNotMatch(result.content, /"error":"/)
  }
  await ask('请为本章另建正式拍摄方案')
  const popup = page.waitForEvent('popup')
  await plan.click()
  const preparation = await popup
  await preparation.getByText('尚未采用正式剧本', { exact: true }).waitFor()
  await preparation.close()
  await page.reload()
  await page.locator('article[data-card-id="' + shot.card_id + '"]').getByText(/远景看天边微光/).first().waitFor()
  assert.equal(submitted, 1)
  assert.equal(received.length, count)
  assert.deepEqual(await read(), saved)
  assert.deepEqual(await other(), before)
  const receipts = await send(controls)
  assert.deepEqual(receipts.media_calls, [])
  assert.deepEqual(receipts.check_calls, [])
  console.log('Chapter assistant destination passed', a.id, shot.card_id, count)
} finally { await cleanup().finally(() => provider.close()) }
