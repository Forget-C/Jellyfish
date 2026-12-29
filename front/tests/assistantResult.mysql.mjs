import assert from 'node:assert/strict'
import { requireAssistantTestDatabase } from './assistantTestDatabase.mjs'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
import { startAssistant } from './appearanceAssistant.browser-helpers.mjs'

requireAssistantTestDatabase()
const received = []
const provider = await startAssistant((messages, turn) => {
  received.push(messages)
  if (JSON.stringify(turn[0]).includes('将点名卡正文改为雨过天晴')) {
    const call = (name, args) => ({ role: 'assistant', tool_calls: [
      { id: name, type: 'function', index: 0, function: { name, arguments: JSON.stringify(args) } },
    ] })
    if (!turn.some(item => item.tool_call_id === 'read_canvas')) return call('read_canvas', { view: 'detail' })
    if (!turn.some(item => item.tool_call_id === 'preview_canvas_changes')) return call('preview_canvas_changes', {
      groups: [{ title: '修改天气', changes: [{ kind: 'edit_field', change: {
        card_id: 'note-target', target: { kind: 'card_text' }, text: '雨过天晴',
      } }] }],
    })
    return { role: 'assistant', content: '天气修改待核对。' }
  }
  if (['核对片段', '核对拍法'].includes(turn[0]?.content)) {
    return turn.some(item => item.tool_call_id === 'detail')
      ? { role: 'assistant', content: '已读取制作。' }
      : { role: 'assistant', tool_calls: [{ id: 'detail', type: 'function', index: 0,
          function: { name: 'read_canvas', arguments: JSON.stringify({ view: 'detail' }) } }] }
  }
  return { role: 'assistant', content: '已核对第二版。' }
})
const { api, studio, origin, device, cleanup, output } = await chapterDeliveryRuntime({
  prefix: 'assistant-result-', port: 48207, apiPort: 47207, env: {
    CANVAS_BROWSER_ASSISTANT_PROVIDER: provider.url, CANVAS_ASSISTANT_FRAME: '1', CANVAS_DIRECT_CHECK: '1',
    CANVAS_BROWSER_SCENE_STORYBOARD: '1', CHAPTER_IDENTITY_TEST: '1',
    CANVAS_FREE_TRIAL_IMAGES: '1', CANVAS_BROWSER_STORYBOARD_VIDEO_FIXTURE: '1',
  },
}).catch(error => { provider.close(); throw error })
try {
  console.log(output)
  const page = await device()
  const { send } = storyboardRequests(page, api + '/test/runtime-controls')
  // 流式文字可能早于业务回执可见，以独立重读的已完成轮次为准。
  const completed = async (id, index) => {
    for (let i = 0; i < 100; i++) {
      const session = await send(studio + '/chat/sessions/canvas/' + id + '/snapshot')
      if (session.history.turns[index]) return session.history.turns[index]
      await page.waitForTimeout(150)
    }
    assert.fail('没有收到助手完成回执')
  }
  await page.goto(origin)
  const canvas = await send(studio + '/generation-canvases', { name: '晨光' })
  const url = studio + '/generation-canvases/' + canvas.id
  const card = { id: 'morning', type: 'model.image', model_id: 'story-image-model',
    config: { count: 3, target_ratio: '1:1', resolution_profile: 'standard' },
    prompt: { segments: [{ id: 'p', kind: 'text', text: '晨光' }] } }
  await send(url, { request_id: crypto.randomUUID(), expected_revision: canvas.revision,
    document: { ...canvas.document, cards: [card] } }, 'PUT')
  const preview = await send(url + '/precheck', { card_id: card.id })
  assert.ok(preview.preview_token, JSON.stringify(preview.diagnostics))
  await send(url + '/runs', { request_id: crypto.randomUUID(), preview_token: preview.preview_token })
  let run
  for (let i = 0; i < 120; i++) {
    run = (await send(url + '/runtime')).runs[0]
    if (run?.lifecycle === 'finished') break
    await page.waitForTimeout(200)
  }
  const [node] = run.nodes
  assert.equal(node.status, 'succeeded', JSON.stringify(node))
  assert.equal(node.outputs.length, 3)
  const file = node.outputs[1].file_id
  const again = await send(url + '/precheck', { card_id: card.id })
  const next = await send(url + '/runs', { request_id: crypto.randomUUID(), preview_token: again.preview_token })
  let snapshot
  for (let i = 0; i < 120; i++) {
    snapshot = await send(url + '/runtime')
    if (snapshot.runs.find(item => item.id === next.run_id)?.lifecycle === 'finished') break
    await page.waitForTimeout(200)
  }
  assert.notEqual(snapshot.current_outputs.morning[1].result_set_id, node.result_set_id)
  const identity = '结果 2 · morning · ' + run.id + ' · ' + node.result_set_id + ' · ' + node.outputs[1].source.port_id + ' · ' + file
  const bytes = await (await page.request.get(studio + '/files/' + file + '/download')).body()
  await page.goto(origin + '/canvases/' + canvas.id)
  await page.getByRole('button', { name: '打开画布助手' }).click()
  const sender = page.getByRole('textbox', { name: '给画布助手发消息' })
  await sender.fill('核对 @')
  await page.getByLabel('选择引用', { exact: true }).first().fill('结果 2 ·')
  await page.locator('.ant-select-item-option').filter({ hasText: identity }).first().click({ timeout: 5000 })
  assert.ok((await page.getByRole('button', { name: identity }).count()) > 0)
  const submit = page.getByRole('button', { name: '发送消息', exact: true })
  const gate = Promise.withResolvers()
  const seen = Promise.withResolvers()
  await page.route(route => route.pathname.endsWith('/' + canvas.id + '/runtime'), async route => {
    const response = await route.fetch()
    seen.resolve()
    await gate.promise
    await route.fulfill({ response })
  }, { times: 1 })
  await sender.fill('核对指定图片')
  await submit.click()
  await seen.promise
  await page.getByRole('button', { name: '关闭画布助手' }).click()
  await page.getByRole('button', { name: '打开画布助手' }).click()
  gate.resolve()
  assert.equal(await sender.inputValue(), '核对指定图片')
  assert.equal(await page.getByRole('button', { name: identity }).count(), 1)
  const limit = 16000 - Array.from('\n「' + identity + '」').length
  const full = '🌧' + '雨'.repeat(limit - 1)
  await sender.fill(full + '夜')
  assert.ok(await submit.isDisabled())
  await page.getByText('含结果引用，正文最多可输入 ' + limit + ' 个字符。').waitFor({ timeout: 4000 })
  assert.equal(await sender.inputValue(), full + '夜')
  assert.equal(received.length, 0)
  await sender.fill(full)
  await submit.click()
  await page.getByText('已核对第二版。').waitFor()
  const turn = await completed(canvas.id, 0)
  assert.deepEqual(turn.attachments.map(item => item.file_id), [file])
  const user = received.at(-1).find(message => message.role === 'user')
  assert.equal(turn.text, full + '\n「' + identity + '」')
  assert.ok(!turn.generation && !turn.automatic_approval)
  assert.ok(JSON.stringify(user.content).includes(identity))
  assert.deepEqual(user.content.filter(part => part.type === 'image_url').map(part => part.image_url.url.split(',')[1]),
    [bytes.toString('base64')])
  const project = 'canvas-project'
  const query = '?project_id=' + project
  await send(studio + '/chapters', { id: 'rain', project_id: project, title: '雨夜', index: 1, raw_text: '雨停。' })
  const trial = await send(studio + '/chapters/rain/canvases' + query + '&request_id=' + crypto.randomUUID(), {})
  const shot = { id: 'door', type: 'direction.shot', name: '开门',
    production_positions: [{ purpose: 'segment', position_id: 'original' }],
    alternatives: [{ alternative_id: 'night', replaces: 'whole',
      production_positions: [{ purpose: 'segment', position_id: 'night1' }, { purpose: 'segment', position_id: 'night2' }] }],
    productions: [{ role: 'segment', position_id: 'original', model_card_id: 'day-clip' },
      { role: 'segment', position_id: 'night1', model_card_id: 'night-clip' },
      { role: 'segment', position_id: 'night2', model_card_id: 'night-end' }] }
  trial.document.display_titles = { 'card:note-other': '天气', 'card:note-target': '天气' }
  trial.document.cards.push({ id: 'note-other', type: 'content.text', text: '不可送达的晨雾' },
    { id: 'note-target', type: 'content.text', text: '山间雨夜' }, shot, ...shot.productions.map(({ model_card_id }) => ({
    id: model_card_id, type: 'model.video', model_id: 'story-video-model',
    prompt: { segments: [{ id: 'p', kind: 'text', text: '正文-' + model_card_id }] },
  })))
  await send(studio + '/generation-canvases/' + trial.id + query, {
    request_id: crypto.randomUUID(), expected_revision: trial.revision, document: trial.document,
  }, 'PUT')
  await page.goto(origin + '/projects/canvas-project/chapters/rain/canvases/' + trial.id)
  await page.getByRole('button', { name: '打开画布助手' }).click()
  for (const [index, name] of ['备选拍法 1 · 片段 1', '备选拍法 1 · door'].entries()) {
    await sender.fill('核对 @')
    await page.getByLabel('选择引用', { exact: true }).first().fill(name)
    await page.locator('.ant-select-item-option').filter({ hasText: name }).first().click({ timeout: 5000 })
    await sender.fill(index ? '核对拍法' : '核对片段')
    await page.getByRole('button', { name: '发送消息', exact: true }).click()
    const turn = await completed(trial.id, index)
    assert.deepEqual(turn.context.target_card_ids, index ? ['night-clip', 'night-end'] : ['night-clip'])
    const read = received.at(-1).findLast(message => message.tool_call_id === 'detail')
    assert.ok(read.content.includes('正文-night-clip'))
    assert.equal(read.content.includes('正文-night-end'), index === 1)
    assert.ok(!read.content.includes('正文-day-clip'))
  }
  await page.getByRole('button', { name: '关闭画布助手' }).click()
  const other = page.locator('[data-card-id="note-other"]').first()
  const target = page.locator('[data-card-id="note-target"]').first()
  await other.locator('> header').click()
  if (await page.locator('.generation-editor-mask').isVisible()) await page.keyboard.press('Escape')
  assert.equal(await other.getAttribute('data-selected'), 'true')
  await page.getByRole('button', { name: '打开画布助手' }).click()
  await sender.fill('修改 @')
  await page.getByLabel('选择引用', { exact: true }).first().fill('天气 · note-target')
  await page.locator('.ant-select-item-option').filter({ hasText: '天气 · note-target' }).first().click({ timeout: 5000 })
  await sender.fill('将点名卡正文改为雨过天晴')
  await page.getByRole('button', { name: '发送消息', exact: true }).click()
  await page.getByRole('button', { name: '查看影响范围', exact: true }).last().click({ timeout: 12000 })
  assert.equal(await target.getAttribute('data-assistant-highlight'), 'true')
  assert.notEqual(await other.getAttribute('data-assistant-highlight'), 'true')
  assert.equal(await other.getAttribute('data-selected'), 'true')
  const observed = JSON.stringify(received.at(-1))
  assert.ok(observed.includes('山间雨夜') && !observed.includes('不可送达的晨雾'))
  const edit = await completed(trial.id, 2)
  assert.deepEqual(edit.context.target_card_ids, ['note-target'])
  assert.ok(JSON.stringify(edit.proposal).includes('雨过天晴'))
} finally {
  provider.close()
  await cleanup()
}
