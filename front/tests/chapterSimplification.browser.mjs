import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import { browserCleanup } from './browser-runtime.mjs'

const { chromium } = createRequire(import.meta.url)('playwright')
const root = fileURLToPath(new URL('..', import.meta.url))
process.chdir(root)
const port = Number(process.env.CHAPTER_SIMPLIFICATION_PORT || 4226)
const server = await createServer({ root, server: { host: '127.0.0.1', port, strictPort: true } })
let browser
const cleanup = browserCleanup(() => ({ browser, server }))

try {
  await server.listen()
  browser = await chromium.launch({ headless: true, channel: process.env.PLAYWRIGHT_CHANNEL || undefined })
  const page = await browser.newPage()
  await page.addInitScript(() => { window.__ENV = { BACKEND_URL: location.origin } })
  const chapter = {
    id: 'ch1', project_id: 'p1', index: 1, title: '原文精简', raw_text: '下了一整晚的雨，终于停了。',
    condensed_text: '', sequence_count: 0, status: 'draft',
  }
  const submissions = []
  let releaseChapter
  let resumeActive = false
  const delayedChapter = new Promise(resolve => { releaseChapter = resolve })
  let usedOldRoute = false
  const cursors = []
  let statusPolls = 0
  let resultReads = 0
  const createPath = '/api/v1/text/simplification/tasks'
  await page.route('**/api/**', async route => {
    const req = route.request()
    const url = new URL(req.url())
    const path = url.pathname
    const respond = data => route.fulfill({ json: { success: true, data } })
    if (path.endsWith('/script-processing/simplify-script-async')) {
      usedOldRoute = true
      return route.fulfill({ status: 404 })
    }
    if (path === createPath && req.method() === 'POST') {
      submissions.push(req.postDataJSON())
      if (submissions.length === 2) return route.abort()
      return respond({ task_id: submissions.length === 1 ? 'simplify1' : 'simplify2', status: 'queued' })
    }
    if (path.endsWith('/film/tasks/simplify1/events')) {
      const cursor = url.searchParams.get('cursor')
      cursors.push(cursor)
      const frame = (seq, status, progress) => {
        const type = 'task.status'
        const task_id = 'simplify1'
        return `id: ${seq}\nevent: ${type}\ndata: ${JSON.stringify({
          cursor: seq, task_id, type, payload: { task_id, status, progress },
        })}\n\n`
      }
      return route.fulfill({
        contentType: 'text/event-stream',
        body: cursor === null ? frame(1, 'queued', 0) + frame(2, 'running', 30) : frame(3, 'succeeded', 100) + frame(4, 'succeeded', 100),
      })
    }
    if (path.endsWith('/film/tasks/simplify1/status')) statusPolls++
    if (path.endsWith('/film/tasks/simplify1/result')) {
      resultReads++
      return respond({
        task_id: 'simplify1', status: 'succeeded',
        result: { simplified_script_text: '雨停了。', simplification_summary: '保留天气转折。' },
      })
    }
    if (path.endsWith('/film/tasks/simplify2/events')) {
      const task_id = 'simplify2', type = 'task.status'
      const event = {
        cursor: 1, task_id, type,
        payload: { task_id, status: 'succeeded', progress: 100, retry_of_task_id: 'simplify1' },
      }
      return route.fulfill({ contentType: 'text/event-stream', body: `id: 1\nevent: ${type}\ndata: ${JSON.stringify(event)}\n\n` })
    }
    if (path.endsWith('/film/tasks/simplify2/result')) {
      const response = await respond({
        task_id: 'simplify2', status: 'succeeded',
        result: { simplified_script_text: '整夜雨停了。', simplification_summary: '本次输入的精简结果。' },
      })
      if (resumeActive) releaseChapter()
      return response
    }
    if (resumeActive && path === '/api/v1/film/tasks' &&
        url.searchParams.get('target_type') === 'script_simplification' && url.searchParams.get('target_id') === chapter.id) {
      return respond({ items: [{ task_id: 'simplify2', status: 'running' }] })
    }
    if (path.endsWith('/projects/p1')) return respond({ id: 'p1', name: '精简验收', stats: {} })
    if (path.endsWith('/studio/chapters/ch1')) {
      if (resumeActive) await delayedChapter
      return respond(chapter)
    }
    if (path.endsWith('/studio/chapters')) {
      return respond({ items: [chapter], pagination: { page: 1, page_size: 10, total: 1, max_page: 1 } })
    }
    return respond({ items: [], total: 0 })
  })

  await page.goto(`http://127.0.0.1:${port}/projects/p1?tab=chapters&edit=ch1`)
  const editor = page.getByRole('dialog', { name: /^编辑章节/ })
  await editor.getByRole('button', { name: '智能精简', exact: true }).click()
  await editor.getByRole('button', { name: '精简结果', exact: true }).click()
  const text = page.getByRole('dialog', { name: '精简结果', exact: true })
    .getByRole('textbox', { name: '精简内容', exact: true })
  assert.equal(await text.inputValue(), '雨停了。')
  assert.equal(usedOldRoute, false)
  assert.deepEqual(cursors, [null, '2'])
  assert.equal(resultReads, 1)
  assert.equal(statusPolls, 0)
  const [request] = submissions
  assert.equal(submissions.length, 1)
  assert.equal(request.script_text, chapter.raw_text)
  assert.equal(request.chapter_id, chapter.id)
  assert.ok(request.request_id)

  const resultDialog = page.getByRole('dialog', { name: '精简结果', exact: true })
  await page.keyboard.press('Escape')
  await resultDialog.waitFor({ state: 'hidden' })
  await editor.getByRole('textbox', { name: '章节原文', exact: true }).fill('此后作者改了原文。')
  await editor.getByRole('button', { name: '精简结果', exact: true }).click()
  const again = resultDialog.getByRole('button', { name: '再次发起', exact: true })
  await again.click()
  await page.getByRole('button', { name: '再次发起', exact: true }).last().click()
  await resultDialog.getByRole('button', { name: '核实提交', exact: true }).waitFor()
  await page.reload()
  await editor.getByRole('button', { name: '核实提交', exact: true }).click()
  await editor.getByRole('button', { name: '精简结果', exact: true }).click()
  await page.waitForFunction(() => document.querySelector('textarea[aria-label="精简内容"]')?.value === '整夜雨停了。')
  assert.equal(await text.inputValue(), '整夜雨停了。')
  assert.equal(submissions.length, 3)
  assert.equal(submissions[1].script_text, '此后作者改了原文。')
  assert.notEqual(submissions[1].request_id, submissions[0].request_id)
  assert.deepEqual(submissions[2], submissions[1])

  resumeActive = true
  await page.reload()
  await editor.getByRole('button', { name: '精简结果', exact: true }).click()
  assert.equal(await text.inputValue(), '整夜雨停了。')

} finally {
  await cleanup()
}
