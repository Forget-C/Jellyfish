import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { createServer } from 'vite'
import { browserCleanup, browserOutput } from './browser-runtime.mjs'

const { chromium } = createRequire(import.meta.url)('playwright')
const root = fileURLToPath(new URL('..', import.meta.url)); process.chdir(root)
const port = Number(process.env.CHAPTER_EDITOR_PORT || 4205)
const server = await createServer({ root, server: { host: '127.0.0.1', port, strictPort: true, open: false } })
const evidence = await browserOutput('jellyfish-chapter-list-')
const chapters = Array.from({ length: 105 }, (_, i) => ({ id: `ch${i + 1}`, project_id: 'p1', index: i + 1, title: `章节 ${i + 1}`, raw_text: '她推开门。', condensed_text: '推门。', sequence_count: i === 0 ? 2 : 0, canvas_count: i === 0 ? 3 : 0, status: 'draft' }))
delete chapters[104].sequence_count
delete chapters[104].canvas_count
chapters[2].raw_text = ''
chapters[3].condensed_text = ''
const writes = [], requests = [], errors = []
const taskResults = { simplify: { simplified_script_text: '智能精简内容。' }, check: { has_issues: false, issues: [], summary: "无混淆" }, optimize: { optimized_script_text: " 她推开门。优化后的原文。\n" } }
const simplificationRequests = [], checks = [], repairs = []
let checkCount = 0, simplifyCount = 0
const previousCheckStartedAt = Date.parse('2026-11-18T06:44:00Z') / 1000
const newCheckStartedAt = Date.parse('2026-11-19T02:30:00Z') / 1000
let lastChapterOneCheck = previousCheckStartedAt
let holdSimplify = false, holdCheck = false
let holdCheckResult, releaseCheckResult
let failCreate = false
let sourceChanged = false, failSave = false, failRead = false, holdSave = false, releaseSave
let browser, page
const cleanup = browserCleanup(() => ({ browser, server }))
try {
  await server.listen(); browser = await chromium.launch({ headless: true, channel: process.env.PLAYWRIGHT_CHANNEL || undefined })
  page = await browser.newPage({ viewport: { width: 1440, height: 900 } }); page.setDefaultTimeout(10000)
  await page.addInitScript(() => { window.__ENV = { BACKEND_URL: location.origin } })
  page.on('pageerror', error => errors.push(error.message))
  await page.route('**/api/**', async route => {
    const req = route.request(), url = new URL(req.url()), path = url.pathname
    requests.push({ path, query: url.search, method: req.method() })
    const respond = data => route.fulfill({ json: { success: true, data } })
    if (path.endsWith('/consistency-check/tasks')) {
      assert.equal(path, '/api/v1/text/consistency-check/tasks')
      checks.push(req.postDataJSON())
      const source = req.postDataJSON().script_text
      const notes = (req.postDataJSON().source_explanations ?? []).map(item => ({ kind: 'explanation', excerpt: '', ...item }))
      const noteHash = items => createHash('sha256').update(JSON.stringify(items.map(item => Object.fromEntries(Object.entries(item).sort(([a], [b]) => a.localeCompare(b)))))).digest('hex')
      taskResults.check = { policy_version: 2, review_version: noteHash(notes), has_issues: true, issues: [{ issue_type: 'fact', classification: 'contradiction', excerpt: source, description: '需要核对', suggestion: '修复标点' }], check_scope: 'source_consistency', source_version: createHash('sha256').update(source).digest('hex'), explanation_version: createHash('sha256').update('[]').digest('hex') }
      taskResults.check.explanation_version = noteHash(notes.filter(item => item.policy_version === 2 && item.source_version === taskResults.check.source_version))
      if (notes.length) taskResults.check.issues.push({ target: 'explanation', explanation_id: notes[0].id, issue_type: 'explanation_scope', description: '解释可能混入拍摄安排', suggestion: '请核对原意' })
      taskResults.optimize.review_version = taskResults.check.review_version
      taskResults.optimize.policy_version = 2
      taskResults.optimize.source_text = source
      taskResults.optimize.explanation_version = createHash('sha256').update('[]').digest('hex')
      return respond({ task_id: `check${++checkCount}`, status: 'queued' })
    }
    if (path.endsWith('/optimization/tasks')) {
      assert.equal(path, '/api/v1/text/optimization/tasks')
      repairs.push(req.postDataJSON())
      if (!req.postDataJSON().chapter_id) taskResults.optimize.optimized_script_text = '她推开门。'
      return respond({ task_id: 'optimize', status: 'queued' })
    }
    if (path.endsWith('/simplification/tasks')) {
      assert.equal(path, '/api/v1/text/simplification/tasks')
      assert.equal(req.method(), 'POST')
      assert.ok(req.postDataJSON().request_id)
      assert.ok(req.postDataJSON().script_text)
      simplificationRequests.push(req.postDataJSON())
      return respond({ task_id: `simplify${++simplifyCount}`, status: 'queued' })
    }
    const events = path.match(/\/film\/tasks\/(simplify\d+)\/events$/)
    if (events) {
      const status = holdSimplify ? 'running' : 'succeeded'
      const payload = { task_id: events[1], status, progress: holdSimplify ? 30 : 100 }
      const cursor = holdSimplify ? 1 : 2
      const type = 'task.status'
      return route.fulfill({ contentType: 'text/event-stream', body:
        `id: ${cursor}\nevent: ${type}\ndata: ${JSON.stringify({ task_id: events[1], cursor, type, payload })}\n\n` })
    }
    const cancelled = path.match(/\/film\/tasks\/(simplify\d+)\/cancel$/)
    if (cancelled) return respond({ task_id: cancelled[1], status: 'cancelled', effective_immediately: true })
    if (path.endsWith('/film/tasks') && url.searchParams.get('target_type') === 'consistency_check'
      && url.searchParams.get('target_id') === 'ch1' && url.searchParams.get('statuses') === 'succeeded') {
      return respond({ items: [{ status: 'succeeded', started_at_ts: lastChapterOneCheck }], total: 1 })
    }
    const taskPath = path.match(/\/film\/tasks\/(check\d+|optimize|simplify\d+)\/(status|result)$/)
    if (taskPath) {
      if (taskPath[1] === 'check90') return respond({
        task_id: 'check90', status: 'succeeded', result: {
          check_scope: 'source_consistency', has_issues: false, issues: [],
        },
      })
      const key = taskPath[1].replace(/\d+$/, '')
      if (key === 'check' && holdCheck) return respond({ task_id: taskPath[1], status: 'running', progress: 30 })
      if (key === 'check' && holdCheckResult && taskPath[2] === 'result') await holdCheckResult
      if (key === 'simplify' && holdSimplify) return respond({ task_id: taskPath[1], status: 'running', progress: 30 })
      if (taskPath[1] === 'check1') lastChapterOneCheck = newCheckStartedAt
      return respond({ task_id: taskPath[1], status: 'succeeded', progress: 100, started_at_ts: newCheckStartedAt, result: taskResults[key] })
    }
    if (path.endsWith('/projects/p1')) return respond({ id: 'p1', name: '章节管理测试', stats: {} })
    if (path.endsWith('/chapters')) {
      if (req.method() === 'POST') {
        if (failCreate) return route.fulfill({ status: 503, json: { detail: '章节创建失败' } })
        const body = req.postDataJSON(); writes.push(body); chapters.push({ ...body, sequence_count: 0 }); return respond(body)
      }
      const q = url.searchParams.get('q') || ''
      if (q === '读取失败') return route.fulfill({ status: 503, json: { detail: '列表不可用' } })
      const pageNumber = Number(url.searchParams.get('page') || 1), size = Number(url.searchParams.get('page_size') || 10)
      let matching = chapters.filter(ch => ch.title.includes(q))
      if (url.searchParams.get('is_desc') === 'true') matching = [...matching].reverse()
      return respond({ items: matching.slice((pageNumber - 1) * size, pageNumber * size), pagination: { page: pageNumber, page_size: size, total: matching.length, max_page: Math.ceil(matching.length / size) } })
    }
    if (/\/directing\/chapters\/ch1\/sequences\/s[12]\/objects$/.test(path)) {
      return respond({ revision: 0, source_changed: sourceChanged, objects: [], assets: [] })
    }
    const directingChapter = path.match(/\/projects\/p1\/directing\/chapters\/([^/]+)(?:\/(workbench-management|division\/history))?$/)
    if (directingChapter) {
      const [, id, resource] = directingChapter
      const chapter = chapters.find(ch => ch.id === id)
      if (!chapter) return route.fulfill({ status: 404, json: { detail: '章节不属于当前项目' } })
      if (resource === 'division/history') return respond({ items: [], total: 0, active_task_ids: [] })
      return respond({
        chapter_id: id, title: chapter.title, raw_text: chapter.raw_text,
        source_version: 'v1', has_source: true, historical_sequences: [],
        sequences: id === 'ch1' ? [1, 2].map(i => ({
          id: `s${i}`, position: i - 1, title: `场次 ${i}`, version: 1,
          source_excerpt: '她推开门。', source_text: '她推开门。', source_changed: sourceChanged,
        })) : [],
      })
    }
    const overview = path.match(/\/directing\/chapters\/(ch\d+)\/overview$/)
    if (overview) return respond({ chapter_id: overview[1], title: chapters.find(ch => ch.id === overview[1]).title, source_version: 'v1', sequences: overview[1] === 'ch1' ? [1, 2].map(i => ({ id: `s${i}`, position: i - 1, title: `场次 ${i}`, source_excerpt: '她推开门。', source_changed: sourceChanged, design_count: 0, confirmed_design_count: 0, plan_count: 0, confirmed_plan_count: 0, take_count: 0, unreviewed_take_count: 0, active_cut_revision_id: null })) : [] })
    const chapterRead = path.match(/\/studio\/chapters\/([^/]+)$/)
    if (chapterRead) {
      const chapter = chapterRead[1] === 'foreign' ? { ...chapters[0], id: 'foreign', project_id: 'p2' } : chapters.find(ch => ch.id === chapterRead[1])
      if (!chapter || failRead) return route.fulfill({ status: 503, json: { detail: '章节读取失败' } })
      if (req.method() === 'PATCH') {
        const body = req.postDataJSON(); writes.push(body)
        if (holdSave) await new Promise(resolve => { releaseSave = resolve })
        if (failSave) return route.fulfill({ status: 409, json: { detail: '章节保存冲突' } })
        if (body.raw_text !== undefined && body.raw_text !== chapter.raw_text) sourceChanged = true
        Object.assign(chapter, body)
        const { sequence_count, canvas_count, ...withoutCount } = chapter
        return respond(withoutCount)
      }
      return respond(chapter)
    }
    return respond({ items: [], total: 0 })
  })
  const base = `http://127.0.0.1:${port}/projects/p1?tab=chapters`
  const editor = page.getByRole('dialog', { name: /^编辑章节/ })
  const save = () => editor.getByRole('button', { name: /^保\s*存$/ }).click()
  const narrowEditorSpacing = async (dialog, name) => {
    const field = dialog.getByRole('textbox', { name, exact: true })
    const toolbar = dialog.locator('.app-page-toolbar')
    const [fieldTop, toolbarBottom] = await Promise.all([
      field.evaluate(input => input.closest('label').getBoundingClientRect().top),
      toolbar.evaluate(header => header.getBoundingClientRect().bottom),
    ])
    const gap = fieldTop - toolbarBottom
    assert.ok(Math.abs(gap - 24) <= 2, `${name} at 375px: toolbar-to-field gap is ${gap}px`)
    assert.equal(await dialog.evaluate(element => element.scrollWidth <= element.clientWidth + 1), true, `${name} at 375px: editor overflow`)
  }
  await page.goto(base)
  await page.getByRole('cell', { name: '3 张画布', exact: true }).waitFor()
  await page.getByRole('button', { name: /新建章节/ }).click()
  const create = page.getByRole('dialog', { name: '新建章节', exact: true })
  await create.getByRole('heading', { name: '原文', exact: true }).waitFor({ timeout: 3000 })
  assert.equal(await create.getByRole('complementary', { name: '原文补充解释' }).count(), 0)
  const draftCheck = create.getByRole('button', { name: '原文一致性检查', exact: true })
  assert.equal(await draftCheck.isDisabled(), true)
  const draftSimplify = create.getByRole('button', { name: '智能精简', exact: true })
  await draftSimplify.waitFor({ timeout: 2000 })
  assert.equal(await draftSimplify.isDisabled(), true)
  await page.keyboard.press('Escape')
  await create.waitFor({ state: 'hidden' })
  assert.deepEqual(await page.getByRole('columnheader').allTextContents(), ['章节名称', '原文预览', '原文字数', '画布数', '操作'])
  assert.equal(requests.some(row => /overview|assembly|sequences/.test(row.path)), false)
  const row = title => page.locator('.ant-table-row').filter({ has: page.getByRole('button', { name: title, exact: true }) })
  await row('1. 章节 1 · 编辑章节').getByRole('button', { name: '工作台管理', exact: true }).waitFor()
  await row('2. 章节 2 · 编辑章节').getByRole('button', { name: '划分场次', exact: true }).waitFor()
  await row('3. 章节 3 · 编辑章节').getByRole('button', { name: '编辑原文', exact: true }).waitFor()
  assert.equal(await page.locator('.ant-drawer-open').count(), 0)
  await page.getByRole('button', { name: '用户与语言设置' }).click()
  await page.getByRole('menuitem', { name: 'English', exact: true }).click()
  await page.setViewportSize({ width: 375, height: 812 })
  await page.getByRole('button', { name: '1. 章节 1 · Edit chapter', exact: true }).click()
  const englishEditor = page.getByRole('dialog', { name: 'Edit chapter · 章节 1' })
  assert.equal(await englishEditor.getByRole('textbox', { name: 'Chapter source', exact: true }).inputValue(), '她推开门。')
  assert.equal(await englishEditor.getByRole('textbox', { name: 'Chapter name' }).inputValue(), '章节 1')
  await narrowEditorSpacing(englishEditor, 'Chapter name')
  await page.route('**/consistency-check/tasks', route => route.fulfill({
    json: { success: true, data: { task_id: 'check90', status: 'queued' } },
  }), { times: 1 })
  await englishEditor.getByRole('button', { name: 'Source consistency check' }).click()
  await page.getByText('Consistency check started', { exact: true }).waitFor()
  await englishEditor.getByRole('button', { name: 'Check results', exact: true }).click()
  const englishReport = page.getByRole('dialog', { name: 'Source consistency results', exact: true })
  await englishReport.getByText('No source consistency issues found', { exact: true }).waitFor()
  assert.equal(await englishReport.evaluate(dialog => dialog.scrollWidth <= dialog.clientWidth + 1), true)
  await englishReport.getByRole('button', { name: 'Close', exact: true }).last().click()
  await englishReport.waitFor({ state: 'hidden' })
  await englishEditor.getByRole('button', { name: 'Back', exact: true }).waitFor()
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(base)
  await page.getByRole('button', { name: 'User and language settings' }).click()
  await page.getByRole('menuitem', { name: '简体中文', exact: true }).click()
  await page.getByRole('button', { name: '10. 章节 10 · 编辑章节', exact: true }).scrollIntoViewIfNeeded()
  const tableTop = await page.locator('.app-workspace-scroll').evaluate(element => element.scrollTop)
  assert.ok(tableTop > 100)
  await page.waitForFunction(top => JSON.parse(sessionStorage.getItem('chapter-browse:["p1",""]') || '{}').top === top, tableTop)
  await page.reload()
  await page.getByRole('button', { name: '10. 章节 10 · 编辑章节', exact: true }).waitFor()
  await page.waitForFunction(top => Math.abs(document.querySelector('.app-workspace-scroll').scrollTop - top) < 2, tableTop)
  await page.locator('.ant-pagination-item-11').click()
  await page.getByRole('button', { name: '105. 章节 105 · 编辑章节', exact: true }).waitFor()
  const unknownCount = row('105. 章节 105 · 编辑章节')
  await unknownCount.getByRole('cell', { name: '—', exact: true }).waitFor()
  assert.equal(await unknownCount.getByRole('cell', { name: '0 张画布', exact: true }).count(), 0)
  await page.reload()
  await page.getByRole('button', { name: '105. 章节 105 · 编辑章节', exact: true }).waitFor()
  await page.getByRole('searchbox', { name: '搜索章节', exact: true }).fill('章节 104')
  await page.getByRole('button', { name: '104. 章节 104 · 编辑章节', exact: true }).waitFor()
  assert.equal(await page.locator('.ant-table-tbody .ant-table-row').count(), 1)
  await page.getByRole('searchbox', { name: '搜索章节', exact: true }).fill('读取失败')
  await page.getByText('章节列表读取失败，请重试', { exact: true }).waitFor()
  assert.equal(await page.getByText('添加第一章，开始划分场次', { exact: true }).count(), 0)
  await page.getByRole('searchbox', { name: '搜索章节', exact: true }).fill('章节 1')
  await page.getByRole('button', { name: '1. 章节 1 · 编辑章节', exact: true }).click()
  await editor.getByRole('textbox', { name: '章节名称', exact: true }).waitFor()
  assert.equal(await editor.getByRole('button', { name: /^保\s*存$/ }).isDisabled(), true)
  assert.equal(writes.length, 0)
  await editor.getByRole('textbox', { name: '章节名称', exact: true }).fill('第一章重命名')
  await save()
  await editor.getByText('编辑章节 · 第一章重命名', { exact: false }).waitFor()
  assert.equal(await editor.evaluate(element => element.closest('.resource-editor-drawer') !== null), true)
  const historyButton = editor.getByRole('button', { name: '版本历史', exact: true })
  await historyButton.press('Enter')
  const history = page.getByRole('dialog', { name: '历史版本', exact: true })
  await history.waitFor()
  await page.keyboard.press('Escape')
  await history.waitFor({ state: 'hidden' })
  await page.waitForFunction(() => document.activeElement?.textContent === '版本历史')
  assert.ok(await editor.isVisible())
  assert.deepEqual(writes.at(-1), { title: '第一章重命名' })
  assert.equal(await editor.getByRole('button', { name: '确认保存原文', exact: true }).count(), 0)
  const result = page.getByRole('dialog', { name: '精简结果', exact: true })
  const openResult = () => editor.getByRole('button', { name: '精简结果', exact: true }).click()
  const closeResult = async () => {
    await result.getByRole('button', { name: '关闭', exact: true }).last().click()
    await result.waitFor({ state: 'hidden' })
  }
  const resultText = result.getByRole('textbox', { name: '精简内容', exact: true })
  const currentRaw = editor.getByRole('textbox', { name: '章节原文', exact: true })
  await openResult()
  assert.equal(await result.getByRole('textbox', { name: '当前原文', exact: true }).evaluate(input => input.readOnly), true)
  await resultText.fill('开门。')
  await page.keyboard.press('Escape')
  await result.waitFor({ state: 'hidden' })
  await page.waitForFunction(() => document.activeElement?.textContent === '精简结果')
  assert.equal(await currentRaw.inputValue(), '她推开门。')
  await save()
  await page.waitForFunction(() => !document.querySelector('.chapter-editor-drawer .ant-btn-loading'))
  assert.deepEqual(writes.at(-1), { condensed_text: '开门。' })
  await openResult()
  assert.equal(await resultText.inputValue(), '开门。')
  await resultText.fill('')
  await closeResult()
  await openResult()
  assert.equal(await resultText.inputValue(), '')
  await resultText.fill('开门。')
  holdSimplify = true
  await result.getByRole('button', { name: '再次发起', exact: true }).click()
  await page.getByRole('button', { name: '再次发起', exact: true }).last().click()
  await result.getByRole('button', { name: '取消精简', exact: true }).click()
  await result.getByRole('button', { name: '取消精简', exact: true }).waitFor({ state: 'hidden' })
  assert.equal(await resultText.inputValue(), '开门。')
  holdSimplify = false
  await closeResult()

  await editor.getByRole('textbox', { name: '章节原文', exact: true }).fill('她推开门！')
  const beforeRaw = writes.length
  await save()
  await editor.getByRole('button', { name: '确认保存原文', exact: true }).waitFor()
  assert.equal(writes.length, beforeRaw)
  await editor.getByRole('textbox', { name: '章节原文', exact: true }).fill('她推开门？')
  await editor.getByRole('button', { name: '确认保存原文', exact: true }).waitFor({ state: 'hidden' })
  await save()
  failSave = true
  await editor.getByRole('button', { name: '确认保存原文', exact: true }).click()
  await editor.getByText('章节保存冲突', { exact: false }).waitFor()
  assert.equal(await editor.getByRole('textbox', { name: '章节原文', exact: true }).inputValue(), '她推开门？')
  failSave = false; holdSave = true
  await editor.getByRole('button', { name: '确认保存原文', exact: true }).click()
  await page.waitForFunction(() => document.querySelector('.chapter-editor-drawer .ant-btn-loading'))
  assert.equal(await editor.getByRole('textbox', { name: '章节原文', exact: true }).isDisabled(), true)
  assert.equal(await editor.getByRole('button', { name: /^保\s*存$/ }).isDisabled(), true)
  while (!releaseSave) await new Promise(resolve => setTimeout(resolve, 10))
  holdSave = false; releaseSave()
  await editor.getByRole('button', { name: '查看本章场次并核对', exact: true }).waitFor()
  assert.deepEqual(writes.at(-1), { raw_text: '她推开门？' })
  await editor.getByText('上次检查 2026/11/18 14:44', { exact: true }).waitFor()
  await editor.getByRole('button', { name: '原文一致性检查', exact: true }).click()
  await editor.getByText('上次检查 2026/11/19 10:30', { exact: true }).waitFor()
  const report = page.getByRole('dialog', { name: '原文一致性检查结果', exact: true })
  const openCheckReport = drawer => drawer.getByRole('button', { name: '检查结果', exact: true }).click()
  const closeCheckReport = async () => {
    await report.getByRole('button', { name: '关闭', exact: true }).last().click()
    await report.waitFor({ state: 'hidden' })
  }
  await openCheckReport(editor)
  await report.getByRole('combobox', { name: '问题1性质' }).click()
  await page.getByText('原文异常，需要修复', { exact: true }).click()
  await report.getByRole('button', { name: '生成修复建议', exact: true }).click()
  await report.getByRole('button', { name: '应用修复稿', exact: true }).waitFor()
  await closeCheckReport()
  const addExplanation = editor.getByRole('button', { name: '选段添加解释', exact: true })
  const selectSource = async () => {
    const input = editor.getByRole('textbox', { name: '章节原文', exact: true })
    await input.focus()
    await input.press('ControlOrMeta+a')
  }
  assert.equal(await addExplanation.count(), 0)
  await selectSource()
  await addExplanation.click()
  await editor.getByRole('textbox', { name: '解释1内容', exact: true }).fill('尚未复核的背景说明')
  await openCheckReport(editor)
  await report.getByText('检查结果已过期或为旧版检查，请重新检查后修复', { exact: true }).waitFor()
  assert.ok(await report.getByRole('button', { name: '应用修复稿', exact: true }).isDisabled())
  await closeCheckReport()
  await editor.getByRole('button', { name: '重新选段 1', exact: true }).click()
  await editor.getByRole('button', { name: '取消选段', exact: true }).waitFor()
  const beforeRemoveExplanation = writes.length
  await editor.getByRole('button', { name: '移除解释', exact: true }).click()
  assert.equal(writes.length, beforeRemoveExplanation)
  await editor.getByRole('button', { name: '取消选段', exact: true }).waitFor({ state: 'hidden' })
  await editor.getByRole('heading', { name: '原文补充解释（0）', exact: true }).waitFor()

  assert.equal(await editor.getByRole('textbox', { name: '章节原文', exact: true }).inputValue(), '她推开门？')
  await openCheckReport(editor)
  await page.screenshot({ path: join(evidence, 'source-repair-preview.png'), animations: 'disabled' })
  await report.getByRole('button', { name: '应用修复稿', exact: true }).click()
  await page.waitForFunction(() => document.querySelector('textarea[aria-label="章节原文"]')?.value === ' 她推开门。优化后的原文。\n')
  const beforeAI = writes.length
  await save()
  await editor.getByRole('button', { name: '确认保存原文', exact: true }).waitFor()
  assert.equal(writes.length, beforeAI)
  await editor.getByRole('button', { name: '确认保存原文', exact: true }).click()
  await page.waitForFunction(() => !document.querySelector('.chapter-editor-drawer .ant-btn-loading'))
  assert.deepEqual(writes.at(-1), { raw_text: ' 她推开门。优化后的原文。\n' })
  await currentRaw.fill('她推开门。新的一天。')
  await openResult()
  await resultText.fill('新的一天。')
  await closeResult()
  await save()
  await editor.getByRole('button', { name: '确认保存原文', exact: true }).click()
  await page.waitForFunction(() => !document.querySelector('.chapter-editor-drawer .ant-btn-loading'))
  assert.deepEqual(writes.at(-1), { raw_text: '她推开门。新的一天。', condensed_text: '新的一天。' })
  await currentRaw.fill('她推开门。新的一天！')
  await editor.getByRole('button', { name: '返回', exact: true }).click()
  const guard = page.getByRole('dialog', { name: '有未保存的修改', exact: true })
  await guard.getByText(/本章已有 2 个场次/).waitFor()
  await guard.getByRole('button', { name: '取消，继续编辑', exact: true }).click()
  assert.equal(await currentRaw.inputValue(), '她推开门。新的一天！')
  await editor.getByRole('button', { name: '返回', exact: true }).click()
  await guard.getByRole('button', { name: '保存后继续', exact: true }).click()
  await editor.waitFor({ state: 'hidden' })
  assert.deepEqual(writes.at(-1), { raw_text: '她推开门。新的一天！' })
  await page.getByRole('searchbox', { name: '搜索章节', exact: true }).fill('')
  await page.getByRole('button', { name: '1. 第一章重命名 · 编辑章节', exact: true }).click()
  await editor.getByText('上次检查 2026/11/19 10:30', { exact: true }).waitFor()
  await currentRaw.fill('待放弃原文')
  await openResult()
  await resultText.fill('待放弃精简')
  await closeResult()
  const beforeDiscard = writes.length
  await editor.getByRole('button', { name: '返回', exact: true }).click()
  await guard.getByRole('button', { name: '放弃修改并继续', exact: true }).click()
  await editor.waitFor({ state: 'hidden' })
  assert.equal(writes.length, beforeDiscard)
  await page.getByRole('button', { name: '1. 第一章重命名 · 编辑章节', exact: true }).click()
  await editor.getByRole('textbox', { name: '章节原文', exact: true }).waitFor()
  assert.equal(await editor.getByRole('textbox', { name: '章节原文', exact: true }).inputValue(), '她推开门。新的一天！')
  await openResult()
  assert.equal(await resultText.inputValue(), '新的一天。')
  await closeResult()
  assert.equal(await editor.getByRole('button', { name: /^保\s*存$/ }).isDisabled(), true)
  await editor.getByRole('button', { name: '返回', exact: true }).click()
  // A patch response without canvas_count must not overwrite the reliable count with zero.
  await page.getByRole('searchbox', { name: '搜索章节', exact: true }).fill('')
  const firstChapter = row('1. 第一章重命名 · 编辑章节')
  await firstChapter.getByRole('cell', { name: '3 张画布', exact: true }).waitFor()
  await firstChapter.getByRole('button', { name: '工作台管理', exact: true }).click()
  await page.getByText('章节原文已变化，仍使用本场已确认摘录。', { exact: true }).waitFor()
  await page.getByRole('button', { name: '返回章节列表', exact: true }).click()
  await page.getByRole('button', { name: '2. 章节 2 · 编辑章节', exact: true }).click()
  await editor.getByRole('textbox', { name: '章节原文', exact: true }).fill('零场章节的新原文')
  await save()
  await page.waitForFunction(() => !document.querySelector('.chapter-editor-drawer .ant-btn-loading'))
  assert.deepEqual(writes.at(-1), { raw_text: '零场章节的新原文' })
  assert.equal(await editor.getByRole('button', { name: '确认保存原文', exact: true }).count(), 0)
  await editor.getByRole('button', { name: '返回', exact: true }).click()
  failRead = true
  await page.getByRole('button', { name: '2. 章节 2 · 编辑章节', exact: true }).click()
  await editor.getByText('章节读取失败', { exact: false }).waitFor()
  assert.equal(await editor.getByRole('button', { name: /^保\s*存$/ }).isDisabled(), true)
  failRead = false
  await editor.getByRole('button', { name: /^重\s*试$/ }).click()
  await editor.getByRole('textbox', { name: '章节名称', exact: true }).waitFor()
  await editor.getByRole('button', { name: '返回', exact: true }).click()
  for (const width of [1440, 1024, 768, 375]) {
    await page.setViewportSize({ width, height: width === 375 ? 812 : 900 })
    await page.goto(base)
    const trigger = page.getByRole('button', { name: '1. 第一章重命名 · 编辑章节', exact: true })
    await trigger.waitFor()
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true, `${width}: table overflow`)
    await page.waitForFunction(() => !document.querySelector('.ant-spin-blur, .ant-spin-spinning'))
    await page.screenshot({ path: join(evidence, `table-${width}.png`), animations: 'disabled' })
    await trigger.focus(); await page.keyboard.press('Enter')
    await editor.getByRole('textbox', { name: '章节名称', exact: true }).waitFor()
    const saveButton = editor.getByRole('button', { name: '保存', exact: true })
    assert.equal(await saveButton.evaluate(button => getComputedStyle(button).fontSize), '13px')
    assert.ok((await saveButton.boundingBox()).height >= (width < 768 ? 36 : 32))
    assert.equal(await editor.getByRole('textbox', { name: '章节原文', exact: true }).evaluate(text => getComputedStyle(text).lineHeight), '23.8px')
    assert.equal(await editor.getByText('修改原文不会同步已有场次', { exact: true }).evaluate(hint => getComputedStyle(hint).fontSize), '12px')
    const spacing = await editor.evaluate(dialog => {
      const back = dialog.querySelector('button[aria-label="返回"]')
      const name = dialog.querySelector('input[aria-label="章节名称"]')
      const label = document.createRange()
      label.selectNode(name.closest('label').firstChild)
      return {
        gap: label.getBoundingClientRect().top - back.getBoundingClientRect().bottom,
        bodyPadding: getComputedStyle(name.closest('.ant-drawer-body')).paddingBlockStart,
        fieldMargin: getComputedStyle(name.closest('label')).marginBlockStart,
        actionsBelowHeading: dialog.querySelector('.resource-editor-page-actions').getBoundingClientRect().top >= back.getBoundingClientRect().bottom,
      }
    })
    if (width < 768) {
      assert.equal(spacing.bodyPadding, '12px')
      assert.equal(spacing.fieldMargin, '12px')
      assert.ok(spacing.actionsBelowHeading, 'narrow toolbar actions wrap below the heading')
      await narrowEditorSpacing(editor, '章节名称')
    } else {
      assert.ok(Math.abs(spacing.gap - 33) <= 2, `${width}px: return-to-name gap is ${spacing.gap}px`)
    }
    assert.equal(await editor.evaluate(element => element.scrollWidth <= element.clientWidth + 1), true, `${width}: editor overflow`)
    const close = editor.getByRole('button', { name: '返回', exact: true })
    await close.scrollIntoViewIfNeeded()
    assert.equal(await close.evaluate(element => { const box = element.getBoundingClientRect(); return element.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)) }), true, `${width}: close obscured`)
    await editor.getByRole('textbox', { name: '章节名称', exact: true }).scrollIntoViewIfNeeded()
    await page.screenshot({ path: join(evidence, `editor-${width}.png`), animations: 'disabled' })
    await page.keyboard.press('Escape')
    await editor.waitFor({ state: 'hidden' })
    assert.equal(await trigger.evaluate(element => document.activeElement === element), true, `${width}: editor focus return`)
  }
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.getByRole('button', { name: /新建章节/ }).click()
  assert.ok(await create.evaluate(element => element.closest('.resource-editor-drawer') !== null))
  assert.ok(await create.getByRole('button', { name: '创建并继续', exact: true }).evaluate(button => button.closest('.app-page-toolbar') !== null))
  await create.getByRole('textbox', { name: '章节名称', exact: true }).fill('新建第106章')
  await page.keyboard.press('Escape')
  await guard.getByRole('button', { name: '取消，继续编辑', exact: true }).click()
  assert.equal(await create.getByRole('textbox', { name: '章节名称', exact: true }).inputValue(), '新建第106章')
  const previousTaskRequests = requests.filter(row => row.path.includes('script-processing')).length
  await create.getByRole('button', { name: '创建并继续', exact: true }).click()
  await editor.getByRole('textbox', { name: '章节名称', exact: true }).waitFor()
  assert.equal(await editor.getByRole('textbox', { name: '章节名称', exact: true }).inputValue(), '新建第106章')
  assert.equal(writes.at(-1).index, 106)
  assert.equal(writes.at(-1).raw_text, '')
  assert.equal(requests.filter(row => row.path.includes('script-processing')).length, previousTaskRequests)
  const explanationSource = editor.getByRole('textbox', { name: '章节原文', exact: true })
  await explanationSource.fill(' 李哥来到门口，')
  await explanationSource.press('ControlOrMeta+ArrowLeft')
  await explanationSource.press('Shift+ArrowRight')
  assert.equal(await explanationSource.evaluate(input => input.value.slice(input.selectionStart, input.selectionEnd)), ' ')
  assert.equal(await addExplanation.count(), 0)
  await explanationSource.fill('李哥来到门口，')
  await selectSource()
  await editor.getByText('已选中全文，可添加全章解释', { exact: true }).waitFor()
  await explanationSource.press('Tab')
  assert.equal(await addExplanation.evaluate(button => button === document.activeElement), true)
  await page.keyboard.press('Enter')
  await editor.getByRole('textbox', { name: '解释1内容', exact: true }).fill('此处刻意不交代身份。')
  await editor.getByRole('button', { name: /^保\s*存$/ }).click()
  await page.waitForFunction(() => !document.querySelector('.chapter-editor-drawer .ant-btn-loading'))
  assert.equal(writes.at(-1).source_explanations[0].source_version, '')
  assert.equal(writes.at(-1).source_explanations[0].excerpt, '')
  assert.equal(writes.at(-1).source_explanations[0].start, undefined)
  assert.equal(writes.at(-1).source_explanations[0].end, undefined)
  await editor.getByRole('button', { name: '确认此解释', exact: true }).click()
  await editor.getByRole('button', { name: /^保\s*存$/ }).click()
  await page.waitForFunction(() => !document.querySelector('.chapter-editor-drawer .ant-btn-loading'))
  assert.equal(writes.at(-1).source_explanations[0].source_version, createHash('sha256').update('李哥来到门口，').digest('hex'))
  await page.screenshot({ path: join(evidence, 'source-explanation-confirmed.png'), animations: 'disabled' })
  await editor.getByRole('textbox', { name: '章节原文', exact: true }).fill('李哥来到门口，李哥挥手。')
  await editor.getByText('待复核', { exact: true }).waitFor()
  const reselectExplanation = editor.getByRole('button', { name: '重新选段 1', exact: true })
  await reselectExplanation.click()
  await page.keyboard.press('Shift+ArrowRight')
  await editor.getByRole('button', { name: '取消选段', exact: true }).click()
  assert.equal(await reselectExplanation.evaluate(button => button === document.activeElement), true)
  await editor.getByText('全章', { exact: true }).first().waitFor()
  await reselectExplanation.click()
  await explanationSource.evaluate(input => input.setSelectionRange(7, 9))
  await editor.getByRole('button', { name: '使用所选原文', exact: true }).click()
  assert.equal(await explanationSource.inputValue(), '李哥来到门口，李哥挥手。')
  await editor.getByRole('button', { name: '确认此解释', exact: true }).click()
  await editor.getByRole('button', { name: /^保\s*存$/ }).click()
  await page.waitForFunction(() => !document.querySelector('.chapter-editor-drawer .ant-btn-loading'))
  assert.equal(writes.at(-1).source_explanations[0].start, 7)
  assert.equal(writes.at(-1).source_explanations[0].end, 9)
  await editor.getByRole('button', { name: '原文一致性检查', exact: true }).click()
  await openCheckReport(editor)
  const rejectExplanation = report.getByRole('button', { name: '确认越界，退出采用', exact: true })
  await rejectExplanation.waitFor()
  assert.equal(await editor.getByText('已确认', { exact: true }).count(), 1)
  await rejectExplanation.scrollIntoViewIfNeeded()
  await page.screenshot({ path: join(evidence, 'explanation-review.png'), animations: 'disabled' })
  assert.equal(await editor.getByRole('textbox', { name: '章节原文', exact: true }).inputValue(), '李哥来到门口，李哥挥手。')
  await rejectExplanation.click()
  await closeCheckReport()
  await editor.getByText('待复核', { exact: true }).waitFor()
  await editor.getByRole('button', { name: /^保\s*存$/ }).click()
  await page.waitForFunction(() => !document.querySelector('.chapter-editor-drawer .ant-btn-loading'))
  assert.ok(writes.at(-1).source_explanations[0].policy_version == null)
  assert.equal(writes.at(-1).source_explanations[0].start, 7)
  await editor.getByRole('button', { name: '定位原文', exact: true }).click()
  assert.equal(await editor.getByRole('textbox', { name: '章节原文', exact: true }).evaluate(input => input.selectionStart), 7)
  assert.equal(writes.at(-1).source_explanations[0].text, '此处刻意不交代身份。')


  await editor.getByRole('button', { name: '返回', exact: true }).click()
  await page.goto(`${base}&edit=ch105`)
  await editor.getByText('场次数量读取失败，请重试', { exact: true }).waitFor()
  assert.equal(await editor.getByRole('button', { name: /^保\s*存$/ }).isDisabled(), true)
  await editor.getByRole('button', { name: '返回', exact: true }).click()
  await page.goto(`${base}&edit=foreign`)
  await editor.getByText('章节不存在或不属于当前项目', { exact: true }).waitFor()
  assert.equal(await editor.getByRole('button', { name: /^保\s*存$/ }).isDisabled(), true)
  await editor.getByRole('button', { name: '返回', exact: true }).click()
  await page.goto(`${base}&chapter=foreign`)
  await page.getByText('章节不属于当前项目', { exact: true }).waitFor()
  assert.match(new URL(page.url()).pathname, /\/chapters\/foreign\/workbench-management$/)
  await page.goto(base)
  await page.getByRole('button', { name: /新建章节/ }).click()
  await create.getByRole('textbox', { name: '章节名称', exact: true }).fill('核对后的新章节')
  const source = create.getByRole('textbox', { name: '章节原文', exact: true })
  await source.fill('她推门。')
  await source.press('ControlOrMeta+A')
  assert.equal(await create.getByRole('button', { name: '选段添加解释', exact: true }).count(), 0)
  assert.equal(await create.getByRole('button', { name: '添加全章解释', exact: true }).count(), 0)
  const createButton = create.getByRole('button', { name: '创建并继续', exact: true })
  for (const width of [1440, 1024, 375]) {
    await page.setViewportSize({ width, height: 812 })
    assert.ok(await source.isVisible())
    assert.ok(await createButton.isVisible())
    const [drawerBox, sourceBox] = await Promise.all([create.boundingBox(), source.boundingBox()])
    assert.ok(drawerBox.width - sourceBox.width < 80, `新建正文应占满抽屉（${width}px）`)
    assert.equal(await create.getByRole('group', { name: '章节内容', exact: true }).count(), 0)
    assert.equal(await create.evaluate(dialog => dialog.scrollWidth <= dialog.clientWidth + 1), true)
  }
  await narrowEditorSpacing(create, '章节名称')
  await page.setViewportSize({ width: 1440, height: 900 })

  holdCheck = true
  await draftCheck.click()
  await create.getByRole('button', { name: '取消检查', exact: true }).waitFor()
  assert.equal(await createButton.isDisabled(), true)
  assert.equal(checks.at(-1).chapter_id, undefined)
  assert.equal(checks.at(-1).script_text, '她推门。')
  assert.deepEqual(checks.at(-1).source_explanations, [])
  holdCheckResult = new Promise(resolve => { releaseCheckResult = resolve })
  const resultRequested = page.waitForRequest(request => /\/film\/tasks\/check\d+\/result$/.test(request.url()))
  holdCheck = false
  await resultRequested
  assert.equal(await createButton.isDisabled(), true)
  releaseCheckResult()
  await openCheckReport(create)
  const nature = report.getByRole('combobox', { name: '问题1性质' })
  await nature.click()
  assert.equal(await page.getByText('正常表述，需要解释', { exact: true }).count(), 0)
  await page.getByText('正常，无需处理', { exact: true }).click()
  assert.equal(await createButton.isEnabled(), true)
  await nature.click()
  await page.getByText('原文异常，需要修复', { exact: true }).click()
  await report.getByRole('button', { name: '生成修复建议', exact: true }).click()
  const applyDraftRepair = report.getByRole('button', { name: '应用修复稿', exact: true })
  await applyDraftRepair.click()
  assert.equal(repairs.at(-1).chapter_id, undefined)
  assert.deepEqual(repairs.at(-1).source_explanations, [])
  assert.equal(await source.inputValue(), '她推开门。')

  await draftSimplify.click()
  await create.getByRole('button', { name: '精简结果', exact: true }).click()
  assert.equal(simplificationRequests.at(-1).chapter_id, undefined)
  assert.equal(simplificationRequests.at(-1).script_text, '她推开门。')
  assert.equal(await result.getByRole('textbox', { name: '当前原文' }).evaluate(input => input.readOnly), true)
  await resultText.fill('她开门。')
  await closeResult()
  const beforeCreate = writes.length
  failCreate = true
  await create.getByRole('button', { name: '创建并继续', exact: true }).click()
  await create.getByRole('alert').getByText('章节创建失败').waitFor()
  assert.equal(await create.getByRole('textbox', { name: '章节名称', exact: true }).inputValue(), '核对后的新章节')
  assert.equal(await source.inputValue(), '她推开门。')
  failCreate = false
  await create.getByRole('button', { name: '创建并继续', exact: true }).click()
  await page.waitForURL(/workbench-management/)
  assert.equal(writes.length, beforeCreate + 1)
  assert.equal(writes.at(-1).condensed_text, '她开门。')
  assert.equal(writes.at(-1).raw_text, '她推开门。')
  assert.deepEqual(writes.at(-1).source_explanations, [])
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.setViewportSize({ width: 1920, height: 900 })
  chapters[3].raw_text = '雨'.repeat(161) + '。'
  await page.goto(`${base}&edit=ch4`)
  const shortText = editor.getByRole('textbox', { name: '章节原文', exact: true })
  await shortText.waitFor()
  const saveButton = editor.getByRole('button', { name: '保存', exact: true })
  const explanations = editor.getByRole('complementary', { name: '原文补充解释' })
  const sourceCard = editor.getByRole('region', { name: '正文编辑', exact: true })
  const nameInput = editor.getByRole('textbox', { name: '章节名称', exact: true })
  const simplifyButton = editor.getByRole('button', { name: '智能精简', exact: true })
  const stats = editor.getByText('162 字 · 1 段')
  const [shortBox, sideBox, saveBox, sourceCardBox, nameBox, simplifyBox] = await Promise.all(
    [shortText, explanations, saveButton, sourceCard, nameInput, simplifyButton].map(element => element.boundingBox()),
  )
  assert.ok(Math.abs(sideBox.x + sideBox.width - saveBox.x - saveBox.width) <= 2, '解释栏与保存按钮右边缘对齐')
  assert.ok(sideBox.width > 340 && sideBox.width <= 520)
  assert.ok(Math.abs(nameBox.y - simplifyBox.y) <= 2, '宽屏任务与章节名称同行')
  assert.ok(Math.abs(sideBox.y - sourceCardBox.y) <= 2, '宽屏正文工具与解释标题同行')
  assert.ok(shortBox.height > 550, `正文高度 ${shortBox.height}px`)
  const statsBox = await stats.boundingBox()
  assert.ok(statsBox.y >= shortBox.y + shortBox.height && statsBox.y + statsBox.height <= sourceCardBox.y + sourceCardBox.height && sourceCardBox.y + sourceCardBox.height > 870)
  await page.screenshot({ path: join(evidence, 'chapter-short-wide.png'), animations: 'disabled' })

  const beforeApply = writes.length
  holdSimplify = true
  await simplifyButton.click()
  await editor.getByRole('button', { name: '取消精简', exact: true }).waitFor()
  await shortText.fill('精简期间更新了原文。')
  holdSimplify = false
  await openResult()
  assert.equal(await result.getByRole('textbox', { name: '当前原文', exact: true }).inputValue(), '精简期间更新了原文。')
  assert.equal(await resultText.inputValue(), '智能精简内容。')
  await result.getByText('原文已变更', { exact: true }).waitFor()
  await result.getByRole('button', { name: '用精简稿替换原文', exact: true }).click()
  await page.getByRole('button', { name: '确认替换', exact: true }).click()
  await result.waitFor({ state: 'hidden' })
  assert.equal(await shortText.inputValue(), '智能精简内容。')
  assert.equal(writes.length, beforeApply)
  await openResult()
  await result.getByRole('button', { name: '放弃精简结果', exact: true }).click()
  await simplifyButton.waitFor()
  assert.equal(await shortText.inputValue(), '智能精简内容。')
  assert.equal(writes.length, beforeApply)
  await Promise.all([
    page.waitForResponse(response => response.url().endsWith('/studio/chapters/ch4') && response.request().method() === 'PATCH' && response.ok()),
    save(),
  ])
  assert.deepEqual(writes.at(-1), { raw_text: '智能精简内容。' })

  chapters[4].raw_text = '雨停了。\n' + '他沿着路走。\n'.repeat(60)
  chapters[4].source_explanations = [
    { id: 'weather', excerpt: '雨停了。', text: '这里是时间转折。', source_version: 'previous' },
    ...Array.from({ length: 24 }, (_, index) => ({
      id: `whole-${index}`, excerpt: '', text: `全章说明 ${index + 1}。`, source_version: 'previous',
    })),
  ]
  await page.goto(`${base}&edit=ch5`)
  await page.addStyleTag({ content: '.chapter-editor-drawer .ant-drawer-body { scrollbar-gutter: stable; } .chapter-editor-drawer .ant-drawer-body::-webkit-scrollbar { width: 12px; }' })
  await shortText.waitFor()
  await page.waitForFunction(() => {
    const pane = document.querySelector('.chapter-editor-drawer .ant-drawer-body')
    return pane && pane.scrollHeight > pane.clientHeight && pane.offsetWidth > pane.clientWidth
  })
  const [longSideBox, longSaveBox] = await Promise.all([explanations.boundingBox(), saveButton.boundingBox()])
  assert.ok(Math.abs(longSideBox.x + longSideBox.width - longSaveBox.x - longSaveBox.width) <= 2, '滚动条显示时右边缘仍对齐')
  const longBox = await shortText.boundingBox()
  assert.ok(Math.abs(longBox.height - shortBox.height) <= 2 && longBox.y + longBox.height < 885)
  assert.equal(await shortText.evaluate(input => input.scrollHeight > input.clientHeight), true)
  const explanationRow = explanations.getByRole('button', { name: /这里是时间转折/ })
  await explanationRow.click()
  assert.equal(await explanationRow.getAttribute('aria-expanded'), 'true')
  await explanations.getByText('保存时的摘录', { exact: true }).waitFor()
  await explanations.getByText('当前选段', { exact: true }).waitFor()
  assert.equal(await explanations.getByRole('textbox', { name: '解释1内容', exact: true }).count(), 0)
  await explanations.getByRole('button', { name: '定位原文', exact: true }).click()
  assert.equal(await shortText.evaluate(input => input.value.slice(input.selectionStart, input.selectionEnd)), '雨停了。')
  await explanations.getByRole('button', { name: '编辑解释 1', exact: true }).click()
  assert.equal(await explanations.getByRole('textbox', { name: '解释1内容', exact: true }).evaluate(input => document.activeElement === input), true)
  assert.ok(Math.abs((await shortText.boundingBox()).height - longBox.height) <= 2)
  await page.screenshot({ path: join(evidence, 'chapter-long-wide.png'), animations: 'disabled' })

  await openResult()
  const compareRaw = result.getByRole('textbox', { name: '当前原文', exact: true })
  const [rawCompareBox, condensedCompareBox] = await Promise.all([compareRaw.boundingBox(), resultText.boundingBox()])
  assert.ok(Math.abs(rawCompareBox.height - condensedCompareBox.height) <= 1)
  assert.ok(Math.abs(rawCompareBox.width - condensedCompareBox.width) <= 1)
  assert.ok(condensedCompareBox.x > rawCompareBox.x + rawCompareBox.width)
  await page.setViewportSize({ width: 375, height: 812 })
  await page.waitForFunction(() => {
    const raw = document.querySelector('textarea[aria-label="当前原文"]')
    const condensed = document.querySelector('textarea[aria-label="精简内容"]')
    return raw && condensed && raw.getBoundingClientRect().bottom < condensed.getBoundingClientRect().top
  })
  const beforeClear = writes.length
  await result.getByRole('button', { name: '放弃精简结果', exact: true }).click()
  await simplifyButton.waitFor()
  assert.equal(writes.length, beforeClear)
  await Promise.all([
    page.waitForResponse(response => response.url().endsWith('/studio/chapters/ch5') && response.request().method() === 'PATCH' && response.ok()),
    save(),
  ])
  assert.deepEqual(writes.at(-1), { condensed_text: '' })
  await editor.getByRole('button', { name: '解释（25）', exact: true }).click()
  const mobileReselect = explanations.getByRole('button', { name: '重新选段 1', exact: true })
  await mobileReselect.click()
  await editor.getByRole('button', { name: '取消选段', exact: true }).click()
  assert.equal(await mobileReselect.evaluate(button => button === document.activeElement), true)
  assert.equal(await shortText.isVisible(), false)
  await page.setViewportSize({ width: 1920, height: 400 })
  await page.waitForFunction(() => document.querySelector('textarea[aria-label="章节原文"]')?.clientHeight < 190)
  assert.deepEqual(errors, [])
  console.log(`Chapter list/editor passed: pagination, lazy reads, save paths, failure recovery, count integrity, keyboard and four sizes. Evidence: ${evidence}`)
} catch (error) { await page?.screenshot({ path: join(evidence, 'failure.png'), fullPage: true }); console.error('Evidence:', evidence); console.error(await page?.locator('body').innerText()); console.error(errors); throw error }
finally { await cleanup() }
