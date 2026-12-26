import { writeFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const restore = process.argv.includes('--restore')
const { api, studio, origin, output, browser, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-analysis-', port: restore ? 35934 : 16142, apiPort: restore ? 38934 : 17142,
  env: { CHAPTER_IDENTITY_TEST: '1', CANVAS_BROWSER_ANALYSIS_GATE: '1', CANVAS_BROWSER_ANALYSIS: JSON.stringify({ classifications: [
    { excerpt: '林渡走来，他坐下。', category: '剧情正文', keep: ['故事身份'],
      mentions: [{ excerpt: '林渡', kind: '姓名', name: '林渡' }],
      references: [{ excerpt: '他', role: '动作主体', targets: [1], certainty: '已确定',
        evidence: ['林渡走来'], reason: '动作延续' }] },
    { excerpt: '？', category: '待定事项', question: '是否为标记？' },
  ] }) },
})
async function lateAnalysis() {
  const context = await browser.newContext()
  context.setDefaultTimeout(15000)
  await context.addInitScript(() => { window.__ENV = { BACKEND_URL: location.origin } })
  const page = await context.newPage()
  const button = name => page.getByRole('button', { name, exact: true })
  const raw = page.getByRole('textbox', { name: '章节原文', exact: true })
  await page.goto(origin + '/projects/canvas-project?tab=chapters')
  await button(/新建章节/).click()
  await page.getByRole('textbox', { name: '章节名称', exact: true }).fill('停稿')
  await raw.fill('林渡走来，他坐下。？')
  const submitted = page.waitForResponse(r => r.url().endsWith('/drafts/analysis/tasks'))
  await button('分析原文').click()
  const response = await submitted
  const task = (await response.json()).data.task_id
  const { draft_id: id } = response.request().postDataJSON()
  const deadline = Date.now() + 12000
  while (!(await (await page.request.get(api + '/test/runtime-controls')).json()).analysis_calls?.some(
    prompt => prompt.includes('林渡走来'))) {
    assert.ok(Date.now() < deadline, '提供方未收到原文')
    await page.waitForTimeout(100)
  }
  const next = await context.newPage()
  const action = name => next.getByRole('button', { name, exact: true })
  const editor = next.getByRole('textbox', { name: '章节原文', exact: true })
  await next.goto(origin + '/projects/canvas-project?tab=chapters')
  await action(/新建章节/).click()
  await action('续写 · 停稿').click()
  await action('接管编辑').waitFor()
  assert.ok(await action('取消分析').isDisabled(), '只读窗口不得停止原稿分析')
  await action('接管编辑').click()
  const text = '接管后继续写。\n'.repeat(120).trim()
  await editor.fill(text)
  await button('接管编辑').waitFor()
  assert.ok(await button('取消分析').isDisabled())
  await editor.evaluate(el => { el.focus(); el.setSelectionRange(123, 129); el.scrollTop = 310 })
  const position = () => editor.evaluate(el => [document.activeElement === el, el.selectionStart, el.selectionEnd, el.scrollTop])
  const before = await position()
  assert.ok(before[0] && before[3] > 0)
  if (process.argv.includes('--withdrawn')) {
    const controls = api + '/test/runtime-controls'
    const subject = async (user, read_only = false) => {
      const changed = await page.request.post(controls, { data: { subject: ['default', user], read_only } })
      assert.ok(changed.ok())
    }
    const taskUrl = api + '/api/v1/film/tasks/' + task + '/result'
    await subject('admin', true)
    await writeFile(output + '/browser.ready', '')
    const until = Date.now() + 10000
    let result
    do {
      await next.waitForTimeout(100)
      result = (await (await next.request.get(taskUrl)).json()).data
      assert.ok(Date.now() < until, '未收到撤权终态')
    } while (result.status === 'running')
    assert.equal(result.error_code, 'task_access_denied')
    assert.equal(await editor.inputValue(), text)
    await subject('other')
    assert.equal((await next.request.get(taskUrl)).status(), 404)
    const list = origin + '/projects/canvas-project?tab=chapters'
    await next.goto(list)
    await action(/新建章节/).click()
    await next.getByRole('textbox', { name: '章节名称', exact: true }).fill('停稿')
    await editor.fill('另一人的同名输入。')
    await next.getByText(/已暂存到本浏览器/).waitFor()
    await next.goto(list + '&newDraft=' + id + '&sourceTask=' + task)
    await next.getByText('任务不可用或不属于当前稿，请返回章节列表').waitFor()
    assert.equal(await editor.count(), 0)
    assert.doesNotMatch(await next.locator('body').innerText(), /接管后继续写|另一人的同名输入/)
    await subject('admin')
    await page.close()
    await next.goto(list)
    await action(/新建章节/).click()
    await action('续写 · 停稿').click()
    assert.equal(await editor.inputValue(), text)
    assert.equal((await next.request.get(studio + '/chapters/' + id)).status(), 404)
    assert.equal((await (await next.request.get(controls)).json()).analysis_calls.length, 1)
    return
  }
  await writeFile(output + '/browser.ready', '')
  await action('查看旧分析').waitFor()
  assert.deepEqual(await position(), before)
  assert.equal(await editor.inputValue(), text)
  const result = (await (await page.request.get(api + '/api/v1/film/tasks/' + task + '/result')).json()).data
  assert.equal(result.status, 'succeeded')
  assert.equal(result.metadata.draft_id, id)
  await next.reload()
  await action(/新建章节/).click()
  await action('续写 · 停稿').click()
  await editor.waitFor()
  assert.equal(await editor.inputValue(), text)
  const created = next.waitForResponse(r => r.request().method() === 'POST' && r.url().endsWith('/studio/chapters'))
  await action('创建并继续').click()
  const chapter = studio + '/chapters/' + id
  await created
  const read = (await (await page.request.get(chapter)).json()).data
  assert.equal(read.raw_text, text)
  assert.ok(!read.understanding?.analyzed)
  assert.equal((await (await page.request.get(chapter + '/history')).json()).data.length, 1)
  assert.equal((await (await page.request.get(api + '/test/runtime-controls')).json()).analysis_calls.length, 1)
}

async function lateAfterRestore() {
  const page = await browser.newPage()
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const chapters = studio + '/chapters'
  const draft_id = crypto.randomUUID()
  const chapter_id = crypto.randomUUID()
  const project_id = 'canvas-project'
  const raw_text = '林渡走来，他坐下。？'
  const chapter = { title: '停稿', raw_text, project_id }
  const path = chapters + '/' + chapter_id
  await send(chapters, { ...chapter, id: chapter_id, index: 1 })
  const [original] = await send(path + '/history')
  await send(path, { condensed_text: '暂时保留' }, 'PATCH')
  const analyze = () => send(chapters + '/drafts/analysis/tasks', {
    project_id, chapter_id, raw_text, draft_id, request_id: crypto.randomUUID(),
  })
  const { task_id } = await analyze()
  const recover = { restore_record_id: original.id }
  await assert.rejects(send(path, recover, 'PATCH'), /409/)
  await writeFile(output + '/browser.ready', '')
  const resultOf = task => send(api + '/api/v1/film/tasks/' + task + '/result')
  const wait = async task => {
    const deadline = Date.now() + 30000
    while ((await resultOf(task)).status !== 'succeeded') {
      assert.ok(Date.now() < deadline, '分析未完成')
      await page.waitForTimeout(200)
    }
  }
  await wait(task_id)
  assert.equal((await send(controls)).analysis_calls.length, 1)
  await send(path, recover, 'PATCH')
  const restored = await send(path)
  const history = await send(path + '/history')
  assert.equal(history[0].restored_from, original.id)
  const { id } = await send(chapters, { ...chapter, id: crypto.randomUUID(), index: 2 })
  const next = await send(chapters + '/' + id)
  const { result } = await resultOf(task_id)
  const selected = { source_classifications: result.classifications, draft_analysis: { task_id, draft_id } }
  await assert.rejects(send(chapters + '/' + next.id, selected, 'PATCH'), /409/)
  assert.deepEqual(await send(chapters + '/' + next.id), next)
  await assert.rejects(send(path, selected, 'PATCH'), /409/)
  assert.deepEqual(await send(path), restored)
  assert.deepEqual(await send(path + '/history'), history)
  const fresh = await analyze()
  await wait(fresh.task_id)
  await send(path, { source_classifications: (await resultOf(fresh.task_id)).result.classifications,
    draft_analysis: { task_id: fresh.task_id, draft_id } }, 'PATCH')
  assert.ok((await send(path)).understanding.analyzed)
}

try {
  if (restore) await lateAfterRestore()
  else await lateAnalysis()
} finally {
  await cleanup()
}
