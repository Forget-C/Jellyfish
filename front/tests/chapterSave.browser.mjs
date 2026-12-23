import assert from 'node:assert/strict'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

const { studio, origin, browser, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-save-', port: 4989, apiPort: 8989, env: {},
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
  const button = name => page.getByRole('button', { name, exact: true })
  const raw = page.getByRole('textbox', { name: '章节原文' })
  const title = page.getByRole('textbox', { name: '章节名称', exact: true })
  const edit = () => page.getByRole('button', { name: /未改动 · 编辑章节/ }).click()
  const url = origin + '/projects/' + project + '?tab=chapters'
  await page.goto(url)
  await edit()
  await raw.fill('本地改稿')
  const identities = [{ id: 'visitor', name: '访客', source: 'manual', start: 0, end: 2, excerpt: '原始', mentioned_only: true }]
  assert.ok((await page.request.patch(chapter, { data: { expected_basis_version: (await read(chapter)).basis_version, title: '异端标题', source_identities: identities } })).ok())
  await page.reload()
  assert.equal(await raw.inputValue(), '本地改稿')
  await page.getByText('正式章节已更新', { exact: true }).waitFor({ timeout: 4000 })
  await page.getByText('查看差异', { exact: true }).click()
  const latest = page.getByRole('region', { name: '故事身份', exact: true }).getByRole('textbox', { name: '最新' })
  assert.match(await latest.innerText(), /访客/)
  await button('保留本地修改').click()
  await button('保存').click()
  await page.getByText('章节已保存').waitFor()
  assert.equal((await read(chapter)).raw_text, '本地改稿')
  assert.equal((await read(chapter)).title, '异端标题')
  let release
  const gate = new Promise(resolve => { release = resolve })
  await page.route('**/chapters/' + id, async route => {
    const response = await route.fetch()
    await gate
    await route.fulfill({ response })
  }, { times: 1 })
  await raw.fill('已提交')
  const sent = page.waitForRequest(request => request.method() === 'PATCH')
  await button('保存').click()
  await sent
  try { await raw.fill('提交后又改了', { timeout: 2000 }) } finally { release() }
  await page.waitForResponse(response => response.request().method() === 'PATCH')
  await title.fill('继续输入')
  await page.reload()
  assert.equal(await raw.inputValue(), '提交后又改了')
  assert.equal(await title.inputValue(), '继续输入')
  assert.equal((await read(chapter)).raw_text, '已提交')
  assert.deepEqual((await read(chapter)).source_identities, [{ ...identities[0], needs_review: true }])
  await page.goto(url)
  await page.getByRole('button', { name: /新建章节/ }).click()
  await title.fill('丢失创建响应')
  await raw.fill('初稿')
  let posted
  await page.route('**/studio/chapters', async route => {
    posted = route.request().postDataJSON()
    const response = await route.fetch()
    assert.equal(response.status(), 201)
    await route.abort()
  }, { times: 1 })
  const lost = page.waitForEvent('requestfailed', request => request.method() === 'POST')
  await button('创建并继续').click()
  await lost
  await page.reload()
  await page.getByRole('button', { name: /新建章节/ }).click()
  // 重开先查原创建回执，核实期间的新输入仍归实际创建的章节。
  const resume = Promise.withResolvers()
  const lookup = page.waitForRequest(request => request.url().includes('/receipts/'), { timeout: 5000 })
  await page.route('**/receipts/' + posted.request_id, async route => {
    await resume.promise
    await route.continue()
  }, { times: 1 })
  await button('续写 · 丢失创建响应').click()
  try {
    assert.ok((await lookup).url().endsWith('/' + posted.request_id))
    assert.equal(await raw.inputValue(), '初稿')
    await raw.fill('继续写')
  } finally { resume.resolve() }
  await page.waitForURL('**&edit=' + posted.id)
  assert.equal(await raw.inputValue(), '继续写')
  assert.equal((await read(chapters + '/' + posted.id + '/history')).length, 1)
  assert.equal((await read(chapters + '?project_id=' + project)).items.filter(item => item.title === '丢失创建响应').length, 1)
  const savedPath = chapters + '/' + posted.id
  await page.route('**/chapters/' + posted.id, async route => {
    const response = await route.fetch()
    assert.equal(response.status(), 200)
    await route.abort()
  }, { times: 1 })
  const dropped = page.waitForEvent('requestfailed', request => request.method() === 'PATCH')
  await button('保存').click()
  await dropped
  await raw.fill('保存响应丢失后续写')
  const query = page.waitForRequest(request => request.url().includes('/receipts/'), { timeout: 5000 })
  await page.reload()
  await query
  assert.equal(await raw.inputValue(), '保存响应丢失后续写')
  await button('保存').click()
  await page.getByText('章节已保存').waitFor()
  assert.deepEqual((await read(savedPath + '/history')).map(item => item.raw_text), ['保存响应丢失后续写', '继续写', '初稿'])
} finally { await cleanup() }
