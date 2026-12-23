import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'chapter-access-', port: 19219, apiPort: 18219, env: { CHAPTER_IDENTITY_TEST: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const subject = user => send(controls, { subject: ['default', user] })
  const url = origin + '/projects/canvas-project?tab=chapters'
  const textbox = name => page.getByRole('textbox', { name, exact: true })
  const start = () => page.getByRole('button', { name: /新建章节/ }).click()
  const raw = textbox('章节原文')
  const submit = () => page.waitForResponse(r => r.url().endsWith('/studio/chapters') && r.request().method() === 'POST')
  await subject('reader')
  await page.goto(url)
  await start()
  await page.getByText('无权新建章节').waitFor()
  assert.equal(await raw.count(), 0)
  const drafts = new Set()
  for (const mode of ['从创意开始', '已有章节内容']) {
    await subject('admin')
    await page.goto(url)
    await start()
    await page.getByRole('radio', { name: mode }).check()
    await textbox('章节名称').fill('同名稿')
    if (mode === '从创意开始') await textbox('最初创意').fill('未采用创意')
    await raw.fill('正式候选' + mode)
    await page.getByText(/已暂存到本浏览器/).waitFor()
    // 同一发起人降为只读时可复制自己的输入，换人由 pageAccess 覆盖。
    await send(controls, { subject: ['default', 'admin'], read_only: true })
    const response = submit()
    await page.getByRole('button', { name: '创建并继续' }).click()
    if (mode === '从创意开始') await page.getByRole('button', { name: '确认创建' }).click()
    const denied = await response
    assert.equal(denied.status(), 403)
    const { id } = denied.request().postDataJSON()
    drafts.add(id)
    assert.equal((await page.request.get(studio + '/chapters/' + id)).status(), 404)
    assert.equal(await raw.inputValue(), '正式候选' + mode)
  }
  assert.equal(drafts.size, 2)
  await subject('reader')
  await page.goto(url + '&newDraft=' + [...drafts][0])
  await page.getByText('无权新建章节').waitFor()
  assert.equal(await raw.count(), 0)
  await subject('admin')
  await page.reload()
  assert.equal(await textbox('最初创意').inputValue(), '未采用创意')
  await page.getByRole('button', { name: '核实创建结果' }).click()
  await page.getByText('未查到创建回执，请重新创建。').waitFor()
  const response = submit()
  await page.getByRole('button', { name: '创建并继续' }).click()
  await page.getByRole('button', { name: '确认创建' }).click()
  const created = await response
  assert.equal(created.status(), 201)
  const chapter = (await created.json()).data
  assert.equal(chapter.id, [...drafts][0])
  await subject('reader')
  const shared = await send(studio + '/chapters/' + chapter.id)
  assert.equal(shared.raw_text, '正式候选从创意开始')
  assert.doesNotMatch(JSON.stringify(shared), /未采用创意/)
  // 服务端已创建，响应尚未抵达时撤权。恢复资格后原新建稿仍能按原回执续写。
  await subject('other')
  await page.goto(url)
  await start()
  await textbox('章节名称').fill('晚归')
  await raw.fill('登船。')
  const committed = Promise.withResolvers()
  const release = Promise.withResolvers()
  await page.route('**/studio/chapters', async route => {
    const response = await route.fetch()
    committed.resolve(response)
    await release.promise
    await route.fulfill({ response })
  }, { times: 1 })
  await page.getByRole('button', { name: '创建并继续' }).click()
  const response201 = await committed.promise
  assert.equal(response201.status(), 201)
  const id = (await response201.json()).data.id
  await raw.fill('登船。离岸。')
  await send(controls, { subject: ['default', 'other'], denied_projects: ['canvas-project'] })
  release.resolve()
  await raw.waitFor({ state: 'hidden', timeout: 5000 })
  await page.getByText('当前项目不可访问，已保留本机稿。').waitFor()
  await subject('other')
  await page.goto(url + '&newDraft=' + id)
  await page.waitForURL(path => path.searchParams.get('edit') === id)
  assert.equal(await raw.inputValue(), '登船。离岸。')
  assert.deepEqual((await send(studio + '/chapters/' + id + '/history')).map(row => row.raw_text), ['登船。'])
} finally {
  await cleanup()
}
