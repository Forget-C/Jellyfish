import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 's10a-prompt-body-', port: 19322, apiPort: 18322, env: { CHAPTER_IDENTITY_TEST: '1', CANVAS_BROWSER_STORYBOARD_VIDEO_FIXTURE: '1' },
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
  const shot = { id: 'rain', type: 'direction.shot', name: '雨停', productions: [{ model_card_id: 'clip', role: 'segment' }] }
  const text = '雨停后，人物穿过长廊。'.repeat(100)
  const clip = { id: 'clip', type: 'model.video', model_id: 'story-video-model', prompt: { segments: [{ id: 'body', kind: 'text', text }] } }
  await send(path, { request_id: crypto.randomUUID(), expected_revision: 0, document: { ...document, cards: [...document.cards, shot, clip, { ...clip, id: 'free' }] } }, 'PUT')
  await page.goto(origin + '/projects/canvas-project/chapters/retained/canvases/' + id)
  await page.locator('article[data-card-id="clip"]').click()
  const editor = page.getByRole('textbox', { name: '模型正文', exact: true })
  const button = name => page.getByRole('button', { name, exact: true })
  assert.equal(await editor.getAttribute('contenteditable'), 'false')
  assert.ok(await editor.evaluate(el => el.scrollHeight > el.clientHeight))
  await page.getByRole('region', { name: '关联区' }).getByText(/雨停.*制作片段/).waitFor()
  await button('提示词操作').click()
  await page.getByRole('menuitem', { name: '查看完整执行提示词' }).click()
  const preview = page.getByRole('dialog', { name: '完整执行提示词' })
  await preview.getByText(/雨停后，人物穿过长廊/).first().waitFor()
  await preview.getByRole('button', { name: /Close|关闭/ }).click()
  await button('编辑提示词').click()
  await button('继续编辑').click()
  await editor.fill('不应发出')
  assert.ok(await button('预检运行').isDisabled())
  await button('取消编辑').click()
  assert.equal(await editor.textContent(), text)
  await button('编辑提示词').click()
  await editor.fill('雨停后回望')
  await button('保存修改').click()
  await page.getByRole('status', { name: '画布保存状态' }).filter({ hasText: '已保存' }).waitFor()
  await button('撤销操作').click()
  assert.equal(await editor.textContent(), text)
  await button('重做操作').click()
  assert.equal(await editor.textContent(), '雨停后回望')
  await page.getByRole('status', { name: '画布保存状态' }).filter({ hasText: '已保存' }).waitFor()
  await page.locator('article[data-card-id="free"]').press('Enter')
  assert.equal(await editor.getAttribute('contenteditable'), 'true')
  await send(controls, { subject: ['default', 'reader'] })
  const other = await device({ viewport: { width: 390, height: 844 } })
  const saved = await storyboardRequests(other, controls).send(path)
  assert.equal(saved.document.cards.find(card => card.id === 'clip').prompt.segments[0].text, '雨停后回望')
  assert.equal(saved.document.cards.find(card => card.id === 'rain').name, '雨停')
  assert.equal(saved.document.cards.find(card => card.id === 'free').prompt.segments[0].text, text)
  await other.goto(page.url())
  await other.locator('article[data-card-id="clip"]').press('Enter')
  await other.getByRole('textbox', { name: '模型正文' }).filter({ hasText: '雨停后回望' }).waitFor()
  await other.getByRole('button', { name: '提示词操作' }).waitFor()
  const receipts = await send(controls)
  assert.deepEqual([receipts.calls, receipts.check_calls, receipts.media_calls], [[], [], []])
  console.log('Prompt body passed', id)
} finally { await cleanup() }
