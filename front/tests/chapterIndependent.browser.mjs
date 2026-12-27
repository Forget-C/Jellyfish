import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
import { openCardList } from './generationCanvasWorkbench.browser-helpers.mjs'

const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'chapter-independent-', port: 19302, apiPort: 18302, env: { CHAPTER_IDENTITY_TEST: '1', CANVAS_BROWSER_STORYBOARD_VIDEO_FIXTURE: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const subject = user => send(controls, { subject: ['default', user] })
  await subject('admin')
  const chapter = await send(studio + '/chapters', { id: 'trial', project_id: 'canvas-project', title: '试拍', index: 1, raw_text: '' })
  const twin = await send(studio + '/chapters', { id: 'other-trial', project_id: 'canvas-project', title: '试拍', index: 2, raw_text: '' })
  const path = studio + '/chapters/' + chapter.id
  const before = await send(path)
  assert.equal(before.canvas_count, 0)
  assert.equal(before.undelivered_count, 0)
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
  await openCardList(page, '设计与验收')
  await page.getByRole('navigation', { name: '添加卡片' }).getByRole('button', { name: '镜头卡', exact: true }).click()
  await page.locator('[data-card-id][data-selected="true"]').press('Enter')
  await page.getByRole('textbox', { name: '可见结果内容', exact: true }).fill('门缓缓打开')
  await button('编辑镜头名称').click()
  const name = page.getByRole('textbox', { name: '镜头名称', exact: true })
  await name.fill('开门')
  await name.press('Enter')
  for (const [field, text] of [['叙事作用', '制造悬念'], ['预计时长', '4 秒'], ['声音', '门轴吱响']]) {
    await page.getByRole('textbox', { name: field + '内容', exact: true }).fill(text)
  }
  for (const purpose of ['起始图', '关键图', '整镜视频', '实拍', '纯声音', '黑场', '后期说明', '视频片段']) {
    await button('添加制作位置').click()
    await page.getByRole('menuitem', { name: purpose, exact: true }).click()
  }
  const action = { 起始状态: '走廊抬手', 结束状态: '进入门厅', 交接: '第三声敲击', 对应意图: '保持悬念' }
  for (const [field, text] of Object.entries(action)) await page.getByRole('textbox', { name: field, exact: true }).fill(text)
  await button('关闭详情').click()
  await openCardList(page)
  await button('文本卡').click()
  const input = page.getByRole('textbox', { name: '文本内容', exact: true })
  await input.fill('走廊只见轮廓')
  await button('关闭详情').click()
  await button('保存画布').click()
  await page.getByLabel('画布保存状态').filter({ hasText: '已保存' }).waitFor()
  const a = await read()
  const shot = a.document.cards.find(c => c.type === 'direction.shot')
  const positions = shot.production_positions
  assert.deepEqual(positions.map(p => p.purpose), ['start_frame', 'key_frame', 'video', 'live_action', 'audio', 'black', 'post', 'segment'])
  assert.equal(new Set(positions.map(p => p.position_id)).size, 8)
  assert.equal(a.document.cards.filter(c => c.type === 'direction.shot').length, 1)
  assert.equal(a.document.cards.filter(c => c.type.startsWith('model.') || c.type === 'review.check').length, 0)
  const position = { position_id: 'p1', purpose: 'segment' }
  for (const [invalid, detail] of [
    [[position, position], /制作位置身份不能重复/],
    [[{ ...position, position_id: '  ' }], /position_id/],
    [[{ ...position, purpose: 'unknown' }], /purpose/],
  ]) {
    const document = { ...a.document, cards: a.document.cards.map(c => c.id === shot.id ? { ...c, production_positions: invalid } : c) }
    const response = await page.request.put(studio + '/generation-canvases/' + id + '?project_id=canvas-project', {
      data: { request_id: crypto.randomUUID(), expected_revision: a.revision, document },
    })
    assert.equal(response.status(), 422)
    const { data } = await response.json()
    assert.equal(data.code, 'INVALID_DOCUMENT')
    assert.match(JSON.stringify(data), detail)
  }
  assert.equal(shot.sound.text, '门轴吱响')
  assert.equal(shot.name, '开门')
  assert.equal(shot.narrative_role.text, '制造悬念')
  assert.equal(shot.estimated_duration.text, '4 秒')
  assert.equal(shot.visible_result.text, '门缓缓打开')
  assert.equal(a.project_id, 'canvas-project')
  assert.equal(a.document.fixed_source.chapter_id, chapter.id)
  assert.equal(a.document.cards.find(c => c.type === 'content.text').text, '走廊只见轮廓')
  await button('更多操作').click()
  await button('继续拍摄创作').click()
  await page.context().addInitScript(() => { window.__ENV = { BACKEND_URL: location.origin } })
  const popup = page.waitForEvent('popup')
  await page.getByRole('link', { name: '另建正式拍摄方案' }).click()
  const preparation = await popup
  await preparation.getByText('尚未采用正式剧本', { exact: true }).waitFor({ timeout: 10000 })
  assert.equal(await preparation.getByRole('button', { name: '保存方案' }).count(), 0)
  await preparation.close()
  assert.deepEqual(await read(), a)
  await button('返回章节画布').click()
  await page.getByRole('link', { name: a.document.name }).click()
  await page.getByText('走廊只见轮廓', { exact: true }).first().waitFor()
  await page.getByText('走廊只见轮廓', { exact: true }).first().dblclick()
  await input.fill('第三声敲击后转身')
  await button('关闭详情').click()
  await button('保存画布').click()
  await page.getByLabel('画布保存状态').filter({ hasText: '已保存' }).waitFor()
  const saved = await read()
  const card = a.document.cards.find(c => c.type === 'content.text')
  assert.equal(saved.document.cards.find(c => c.id === card.id).text, '第三声敲击后转身')
  assert.deepEqual(saved.document.cards.find(c => c.id === shot.id), shot)
  assert.deepEqual(saved.document.fixed_source, a.document.fixed_source)

  await page.locator(`article[data-card-id="${shot.id}"]`).press('Enter')
  await button('视频片段 8').click()
  await button('上移制作位置').click()
  await button('关闭详情').click()
  await button('保存画布').click()
  await page.getByLabel('画布保存状态').filter({ hasText: '已保存' }).waitFor()
  const moved = await read()
  const reordered = moved.document.cards.find(c => c.id === shot.id).production_positions
  assert.deepEqual(reordered, [...positions.slice(0, 6), positions[7], positions[6]])
  await button('返回章节画布').click()
  await button('新建画布').click()
  await page.getByRole('menuitem', { name: '新建独立画布（不关联章节）' }).click()
  await page.waitForURL(url => /^\/canvases\/[^/]+$/.test(url.pathname))
  const freeId = page.url().split('/').at(-1)
  for (const picture of ['抬手', '推门']) {
    await openCardList(page, '设计与验收')
    await page.getByRole('navigation', { name: '添加卡片' }).getByRole('button', { name: '镜头卡', exact: true }).click()
    await page.locator('[data-card-id][data-selected="true"]').press('Enter')
    await page.getByRole('textbox', { name: '可见结果内容', exact: true }).fill(picture)
    await button('关闭详情').click()
  }
  const second = page.locator('article[data-card-id][data-card-type="direction.shot"]').filter({ hasText: '推门' })
  const grip = await second.locator('header').boundingBox()
  const beforeMove = await second.evaluate(node => node.offsetTop)
  await page.mouse.move(grip.x + 18, grip.y + 12)
  await page.mouse.down()
  await page.mouse.move(grip.x + 18, grip.y + 64, { steps: 6 })
  await page.mouse.up()
  assert.notEqual(await second.evaluate(node => node.offsetTop), beforeMove)
  await second.getByLabel('镜号：2', { exact: true }).waitFor()
  await openCardList(page)
  await button('文本卡').click()
  await input.fill('自由试拍')
  await button('关闭详情').click()
  await button('保存画布').click()
  await page.getByLabel('画布保存状态').filter({ hasText: '已保存' }).waitFor()
  const free = await send(studio + '/generation-canvases/' + freeId)
  assert.ok(!free.project_id && !free.document.fixed_source)
  assert.deepEqual(free.document.cards.filter(c => c.type === 'direction.shot').map(c => c.visible_result.text), ['抬手', '推门'])
  assert.equal(free.document.cards.length, 3)
  assert.ok(free.document.cards.some(c => c.text === '自由试拍'))
  await page.reload()
  for (const [index, item] of free.document.cards.filter(c => c.type === 'direction.shot').entries()) {
    const reopened = page.locator(`[data-card-id="${item.id}"]`)
    await reopened.getByLabel('镜号：' + (index + 1), { exact: true }).waitFor()
    assert.ok((await reopened.innerText()).includes(item.visible_result.text))
  }

  await button('更多操作').click()
  assert.equal(await button('继续拍摄创作').count(), 0)
  await subject('reader')
  const reader = await device()
  const { send: get } = storyboardRequests(reader, controls)
  const summary = await get(path)
  assert.equal(summary.canvas_count, 1)
  assert.equal(summary.has_shooting_plan, false)
  assert.equal(summary.undelivered_count, before.undelivered_count)
  assert.equal((await get(studio + '/chapters/' + twin.id)).canvas_count, 0)
  await reader.goto(url)
  await row(reader, 1).getByText('1 张画布', { exact: true }).waitFor()
  await row(reader, 2).getByText('0 张画布', { exact: true }).waitFor()
  await row(reader, 1).getByRole('button', { name: '1. 试拍 · 编辑章节' }).click()
  const editor = reader.getByRole('dialog', { name: /^编辑章节/ })
  await editor.getByRole('button', { name: '返回', exact: true }).click()
  await row(reader, 1).getByRole('button', { name: '画布', exact: true }).click()
  await reader.getByRole('textbox', { name: '搜索画布名称' }).fill(a.document.name)
  await reader.getByRole('link', { name: a.document.name }).click()
  await reader.getByText('第三声敲击后转身', { exact: true }).first().waitFor()
  const summaryCard = reader.locator(`[data-card-id="${shot.id}"]`)
  await summaryCard.getByLabel('镜号：1', { exact: true }).waitFor()
  await summaryCard.getByLabel('声音：门轴吱响', { exact: true }).waitFor()
  await summaryCard.getByLabel('镜头制作：已安排 8', { exact: true }).waitFor()
  await reader.getByText('项目只读，可复制自己的输入。').waitFor()
  assert.ok(await reader.getByRole('button', { name: '保存画布', exact: true }).isDisabled())
  const query = '?project_id=canvas-project'
  assert.equal((await reader.request.post(path + '/canvases' + query + '&request_id=' + crypto.randomUUID())).status(), 403)
  assert.equal((await reader.request.patch(path + '/canvases/' + id + '/name' + query, {
    data: { name: '禁止改名', expected_revision: moved.revision },
  })).status(), 403)
  assert.deepEqual((await get(studio + '/generation-canvases/' + id + query)).document, moved.document)
  assert.equal((await get(path)).canvas_count, 1)
  // 旧分镜仍保留交付索引，已解除的制作与参与关系不能回到卡片摘要。
  await subject('admin')
  await send(studio + '/generation-canvases/' + id + query, {
    request_id: crypto.randomUUID(), expected_revision: moved.revision, document: {
      ...moved.document, storyboard: {
        task_id: null, mode: 'complete', source_version: 'legacy', origins: {},
        objects: [{ object_id: 'former', description_card_id: 'old', reference_card_id: 'old-ref', story_name: '原参与者' }],
        shots: [{ shot_id: shot.shot_id, card_id: shot.id, group_id: 'old-group', object_ids: ['former'], model_card_ids: ['old-model'] }],
      },
    },
  }, 'PUT')
  await reader.reload()
  await summaryCard.getByLabel('镜号：1', { exact: true }).waitFor()
  assert.doesNotMatch(await summaryCard.innerText(), /原参与者/)
  await summaryCard.getByLabel('镜头制作：已安排 8', { exact: true }).waitFor()
  assert.equal(await summaryCard.getByLabel(/^场次：/).count(), 0)
  // 只模拟旧交付文档的读回形态。当前关系来自画布绑定，历史索引中已删除的镜头不占镜号。
  const legacy = await read()
  const actors = ['actor', 'missing']
  const scene = { scene_id: 'hall', card_id: card.id, title: '门厅', start: 0, end: 4, task_id: null, shot_ids: [shot.shot_id] }
  const corridor = { ...scene, scene_id: 'corridor', title: '走廊', card_id: 'corridor-text' }
  const attached = {
    ...legacy.document,
    cards: [...legacy.document.cards.map(item => item.id !== shot.id ? item : {
      ...item, input_bindings: actors.map(key => ({ id: key, input_port: 'participant',
        source: { canvas_id: id, card_id: key, object_id: key, port_id: 'object', position: 0 } })),
    }), { id: 'corridor-text', type: 'content.text', text: '走廊抬手' },
    { id: 'preceding', type: 'direction.shot', name: '空镜' },
    { id: 'actor', type: 'content.character', name: '守门人', text: '戴帽', object_id: 'actor' },
    { id: 'missing', type: 'reference.character', name: '', object_id: 'missing' }],
    edges: actors.map(key => ({ id: key, source_card: key, source_port: 'object', target_card: shot.id, target_port: 'participant' })),
    input_order: { [shot.id]: { participant: actors } },
    storyboard: { ...legacy.document.storyboard, scenes: [corridor, scene],
      origins: { [shot.id]: { semantic_key: 'door', sources: [{ card_id: card.id, excerpt: '第三声敲击后转身' }] } },
      shots: [
        { shot_id: 'former-shot', card_id: 'removed', group_id: 'former', object_ids: [], model_card_ids: [] },
        { shot_id: 'preceding', card_id: 'preceding', group_id: 'before', object_ids: [], model_card_ids: [] },
        ...legacy.document.storyboard.shots,
      ],
    },
  }
  await send(studio + '/generation-canvases/' + id + query, {
    request_id: crypto.randomUUID(), expected_revision: legacy.revision, document: attached,
  }, 'PUT')
  await subject('reader')
  await reader.reload()
  await summaryCard.getByLabel('场次：走廊、门厅', { exact: true }).waitFor()
  assert.match(await summaryCard.innerText(), /守门人.*失效来源/)
  assert.equal(await summaryCard.getByLabel('镜号：2', { exact: true }).count(), 1)
  const crossScene = await get(studio + '/generation-canvases/' + id + query)
  assert.deepEqual(crossScene.document.cards.find(c => c.id === shot.id).production_positions, reordered)
  await summaryCard.press('Enter')
  await reader.getByLabel('来源：第三声敲击后转身', { exact: true }).waitFor()
  await reader.getByRole('textbox', { name: '声音内容', exact: true }).filter({ hasText: '门轴吱响' }).waitFor()
  await reader.getByRole('button', { name: '视频片段 7', exact: true }).click()
  for (const [field, text] of Object.entries(action)) assert.equal(await reader.getByRole('textbox', { name: field, exact: true }).inputValue(), text)
  const receipts = await get(controls)
  assert.deepEqual(receipts.calls, [])
  assert.deepEqual(receipts.check_calls, [])
  assert.deepEqual(receipts.media_calls, [])
  console.log('Independent chapter and free canvas passed', id, freeId)
} finally { await cleanup() }
