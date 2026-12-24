import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const simplify = { simplified_script_text: '雨停了。', simplification_summary: '删去重复的天气描写' }
const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'chapter-condensed-', port: 19663, apiPort: 18663,
  env: { CANVAS_TEST_CONTEXT: '1', CANVAS_TEST_SOURCE_REVIEW: JSON.stringify({ simplify }) },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const button = name => page.getByRole('button', { name, exact: true })
  const field = name => page.getByRole('textbox', { name, exact: true })
  const raw = field('章节原文')
  const draft = field('精简内容')
  const dialog = page.getByRole('dialog', { name: '精简结果' })
  const close = async () => {
    await dialog.getByRole('button', { name: '关闭', exact: true }).last().click()
    await dialog.waitFor({ state: 'hidden' })
  }
  const url = origin + '/projects/canvas-project?tab=chapters'
  const source = '🌙夜里下了一场大雨。\n雨，终于停了。'
  const run = async (text, chapter, status = 'succeeded') => {
    const receipt = page.waitForResponse(r => r.url().endsWith('/text/simplification/tasks') && r.request().method() === 'POST')
    if (chapter) {
      await button('再次发起').click()
      await button('再次发起').last().click()
    } else await button('智能精简').click()
    const response = await receipt
    const body = response.request().postDataJSON()
    assert.equal(body.script_text, text)
    assert.equal(body.chapter_id ?? undefined, chapter)
    const id = (await response.json()).data.task_id
    if (status === 'cancelled') await button('取消精简').click()
    if (!chapter) await button('精简结果').click()
    await dialog.locator('textarea[aria-label=精简内容]:enabled').waitFor()
    const task = await send(api + '/api/v1/film/tasks/' + id + '/result')
    assert.equal(task.status, status)
    assert.equal(task.operation_key, 'script_simplify')
    if (status === 'succeeded') {
      assert.deepEqual(task.result, simplify)
      assert.equal((await send(controls)).source_calls.at(-1), '## 原文剧本\n' + text + '\n\n## 输出\n')
      assert.equal(await draft.inputValue(), simplify.simplified_script_text)
      assert.equal(await field('当前原文').inputValue(), text)
      await dialog.getByText(simplify.simplification_summary, { exact: true }).waitFor({ timeout: 2000 })
    }
    return id
  }
  await page.goto(url)
  await button(/新建章节/).click()
  await page.getByRole('radio', { name: '从创意开始' }).check()
  await field('章节名称').fill('雨夜')
  await field('最初创意').fill('黎明前的雨')
  await raw.fill('  ')
  assert.ok(await button('智能精简').isDisabled())
  await page.getByText('请先输入原文', { exact: true }).waitFor()
  await raw.fill(source)
  await raw.selectText()
  await button('选段添加解释').click()
  await field('解释1内容').fill('有意重复')
  await button('确认此解释').click()
  await run(source)
  await draft.fill('初稿雨停。')
  await close()
  assert.equal(await raw.inputValue(), source)
  const creation = page.waitForResponse(r => r.url().endsWith('/studio/chapters') && r.request().method() === 'POST')
  await button('创建并继续').click()
  await button('确认创建').click()
  const chapter = (await (await creation).json()).data
  const endpoint = studio + '/chapters/' + chapter.id
  const read = () => send(endpoint)
  const patch = await page.request.patch(endpoint, { data: {
    expected_basis_version: (await read()).basis_version, summary: '旧摘要',
  } })
  assert.ok(patch.ok(), await patch.text())
  const initial = await read()
  assert.equal(initial.summary, '旧摘要')
  assert.equal(initial.condensed_text, '初稿雨停。')
  assert.equal(initial.raw_text, source)
  await page.waitForURL(url => url.searchParams.has('edit') || url.searchParams.has('canvases'))
  await page.goto(url)
  await button(/雨夜 · 编辑章节/).click()
  await button('精简结果').click()
  assert.equal(await draft.inputValue(), '初稿雨停。')
  const writes = []
  const collect = request => {
    if (['POST', 'PATCH', 'PUT', 'DELETE'].includes(request.method())) writes.push(request.url())
  }
  page.on('request', collect)
  await draft.fill('手写保留。')
  await close()
  await button(/已确认.*有意重复/).waitFor()
  assert.equal(await raw.inputValue(), source)
  assert.equal(initial.source_explanations.length, 1)
  assert.deepEqual(await read(), initial)
  page.off('request', collect)
  assert.deepEqual(writes, [])
  await raw.fill(' ')
  await button('精简结果').click()
  assert.ok(await button('再次发起').isDisabled())
  await dialog.getByText('请先输入原文', { exact: true }).waitFor({ timeout: 2000 })
  await close()
  const next = source + '\n天亮了。'
  await raw.fill(next)
  await button('精简结果').click()
  const ids = new Set()
  for (const status of ['cancelled', 'failed', 'succeeded']) {
    await send(controls, { pause_worker: status === 'cancelled', fail_next: status === 'failed' })
    ids.add(await run(next, chapter.id, status))
    if (status !== 'succeeded') assert.equal(await draft.inputValue(), '手写保留。')
  }
  assert.equal(ids.size, 3)
  assert.equal((await send(controls)).source_calls.length, 3)
  await draft.fill('二稿雨停。')
  await close()
  assert.equal(await raw.inputValue(), next)
  assert.deepEqual(await read(), initial)
  await button('保存').click()
  await page.getByText('章节已保存').waitFor()
  assert.equal((await read()).condensed_text, '二稿雨停。')
  assert.equal((await read()).summary, '旧摘要')
  await raw.fill('待丢弃')
  await button('版本历史').click()
  await button(/比较记录 #/).last().click()
  await button('放弃修改并恢复到草稿').click()
  await page.locator('.chapter-editor-history').waitFor({ state: 'hidden' })
  await page.reload()
  assert.equal(await raw.inputValue(), source)
  await button('精简结果').click()
  assert.equal(await draft.inputValue(), '初稿雨停。')
  await close()
  assert.equal((await read()).condensed_text, '二稿雨停。')
  await button('保存').click()
  await page.getByText('章节已保存').waitFor()
  assert.deepEqual((await send(endpoint + '/history')).map(r => r.condensed_text), ['初稿雨停。', '二稿雨停。', '初稿雨停。'])
  // 本机已手改精简稿。另一端发起的任务在本机重新打开时仍在等待。
  await button('精简结果').click()
  await draft.fill('本机手改，保留。')
  await close()
  const other = await device()
  await other.goto(url + '&edit=' + chapter.id)
  const remoteButton = name => other.getByRole('button', { name, exact: true })
  await other.getByRole('textbox', { name: '章节原文', exact: true }).fill('异端的雨。')
  await remoteButton('精简结果').click()
  await send(controls, { pause_worker: true })
  const accepted = other.waitForResponse(r => r.url().endsWith('/text/simplification/tasks') && r.request().method() === 'POST')
  await remoteButton('再次发起').click()
  await remoteButton('再次发起').last().click()
  const task = (await (await accepted).json()).data.task_id
  await page.reload()
  await button('取消精简').waitFor()
  await raw.focus()
  await send(controls, { pause_worker: false })
  await button('取消精简').waitFor({ state: 'hidden' })
  await button('精简结果').click()
  assert.equal(await draft.inputValue(), '本机手改，保留。')
  await close()
  await button('对照精简任务').click()
  await page.getByRole('region', { name: '精简正文' }).getByText('雨停了。', { exact: true }).waitFor()
  await page.getByRole('dialog', { name: '任务结果' }).getByText(/查看生成核对/).click({ timeout: 3000 })
  await page.getByText(/缺少生成时依据/).waitFor()
  assert.equal((await send(api + '/api/v1/film/tasks/' + task + '/result')).status, 'succeeded')
  assert.equal((await send(controls)).source_calls.length, 4)
} finally { await cleanup() }
