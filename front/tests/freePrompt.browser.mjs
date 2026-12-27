import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
import { startAssistant } from './appearanceAssistant.browser-helpers.mjs'

const alternatives = process.argv.includes('--alternatives')
const requests = []
const release = Promise.withResolvers()
const started = Promise.withResolvers()
const assistant = await startAssistant(async (messages, turn) => {
  if (requests.length === 3) { started.resolve(); await release.promise }
  requests.push(JSON.stringify(messages))
  const tools = turn.filter(m => m.role === 'tool')
  if (tools.length >= 2) return { role: 'assistant', content: requests.length > 3 ? '已准备迟到候选' : '已准备雨夜初稿' }
  const name = tools.length ? 'preview_canvas_changes' : 'read_canvas'
  const args = tools.length ? { groups: [{ title: '自由初稿', changes: [{
    kind: 'edit_field', change: { card_id: 'free', target: { kind: 'model_prompt_segment', segment_id: 'body', basis_ids: [] }, text: '雨夜的街道' },
  }] }] } : {}
  if (alternatives && tools.length && requests.length <= 3) {
    const second = structuredClone(args.groups[0])
    second.title = '空稿备选'
    second.changes[0].change.text = '雨夜的河堤'
    args.groups.push(second)
  }
  return { role: 'assistant', tool_calls: [{ id: name, type: 'function', index: 0, function: { name, arguments: JSON.stringify(args) } }] }
})
const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 's10a-free-prompt-', port: 19327, apiPort: 18327, env: { CANVAS_BROWSER_ASSISTANT_PROVIDER: assistant.url, CHAPTER_IDENTITY_TEST: '1', CANVAS_BROWSER_STORYBOARD_VIDEO_FIXTURE: '1' },
}).catch(error => { assistant.close(); throw error })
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
  const clip = { id: 'free', type: 'model.video', model_id: 'story-video-model' }
  await send(path, { request_id: crypto.randomUUID(), expected_revision: 0, document: { ...document, cards: [...document.cards, clip] } }, 'PUT')
  await page.goto(origin + '/projects/canvas-project/chapters/retained/canvases/' + id)
  await page.locator('article[data-card-id="free"]').click()
  const button = name => page.getByRole('button', { name, exact: true })
  await button('提示词操作').click()
  await page.getByRole('menuitem', { name: '智能编写' }).click({ timeout: 5000 })
  await page.getByRole('textbox', { name: '本次生成建议' }).fill('采用雨夜')
  await button('开始编写').click()
  const panel = page.getByRole('complementary', { name: '画布助手' })
  const approve = panel.getByRole('button', { name: '同意', exact: true })
  await approve.waitFor()
  const editor = page.getByRole('textbox', { name: '模型正文', exact: true })
  assert.equal(await editor.textContent(), '')
  if (alternatives) {
    assert.ok(await approve.isDisabled())
    await panel.getByRole('radio', { name: '空稿备选' }).check()
  }
  await approve.click()
  await editor.filter({ hasText: alternatives ? '雨夜的河堤' : '雨夜的街道' }).waitFor()
  assert.equal(requests.length, 3)
  assert.ok(requests.every(item => item.includes('采用雨夜') && !item.includes('月下雨停')))
  await button('撤销操作').click()
  assert.equal(await editor.textContent(), '')
  await page.getByRole('status', { name: '画布保存状态' }).filter({ hasText: '已保存' }).waitFor()
  const saved = await send(path)
  assert.equal(saved.document.cards.find(card => card.id === 'free').prompt.segments.length, 0)
  await button('关闭画布助手').click()
  await button('提示词操作').click()
  await page.getByRole('menuitem', { name: '智能编写' }).click()
  const suggestion = page.getByRole('textbox', { name: '本次生成建议' })
  assert.equal(await suggestion.inputValue(), '采用雨夜')
  await suggestion.fill('保留街道')
  await button('开始编写').click()
  await panel.waitFor()
  await started.promise
  await editor.click()
  await button('编辑提示词').click()
  await editor.click()
  const rect = await editor.boundingBox()
  assert.ok(rect.x + rect.width <= (await panel.boundingBox()).x)
  await editor.fill('手写街道')
  await editor.blur()
  await button('保存修改').click()
  assert.equal(await editor.textContent(), '手写街道')
  release.resolve()
  await panel.getByText('已准备迟到候选', { exact: true }).waitFor()
  assert.equal(await editor.textContent(), '手写街道')
  await page.getByRole('status', { name: '画布保存状态' }).filter({ hasText: '已保存' }).waitFor()
  const latest = await send(path)
  assert.equal(latest.document.cards.find(card => card.id === 'free').prompt.segments[0].text, '手写街道')
  assert.equal(requests.length, 6)
  const receipts = await send(controls)
  assert.deepEqual([receipts.check_calls, receipts.media_calls], [[], []])
  console.log('Free prompt passed', id)
} finally { release.resolve(); assistant.close(); await cleanup() }
