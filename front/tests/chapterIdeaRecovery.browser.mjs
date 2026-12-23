import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const candidate = '初稿。未用。'
const { api, studio, origin, browser, cleanup, output } = await chapterDeliveryRuntime({
  prefix: 'chapter-idea-recovery-', port: 16122, apiPort: 17122,
  env: { CANVAS_TEST_CONTEXT: '1', CANVAS_TEST_SOURCE_REVIEW: JSON.stringify({ idea: { candidate } }) },
})
console.log(output)
try {
  const context = await browser.newContext()
  context.setDefaultTimeout(15000)
  await context.addInitScript(() => { window.__ENV = { BACKEND_URL: location.origin } })
  const page = await context.newPage()
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const url = origin + '/projects/canvas-project?tab=chapters'
  const button = name => page.getByRole('button', { name, exact: true })
  const field = name => page.getByRole('textbox', { name, exact: true })
  const raw = field('章节原文')
  const start = async () => {
    await page.goto(url)
    await button(/新建章节/).click()
  }
  const recover = async () => {
    await page.reload()
    await button(/新建章节/).click()
    await button(/续写 · 夜归.*旧稿/).click()
  }
  const mode = name => page.getByRole('radio', { name }).check()
  await start()
  await mode('已有章节内容')
  await field('章节名称').fill('夜归')
  await raw.fill('另一份正文')
  await start()
  await mode('从创意开始')
  await field('章节名称').fill('夜归')
  await field('最初创意').fill('潮声')
  await field('本次生成建议').fill('保留悬念')
  await button('创建并继续').click()
  const dialog = page.getByRole('dialog', { name: '确认创建' })
  assert.match(await dialog.textContent(), /章节原文为空/)
  await button('返回编辑').click()
  await raw.fill('旧稿。')
  await recover()
  assert.equal(await field('最初创意').inputValue(), '潮声')
  assert.equal(await field('本次生成建议').inputValue(), '保留悬念')
  const receipt = page.waitForResponse(r => r.url().endsWith('/text/idea/tasks'))
  await button('生成候选稿').click()
  const task = (await (await receipt).json()).data.task_id
  console.log(task)
  await field('候选稿').waitFor()
  await recover()
  assert.equal(await field('候选稿').inputValue(), candidate)
  await button('核对候选稿').click()
  await field('编辑候选稿').fill('海风。未用。')
  await recover()
  assert.equal(await field('编辑候选稿').inputValue({ timeout: 4000 }), '海风。未用。')
  await button('局部取用').click()
  const choose = async (name, action) => {
    await field(name).evaluate(node => { node.focus(); node.setSelectionRange(0, 3) })
    await button(action).click()
  }
  await choose('候选选段', '选用此段')
  await choose('正文位置', '指定位置')
  await button('预览局部取用').click()
  await recover()
  assert.equal(await field('替换后正文').inputValue(), '海风。')
  await page.keyboard.press('Escape')
  await raw.fill('旧稿。尾声。')
  await recover()
  await button('核对候选稿').click()
  await button('局部取用').click()
  assert.ok(await button('预览局部取用').isDisabled())
  await page.getByText(/请重新指定正文位置/).waitFor()
  await recover()
  assert.ok(await button('预览局部取用').isDisabled())
  await choose('正文位置', '指定位置')
  await button('预览局部取用').click()
  await button('应用选段').click()
  assert.equal(await raw.inputValue(), '海风。尾声。')
  await button('核对候选稿').click()
  await button('预览整篇替换').click()
  await page.keyboard.press('Escape')
  await mode('已有章节内容')
  await button('创建并继续').click()
  assert.match(await dialog.textContent(), /清除本机创意、建议和候选稿/)
  await button('返回编辑').click()
  await mode('从创意开始')
  assert.equal(await field('候选稿').inputValue(), '海风。未用。')
  await button('创建并继续').click()
  assert.match(await dialog.textContent(), /海风。尾声。/)
  const creation = page.waitForResponse(r => r.url().endsWith('/studio/chapters') && r.request().method() === 'POST')
  // 旧窗口迟到的成功响应不能清理接管页的续写，原任务仍属于原新建稿。
  const committed = Promise.withResolvers()
  const release = Promise.withResolvers()
  await page.route('**/studio/chapters', async route => {
    const saved = await route.fetch()
    committed.resolve(saved)
    await release.promise
    await route.fulfill({ response: saved })
  }, { times: 1 })
  await button('确认创建').click()
  const created = (await (await committed.promise).json()).data
  await raw.fill('海风。尾声。泊岸。')
  const other = await context.newPage()
  const continued = other.getByRole('textbox', { name: '章节原文', exact: true })
  try {
    await other.goto(url + '&newDraft=' + created.id)
    await other.getByRole('button', { name: '接管编辑' }).click()
    await other.waitForURL(path => path.searchParams.get('edit') === created.id)
    assert.equal(await continued.inputValue(), '海风。尾声。泊岸。')
    await continued.fill('接管页继续写。')
  } finally { release.resolve() }
  const response = await creation
  const chapter = (await response.json()).data
  const read = studio + '/chapters/' + chapter.id
  for (const item of [response.request().postDataJSON(), chapter, await send(read), ...await send(read + '/history')]) {
    assert.equal(item.raw_text, '海风。尾声。')
    assert.doesNotMatch(JSON.stringify(item), /潮声|保留悬念|未用|初稿/)
  }
  assert.equal((await send(read + '/history')).length, 1)
  await other.reload()
  assert.equal(await continued.inputValue(), '接管页继续写。')
  await other.close()
  await page.goto(url)
  await button(/夜归 · 编辑章节/).click()
  assert.equal(await raw.inputValue(), '接管页继续写。')
  await start()
  await button('续写 · 夜归').click()
  assert.equal(await raw.inputValue(), '另一份正文')
  const result = await send(api + '/api/v1/film/tasks/' + task + '/result')
  assert.equal(result.result.candidate, candidate)
  assert.equal(result.metadata.draft_id, created.id)
  assert.ok(!result.metadata.chapter_id)
  assert.deepEqual((await send(controls)).source_calls.map(value => JSON.parse(value)), [
    { idea: '潮声', draft: '旧稿。', suggestion: '保留悬念' },
  ])
} finally {
  await cleanup()
}
