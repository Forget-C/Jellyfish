import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import { browserCleanup } from './browser-runtime.mjs'

const { chromium } = createRequire(import.meta.url)('playwright')
const root = fileURLToPath(new URL('..', import.meta.url))
process.chdir(root)
const port = Number(process.env.CHAPTER_SOURCE_REPAIR_PORT || 4227)
const server = await createServer({ root, server: { host: '127.0.0.1', port, strictPort: true } })
let browser
const cleanup = browserCleanup(() => ({ browser, server }))
const version = text => createHash('sha256').update(text).digest('hex')
const source = '灯已坏却发着光。雨停了。'
const repaired = '灯已熄灭。雨停了。'
const chapter = {
  id: 'ch1', project_id: 'p1', index: 1, title: '原文检查', raw_text: source,
  condensed_text: '', sequence_count: 0, status: 'draft',
}
const basis = { policy_version: 2, review_version: version('[]'), explanation_version: version('[]') }

try {
  await server.listen()
  browser = await chromium.launch({ headless: true, channel: process.env.PLAYWRIGHT_CHANNEL || undefined })
  const page = await browser.newPage()
  await page.addInitScript(() => { window.__ENV = { BACKEND_URL: location.origin } })
  const operationRequests = []
  let usedOldRoute = false, finishRepair = false
  const taskReturn = (task_id, status, result) => ({ task_id, status, result })
  await page.route('**/api/**', async route => {
    const req = route.request()
    const path = new URL(req.url()).pathname
    const respond = data => route.fulfill({ json: { success: true, data } })
    if (/\/script-processing\/(?:check-consistency|optimize-script)-async$/.test(path)) {
      usedOldRoute = true
      return route.fulfill({ status: 404 })
    }
    const creation = path.match(/^\/api\/v1\/studio\/chapters\/ch1\/(consistency-check|optimization)\/tasks$/)
    if (creation && req.method() === 'POST') {
      operationRequests.push([creation[1], req.postDataJSON()])
      return respond(taskReturn(creation[1], 'queued'))
    }
    if (/\/film\/tasks\/consistency-check\/(?:status|result)$/.test(path)) {
      return respond(taskReturn('consistency-check', 'succeeded', {
        ...basis, has_issues: true, check_scope: 'source_consistency', source_version: version(source),
        issues: [{ target: 'source', issue_type: 'fact', classification: 'contradiction', excerpt: '灯已坏却发着光。',
          description: '灯的状态矛盾', suggestion: '改为灯已熄灭' }],
      }))
    }
    if (/\/film\/tasks\/optimization\/(?:status|result)$/.test(path)) {
      return respond(finishRepair ? taskReturn('optimization', 'succeeded', {
        ...basis, source_text: source, optimized_script_text: repaired, change_summary: '修复状态矛盾',
      }) : taskReturn('optimization', 'running'))
    }
    if (path.endsWith('/projects/p1')) return respond({ id: 'p1', name: '修复验收', stats: {} })
    if (path.endsWith('/studio/chapters/ch1')) return respond(chapter)
    if (path.endsWith('/studio/chapters')) {
      return respond({ items: [chapter], pagination: { page: 1, page_size: 10, total: 1, max_page: 1 } })
    }
    return respond({ items: [], total: 0 })
  })
  await page.goto(`http://127.0.0.1:${port}/projects/p1?tab=chapters&edit=ch1`)
  const editor = page.getByRole('dialog', { name: /^编辑章节/ })
  const originalText = editor.getByRole('textbox', { name: '章节原文', exact: true })
  await editor.getByRole('button', { name: '原文一致性检查', exact: true }).click()
  await editor.getByText('灯的状态矛盾', { exact: true }).waitFor()
  await editor.getByRole('combobox', { name: '问题1性质' }).click()
  await page.getByText('原文异常，需要修复', { exact: true }).click()
  await editor.getByRole('button', { name: '生成修复建议', exact: true }).click()
  await editor.getByRole('button', { name: '取消优化', exact: true }).waitFor()
  assert.ok(await originalText.isDisabled())
  finishRepair = true
  await editor.getByText('原文异常修复预览', { exact: true }).waitFor()
  assert.equal(await editor.getByText(repaired, { exact: true }).count(), 1)
  assert.equal(await originalText.isDisabled(), false)
  assert.equal(await originalText.inputValue(), source)
  assert.equal(usedOldRoute, false)
  assert.deepEqual(operationRequests.map(([kind]) => kind), ['consistency-check', 'optimization'])
  const [[, check], [, repair]] = operationRequests
  assert.ok(check.request_id && repair.request_id && check.request_id !== repair.request_id)
  assert.equal(check.script_text, source)
  assert.equal(repair.script_text, source)
  assert.deepEqual(repair.consistency.issues.map(issue => [issue.excerpt, issue.resolution]), [['灯已坏却发着光。', 'repair']])
} finally {
  await cleanup()
}
