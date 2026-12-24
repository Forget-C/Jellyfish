import assert from 'node:assert/strict'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

const { api, studio, origin, browser, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-local-drafts-', port: 16109, apiPort: 17109, env: {},
})
try {
  const context = await browser.newContext()
  await context.addInitScript(() => { window.__ENV = { BACKEND_URL: location.origin } })
  const page = await context.newPage()
  context.setDefaultTimeout(15000)
  const offline = process.argv.includes('--no-model')
  if (offline) {
    const disabled = await page.request.put(api + '/api/v1/llm/model-settings', { data: { default_text_model_id: null } })
    assert.ok(disabled.ok(), await disabled.text())
  }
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
  const control = await page.request.post(chapters, {
    data: { id: crypto.randomUUID(), project_id: project, title: '另一章', index: 1, raw_text: '另一章原稿' },
  })
  assert.ok(control.ok(), await control.text())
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
  // 新建稿的原请求仍在途中，接管只查回执，不得重发建章或让旧失败清除续写。
  const author = await context.newPage()
  const successor = await context.newPage()
  const newDraft = async tab => {
    await tab.goto(url)
    await tab.getByRole('button', { name: /新建章节/ }).click()
  }
  const resumeDraft = async () => {
    await newDraft(successor)
    await successor.getByRole('button', { name: '续写 · 未决新稿' }).click()
  }
  await newDraft(author)
  await author.getByRole('textbox', { name: '章节名称', exact: true }).fill('未决新稿')
  await author.getByRole('textbox', { name: '章节原文' }).fill('已提交')
  await resumeDraft()
  const resumedText = successor.getByRole('textbox', { name: '章节原文' })
  assert.equal(await resumedText.isEditable(), false)
  const submission = Promise.withResolvers()
  await author.route('**/studio/chapters', route => submission.resolve(route), { times: 1 })
  await author.getByRole('button', { name: '创建并继续' }).click()
  const route = await submission.promise
  const body = route.request().postDataJSON()
  const lookups = []
  successor.on('response', r => {
    if (r.url().endsWith('/receipts/' + body.request_id)) lookups.push(r.status())
  })
  await successor.getByRole('button', { name: '接管编辑' }).click()
  await successor.getByText('提交结果待核实', { exact: true }).first().waitFor()
  await resumedText.fill('接管后继续新稿')
  assert.deepEqual(lookups, [200])
  const failed = author.waitForEvent('requestfailed', req => req.url().endsWith('/studio/chapters'))
  await route.abort('connectionreset')
  await failed
  assert.equal(await author.getByRole('textbox', { name: '章节原文' }).isEditable(), false)
  await author.close()
  await resumeDraft()
  assert.equal(await resumedText.inputValue(), '接管后继续新稿')
  await successor.getByRole('button', { name: '放弃草稿' }).click()
  await successor.getByRole('button', { name: '放弃修改并继续' }).click()
  await resumedText.waitFor({ state: 'hidden' })
  await successor.close()
  assert.equal(writes.length, 1)
  assert.ok(writes.pop().endsWith('/studio/chapters'))

  await page.goto(url)
  await edit()
  await title.fill('仅本地')
  const other = await context.newPage()
  await other.goto(url)
  await other.getByRole('button', { name: /未改动 · 编辑章节/ }).click()
  const otherRaw = other.getByRole('textbox', { name: '章节原文' })
  await otherRaw.waitFor()
  assert.equal(await otherRaw.isEditable(), false)
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  const verifyReadonly = async (tab, field, expected) => {
    await tab.bringToFront()
    assert.equal(await field.isEditable(), false)
    assert.equal(await tab.getByRole('button', { name: '保存', exact: true }).isEnabled(), false)
    assert.equal(await tab.getByRole('button', { name: '放弃草稿' }).count(), 0)
    await field.focus()
    assert.ok(await field.evaluate(element => element === document.activeElement))
    await tab.keyboard.press('ControlOrMeta+a')
    await tab.keyboard.press('ControlOrMeta+c')
    assert.equal(await tab.evaluate(() => navigator.clipboard.readText()), expected)
    await tab.keyboard.press('Backspace')
    assert.equal(await field.inputValue(), expected)
  }
  await verifyReadonly(other, otherRaw, '原始章节')
  await page.bringToFront()
  await raw.fill('接管前输入')
  // 旧窗口已按下放弃，另一窗口在鼠标松开前接管并写入。
  await button('放弃草稿').click()
  const discard = button('放弃修改并继续')
  await discard.hover()
  await page.mouse.down()
  const verified = []
  other.on('response', response => {
    if (response.url().endsWith('/users/me')) verified.push(response.status())
  })
  await other.getByRole('button', { name: '接管编辑' }).click()
  await other.waitForFunction(() => document.querySelector('textarea[aria-label="章节原文"]')?.value === '接管前输入')
  assert.deepEqual(verified, [200])
  await otherRaw.fill('最近输入')
  await button('接管编辑').waitFor()
  assert.equal(await raw.isEditable(), false)
  await page.mouse.up()
  await discard.waitFor({ state: 'hidden' })
  await page.getByRole('button', { name: /^继 *续$/ }).click()
  await raw.waitFor({ state: 'hidden' })
  await other.reload()
  assert.equal(await otherRaw.inputValue(), '最近输入')
  // 两个只读窗口竞争同一章。另一个章节仍可编辑，原窗口保留交接时的输入。
  const contender = await context.newPage()
  const separate = await context.newPage()
  await Promise.all([contender.goto(url), separate.goto(url)])
  await contender.getByRole('button', { name: /未改动 · 编辑章节/ }).click()
  await separate.getByRole('button', { name: /另一章 · 编辑章节/ }).click()
  const text = tab => tab.getByRole('textbox', { name: '章节原文' })
  const takeover = tab => tab.getByRole('button', { name: '接管编辑' })
  await takeover(contender).waitFor()
  await edit()
  await takeover(page).waitFor()
  await otherRaw.fill('竞争前最后输入')
  const contenders = [page, contender]
  const reads = []
  for (const tab of contenders) tab.on('response', response => {
    if (response.request().method() === 'GET' && response.url().endsWith('/chapters/' + id) && response.ok()) reads.push(tab)
  })
  await Promise.all(contenders.map(tab => takeover(tab).click()))
  await takeover(other).waitFor()
  await Promise.any(contenders.map(tab => tab.waitForFunction(() =>
    document.querySelector('textarea[aria-label="章节原文"]')?.value === '竞争前最后输入')))
  const owners = await Promise.all(contenders.map(tab => text(tab).isEditable()))
  assert.equal(owners.filter(Boolean).length, 1)
  const winner = contenders[owners.indexOf(true)]
  assert.ok(reads.includes(winner))
  await text(winner).fill('获胜方继续写')
  await text(separate).fill('另一章独立输入')
  await verifyReadonly(other, otherRaw, '竞争前最后输入')
  await takeover(other).click()
  await other.waitForFunction(() => document.querySelector('textarea[aria-label="章节原文"]')?.value === '获胜方继续写')
  await otherRaw.fill('最近输入')
  await verifyReadonly(winner, text(winner), '获胜方继续写')
  await contender.close()
  await button('返回').click()
  await raw.waitFor({ state: 'hidden' })
  await separate.reload()
  assert.equal(await text(separate).inputValue(), '另一章独立输入')
  await separate.close()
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
  if (offline) {
    const result = await page.request.get(api + '/test/runtime-controls')
    assert.ok(result.ok())
    const state = await result.json()
    assert.deepEqual(state.analysis_calls ?? [], [])
    assert.deepEqual(state.calls, [])
  }
} finally {
  await cleanup()
}
