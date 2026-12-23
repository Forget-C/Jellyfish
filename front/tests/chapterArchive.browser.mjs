import assert from 'node:assert/strict'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

const { studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-archive-', port: 16104, apiPort: 17104, env: {},
})
try {
  const page = await device()
  const project = 'canvas-project'
  const url = origin + '/projects/' + project + '?tab=chapters'
  const chapters = studio + '/chapters'
  const button = name => page.getByRole('button', { name, exact: true })
  const title = page.getByRole('textbox', { name: '章节名称', exact: true })
  const raw = page.getByRole('textbox', { name: '章节原文', exact: true })
  const status = text => page.getByText(text, { exact: true }).first().waitFor({ timeout: 3000 })
  await page.goto(url)
  await page.getByRole('button', { name: /新建章节/ }).click()
  await title.fill('空章')
  await status('未保存')
  const read = async path => {
    const response = await page.request.get(path)
    assert.ok(response.ok(), await response.text())
    return (await response.json()).data
  }
  const list = () => read(chapters + '?page_size=100&project_id=' + project)
  const submit = async (create, code) => {
    const method = create ? 'POST' : 'PATCH'
    const path = create ? '**/studio/chapters' : '**/studio/chapters/*'
    const gate = Promise.withResolvers()
    await page.route(path, async route => {
      await gate.promise
      await route.fallback()
    }, { times: 1 })
    const response = page.waitForResponse(r => r.request().method() === method &&
      (create ? r.url().endsWith('/studio/chapters') : r.url().endsWith('/' + id)))
    try {
      await button(create ? '创建并继续' : '保存').click()
      await status(create ? '创建中' : '保存中')
    } finally { gate.resolve() }
    const result = await response
    assert.equal(result.status(), code, await result.text())
    if (code === 409) await status(create ? '创建失败' : '保存失败')
    else if (create) await page.waitForURL(url => url.searchParams.has('edit') || url.searchParams.has('canvases'))
    else await status('已保存')
    return result
  }
  const before = await list()
  const id = (await (await submit(true, 201)).json()).data.id
  const chapter = chapters + '/' + id
  const history = () => read(chapter + '/history')
  const check = async (name, text, older) => {
    const records = await history()
    assert.deepEqual(records.slice(1), older)
    const { id: recordId, saved_at, saved_by, initiated_by, decided_by, restored_from, ...content } = records[0]
    assert.equal(saved_by, 'admin')
    assert.ok(recordId && saved_at)
    assert.deepEqual(content, { title: name, raw_text: text, condensed_text: '', source_explanations: [],
      understanding: null, manual_decisions: [] })
    const current = await read(chapter)
    for (const [key, value] of Object.entries(content)) assert.deepEqual(current[key], value)
    const result = await list()
    assert.equal(result.items.length, before.items.length + 1)
    assert.deepEqual(result.items.filter(item => item.id === id).map(item => item.title), [name])
    return records
  }
  const first = await check('空章', '', [])
  const open = async name => {
    await page.goto(url)
    await page.getByRole('button', { name: name + ' · 编辑章节' }).click()
    await status('已保存')
  }
  await open('空章')
  await title.fill('渡口')
  await submit(false, 200)
  const second = await check('渡口', '', first)
  await raw.fill('雨停了。\n渡船靠岸。')
  await submit(false, 200)
  const third = await check('渡口', '雨停了。\n渡船靠岸。', second)
  const saved = await read(chapter)
  const writes = []
  const track = request => {
    if (request.url().includes('/api/') && !['GET', 'OPTIONS'].includes(request.method())) writes.push(request.url())
  }
  page.on('request', track)
  await open('渡口')
  await raw.selectText()
  await button('故事理解').click()
  await button('编辑原文').click()
  await button('版本历史').click()
  await button(/比较记录 #/).last().click()
  await button('取消恢复').click()
  assert.deepEqual(await read(chapter), saved)
  page.off('request', track)
  assert.deepEqual(writes, [])
  assert.ok(await button('保存').isDisabled())
  const same = await page.request.patch(chapter, { data: { expected_basis_version: saved.basis_version,
    title: '渡口', raw_text: '雨停了。\n渡船靠岸。' } })
  assert.ok(same.ok(), await same.text())
  assert.deepEqual(await history(), third)

  // 另一位作者先保存，本地仍基于旧版本。
  await raw.fill('船未靠岸。')
  const other = await page.request.patch(chapter, { data: { expected_basis_version: saved.basis_version, title: '旧渡口' } })
  assert.ok(other.ok(), await other.text())
  const fourth = await check('旧渡口', saved.raw_text, third)
  await submit(false, 409)
  assert.equal(await raw.inputValue(), '船未靠岸。')
  assert.equal(await title.inputValue(), '渡口')
  assert.deepEqual(await check('旧渡口', saved.raw_text, third), fourth)

  await page.goto(url)
  await page.getByRole('button', { name: /新建章节/ }).click()
  await title.fill('后记')
  await raw.fill('暮色降临。')
  // 另一份创建抢先占用同一序号，原始请求不做任何改写。
  await page.route('**/studio/chapters', async route => {
    const { index } = route.request().postDataJSON()
    const rival = await page.request.post(chapters, { data: { id: crypto.randomUUID(), project_id: project, index, title: '插章' } })
    assert.equal(rival.status(), 201, await rival.text())
    await route.fallback()
  }, { times: 1 })
  const failed = await submit(true, 409)
  const rejected = chapters + '/' + failed.request().postDataJSON().id
  assert.equal((await page.request.get(rejected)).status(), 404)
  assert.equal((await page.request.get(rejected + '/history')).status(), 404)
  assert.equal(await title.inputValue(), '后记')
  assert.equal(await raw.inputValue(), '暮色降临。')
  const final = await list()
  assert.equal(final.items.length, before.items.length + 2)
  assert.equal(final.items.filter(item => item.title === '插章').length, 1)
  assert.ok(!final.items.some(item => item.title === '后记'))
  assert.deepEqual(await history(), fourth)

  await page.getByRole('button', { name: '核实创建结果', exact: true }).click()
  const retry = await submit(true, 201)
  const created = (await retry.json()).data
  assert.equal(created.id, failed.request().postDataJSON().id)
  assert.equal((await list()).items.length, before.items.length + 3)
  const path = chapters + '/' + created.id
  const records = await read(path + '/history')
  assert.equal(records.length, 1)
  for (const item of [created, await read(path), records[0]]) {
    assert.equal(item.title, '后记')
    assert.equal(item.raw_text, '暮色降临。')
  }
} finally { await cleanup() }
