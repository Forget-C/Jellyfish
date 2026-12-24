import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const { api, studio, origin, browser, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-history-', port: 4907, apiPort: 8907, env: { CHAPTER_IDENTITY_TEST: '1' },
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
    data: { id, project_id: project, title: '未改动', index: 0, raw_text: '原始章节',
      source_identities: [{ id: 'visitor', name: '访客', source: 'manual', start: 0, end: 2, excerpt: '原始', mentioned_only: true }] },
  })
  assert.ok(created.ok(), await created.text())
  const chapter = chapters + '/' + id
  const button = name => page.getByRole('button', { name, exact: true })
  const raw = page.getByRole('textbox', { name: '章节原文', exact: true })
  const title = page.getByRole('textbox', { name: '章节名称', exact: true })
  const edit = () => page.getByRole('button', { name: /未改动 · 编辑章节/ }).click()
  const url = origin + '/projects/' + project + '?tab=chapters'
  assert.ok((await page.request.patch(chapter, { data: { expected_basis_version: (await read(chapter)).basis_version, raw_text: '正式内容', source_identities: [] } })).ok())
  const writes = []
  page.on('request', request => {
    // 改稿影响预演只读，正式内容仍只允许两次显式保存。
    if (request.method() === 'POST' && new URL(request.url()).pathname === new URL(chapter).pathname + '/identity-preview') return
    if (request.url().includes('/api/') && !['GET', 'OPTIONS'].includes(request.method())) {
      writes.push(request.method() + ' ' + new URL(request.url()).pathname)
    }
  })
  await page.goto(url)
  await edit()
  await raw.fill('本地改稿')
  const compare = async () => {
    await button('版本历史').click()
    await button(/比较记录 #/).last().click({ timeout: 4000 })
  }
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const permissions = read_only => send(controls, { subject: ['default', 'admin'], read_only })
  const before = await read(chapter + '/history')
  await permissions(true)
  await compare()
  const prior = page.getByRole('textbox', { name: '记录 · 章节原文' })
  assert.equal(await prior.inputValue(), '原始章节')
  assert.equal(await prior.isEditable(), false)
  await page.getByText('保存人 · admin').waitFor()
  await prior.focus()
  await page.keyboard.press('Home')
  await page.keyboard.press('Shift+ArrowRight')
  await page.keyboard.press('Shift+ArrowRight')
  await page.keyboard.press('ControlOrMeta+c')
  const denied = page.waitForResponse(r => r.url().includes('/draft?project_id='))
  await button('放弃修改并恢复到草稿').click()
  assert.equal((await denied).status(), 403)
  assert.equal(await raw.inputValue(), '本地改稿')
  await page.getByText('项目只读，可复制自己的输入。').waitFor()
  await send(controls, { subject: ['default', 'admin'], denied_projects: [project] })
  const unavailable = await page.request.get(chapter + '/history')
  assert.equal(unavailable.status(), 403)
  assert.doesNotMatch(await unavailable.text(), /原始章节|正式内容|本地改稿/)
  await permissions(false)
  assert.deepEqual(await read(chapter + '/history'), before)
  assert.deepEqual(writes, [])
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await page.getByText('项目只读，可复制自己的输入。').waitFor({ state: 'hidden' })
  await button('取消恢复').click()
  assert.equal(await raw.inputValue(), '本地改稿')
  await title.fill('')
  await page.keyboard.press('ControlOrMeta+v')
  assert.equal(await title.inputValue(), '原始')
  await compare()
  await button('放弃修改并恢复到草稿').click()
  await page.getByRole('dialog', { name: '历史版本' }).waitFor({ state: 'hidden' })
  await page.reload()
  assert.equal(await raw.inputValue(), '原始章节')
  assert.equal(await title.inputValue(), '未改动')
  assert.equal((await read(chapter)).raw_text, '正式内容')
  await button('保存').click()
  await page.getByText('章节已保存').waitFor()
  assert.deepEqual((await read(chapter + '/history')).map(item => item.raw_text), ['原始章节', '正式内容', '原始章节'])
  assert.equal((await read(chapter)).source_identities[0].name, '访客')
  await page.setViewportSize({ width: 390, height: 840 })
  await raw.fill('先保留这一稿')
  await compare()
  await button('先保存再恢复到草稿').click({ timeout: 3000 })
  await page.getByRole('dialog', { name: '历史版本' }).waitFor({ state: 'hidden' })
  assert.equal((await read(chapter)).raw_text, '先保留这一稿')
  assert.equal(await raw.inputValue(), '原始章节')
  assert.deepEqual(writes, Array(2).fill('PATCH ' + new URL(chapter).pathname))
  if (offline) {
    const result = await page.request.get(api + '/test/runtime-controls')
    assert.ok(result.ok())
    const state = await result.json()
    assert.deepEqual(state.analysis_calls ?? [], [])
    assert.deepEqual(state.calls, [])
  }
} finally { await cleanup() }
