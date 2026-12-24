import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const raw = '林渡进门。有人走过。'
const events = [{ start: 0, excerpt: '林渡进门', action: '进门', nature: '实际发生', layer: '现实',
  story_time: '当时', audience: '可见', participants: [
    { identity_id: 0, role: '行动者', start: 0, excerpt: '林渡' },
  ] }]
const waits = [{ start: 5, excerpt: '有人走过', need: '行动', anchor: { start: 5, excerpt: '有人' } }]
const { api, studio, origin, browser, cleanup } = await chapterDeliveryRuntime({
  prefix: 'chapter-fact-draft-', port: 15350, apiPort: 18350,
  env: { CHAPTER_IDENTITY_TEST: '1', JELLYFISH_SOURCE_AGENT: '1', CANVAS_BROWSER_FACTS: JSON.stringify({ events, waits }),
    CANVAS_BROWSER_CLASSIFICATIONS: JSON.stringify({ classifications: [{ excerpt: raw, category: '剧情正文' }] }),
    CANVAS_BROWSER_ANALYSIS: JSON.stringify({ identities: [
      { unit: 1, name: '林渡', excerpt: '林渡', attributes: { kind: 'person' }, reason: '明示姓名' },
    ] }) },
})
try {
  const context = await browser.newContext()
  context.setDefaultTimeout(15000)
  await context.addInitScript(() => { window.__ENV = { BACKEND_URL: location.origin } })
  const page = await context.newPage()
  const tasks = []
  page.on('request', request => {
    if (request.url().endsWith('/analysis/tasks') && request.method() === 'POST') tasks.push(request.postDataJSON())
  })
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const button = name => page.getByRole('button', { name, exact: true })
  const text = page.getByRole('textbox', { name: '章节原文', exact: true })
  const analyze = async label => {
    if (!await button(label).isVisible()) await button('分析设置').click()
    const accepted = page.waitForResponse(r => r.url().endsWith('/drafts/analysis/tasks'))
    await button(label).click()
    const response = await accepted
    assert.ok(response.ok(), await response.text())
    return (await response.json()).data.task_id
  }
  const result = id => send(api + '/api/v1/film/tasks/' + id + '/result')
  await page.goto(origin + '/projects/canvas-project?tab=chapters')
  await button(/新建章节/).click()
  await page.getByRole('radio', { name: '已有章节内容' }).check()
  await page.getByRole('textbox', { name: '章节名称', exact: true }).fill('门前')
  await text.fill(raw)
  await button('故事理解').click()
  for (const label of ['仅内容分类', '仅全文身份', '分析剧情事实']) {
    const task = await analyze(label)
    await button('取消分析').waitFor({ state: 'hidden' })
    const receipt = await result(task)
    assert.equal(receipt.status, 'succeeded', receipt.error)
    if (label === '分析剧情事实') {
      assert.equal(receipt.result.events[0].action, '进门')
      assert.equal(receipt.result.fact_waits[0].excerpt, '有人走过')
    }
  }
  await button('分析设置').click()
  await send(controls, { subject: ['default', 'reader'] })
  const denied = page.waitForResponse(r => r.url().endsWith('/drafts/analysis/tasks'))
  await button('分析剧情事实').click()
  assert.equal((await denied).status(), 403)
  await page.getByText('无权发起本次分析。仍可查看本机输入，保存需有编辑权限。').first().waitFor({ timeout: 3000 })
  assert.equal((await send(controls)).analysis_calls.length, 3)
  // 保持同一受控主体的编辑权，只撤销任务执行权。
  const reopen = async () => {
    await page.reload()
    await button(/新建章节/).click()
    await button('续写 · 门前').click()
    await button('故事理解').click()
  }
  const noExecution = { subject: ['default', 'admin'], denied_actions: ['execute'] }
  // 身份变化会冻结旧窗口，恢复发起人后重新进入私人稿。
  await send(controls, noExecution)
  await reopen()
  if (!await button('分析剧情事实').isVisible()) await button('分析设置').click()
  const forbidden = page.waitForResponse(r => r.url().endsWith('/drafts/analysis/tasks'))
  await button('分析剧情事实').click()
  assert.equal((await forbidden).status(), 403)
  await page.getByText('无权发起本次分析。仍可查看本机输入，保存需有编辑权限。').first().waitFor({ timeout: 3000 })
  assert.equal((await send(controls)).analysis_calls.length, 3)
  await send(controls, { subject: ['default', 'admin'], pause_worker: true })
  const defaults = api + '/api/v1/llm/model-settings'
  await send(defaults, { default_text_model_id: null }, 'PUT')
  await reopen()
  await page.getByText('请设置默认文本模型', { exact: true }).first().waitFor()
  await button('剧情事实').click()
  await button('进门').click()
  assert.equal(await text.evaluate(el => el.value.slice(el.selectionStart, el.selectionEnd)), '林渡进门')
  await send(defaults, { default_text_model_id: 'canvas-runtime-text' }, 'PUT')
  await reopen()
  const stopped = await analyze('分析剧情事实')
  await button('取消分析').click()
  await button('取消分析').waitFor({ state: 'hidden' })
  assert.equal((await result(stopped)).status, 'cancelled')
  const task = await analyze('分析剧情事实')
  await button('取消分析').waitFor()
  await button('返回').click()
  await reopen()
  await button('取消分析').waitFor()
  assert.ok(await button('创建并继续').isDisabled())
  await button('剧情事实').click()
  await button('进门').waitFor()
  await page.getByText(/有人走过/).first().waitFor()
  await text.fill(raw + '灯亮了。')
  await page.getByText(/已暂存到本浏览器/).waitFor()
  const other = await page.context().newPage()
  const action = name => other.getByRole('button', { name, exact: true })
  await other.goto(origin + '/projects/canvas-project?tab=chapters&newDraft=' + tasks[0].draft_id)
  await action('接管编辑').click()
  await button('接管编辑').waitFor()
  assert.equal(await text.isEditable(), false)
  assert.equal(await other.getByRole('textbox', { name: '章节原文', exact: true }).inputValue(), raw + '灯亮了。')
  await action('故事理解').click()
  await action('取消分析').waitFor()
  await button('接管编辑').click()
  await action('接管编辑').waitFor()
  await other.close()
  await button('故事理解').click()
  await button('取消分析').waitFor()
  await text.focus()
  await send(controls, { pause_worker: false })
  await button('查看旧分析').waitFor()
  assert.equal((await result(task)).status, 'succeeded')
  assert.ok(await text.evaluate(el => document.activeElement === el))
  assert.equal(await text.inputValue(), raw + '灯亮了。')
  await button('查看旧分析').click()
  const old = page.getByRole('dialog', { name: '依据已变化，旧分析仅供查看' })
  assert.match(await old.innerText(), /进门.*行动者/)
  assert.match(await old.innerText(), /未处理.*有人走过/)
  await button('关闭旧分析').click()
  await page.getByText(/已暂存到本浏览器/).waitFor()
  await send(defaults, { default_text_model_id: null }, 'PUT')
  // 身份变化会冻结旧窗口，恢复发起人后重新进入私人稿。
  await send(controls, noExecution)
  await reopen()
  if (!await button('分析剧情事实').isVisible()) await button('分析设置').click()
  await reopen()
  await page.getByText('请设置默认文本模型', { exact: true }).first().waitFor()
  assert.equal(await text.inputValue(), raw + '灯亮了。')
  await button('查看旧分析').click()
  assert.match(await old.innerText(), /进门.*行动者/)
  await button('关闭旧分析').click()
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  await old.waitFor({ state: 'hidden' })
  await text.focus()
  await text.selectText()
  assert.ok(await page.evaluate(() => document.execCommand('copy')))
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), raw + '灯亮了。')
  const created = page.waitForResponse(r => r.url().endsWith('/chapters') && r.request().method() === 'POST')
  await button('创建并继续').click()
  const response = await created
  assert.ok(response.ok(), await response.text())
  const path = studio + '/chapters/' + (await response.json()).data.id
  assert.equal((await send(path)).raw_text, raw + '灯亮了。')
  const history = await send(path + '/history')
  assert.equal(history.length, 1)
  await page.goto(origin + '/projects/canvas-project?tab=chapters&edit=' + tasks[0].draft_id)
  await text.fill(raw + '未保存的尾声。')
  await button('放弃草稿').click()
  await button('放弃修改并继续').click()
  await page.reload()
  await button(/门前 · 编辑章节/).click()
  assert.equal(await text.inputValue(), raw + '灯亮了。')
  assert.deepEqual(await send(path + '/history'), history)
  assert.equal(tasks.length, 7)
  assert.ok(tasks.every(request => request.draft_id === tasks[0].draft_id))
  assert.equal((await send(api + '/api/v1/film/tasks?target_type=chapter_draft_analysis')).items.length, 5)
  assert.equal((await send(controls)).analysis_calls.length, 4)
} finally {
  await cleanup()
}
