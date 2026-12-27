import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 's10a-batch-writing-', port: 19333, apiPort: 18333, env: { CANVAS_BROWSER_STORYBOARD_PLANNING: '1', CHAPTER_IDENTITY_TEST: '1', CANVAS_BROWSER_STORYBOARD_VIDEO_FIXTURE: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const project = 'canvas-project'
  const query = '?project_id=' + project
  const chapter = studio + '/chapters/retained'
  await send(studio + '/chapters', { id: 'retained', project_id: project, title: '旧雨', index: 1, raw_text: '月下雨停。' })
  const { id, document } = await send(chapter + '/canvases' + query + '&request_id=' + crypto.randomUUID(), undefined, 'POST')
  const path = studio + '/generation-canvases/' + id + query
  const settings = api + '/api/v1/llm/model-settings'
  await send(settings, { default_text_model_id: (await send(settings)).default_text_model_id,
    default_video_model_id: 'planning-default' }, 'PUT')
  const shot = { id: 'rain', type: 'direction.shot', name: '雨停',
    production_positions: ['开门', '', '关门'].map((intent, i) => ({
      purpose: 'segment', position_id: 'part' + i, start: '站定', end: '站定', intent, use_seconds: 5,
    })) }
  await send(path, { request_id: crypto.randomUUID(), expected_revision: 0,
    document: { ...document, cards: [shot, ...document.cards] } }, 'PUT')
  await page.goto(origin + '/projects/canvas-project/chapters/retained/canvases/' + id)
  const open = () => page.locator('article[data-card-id="rain"]').press('Enter')
  const button = name => page.getByRole('button', { name, exact: true })
  await open()
  await button('创建生成卡').click()
  await page.getByRole('checkbox', { name: /创建后进入编写/ }).check()
  for (let i = 0; i < 3; i++) await page.getByRole('spinbutton', { name: '规划秒数' }).nth(i).fill('5', { timeout: 5000 })
  await button('确认创建 3 张').click({ timeout: 5000 })
  const dialog = page.getByRole('dialog', { name: '选择编写目标' })
  await dialog.getByText('请补充制作位置的对应意图').waitFor({ timeout: 5000 })
  await button('采用所选正文').click()
  await page.getByLabel('画布保存状态').filter({ hasText: '已保存' }).waitFor()
  const saved = await send(path)
  const cards = saved.document.cards.filter(card => card.type === 'model.video')
  assert.equal(cards.length, 3)
  assert.deepEqual(cards.map(card => card.prompt?.segments?.[0]?.text?.split('\n')[1]), ['对应意图：开门', undefined, '对应意图：关门'])
  // 补足意图，同时制造尚未应用的规划变更。核对期间不允许越过配置决定。
  const reopen = async () => {
    await page.reload()
    await open()
    await button('更多制作操作').click()
    await page.getByRole('menuitem', { name: '编写提示词', exact: true }).click()
  }
  const middle = saved.document.cards[0].production_positions[1]
  middle.intent = '转身'
  middle.video_plan.config.seconds = 6
  await send(path, { request_id: crypto.randomUUID(), expected_revision: saved.revision, document: saved.document }, 'PUT')
  await reopen()
  await dialog.getByText('请先核对模型能力、参数和已有生成记录').waitFor({ timeout: 5000 })
  assert.ok(await button('采用所选正文').isDisabled())
  await button('取消').last().click()
  middle.video_plan.config.seconds = 5
  await send(path, { request_id: crypto.randomUUID(), expected_revision: (await send(path)).revision, document: saved.document }, 'PUT')
  await reopen()
  await dialog.getByText(/对应意图：转身/).waitFor({ timeout: 5000 })
  assert.equal(await dialog.getByRole('checkbox').count(), 1)
  await dialog.getByRole('button', { name: '智能编写' }).nth(1).click()
  const smart = page.getByRole('dialog', { name: '智能编写' })
  await smart.getByText(/对应意图：转身/).waitFor({ timeout: 5000 })
  await smart.getByRole('button', { name: /Close|关闭/ }).click()
  await reopen()
  await button('采用所选正文').click()
  await page.getByLabel('画布保存状态').filter({ hasText: '已保存' }).waitFor()
  const after = (await send(path)).document.cards.filter(card => card.type === 'model.video')
  assert.deepEqual(after.map(card => card.id), cards.map(card => card.id))
  assert.deepEqual(after[0], cards[0])
  assert.deepEqual(after[2], cards[2])
  assert.match(after[1].prompt.segments[0].text, /对应意图：转身/)
  const receipts = await send(controls)
  assert.deepEqual([receipts.calls, receipts.check_calls, receipts.media_calls], [[], [], []])
} finally { await cleanup() }
