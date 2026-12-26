import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const takeover = process.argv.includes('--takeover')
const deleted = process.argv.includes('--deleted')
const legacy = process.argv.includes('--legacy')
const cancel = process.argv.includes('--cancel-repair')
const interrupted = cancel || process.argv.includes('--truncated')
const incomplete = process.argv.includes('--incomplete')
const large = process.argv.includes('--large-rejection')
const restricted = process.argv.includes('--restricted')
const replay = restricted || process.argv.includes('--replay')
const outside = deleted || legacy || replay || large || process.argv.includes('--outside')
const long = '雨落在窗上。'.repeat(300)
const first = '旧站。灯已坏却发光。\n弃用车票。\n别走。\n' + long + '天亮了。'
const last = '他走到另一侧。'
const source = ['李哥好。', '', first, '站台。', '别走。', last, '她沉默。'].join('\n')
const repaired = restricted ? source.replace(last, '他走到车尾。').replace('她沉默。', '她开口。') : source.replace('旧站', '新站').replace('却', '不再').replace('弃用车票。\n', '')
  .replace('天亮了。', '天亮。\n汽笛响。').replace(last, '他走到车尾。')
  .replace('她沉默。', large ? '她开口。' + '风'.repeat(600) : outside ? '她开口。' : '她沉默。')
const issues = [first, last, '李哥好。', '她沉默。'].map((excerpt, i) => ({
  excerpt, issue_type: 'fact', classification: ['contradiction', 'ambiguity', 'optional', 'optional'][i],
  description: '核实' + excerpt, suggestion: '核实原意',
}))
const { api, studio, origin, browser, cleanup, output } = await chapterDeliveryRuntime({
  prefix: 'source-review-', port: Number(process.env.SOURCE_REVIEW_PORT || 4933), apiPort: Number(process.env.SOURCE_REVIEW_API_PORT || 8933),
  env: { ...(replay && { CHAPTER_IDENTITY_TEST: '1' }), CANVAS_TEST_SOURCE_USAGE: JSON.stringify({ input_tokens: 177, output_tokens: 23,
    total_tokens: 200, input_token_details: { cache_read: 15 } }), CANVAS_TEST_CONTEXT: '1', CANVAS_TEST_SOURCE_REVIEW: JSON.stringify({
    check: { has_issues: true, issues }, repair: incomplete ? { change_summary: '不可展示原始输出' } : { optimized_script_text: repaired, change_summary: '修正两处' },
  }) },
})
console.log(output)
async function check(creating = false) {
  const context = await browser.newContext({ hasTouch: outside, viewport: { width: 1440, height: 900 } })
  context.setDefaultTimeout(15000)
  await context.addInitScript(() => { window.__ENV = { BACKEND_URL: location.origin } })
  const page = await context.newPage()
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const initialCalls = (await send(controls)).source_calls?.length ?? 0
  if (!creating) await send(studio + '/chapters', { id: 'review', project_id: 'canvas-project', index: 0, title: '灯下', raw_text: source })
  const chapter = studio + '/chapters/review'
  const history = await send(chapter + '/history')
  const formal = await send(chapter)
  const original = formal.raw_text
  const chapters = studio + '/chapters?project_id=canvas-project'
  const count = (await send(chapters)).pagination.total
  const raw = page.getByLabel('章节原文', { exact: true })
  const button = (name) => page.getByRole('button', { name, exact: true }).last()
  const list = origin + '/projects/canvas-project?tab=chapters'
  const otherInput = '只在另一位操作者本机保存的灯下手稿'
  if (replay && !creating) {
    await send(controls, { subject: ['default', 'other'] })
    await page.goto(list)
    await button(/灯下 · 编辑章节/).click()
    await raw.fill(otherInput)
    await page.getByText(/已暂存到本浏览器/).waitFor()
    await send(controls, { subject: ['default', 'admin'] })
  }
  await page.goto(list)
  if (creating) {
    await button(/新建章节/).click()
    await page.getByRole('radio', { name: creating === 'idea' ? '从创意开始' : '已有章节内容' }).check()
    if (creating === 'idea') await page.getByLabel('最初创意', { exact: true }).fill('夜雨')
    await page.getByRole('textbox', { name: '章节名称', exact: true }).fill('灯下')
    await raw.fill(source)
    await raw.selectText()
    await button('选段添加解释').click()
    await page.getByRole('textbox', { name: '解释1内容' }).fill('场景在车外')
    await button('确认此解释').click()
  } else await page.getByRole('button', { name: /灯下 · 编辑章节/ }).click()
  if (process.argv.includes("--layouts")) {
    let index = 0
    return (await import("./differenceLayouts.mjs")).sourceLayouts(page, output, source, repaired, async () => {
      const id = "review-" + ++index
      await send(studio + "/chapters", { id, project_id: "canvas-project", index, title: "灯下" + index, raw_text: source })
      return origin + "/projects/canvas-project?tab=chapters&edit=" + id
    })
  }
  const checkReceipt = replay && page.waitForResponse(r =>
    r.url().endsWith('/text/consistency-check/tasks') && r.request().method() === 'POST')
  await button('原文一致性检查').click()
  const checkId = replay && (await (await checkReceipt).json()).data.task_id
  await button('检查结果').click()
  const report = page.getByRole('dialog', { name: '原文一致性检查结果' })
  for (const [i, label] of [restricted ? '暂不确定' : '原文异常，需要修复', '原文异常，需要修复', '正常表述，需要解释', '暂不确定'].entries()) {
    await report.getByRole('combobox', { name: '问题' + (i + 1) + '性质' }).click()
    await page.locator('.ant-select-dropdown:visible:not(.ant-slide-up-leave)').getByText(label, { exact: true }).last().click()
    await page.locator(".ant-select-dropdown:visible").first().waitFor({ state: "hidden" })
  }
  const intent = report.getByLabel('问题2处理意见')
  await intent.fill('指车尾')
  await report.getByLabel('问题3处理意见').fill('沿用称呼')
  const drafts = () => page.evaluate(() => Object.entries(localStorage).filter(([key]) => key.startsWith('jellyfish:chapter:')))
  const draftContent = async () => (await drafts()).map(([key, value]) => {
    const { raw, condensed, notes, draftReading, analysisId, identities, classifications, ideaWork } = JSON.parse(value)
    return { key, raw, condensed, notes, draftReading, analysisId, identities, classifications, ideaWork }
  })
  const editing = replay ? await draftContent() : undefined
  const receipt = page.waitForResponse(r => r.url().endsWith('/text/optimization/tasks') && r.request().method() === 'POST')
  if (interrupted || takeover) await send(controls, { report_mode: 'hold-repair' })
  await button('生成修复建议').click()
  const response = await receipt
  const task = (await response.json()).data.task_id
  const submitted = response.request().postDataJSON()
  assert.equal(submitted.script_text, source)
  const preview = report.getByRole('region', { name: '灯下 · 原文异常修复预览' })
  if (takeover) {
    const until = Date.now() + 10000
    while ((await send(controls)).source_calls.length < 2) {
      assert.ok(Date.now() < until)
      await page.waitForTimeout(50)
    }
    assert.ok((await send(controls)).source_calls[1].includes('指车尾'))
    const next = await context.newPage()
    const action = name => next.getByRole('button', { name, exact: true }).last()
    await next.goto(origin + '/projects/canvas-project?tab=chapters&edit=review')
    await action('接管编辑').click()
    await action('检查结果').click()
    const opinion = next.getByLabel('问题2处理意见')
    await opinion.waitFor()
    assert.equal(await opinion.inputValue(), '指车尾')
    assert.ok(await opinion.isDisabled())
    assert.ok(!await button('取消优化').isVisible() || await button('取消优化').isDisabled())
    assert.ok(await action('取消优化').isEnabled())
    const base = api + '/api/v1/film/tasks/' + task
    assert.equal((await send(base + '/status')).status, 'running')
    await send(controls, { report_mode: '' })
    await action('返回报告').click()
    await opinion.fill('改指车头')
    await action('查看修复预览').click()
    assert.ok(await action('应用修复稿').isDisabled())
    assert.equal(await next.getByRole('textbox', { name: '章节原文', exact: true }).inputValue(), source)
    assert.equal((await send(base + '/result')).status, 'succeeded')
    assert.deepEqual(await send(chapter), formal)
    assert.deepEqual(await send(chapter + '/history'), history)
    assert.equal((await send(controls)).source_calls.length, 2)
    console.log('takeover', task)
    return
  }
  if (interrupted) {
    const calls = initialCalls + 2
    const base = api + '/api/v1/film/tasks/' + task
    const deadline = Date.now() + 15000
    while ((await send(controls)).source_calls.length < calls && Date.now() < deadline) await page.waitForTimeout(50)
    assert.ok((await send(controls)).source_calls.at(-1).includes('指车尾'))
    assert.equal((await send(base + '/status')).status, 'running')
    const publicReads = async () => {
      for (const url of [base + '/status', base + '/result', api + '/api/v1/film/tasks']) {
        const body = JSON.stringify(await send(url))
        assert.ok(body.includes(task))
        assert.doesNotMatch(body, /李哥好|他走到车尾|修正两处|Traceback|指车尾/)
        assert.ok(!body.includes(submitted.request_id))
      }
    }
    await publicReads()
    if (cancel) await send(base + '/cancel', {})
    await send(controls, { report_mode: 'truncate-repair' })
    const events = await page.request.get(base + '/events?cursor=0')
    assert.ok(events.ok())
    assert.doesNotMatch(await events.text(), /李哥好|他走到车尾|修正两处|text_delta|Traceback/)
    await publicReads()
    const result = await send(base + '/result')
    console.log(task, result.status, result.usage)
    assert.equal(result.status, cancel ? 'cancelled' : 'failed')
    if (!cancel) assert.match(result.error, /无法读取完整修复稿/)
    assert.ok(!result.result && !result.partial_result)
    assert.equal(await preview.count(), 0)
    assert.equal(await intent.inputValue(), '指车尾')
    assert.equal(await raw.inputValue(), source)
    assert.deepEqual(await send(chapter), formal)
    assert.deepEqual(await send(chapter + '/history'), history)
    assert.equal((await send(chapters)).pagination.total, count)
    assert.equal((await send(controls)).source_calls.length, calls)
    return
  }
  if (incomplete) {
    await page.getByText(/任务处理失败/).first().waitFor()
    const failed = await send(api + '/api/v1/film/tasks/' + task + '/result')
    assert.equal(failed.status, 'failed')
    assert.ok(!JSON.stringify(failed).includes('不可展示原始输出'))
    assert.equal(await preview.count(), 0)
    assert.equal(await raw.inputValue(), source)
    assert.equal(await intent.inputValue(), '指车尾')
    assert.deepEqual(await send(chapter), formal)
    assert.deepEqual(await send(chapter + '/history'), history)
    assert.equal((await send(chapters)).pagination.total, count)
    assert.equal((await send(controls)).source_calls.length, initialCalls + 2)
    return
  }
  await preview.waitFor({ timeout: 15000 })
  const work = async () => (await drafts()).map(([key, value]) => {
    const draft = JSON.parse(value)
    if (draft.receipts?.rejection) delete draft.receipts.rejection.position
    return [key, draft]
  })
  const before = await work()
  if (outside) assert.ok(!JSON.stringify(before).includes("她开口。"))
  const verify = async () => {
    assert.equal(await preview.getByLabel('修改前').textContent(), source)
    assert.equal(await preview.getByLabel('修改后').textContent(), repaired)
    assert.equal(await page.getByLabel('章节原文', { exact: true }).inputValue(), source)
  }
  if (outside) {
    const result = await send(api + '/api/v1/film/tasks/' + task + '/result')
    assert.equal(result.status, 'succeeded')
    assert.deepEqual(result.result, { rejection_reason: 'outside_selection', applicable: false })
    const url = api + '/api/v1/text/optimization/tasks/' + task + '/rejection'
    const params = { project_id: 'canvas-project', ...(creating ? { draft_id: submitted.draft_id } : { chapter_id: 'review' }) }
    const headers = { 'request-id': submitted.request_id }
    for (const options of [
      { params, headers: { 'request-id': 'wrong' } },
      { params: { ...params, [creating ? 'draft_id' : 'chapter_id']: 'other' }, headers },
      { params: { project_id: 'canvas-project', ...(creating ? { chapter_id: 'review' } : { draft_id: 'other' }) }, headers },
      { params: { ...params, project_id: 'other' }, headers },
    ]) assert.equal((await page.request.get(url, options)).status(), 404)
    const comparison = (await (await page.request.get(url, { params, headers })).json()).data
    assert.equal(comparison.source_text, submitted.script_text)
    assert.equal(comparison.rejected_text, repaired)
    assert.equal(comparison.applicable, false)
    await verify()
    await report.getByText(/修改超出所选范围，整份建议未应用且不可应用/).waitFor()
    assert.equal(await report.getByRole('button', { name: /应用/ }).count(), 0)
    if (replay) {
      const request = { params, headers }
      const unavailable = async path => {
        const denied = await page.request.get(path, request)
        assert.equal(denied.status(), 404)
        assert.doesNotMatch(await denied.text(), /李哥好|她开口|指车尾/)
      }
      if (restricted) {
        assert.deepEqual(submitted.consistency.issues.map(issue => issue.excerpt), [last])
        await button('上一处').press('Enter')
        assert.match(await preview.getByRole('status').innerText(), /越界：修改了未选中的内容/)
        assert.equal(await preview.getByLabel('修改后').locator('mark[aria-current=true]').textContent(), '开口')
        await report.getByRole('button', { name: '关闭', exact: true }).last().click()
        await report.waitFor({ state: 'hidden' })
        await send(controls, { subject: ['default', 'admin'], denied_projects: ['canvas-project'] })
        await unavailable(url)
        await button('检查结果').click()
        await report.waitFor()
        assert.equal(await preview.count(), 0)
        await report.getByText(/无法读取完整修复稿/).waitFor()
        await send(controls, { subject: ['default', 'admin'] })
        await page.goto(list + '&edit=review&sourceTask=' + task)
        await verify()
        assert.equal(await report.getByRole('button', { name: /应用/ }).count(), 0)
        assert.equal((await send(response.url(), submitted)).task_id, task)
        assert.deepEqual(await send(chapter), formal)
        assert.deepEqual(await send(chapter + '/history'), history)
        const calls = (await send(controls)).source_calls
        assert.equal(calls.length, 2)
        assert.ok(calls.every(text => text.includes(source)))
        assert.ok(calls[1].includes('指车尾'))
        console.log(checkId, task, 'restricted replay protected')
        return
      }
      await unavailable(url.replace(task, checkId))
      const mismatch = await page.request.post(response.url(), { data: { ...submitted, script_text: source + '改文' } })
      assert.equal(mismatch.status(), 409)
      // 同一凭据只允许仍有读权的原发起人查回。受控主体仅在独立浏览器服务切换。
      const author = ['default', 'admin']
      const reportUrl = api + '/api/v1/film/tasks/' + checkId + '/result'
      const originalReport = (await send(reportUrl)).result
      for (const state of [
        { subject: ['default', 'reader'] }, { subject: ['default', 'other'] },
        { subject: ['next', 'admin'] }, { subject: author, denied_projects: ['canvas-project'] },
      ]) {
        await send(controls, state)
        await unavailable(url)
        assert.equal((await page.request.get(reportUrl)).status(), 404)
      }
      await send(controls, { subject: author, read_only: true })
      assert.deepEqual((await send(reportUrl)).result, originalReport)
      assert.deepEqual((await (await page.request.get(url, request)).json()).data, comparison)
      assert.equal((await page.request.post(response.url(), { data: submitted })).status(), 403)
      await send(controls, { subject: author })
      assert.equal((await send(controls)).source_calls.length, initialCalls + 2)
    }
    if (deleted || legacy) {
      await report.getByRole('button', { name: '关闭', exact: true }).last().click()
      if (deleted) {
        const remove = await page.request.delete(chapter)
        assert.ok(remove.ok(), await remove.text())
        await send(studio + '/chapters', { id: 'another', project_id: 'canvas-project', index: 1, title: '灯下', raw_text: '同名新章' })
      } else {
        // 仅在本轮临时 SQLite 构造缺被拒稿的旧任务，所有断言经公开入口完成。
        assert.ok(!process.env.CANVAS_BROWSER_DATABASE_URL)
        const { execFileSync } = await import('node:child_process')
        execFileSync(process.env.CANVAS_TEST_PYTHON, ['-c', `import sqlite3, sys
with sqlite3.connect('file:' + sys.argv[1] + '?mode=rw', uri=True) as db:
    changed = db.execute("UPDATE tasks SET result=json_remove(result, '$.rejected_text') WHERE id=? AND kind='script_optimize'", (sys.argv[2],))
    assert changed.rowcount == 1`, output + '/browser.sqlite', task])
      }
      const unavailable = await page.request.get(url, { params, headers })
      assert.equal(unavailable.status(), 404)
      assert.doesNotMatch(await unavailable.text(), /李哥好|她开口/)
      await page.goto(origin + '/projects/canvas-project?tab=chapters&edit=review&sourceTask=' + task)
      await page.waitForTimeout(1500)
      console.log('unavailable', task, (await page.locator('body').innerText()).slice(-380))
      assert.equal(await preview.count(), 0)
      if (deleted) {
        assert.equal(await raw.count(), 0)
        await button('返回').click()
        await button(/灯下 · 编辑章节/).click()
        assert.equal(await raw.inputValue(), '同名新章')
      } else {
        await page.getByText(/任务不可用或不属于当前稿/).waitFor()
        await button('检查结果').click()
        assert.equal(await intent.inputValue(), '指车尾')
        assert.deepEqual(await send(chapter + '/history'), history)
        assert.equal(await raw.inputValue(), source)
      }
      assert.equal((await send(controls)).source_calls.length, 2)
      return
    }
  }
  if (replay) {
    const reopen = async () => {
      await page.reload()
      if (creating) {
        await button(/新建章节/).click()
        await button(/续写 · 灯下/).click()
      }
      await button('检查结果').click()
    }
    const close = async () => {
      await report.getByRole('button', { name: '关闭', exact: true }).last().click()
      await report.waitFor({ state: 'hidden' })
    }
    if (!creating) {
      await send(controls, { subject: ['default', 'other'] })
      await page.goto(list)
      await button(/灯下 · 编辑章节/).click()
      assert.equal(await raw.inputValue(), otherInput)
      assert.equal(await button('检查结果').count(), 0)
      await send(controls, { subject: ['default', 'admin'] })
      await page.goto(list)
      await button(/灯下 · 编辑章节/).click()
      await button('检查结果').click()
      await verify()
    }
    assert.deepEqual(await draftContent(), editing)
    await button('上一处').press('Enter')
    const selected = () => preview.getByLabel('修改后').locator('mark[aria-current=true]').textContent()
    assert.equal(await selected(), '开口')
    await close()
    await reopen()
    await verify()
    assert.equal(await selected(), '开口')
    const path = response.url()
    const result = id => send(api + '/api/v1/film/tasks/' + id + '/result')
    const unchanged = async () => {
      assert.equal(await raw.inputValue(), source)
      assert.deepEqual(await draftContent(), editing)
      const current = await send(chapter)
      for (const key of ['raw_text', 'condensed_text', 'source_explanations', 'understanding']) {
        assert.deepEqual(current[key], formal[key])
      }
      assert.deepEqual(await send(chapter + '/history'), history)
      assert.equal((await send(chapters)).pagination.total, count)
      assert.ok(!JSON.stringify(await drafts()).includes('她开口。'))
      assert.deepEqual((await result(task)).result, { rejection_reason: 'outside_selection', applicable: false })
    }
    await unchanged()
    await preview.getByLabel('修改后').press('ControlOrMeta+Enter')
    await preview.getByLabel('修改前').press('ControlOrMeta+s')
    assert.equal((await send(path, submitted)).task_id, task)
    for (const variant of ['partial', 'expanded', 'intent']) {
      const data = structuredClone(submitted)
      if (variant === 'partial') data.consistency.issues.pop()
      if (variant === 'expanded') data.consistency.issues.push({ ...issues[3], resolution: 'repair', instruction: '' })
      if (variant === 'intent') data.consistency.issues[1].instruction = '改成车头'
      const res = await page.request.post(path, { data })
      assert.equal(res.status(), 409, await res.text())
    }
    await unchanged()
    assert.deepEqual(await work(), before)
    await button('返回报告').click()
    assert.equal(await intent.inputValue(), '指车尾')
    const choose = async name => {
      await report.getByRole('combobox', { name: '问题4性质' }).click()
      await page.locator('.ant-select-dropdown:visible').getByText(name, { exact: true }).last().click()
      await page.locator('.ant-select-dropdown:visible').first().waitFor({ state: 'hidden' })
    }
    await choose('原文异常，需要修复')
    await intent.fill('改为车尾')
    await button('查看修复预览').click()
    assert.equal(await report.getByRole('button', { name: /应用/ }).count(), 0)
    await close()
    await raw.fill(source + '手写')
    await raw.fill(source)
    await button('检查结果').click()
    await verify()
    assert.equal(await report.getByRole('button', { name: /应用/ }).count(), 0)
    await unchanged()
    await close()
    const other = await context.newPage()
    await other.goto(origin + '/projects/canvas-project?tab=chapters')
    const action = name => other.getByRole('button', { name, exact: true }).last()
    if (creating) {
      await action(/新建章节/).click()
      await action(/续写 · 灯下/).click()
    } else await action(/灯下 · 编辑章节/).click()
    await action('接管编辑').click()
    await button('接管编辑').waitFor()
    assert.equal(await raw.isEditable(), false)
    await action('检查结果').click()
    assert.equal(await other.getByLabel('修改后', { exact: true }).textContent(), repaired)
    assert.equal(await other.getByRole('button', { name: /应用修复稿/ }).count(), 0)
    // 接管后先打开检查结果，再让被拒稿正文返回，不能因读取速度不同停在报告页。
    const rejection = url => url.pathname.endsWith('/optimization/tasks/' + task + '/rejection')
    const { promise: opened, resolve: release } = Promise.withResolvers()
    await page.route(rejection, async route => {
      await opened
      await route.continue()
    }, { times: 1 })
    await button('接管编辑').click()
    await action('接管编辑').waitFor()
    await button('接管编辑').waitFor({ state: 'hidden' })
    await page.waitForFunction(() => {
      const area = document.querySelector('textarea[aria-label="章节原文"]')
      return area && !area.disabled && !area.readOnly
    })
    assert.ok(await raw.isEditable())
    await other.close()
    await button('检查结果').click()
    release()
    await verify()
    await unchanged()
    const calls = (await send(controls)).source_calls.slice(initialCalls)
    assert.equal(calls.length, 2)
    assert.ok(calls.every(text => text.includes(source)))
    assert.ok(calls[1].includes('指车尾'))
    const verifyReceipts = async () => {
      for (const id of [checkId, task]) {
        const value = await result(id)
        assert.equal(value.status, 'succeeded')
        assert.equal(creating ? value.metadata.draft_id : value.metadata.chapter_id, creating ? submitted.draft_id : 'review')
        const stage = value.usage.stages[value.operation_key]
        assert.deepEqual([stage.requests, stage.input_tokens, stage.output_tokens, stage.cached_tokens, stage.unavailable],
          [1, 177, 23, 15, 0])
        assert.equal(value.usage.plan.requests, 1)
        console.log(id, value.operation_key, value.metadata, stage)
      }
    }
    await verifyReceipts()
    console.log(creating || 'edit', task, 'replay protected')
    await button('返回报告').click()
    await send(controls, { fail_next: true })
    await report.getByRole('button', { name: '重新检查', exact: true }).click()
    await page.getByText('重查成功后将替换原报告、问题选择、处理意见和未应用的修复稿').waitFor()
    await button('重新检查').click()
    await report.locator('.ant-alert-error').waitFor()
    await send(controls, { fail_next: false })
    assert.equal(await intent.inputValue(), '改为车尾')
    await unchanged()
    const generate = async () => {
      const pending = page.waitForResponse(r => r.url() === path && r.request().method() === 'POST')
      await button('生成修复建议').click()
      return (await (await pending).json()).data.task_id
    }
    const valid = await generate()
    await button('应用修复稿').waitFor()
    assert.equal((await result(valid)).result.optimized_script_text, repaired)
    await button('返回报告').click()
    await choose('暂不确定')
    const rejected = await generate()
    await preview.getByText(/选中范围内/).waitFor()
    await button('返回报告').click()
    await choose('原文异常，需要修复')
    await close()
    await reopen()
    await button('返回报告').click()
    await button('查看被拒稿').click()
    await verify()
    assert.equal(await report.getByRole('button', { name: /应用/ }).count(), 0)
    await button('返回报告').click()
    await button('查看另一份修复稿').click()
    assert.ok(await button('应用修复稿').isEnabled())
    assert.equal((await result(rejected)).result.applicable, false)
    await unchanged()
    await close()
    const manual = source + '手写续稿。'
    await raw.fill(manual)
    let final = chapter
    if (creating) {
      const created = page.waitForResponse(r => r.url().endsWith('/studio/chapters') && r.request().method() === 'POST')
      await button('创建并继续').click()
      if (creating === 'idea') await button('确认创建').click()
      final = studio + '/chapters/' + (await (await created).json()).data.id
    } else {
      await button('保存').click()
      await page.getByText('章节已保存').waitFor()
    }
    assert.equal((await send(final)).raw_text, manual)
    assert.deepEqual((await send(final + '/history')).map(item => item.raw_text), creating ? [manual] : [manual, source])
    await verifyReceipts()
    console.log(creating || 'edit', valid, rejected, 'manual saved')
    return
  }
  if (large) {
    await preview.getByText('无法可靠定位变化，请对照两侧全文').waitFor()
    assert.equal(await preview.locator('mark').count(), 0)
    assert.equal((await send(controls)).source_calls.length, creating ? 4 : 2)
    assert.deepEqual(await send(chapter + '/history'), history)
    assert.equal((await send(chapters)).pagination.total, count)
    return
  }
  const next = preview.getByRole('button', { name: '下一处' })
  await next.waitFor({ timeout: 3000 })
  const left = preview.getByLabel("修改前")
  const right = preview.getByLabel("修改后")
  const stops = await left.locator("mark").count()
  assert.ok(stops >= 6)
  assert.ok((await left.locator("mark").allTextContents()).includes("弃用车票。\n"))
  assert.ok((await right.locator("mark").allTextContents()).includes("汽笛响。\n"))
  for (let i = 1; i < stops - Number(outside); i++) await next.press("Enter")
  assert.ok(await next.evaluate(el => el.matches(":focus-visible") && getComputedStyle(el).outlineStyle !== "none"))
  for (const [pane, word] of [[left, "另一侧"], [right, "车尾"]]) {
    const mark = pane.locator("mark[aria-current=true]")
    assert.equal(await mark.textContent(), word)
    assert.ok(await mark.evaluate(el => el.getBoundingClientRect().bottom <= el.parentElement.getBoundingClientRect().bottom))
    const scrollEnd = pane.evaluate(el => new Promise(resolve =>
      el.addEventListener('scrollend', () => resolve(true), { once: true })))
    await pane.press("PageUp")
    await scrollEnd
  }
  if (outside) {
    assert.match(await preview.getByRole('status').innerText(), /选中范围内/)
    await next.press('Enter')
    assert.match(await preview.getByRole('status').innerText(), /越界：修改了未选中的内容/)
    assert.equal(await right.locator('mark[aria-current=true]').textContent(), '开口')
  }
  await preview.getByRole("button", { name: "上一处" }).press("Enter")
  await verify()
  const position = await right.evaluate(el => el.scrollTop)
  const selected = await right.locator('mark[aria-current=true]').textContent()
  await button('返回报告').press('Enter')
  assert.equal(await intent.inputValue(), '指车尾')
  if (outside) {
    assert.ok(await report.evaluate(el => el.contains(document.activeElement)))
    await report.getByText(/修改超出所选范围，整份建议未应用且不可应用/).waitFor()
  }
  await button('查看修复预览').click()
  assert.equal(await right.locator('mark[aria-current=true]').textContent(), selected)
  assert.equal(await right.evaluate(el => el.scrollTop), position)
  await report.getByRole('button', { name: '关闭', exact: true }).last().press('Enter')
  await report.waitFor({ state: 'hidden' })
  await button('检查结果').click()
  await verify()
  assert.equal((await send(studio + '/chapters/review?project_id=canvas-project')).raw_text, original)
  const calls = (await send(controls)).source_calls
  assert.equal(calls.length, creating ? 4 : 2)
  assert.ok(calls.every(text => text.includes(source)))
  const received = JSON.parse(calls.at(-1).split('## 一致性检查结果\n')[1].split('\n\n## 原文剧本')[0])
  assert.deepEqual(received.issues.map(i => [i.excerpt, i.instruction]), [[first, ''], [last, '指车尾']])
  for (const width of [375, 1440]) {
    await page.setViewportSize({ width, height: 812 })
    // 重新打开时弹窗祖先仍在按原按钮位置缩放，等进入动画结束再测实际布局。
    await page.waitForFunction(() => !document.querySelector('.ant-zoom-enter, .ant-zoom-appear, .ant-zoom-leave'))
    await preview.getByLabel('修改后').scrollIntoViewIfNeeded()
    const left = await preview.getByLabel('修改前').boundingBox()
    const right = await preview.getByLabel('修改后').boundingBox()
    if (outside && width === 375) {
      await next.tap()
      assert.equal(await preview.getByLabel('修改后').locator('mark[aria-current=true]').textContent(), '开口')
      await preview.getByLabel('修改前').tap()
      await preview.getByLabel('修改后').tap()
      assert.equal(await preview.getByLabel('修改前').locator('mark[aria-current=true]').textContent(), '沉默')
      await preview.getByRole('button', { name: '上一处' }).tap()
      await button('返回报告').tap()
      assert.equal(await intent.inputValue(), '指车尾')
      await button('查看修复预览').tap()
      assert.equal(await preview.getByLabel('修改后').locator('mark[aria-current=true]').textContent(), '车尾')
    }
    assert.equal(right.y > left.y + 20, width === 375)
    assert.ok(right.x + right.width <= width, JSON.stringify({ width, left, right }))
  }
  if (outside) {
    await report.getByRole('button', { name: '关闭', exact: true }).last().click()
    await report.waitFor({ state: 'hidden' })
    assert.deepEqual(await work(), before)
    assert.deepEqual(await send(chapter + '/history'), history)
    assert.equal((await send(chapters)).pagination.total, count)
    if (creating) {
      assert.equal((await send(controls)).source_calls.length, 4)
      return
    }
    const manual = source + '手写续稿。'
    await page.getByLabel('章节原文', { exact: true }).fill(manual)
    await button('保存').click()
    await page.getByText('章节已保存').waitFor()
    assert.equal((await send(chapter)).raw_text, manual)
    assert.deepEqual((await send(chapter + '/history')).map(item => item.raw_text), [manual, source])
    assert.equal((await send(controls)).source_calls.length, 2)
    return
  }
  assert.equal((await send(chapters)).pagination.total, count)
  const repair = await send(api + '/api/v1/film/tasks/' + task + '/result')
  assert.equal(repair.operation_key, 'script_optimize')
  assert.equal(repair.result.source_text, source)
  assert.equal(repair.result.optimized_script_text, repaired)
  assert.equal(creating ? repair.metadata.draft_id : repair.metadata.chapter_id, creating ? submitted.draft_id : 'review')
  assert.equal(await report.getByRole('button', { name: /应用/ }).count(), 1)
  const reads = []
  page.on('request', request => {
    if (request.url().endsWith('/film/tasks/' + task + '/result')) reads.push(request)
  })
  await button('应用修复稿').dblclick()
  await report.waitFor({ state: 'hidden' })
  assert.equal(reads.length, 1)
  assert.equal(await raw.inputValue(), repaired)
  assert.equal((await send(chapter)).raw_text, original)
  assert.deepEqual(await send(chapter + '/history'), history)
  assert.equal((await send(chapters)).pagination.total, count)
  if (creating) await button(/待复核.*场景在车外/).waitFor({ timeout: 3000 })
  await raw.press('ControlOrMeta+z')
  assert.ok(await raw.inputValue() === source, '撤销应还原冻结原文')
  await raw.press('ControlOrMeta+Shift+z')
  assert.equal(await raw.inputValue(), repaired)
  await page.reload()
  if (creating) {
    await button(/新建章节/).click()
    await button(/续写 · 灯下/).click()
  }
  assert.equal(await raw.inputValue(), repaired)
  const final = repaired + '手写续稿。'
  await raw.fill(final)
  if (creating) {
    const created = page.waitForResponse(r => r.url().endsWith('/studio/chapters') && r.request().method() === 'POST')
    await button('创建并继续').click()
    const id = (await (await created).json()).data.id
    assert.equal((await send(studio + '/chapters/' + id)).raw_text, final)
    return
  }
  await button('保存').click()
  await page.getByText('章节已保存').waitFor()
  assert.equal((await send(chapter)).raw_text, final)
  assert.deepEqual((await send(chapter + '/history')).map(item => item.raw_text), [final, source])
  await page.goto(origin + '/tests/sourceComparison.html')
  for (const label of ['无可比较内容', '加载中', '加载失败', '两侧内容相同']) {
    await page.getByText(label, { exact: true }).waitFor()
  }
  const draft = page.getByLabel('新稿').last()
  assert.equal(await draft.isEditable(), false)
  await draft.press('Control+End')
  assert.equal(await draft.inputValue(), '甲\n\n丙')
  assert.deepEqual(await page.getByRole("button").allTextContents(), ["上一处", "下一处"])
  assert.equal(await page.getByLabel("返回稿").textContent(), "李哥好。\n她开口。")
  assert.equal(await page.getByLabel("返回稿").locator("mark").textContent(), "开口")
  assert.equal(await page.getByLabel("旧篇").textContent(), "甲".repeat(600))
  assert.equal(await page.getByLabel("新篇").textContent(), "乙".repeat(600))
}
try {
  await check()
  if (!restricted && !takeover && !deleted && !legacy && !process.argv.includes('--layouts')) await check(true)
  if (!restricted && (replay || interrupted || incomplete)) await check('idea')
} finally {
  await cleanup()
}
