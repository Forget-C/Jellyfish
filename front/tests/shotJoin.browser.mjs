import { createServer } from 'node:http'
import { once } from 'node:events'
import assert from 'node:assert/strict'
import { closeCanvasDetails } from './generationCanvasWorkbench.browser-helpers.mjs'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const requests = []
const first = '林渡进工厂走廊，敲击三次，第三声第七秒结束。'
const second = '停顿才转身。'
let answer = { cut: 7, before: first, generated: [5, 8] }
const provider = createServer(async (request, response) => {
  const chunks = []
  for await (const chunk of request) chunks.push(chunk)
  const body = JSON.parse(Buffer.concat(chunks).toString())
  requests.push(body)
  const read = body.messages.at(-1).role !== 'tool'
  const message = read ? { role: 'assistant', tool_calls: [{ index: 0, id: 'join-read-' + requests.length, type: 'function',
    function: { name: 'read_canvas', arguments: JSON.stringify({ view: 'detail', card_ids: ['door'] }) } }] }
    : { role: 'assistant', content: '接点 ' + answer.cut + ' 秒，生成 ' + answer.generated.join('+') + ' 秒。前段：' + answer.before }
  const payload = JSON.stringify({ id: 'join', model: body.model, object: 'chat.completion', created: 1,
    choices: [{ index: 0, [body.stream ? 'delta' : 'message']: message, finish_reason: read ? 'tool_calls' : 'stop' }] })
  response.writeHead(200, { 'Content-Type': body.stream ? 'text/event-stream' : 'application/json' })
  response.end(body.stream ? 'data: ' + payload + '\n\ndata: [DONE]\n\n' : payload)
})
provider.listen(0, '127.0.0.1')
await once(provider, 'listening')
provider.unref()
const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'shot-planning-', port: 19316, apiPort: 18316, env: { CANVAS_BROWSER_ASSISTANT_PROVIDER: 'http://127.0.0.1:' + provider.address().port + '/v1', CANVAS_BROWSER_SCENE_OBJECTS: '1', CANVAS_BROWSER_SCENE_STORYBOARD: '1', CHAPTER_IDENTITY_TEST: '1', CANVAS_BROWSER_STORYBOARD_PLANNING: '1', CANVAS_BROWSER_STORYBOARD_VIDEO_FIXTURE: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const subject = user => send(controls, { subject: ['default', user] })
  await subject('admin')
  await send(studio + '/chapters', { id: 'trial', project_id: 'canvas-project', title: '试拍', index: 1, raw_text: '' })
  const row = (view, index) => view.getByRole('row').filter({
    has: view.getByRole('button', { name: index + '. 试拍 · 编辑章节', exact: true }),
  })
  const url = origin + '/projects/canvas-project?tab=chapters'
  const button = name => page.getByRole('button', { name, exact: true })
  await page.goto(url)
  await row(page, 1).getByText('0 张画布', { exact: true }).waitFor()
  await row(page, 1).getByRole('button', { name: '画布', exact: true }).click()
  await button('新建画布').click()
  await page.getByRole('menuitem', { name: '直接创建' }).click()
  await page.waitForURL(/projects\/canvas-project\/chapters\/trial\/canvases\/[^/]+$/)
  const id = page.url().split('/').at(-1)
  const read = () => send(studio + '/generation-canvases/' + id + '?project_id=canvas-project')
  const initial = await read()
  const shot = { id: 'door', name: '走廊', type: 'direction.shot', estimated_duration: { text: '12秒' },
    visible_result: { text: first + second }, sound: { text: '无对白，三声敲击' } }
  const endpoint = studio + '/generation-canvases/' + id + '?project_id=canvas-project'
  await send(endpoint, { request_id: crypto.randomUUID(), expected_revision: initial.revision,
    document: { ...initial.document, cards: [shot, ...initial.document.cards] } }, 'PUT')
  const settings = api + '/api/v1/llm/model-settings'
  await send(settings, { default_text_model_id: (await send(settings)).default_text_model_id,
    default_video_model_id: 'planning-default' }, 'PUT')
  const open = async () => {
    await page.reload()
    await page.locator('article[data-card-id="door"]').press('Enter')
    await button('只规划').click()
  }
  await open()
  await page.getByText(/需要创作判断/).waitFor()
  assert.equal(requests.length, 0)
  await button('请求智能规划').click()
  await page.getByText(/未获得可行建议/).waitFor()
  assert.equal((await read()).document.cards[0].production_positions?.length || 0, 0)
  answer = { ...answer, generated: [8, 5] }
  await button('请求智能规划').click()
  await button('采用接点建议').waitFor()
  const history = (await send(studio + '/chat/sessions/canvas/' + id + '/snapshot')).history
  assert.equal(history.turns.length, 2)
  for (const turn of history.turns) {
    assert.ok(turn.skills.some(skill => skill.id === 'script-planning'))
    assert.deepEqual(turn.read_cards.map(card => card.card_id), ['door'])
    assert.ok(!turn.generation && !turn.proposal && !turn.error_code)
  }
  await button('采用接点建议').click()
  await page.getByText(/使用 12 秒 · 计划生成 13 秒 · 余量 1 秒/).waitFor()
  await button('保留安排').click()
  await closeCanvasDetails(page)
  await button('保存画布').click()
  await page.getByLabel('画布保存状态').filter({ hasText: '已保存' }).waitFor()
  const result = (await read()).document
  assert.equal(result.cards.length, initial.document.cards.length + 1)
  const parts = result.cards[0].production_positions
  assert.deepEqual(parts.map(p => [p.use_seconds, p.video_plan.config.seconds, p.intent]), [[7, 8, first], [5, 5, second]])
  assert.equal(parts[0].handoff, parts[1].start)
  assert.equal(result.cards[0].sound.text, shot.sound.text)
  await open()
  await page.getByLabel('动作接点').waitFor()
  assert.equal(requests.length, 4)
  assert.ok(requests.every(body => JSON.stringify(body.messages).includes(first)))
  // 只重排已换成短档的中段，保留相邻人工接点及前后段。
  const current = await read()
  const local = current.document.cards[0]
  const previous = { ...parts[1], position_id: 'lead', end: '门口', handoff: '门口' }
  const following = { ...parts[1], position_id: 'exit', start: '回望' }
  local.production_positions = [previous, { ...parts[0], start: '门口', end: '回望', handoff: '回望',
    intent: first + second, use_seconds: 12 }, following]
  await send(endpoint, { request_id: crypto.randomUUID(), expected_revision: current.revision, document: current.document }, 'PUT')
  const original = (await read()).document.cards[0].production_positions
  await open()
  await button('请求智能规划').click()
  await button('采用接点建议').click()
  await button('保留安排').click()
  await closeCanvasDetails(page)
  await button('保存画布').click()
  await page.getByLabel('画布保存状态').filter({ hasText: '已保存' }).waitFor()
  const edited = (await read()).document.cards[0].production_positions
  assert.equal(edited.length, 4)
  assert.deepEqual(edited[0], original[0])
  assert.deepEqual(edited[3], original[2])
  assert.equal(edited[1].start, '门口')
  assert.equal(edited[2].handoff, '回望')
  assert.equal(requests.length, 6)
  assert.ok(JSON.stringify(requests.at(-1).messages).includes(original[1].position_id))
  const receipts = await send(controls)
  assert.deepEqual([receipts.calls, receipts.check_calls, receipts.media_calls], [[], [], []])
  console.log('Shot join passed', id)
} finally {
  provider.close()
  await cleanup()
}
