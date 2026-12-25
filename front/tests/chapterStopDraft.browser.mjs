import assert from 'node:assert/strict'
import { writeFile, unlink } from 'node:fs/promises'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
import { createChapter } from './chapter-entry.mjs'
import { factEntryEnv, raw } from './chapter-fact-entry-fixture.mjs'

const { api, studio, origin, device, cleanup, output } = await chapterDeliveryRuntime({
  prefix: 's06f-stop-', port: 26322, apiPort: 29322,
  env: { ...factEntryEnv, CANVAS_TEST_EMPTY_PROJECT: '1', CANVAS_BROWSER_ANALYSIS_GATE: '1',
    CANVAS_BROWSER_EXPECT_SOURCE: raw,
    CANVAS_TEST_SOURCE_REVIEW: JSON.stringify({ idea: { variants: { 写交接: raw } } }) },
})
console.log(output)
try {
  const page = await device()
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const url = origin + '/projects/canvas-project?tab=chapters'
  const chapters = studio + '/chapters'
  const list = () => send(chapters + '?project_id=canvas-project')
  const button = name => page.getByRole('button', { name, exact: true })
  const field = name => page.getByRole('textbox', { name, exact: true })
  const text = field('章节原文')
  const gate = output + '/browser.ready'
  const result = id => send(api + '/api/v1/film/tasks/' + id + '/result')
  const wait = async predicate => {
    const deadline = Date.now() + 15000
    while (!await predicate()) {
      assert.ok(Date.now() < deadline, String(predicate))
      await page.waitForTimeout(100)
    }
  }
  async function analyze(name, count) {
    await button('故事理解').click()
    if (name === '仅全文身份') await button('故事身份').click()
    if (!await button(name).isVisible()) await button('分析设置').click()
    const receipt = page.waitForResponse(r => r.url().endsWith('/analysis/tasks'))
    await button(name).click()
    const response = await receipt
    assert.ok(response.ok(), await response.text())
    const id = (await response.json()).data.task_id
    await wait(async () => (await send(controls)).analysis_calls?.length === count)
    console.log(name, id, (await result(id)).status)
    return { id, draft: response.request().postDataJSON().draft_id }
  }
  await page.goto(url)
  await button(/新建章节/).click()
  await page.getByRole('radio', { name: '从创意开始' }).check()
  await field('章节名称').fill('试机')
  await field('最初创意').fill('潮汐车间的意外')
  await field('本次生成建议').fill('写交接')
  await button('生成候选稿').click()
  assert.equal(await field('候选稿').inputValue(), raw)
  await button('核对候选稿').click()
  await button('预览整篇替换').click()
  await button('整篇应用').click()
  const old = await analyze('仅内容分类', 1)
  await text.fill('弃稿续写。')
  await button('返回').click()
  await page.reload()
  await button(/新建章节/).click()
  await button(/续写 · 试机/).click()
  await button('取消分析').waitFor()
  assert.equal(await text.inputValue(), '弃稿续写。')
  assert.ok(await button('创建并继续').isDisabled())
  const requestStop = async (id, action) => {
    const cancel = page.waitForResponse(r => r.url().endsWith(id + '/cancel'))
    await button('取消分析').click()
    assert.ok((await (await cancel).json()).data.cancel_requested)
    assert.equal((await result(id)).status, 'running')
    await text.fill(raw + '\n尚在取消。')
    assert.ok(await button(action).isDisabled())
    await button('返回').click()
    await page.reload()
    if (action === '保存') await button(/试机 · 编辑章节/).click()
    else {
      await button(/新建章节/).click()
      await button(/续写 · 试机/).click()
    }
    await page.getByText(/正在核实分析停止状态/).first().waitFor()
    assert.equal(await text.inputValue(), raw + '\n尚在取消。')
    assert.ok(await button(action).isDisabled())
    // Worker 已可靠停止，编辑器尚未收到终态。此间继续改稿，再投递原响应。
    const release = Promise.withResolvers()
    const pattern = '**/film/tasks/' + id + '/status'
    let held = false
    await page.route(pattern, async route => {
      const response = await route.fetch()
      if ((await response.json()).data.status === 'cancelled') {
        held = true
        await release.promise
      }
      await route.fulfill({ response })
    })
    await writeFile(gate, '')
    await wait(async () => (await result(id)).status === 'cancelled')
    await wait(() => held)
    await text.fill(raw + '\n停稿后续写。')
    release.resolve()
    await button('取消分析').waitFor({ state: 'hidden' })
    await page.unroute(pattern)
    assert.equal(await text.inputValue(), raw + '\n停稿后续写。')
  }
  await requestStop(old.id, '创建并继续')
  await text.fill(raw)
  assert.ok(await button('创建并继续').isEnabled())
  await unlink(gate)
  const abandoned = await analyze('仅内容分类', 2)
  assert.equal(abandoned.draft, old.draft)
  await button('放弃草稿').click()
  const discarded = page.waitForResponse(r => r.url().endsWith(abandoned.id + '/cancel'))
  await button('放弃修改并继续').click()
  assert.ok((await (await discarded).json()).data.cancel_requested)
  await text.waitFor({ state: 'hidden' })
  await page.goto(url)
  await button(/新建章节/).click()
  await field('章节名称').fill('试机')
  await text.fill(raw)
  const id = await createChapter(page, false)
  assert.notEqual(id, old.draft)
  const path = chapters + '/' + id
  const history = await send(path + '/history')
  assert.equal(history.length, 1)
  await writeFile(gate, '')
  await wait(async () => (await result(abandoned.id)).status === 'cancelled')
  assert.deepEqual(await send(path + '/history'), history)
  await page.goto(url + '&newDraft=' + old.draft)
  await page.getByText('本机已放弃这份新建稿').waitFor()
  assert.equal(await text.count(), 0)
  await page.goto(url)
  await button(/试机 · 编辑章节/).click()
  const classification = await analyze('仅内容分类', 3)
  await button('取消分析').waitFor({ state: 'hidden' })
  assert.equal((await result(classification.id)).status, 'succeeded')
  await unlink(gate)
  const current = await analyze('仅全文身份', 4)
  assert.ok(await button('保存').isDisabled())
  await text.fill(raw + '\n分析中续写。')
  await requestStop(current.id, '保存')
  await button('保存').click()
  await wait(async () => (await send(path + '/history')).length === 2)
  const fresh = await device()
  await fresh.goto(url)
  await fresh.getByRole('button', { name: /试机 · 编辑章节/ }).click()
  assert.equal(await fresh.getByRole('textbox', { name: '章节原文', exact: true }).inputValue(), raw + '\n停稿后续写。')
  const saved = await storyboardRequests(fresh, controls).send(path)
  assert.equal(saved.raw_text, raw + '\n停稿后续写。')
  assert.equal(saved.source_classifications.length, 8)
  assert.ok(!saved.understanding?.identity_reading?.identities?.length)
  assert.deepEqual((await list()).items.map(row => row.id), [id])
  const calls = await send(controls)
  assert.equal(calls.source_calls.length, 1)
  assert.equal(calls.analysis_calls.length, 4)
  console.log(id, saved.source_classifications.length)
} finally {
  await cleanup()
}
