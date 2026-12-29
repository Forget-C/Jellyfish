import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
import { startAssistant } from './appearanceAssistant.browser-helpers.mjs'

const db = new URL(process.env.CANVAS_BROWSER_DATABASE_URL)
assert.equal(db.protocol, 'mysql+aiomysql:')
assert.equal(db.hostname, '127.0.0.1')
assert.match(db.pathname, /^\/jellyfish_check_\w+$/)
const received = []
const provider = await startAssistant((messages, turn) => {
  received.push(messages)
  if (turn[0]?.content === '讨论草稿') {
    return turn.some(item => item.tool_call_id === 'detail')
      ? { role: 'assistant', content: '已读取制作。' }
      : { role: 'assistant', tool_calls: [{ id: 'detail', type: 'function', index: 0,
          function: { name: 'read_canvas', arguments: JSON.stringify({ view: 'detail' }) } }] }
  }
})
const { api, studio, origin, browser, device, cleanup, output } = await chapterDeliveryRuntime({
  prefix: 'assistant-draft-', port: 48212, apiPort: 47212, env: {
    CANVAS_BROWSER_ASSISTANT_PROVIDER: provider.url, CANVAS_ASSISTANT_FRAME: '1', CANVAS_DIRECT_CHECK: '1',
    CANVAS_BROWSER_SCENE_STORYBOARD: '1', CHAPTER_IDENTITY_TEST: '1',
    CANVAS_FREE_TRIAL_IMAGES: '1', CANVAS_BROWSER_STORYBOARD_VIDEO_FIXTURE: '1',
  },
}).catch(error => { provider.close(); throw error })
try {
  console.log(output)
  const context = await browser.newContext()
  await context.addInitScript(() => { window.__ENV = { BACKEND_URL: window.location.origin } })
  context.setDefaultTimeout(15000)
  const page = await context.newPage()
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
  const observer = await device()
  await observer.goto(origin)
  const peer = storyboardRequests(observer, api + '/test/runtime-controls').send
  await page.goto(origin + '/canvases/' + canvas.id)
  const button = name => page.getByRole('button', { name, exact: true })
  await page.locator('[data-card-id="morning"]').first().click()
  await button('编辑提示词').click()
  const editor = page.getByRole('textbox', { name: '模型正文', exact: true })
  await editor.fill('雨后的清晨')
  await button('打开画布助手').click()
  const panel = page.getByRole('complementary', { name: '画布助手' })
  await panel.getByText(/本机草稿.*morning/).waitFor({ timeout: 5000 })
  assert.match(await panel.innerText(), /已保存.*晨光/)
  assert.match(await panel.innerText(), /草稿.*雨后的清晨/)
  await panel.getByRole('textbox', { name: '给画布助手发消息' }).fill('讨论草稿')
  await button('发送消息').click()
  await completed(canvas.id, 0)
  assert.match(JSON.stringify(received.at(-1)), /雨后的清晨/)
  assert.equal((await peer(url)).document.cards[0].prompt.segments[0].text, '晨光')
  const reader = await context.newPage()
  await reader.goto(page.url())
  await reader.getByText('此画布当前只读', { exact: true }).waitFor()
  await reader.locator('[data-card-id="morning"]').first().click()
  assert.equal(await reader.getByRole('textbox', { name: '模型正文', exact: true }).textContent(), '晨光')
  assert.ok(await reader.getByRole('button', { name: '预检运行', exact: true }).isDisabled())
  await reader.close()
  const prompts = async () => (await send(api + '/test/runtime-controls')).media_calls.map(call => call.body.prompt)
  const path = '**/generation-canvases/' + canvas.id + '*'
  await page.route(path, route => route.request().method() === 'PUT' ? route.abort() : route.continue())
  const failed = page.waitForEvent('requestfailed', request => request.method() === 'PUT' && request.url().includes(canvas.id))
  await button('保存修改').click()
  await failed
  await page.getByRole('status', { name: '画布保存状态' }).filter({ hasText: '待保存' }).waitFor()
  assert.equal(await editor.textContent(), '雨后的清晨')
  assert.match(await panel.innerText(), /已保存.*晨光/)
  assert.match(await panel.innerText(), /草稿.*雨后的清晨/)
  await panel.getByText(/保存未确认/).waitFor()
  assert.ok(await button('预检运行').isDisabled())
  assert.deepEqual(await prompts(), [])
  assert.deepEqual((await peer(url + '/runtime')).runs, [])
  await page.unroute(path)
  await button('保存画布').click()
  await page.getByRole('status', { name: '画布保存状态' }).filter({ hasText: '已保存' }).waitFor()
  assert.equal((await peer(url)).document.cards[0].prompt.segments[0].text, '雨后的清晨')
  await button('预检运行').click()
  await page.getByRole('dialog', { name: '运行预检' }).getByRole('button', { name: /^(?:仍然)?生成图片$/ }).click()
  for (let i = 0; i < 100; i++) {
    if ((await peer(url + '/runtime')).runs[0]?.lifecycle === 'finished') break
    await page.waitForTimeout(150)
  }
  assert.equal((await peer(url + '/runtime')).runs[0].nodes[0].status, 'succeeded')
  assert.deepEqual(await prompts(), ['雨后的清晨'])
  await button('编辑提示词').click()
  await editor.fill('取消的输入')
  await panel.getByText(/草稿.*取消的输入/).waitFor({ timeout: 3000 })
  await button('取消编辑').click()
  assert.equal(await editor.textContent(), '雨后的清晨')
  await button('编辑提示词').click()
  await editor.fill('保留的本机稿')
  const remote = await peer(url)
  remote.document.cards[0].prompt.segments[0].text = '异端新稿'
  await peer(url, { request_id: crypto.randomUUID(), expected_revision: remote.revision, document: remote.document }, 'PUT')
  await button('保存修改').click()
  await page.getByRole('status', { name: '画布保存状态' }).filter({ hasText: '修订冲突' }).waitFor()
  await panel.getByText(/已保存.*异端新稿/).waitFor()
  assert.equal(await editor.textContent(), '保留的本机稿')
  assert.match(await panel.innerText(), /草稿.*保留的本机稿/)
  assert.equal((await peer(url)).document.cards[0].prompt.segments[0].text, '异端新稿')
  assert.ok(await button('预检运行').isDisabled())
  assert.deepEqual(await prompts(), ['雨后的清晨'])
  assert.equal((await peer(url + '/runtime')).runs.length, 1)
  console.log('草稿与正式提交通过', canvas.id)
} finally {
  provider.close()
  await cleanup()
}
