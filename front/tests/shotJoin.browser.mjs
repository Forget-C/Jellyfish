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
    await button('更多制作操作').click()
    await page.getByRole('menuitem', { name: '只规划', exact: true }).click()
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
  const switchSecond = async () => {
    await page.getByRole('combobox', { name: '规划视频模型' }).nth(1).click()
    await page.getByRole('option', { name: 'viduq2-pro' }).click()
    await page.getByText(/异模衔接/).waitFor({ timeout: 4000 })
    await page.getByText(/时长档位变化/).waitFor({ timeout: 4000 })
  }
  await switchSecond()
  await button('取消').last().click()
  assert.deepEqual((await read()).document, result)
  await open()
  await switchSecond()
  await page.getByText(/分辨率待核实/).waitFor({ timeout: 3000 })
  assert.ok(await button('保留安排').isDisabled())
  const resolution = page.getByRole('combobox', { name: '分辨率' }).last().locator('xpath=ancestor::div[contains(concat(" ",normalize-space(@class)," ")," ant-select ")][1]')
  await resolution.hover()
  await resolution.locator('.ant-select-clear').click()
  await button('保留安排').click()
  await closeCanvasDetails(page)
  await button('保存画布').click()
  await page.getByLabel('画布保存状态').filter({ hasText: '已保存' }).waitFor()
  assert.equal(requests.length, 4)
  // 只重排已换成短档的中段，保留相邻人工接点及前后段。
  const current = await read()
  const local = current.document.cards[0]
  const alternate = local.production_positions[1]
  assert.equal(alternate.video_plan.model_id, 'planning-alternate')
  assert.deepEqual(local.production_positions[0], parts[0])
  const previous = { ...alternate, position_id: 'lead', end: '门口', handoff: '门口' }
  const following = { ...alternate, position_id: 'exit', start: '回望' }
  local.production_positions = [previous, { ...parts[0], start: '门口', end: '回望', handoff: '回望',
    intent: first + second, use_seconds: 12 }, following]
  local.productions = [{ role: 'segment', position_id: 'exit', model_card_id: 'other' }]
  current.document.cards.push({ id: 'other', type: 'model.video', model_id: 'planning-alternate',
    config: { seconds: 5 }, prompt: { segments: [{ kind: 'text', id: 'text', text: '保留回望' }] } })
  await send(endpoint, { request_id: crypto.randomUUID(), expected_revision: current.revision, document: current.document }, 'PUT')
  const baseline = (await read()).document
  const original = baseline.cards[0].production_positions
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
  await open()
  const include = page.getByRole('checkbox', { name: '纳入统一换模' })
  await include.first().check({ timeout: 4000 })
  await include.nth(1).check()
  await page.getByRole('combobox', { name: '统一所选片段模型' }).click()
  await page.getByRole('option', { name: 'viduq2', exact: true }).click()
  await button('保留安排').click()
  await closeCanvasDetails(page)
  await button('保存画布').click()
  await page.getByLabel('画布保存状态').filter({ hasText: '已保存' }).waitFor()
  const unified = (await read()).document.cards[0].production_positions
  assert.deepEqual(unified.map(p => p.video_plan.model_id), ['planning-default', 'planning-default', 'planning-default', 'planning-alternate'])
  assert.deepEqual(unified.slice(2), edited.slice(2))
  assert.equal(unified[0].handoff, '门口')
  assert.equal(requests.length, 6)
  const final = await read()
  assert.deepEqual(final.document.cards.slice(1), baseline.cards.slice(1))
  // 从已保存的同一模式出发，分别收窄时长、构图和声音能力。
  const models = api + '/api/v1/llm/models'
  await send(models, { id: 'changeable', name: 'viduq3-pro', category: 'video', provider_id: 'planning-video-provider' })
  const solo = { ...shot, production_positions: [{ purpose: 'video', position_id: 'single' }] }
  await send(endpoint, { request_id: crypto.randomUUID(), expected_revision: final.revision,
    document: { ...initial.document, cards: [solo, ...initial.document.cards] } }, 'PUT')
  await open()
  await page.getByRole('combobox', { name: '规划视频模型' }).click()
  await page.getByRole('option', { name: 'viduq3-pro' }).click()
  await button('保留安排').click()
  await closeCanvasDetails(page)
  await button('保存画布').click()
  await page.getByLabel('画布保存状态').filter({ hasText: '已保存' }).waitFor()
  const snapshot = (await read()).document
  for (const [rule, expected] of [
    [{ duration_by_resolution: { '720p': [5] } }, /时长档位变化/],
    [{ ratios: ['9:16'] }, /画幅范围变化/],
    [{ native_audio_output: false }, /声音能力变化/],
  ]) {
    await send(models + '/changeable', { capability_profile: { video_modes: { text_to_video: rule } } }, 'PATCH')
    await open()
    await page.getByText(expected).waitFor({ timeout: 4000 })
    assert.equal(await page.getByText(/时长档位变化|画幅范围变化|声音能力变化|参考能力变化/).count(), 1)
    await button('取消').last().click()
    assert.deepEqual((await read()).document, snapshot)
  }
  assert.equal(requests.length, 6)
  await send(models + '/changeable', { capability_profile: {} }, 'PATCH')
  await send(api + '/api/v1/llm/providers/planning-video-provider', { base_url: 'http://127.0.0.1:' + provider.address().port + '/v1' }, 'PATCH')
  await open()
  await page.getByText('单段可拍', { exact: true }).waitFor()
  assert.equal(await page.getByText(/时长档位变化|画幅范围变化|声音能力变化|参考能力变化/).count(), 0)
  await button('取消').last().click()
  assert.deepEqual((await read()).document, snapshot)
  assert.equal(requests.length, 6)
  // 同一窗口规划并建卡。获准前只改预览，重开仍按原位置复用。
  const prepare = async () => {
    await page.reload()
    await page.locator('article[data-card-id="door"]').press('Enter')
    await button('更多制作操作').click()
    await page.getByRole('menuitem', { name: '规划并创建', exact: true }).click()
  }
  await send(endpoint, { request_id: crypto.randomUUID(), expected_revision: (await read()).revision,
    document: { ...initial.document, cards: [shot, ...initial.document.cards] } }, 'PUT')
  const before = await read()
  await prepare()
  await button('请求智能规划').click({ timeout: 8000 })
  await button('采用接点建议').click()
  await page.getByText(/等待前段素材，尚未采用首帧/).waitFor()
  assert.deepEqual(await read(), before)
  await button('确认创建 2 张').click()
  await closeCanvasDetails(page)
  await button('保存画布').click()
  await page.getByLabel('画布保存状态').filter({ hasText: '已保存' }).waitFor()
  const created = await read()
  const owner = created.document.cards.find(card => card.id === shot.id)
  assert.equal(created.document.cards.length, before.document.cards.length + 2)
  assert.deepEqual(created.document.storyboard, before.document.storyboard)
  assert.equal(owner.productions.length, 2)
  assert.equal(owner.production_positions.length, 2)
  assert.equal(owner.production_positions[0].handoff, owner.production_positions[1].start)
  for (const [i, position] of owner.production_positions.entries()) {
    const link = owner.productions[i]
    assert.equal(link.position_id, position.position_id)
    assert.equal(link.role, 'segment')
    const card = created.document.cards.find(item => item.id === link.model_card_id)
    assert.equal(card.type, 'model.video')
    assert.equal(card.model_id, 'planning-default')
    assert.equal(card.config.seconds, [8, 5][i])
    assert.deepEqual(card.config, position.video_plan.config)
  }
  await prepare()
  await page.getByText('无需新增生成卡').waitFor()
  assert.equal(await page.getByText(/沿用已有来源/).count(), 2)
  assert.ok(await button('确认创建 0 张').isDisabled())
  await button('取消').last().click()
  const target = owner.productions[1].model_card_id
  await page.getByRole('button', { name: new RegExp('^定位制作卡 .*' + target.slice(0, 8)) }).click({ timeout: 4000 })
  await page.locator('article[data-card-id="' + target + '"][data-selected="true"]').waitFor()
  assert.deepEqual(await read(), created)
  const last = (await send(studio + '/chat/sessions/canvas/' + id + '/snapshot')).history.turns.at(-1)
  assert.ok(last.skills.some(skill => skill.id === 'script-planning'))
  assert.deepEqual(last.read_cards.map(card => card.card_id), ['door'])
  assert.ok(!last.generation && !last.proposal && !last.error_code)
  assert.equal(requests.length, 8)
  assert.ok(JSON.stringify(requests.at(-1).messages.at(-1)).includes(shot.sound.text))
  const receipts = await send(controls)
  assert.deepEqual([receipts.calls, receipts.check_calls, receipts.media_calls], [[], [], []])
  console.log('Shot join passed', id)
} finally {
  provider.close()
  await cleanup()
}
