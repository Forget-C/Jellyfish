import assert from 'node:assert/strict'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

const { studio, origin, browser, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-local-drafts-', port: 4987, apiPort: 8987, env: {},
})
try {
  const context = await browser.newContext()
  await context.addInitScript(() => { window.__ENV = { BACKEND_URL: location.origin } })
  const page = await context.newPage()
  context.setDefaultTimeout(15000)
  const chapters = studio + '/chapters'
  const project = 'canvas-project'
  const id = crypto.randomUUID()
  const read = async url => {
    const response = await context.request.get(url)
    assert.ok(response.ok(), await response.text())
    return (await response.json()).data
  }
  const created = await page.request.post(chapters, {
    data: { id, project_id: project, title: '未改动', index: 0, raw_text: '原始章节' },
  })
  assert.ok(created.ok(), await created.text())
  const chapter = chapters + '/' + id
  const list = chapters + '?project_id=' + project
  const initialCount = (await read(list)).pagination.total
  const before = await read(chapter)
  const history = await read(chapter + '/history')
  assert.equal(history.length, 1)
  const writes = []
  context.on('request', request => {
    if (request.url().includes('/api/') && request.method() !== 'GET') writes.push(request.url())
  })
  const button = name => page.getByRole('button', { name, exact: true })
  const raw = page.getByRole('textbox', { name: '章节原文' })
  const title = page.getByRole('textbox', { name: '章节名称', exact: true })
  const edit = () => page.getByRole('button', { name: /未改动 · 编辑章节/ }).click()
  const url = origin + '/projects/' + project + '?tab=chapters'
  await page.goto(url)
  await edit()
  await title.fill('仅本地')
  const other = await context.newPage()
  await other.goto(url)
  await other.getByRole('button', { name: /未改动 · 编辑章节/ }).click()
  const otherRaw = other.getByRole('textbox', { name: '章节原文' })
  await otherRaw.waitFor()
  assert.equal(await otherRaw.isEditable(), false)
  await raw.fill('接管前输入')
  // 旧窗口已按下放弃，另一窗口在鼠标松开前接管并写入。
  await button('放弃草稿').click()
  const discard = button('放弃修改并继续')
  await discard.hover()
  await page.mouse.down()
  await other.getByRole('button', { name: '接管编辑' }).click()
  await other.waitForFunction(() => document.querySelector('textarea[aria-label="章节原文"]')?.value === '接管前输入')
  await otherRaw.fill('最近输入')
  await button('接管编辑').waitFor()
  assert.equal(await raw.isEditable(), false)
  await page.mouse.up()
  await discard.waitFor({ state: 'hidden' })
  await page.getByRole('button', { name: /^继 *续$/ }).click()
  await raw.waitFor({ state: 'hidden' })
  await other.reload()
  assert.equal(await otherRaw.inputValue(), '最近输入')
  await other.close()
  await edit()
  assert.equal(await raw.inputValue(), '最近输入')
  assert.equal(await title.inputValue(), '仅本地')
  const leave = async action => {
    if (action === '暂时离开') await page.keyboard.press('Escape')
    else {
      await button('放弃草稿').click()
      await button(action).click({ timeout: 3000 })
    }
    await raw.waitFor({ state: 'hidden' })
  }
  await leave('暂时离开')
  const start = () => page.getByRole('button', { name: /新建章节/ }).click()
  await start()
  await title.fill('第一份')
  await raw.fill('甲')
  await page.reload()
  await start()
  const independent = await context.newPage()
  await independent.goto(url)
  await independent.getByRole('button', { name: /新建章节/ }).click()
  await independent.getByRole('button', { name: '续写 · 第一份' }).click()
  const independentRaw = independent.getByRole('textbox', { name: '章节原文' })
  await independentRaw.fill('甲续写')
  await title.fill('第二份')
  await raw.fill('乙')
  assert.equal(await independentRaw.isEditable(), true)
  await independent.close()
  await leave('暂时离开')
  await start()
  await button('续写 · 第一份').click()
  assert.equal(await raw.inputValue(), '甲续写')
  await leave('放弃修改并继续')
  await start()
  await button('续写 · 第二份').waitFor()
  assert.equal(await button('续写 · 第一份').count(), 0)
  await button('续写 · 第二份').click()
  assert.equal(await raw.inputValue(), '乙')
  await leave('放弃修改并继续')
  await edit()
  assert.equal(await raw.inputValue(), '最近输入')
  await leave('放弃修改并继续')
  await edit()
  assert.equal(await raw.inputValue(), '原始章节')
  await raw.fill('中断前输入')
  const reopened = await context.newPage()
  await page.close()
  await reopened.goto(url)
  await reopened.getByRole('button', { name: /未改动 · 编辑章节/ }).click()
  const field = reopened.getByRole('textbox', { name: '章节原文' })
  assert.equal(await field.inputValue(), '中断前输入')
  await reopened.evaluate(() => {
    Storage.prototype.setItem = () => { throw new DOMException('Quota exceeded', 'QuotaExceededError') }
  })
  await field.fill('暂存失败仍可编辑')
  await reopened.getByText(/浏览器暂存失败/).waitFor({ timeout: 2000 })
  await reopened.keyboard.press('Escape')
  await reopened.getByRole('button', { name: '取消，继续编辑' }).click()
  assert.equal(await field.inputValue(), '暂存失败仍可编辑')
  assert.equal((await read(list)).pagination.total, initialCount)
  assert.deepEqual(await read(chapter), before)
  assert.deepEqual(await read(chapter + '/history'), history)
  assert.deepEqual(writes, [])
  await reopened.close()

  // 后端已经写入，旧窗口收到回执时，新窗口已接管并继续输入。
  const first = await context.newPage()
  const next = await context.newPage()
  for (const tab of [first, next]) {
    await tab.goto(url)
    await tab.getByRole('button', { name: /未改动 · 编辑章节/ }).click()
    await tab.getByRole('textbox', { name: '章节原文' }).waitFor()
  }
  const received = Promise.withResolvers()
  const release = Promise.withResolvers()
  await first.route('**/chapters/' + id, async route => {
    if (route.request().method() !== 'PATCH') return route.continue()
    const response = await route.fetch()
    received.resolve(response.ok())
    await release.promise
    await route.fulfill({ response })
  })
  await first.getByRole('button', { name: '保存', exact: true }).click()
  assert.ok(await received.promise)
  await next.getByRole('button', { name: '接管编辑' }).click()
  const latest = next.getByRole('textbox', { name: '章节原文' })
  await latest.fill('接管后继续写')
  const receipt = first.waitForResponse(response => response.request().method() === 'PATCH')
  release.resolve()
  await receipt
  await first.getByRole('button', { name: '接管编辑' }).waitFor()
  await first.keyboard.press('Escape')
  await first.getByRole('textbox', { name: '章节原文' }).waitFor({ state: 'hidden' })
  await next.reload()
  assert.equal(await latest.inputValue(), '接管后继续写')
  assert.equal((await read(chapter)).raw_text, '中断前输入')
} finally {
  await cleanup()
}
