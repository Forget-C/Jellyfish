import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
import { openCanvasCard } from './generationCanvasWorkbench.browser-helpers.mjs'

const { api, studio, origin, browser, cleanup } = await chapterDeliveryRuntime({
  prefix: 'canvas-conflict-', port: 19385, apiPort: 18385, env: { CHAPTER_IDENTITY_TEST: '1' },
})
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  await context.addInitScript(() => { window.__ENV = { BACKEND_URL: window.location.origin } })
  context.setDefaultTimeout(15000)
  const page = await context.newPage()
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const submissions = []
  page.on('request', request => {
    if (request.method() === 'POST' && request.url().includes('/generation-canvases/')) submissions.push(request.url())
  })
  const base = studio + '/generation-canvases'
  const canvas = await send(base, { name: '独立试拍' })
  const endpoint = base + '/' + canvas.id
  const update = async text => {
    const { revision, document } = await send(endpoint)
    await send(endpoint, { request_id: crypto.randomUUID(), expected_revision: revision,
      document: { ...document, cards: [{ id: 'note', type: 'content.text', text }] } }, 'PUT')
  }
  await update('初稿')
  await page.goto(origin + '/canvases/' + canvas.id)
  await openCanvasCard(page, 'note')
  const input = page.getByRole('textbox', { name: '文本内容', exact: true })
  await page.mouse.wheel(0, 200)
  assert.equal(await page.getByRole('button', { name: '撤销操作', exact: true }).isDisabled(), true)
  assert.equal((await send(endpoint)).revision, 1)
  await update('远端甲')
  const localText = '本机乙\n'.repeat(12) + '本机尾行'
  await input.fill(localText)
  const dialog = page.getByRole('dialog', { name: '核对画布内容' })
  await dialog.waitFor()
  page.once('dialog', prompt => prompt.accept())
  await page.reload()
  await page.getByRole('button', { name: '恢复本地内容' }).click()
  const local = dialog.getByRole('region', { name: '本地内容' })
  const server = dialog.getByRole('region', { name: '服务器内容' })
  assert.match(await local.innerText(), /本机乙/)
  assert.match(await server.innerText(), /远端甲/)
  await local.getByRole('button', { name: '展开正文' }).click()
  assert.match(await local.innerText(), /本机尾行/)
  const snapshot = local.getByText('查看完整画布数据')
  await snapshot.click()
  assert.equal((await local.innerText()).match(/本机尾行/g)?.length, 1)
  await local.getByText('返回正文对比').click()
  await local.getByRole('button', { name: '展开正文' }).waitFor()
  // 已经恢复但还未选择时，关闭页面不能自动把本地稿认作基于新修订的编辑。
  page.once('dialog', prompt => prompt.accept())
  await page.goto('about:blank')
  const other = await context.newPage()
  await send(controls, { subject: ['default', 'library-manager'] })
  await other.goto(origin + '/canvases/' + canvas.id)
  await openCanvasCard(other, 'note')
  assert.equal(await other.getByRole('textbox', { name: '文本内容', exact: true }).inputValue(), '远端甲')
  assert.equal(await other.getByRole('dialog', { name: '核对画布内容' }).count(), 0)
  for (const tenant of ['other', 'default']) {
    await send(controls, { subject: [tenant, 'admin'] })
    const separate = await send(base, { name: '独立试拍' })
    const url = base + '/' + separate.id
    await send(url, { request_id: crypto.randomUUID(), expected_revision: separate.revision,
      document: { ...separate.document, cards: [{ id: 'note', type: 'content.text', text: tenant }] } }, 'PUT')
    await other.goto(origin + '/canvases/' + separate.id)
    await openCanvasCard(other, 'note')
    const field = other.getByRole('textbox', { name: '文本内容', exact: true })
    assert.equal(await field.inputValue(), tenant)
    await field.fill(tenant + '另稿')
    await other.getByRole('status', { name: '画布保存状态' }).filter({ hasText: '已保存' }).waitFor()
    assert.equal((await send(url)).document.cards[0].text, tenant + '另稿')
  }
  await other.close()
  await send(controls, { subject: ['default', 'admin'] })
  await page.goto(origin + '/canvases/' + canvas.id)
  await page.getByRole('button', { name: '恢复本地内容' }).click()
  await dialog.getByRole('button', { name: '保留本地并以最新修订保存' }).waitFor()
  await update('远端丙')
  const keep = dialog.getByRole('button', { name: '保留本地并以最新修订保存' })
  await keep.click()
  await server.filter({ hasText: '远端丙' }).waitFor()
  assert.equal((await send(endpoint)).document.cards[0].text, '远端丙')
  await keep.click()
  await dialog.waitFor({ state: 'hidden' })
  await page.getByRole('status', { name: '画布保存状态' }).filter({ hasText: '已保存' }).waitFor()
  assert.equal((await send(endpoint)).document.cards[0].text, localText)
  await openCanvasCard(page, 'note')
  await page.evaluate(() => {
    Storage.prototype.setItem = () => { throw new DOMException('Full', 'QuotaExceededError') }
  })
  const gate = Promise.withResolvers()
  const received = Promise.withResolvers()
  await page.route('**/generation-canvases/' + canvas.id + '*', async route => {
    if (route.request().method() !== 'PUT' || route.request().postDataJSON().document.cards[0].text !== '第一稿') return route.continue()
    const response = await route.fetch()
    received.resolve(response.status())
    await gate.promise
    await route.fulfill({ response })
  })
  await input.fill('第一稿')
  await page.getByText('浏览器存储不可用，本地恢复保护失败；请保存后再离开').waitFor()
  assert.equal(await received.promise, 200)
  await input.fill('回执前改稿')
  gate.resolve()
  await page.getByRole('status', { name: '画布保存状态' }).filter({ hasText: '已保存' }).waitFor()
  assert.equal((await send(endpoint)).document.cards[0].text, '回执前改稿')
  assert.deepEqual(submissions, [])
} finally {
  await cleanup()
}
