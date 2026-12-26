import assert from 'node:assert/strict'
import { createServer } from 'vite'
import { chromium } from 'playwright'

const api = process.argv[2]
assert.match(api, /^http:\/\/127\.0\.0\.1:\d+$/)
const server = await createServer({
  cacheDir: process.argv[3],
  server: { host: '127.0.0.1', port: 0, proxy: { '/api': api } },
})
let browser
try {
  await server.listen()
  const origin = 'http://127.0.0.1:' + server.httpServer.address().port
  browser = await chromium.launch({ headless: true, channel: 'chrome' })
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  let page = await context.newPage()
  context.setDefaultTimeout(35000)
  await context.addInitScript(() => { window.__ENV = { BACKEND_URL: window.location.origin } })
  const button = name => page.getByRole('button', { name, exact: true })
  try {
    await page.goto(origin + '/projects/project?tab=chapters')
    const chapter = '/api/v1/studio/chapters/chapter'
    const read = async path => (await (await page.request.get(origin + path)).json()).data
    await button(/章节 · 编辑章节/).click()
    const accepted = page.waitForResponse(response => response.url().endsWith('/chapter/analysis/tasks'))
    await button('分析原文').click()
    const response = await accepted
    const body = response.request().postDataJSON()
    assert.equal(body.scope ?? 'first', 'first')
    assert.equal(response.status(), 201)
    const task = (await response.json()).data.task_id
    console.log(JSON.stringify({task, body}))
    assert.equal(body.interactive, true)
    const result = () => read('/api/v1/film/tasks/' + task + '/result')
    const question = async () => {
      await button('待答').click()
      await page.getByText('此处指谁？', { exact: true }).waitFor()
      await page.getByText('林渡', { exact: true }).first().waitFor()
    }
    await question()
    const waiting = await result()
    assert.equal(waiting.stage, 'awaiting_source_answer')
    assert.deepEqual(waiting.result.pending.events, [1])
    const url = page.url()
    await page.close()
    page = await context.newPage()
    const before = await read(chapter)
    if (process.argv[4] === 'resolved') {
      const identities = JSON.parse(process.argv[5])
      const saved = await page.request.patch(origin + chapter, { data: {
        source_identities: identities, expected_basis_version: before.basis_version,
      } })
      assert.ok(saved.ok())
      assert.deepEqual((await read(chapter)).source_identities, identities)
      const stale = await page.request.post(response.url(), {data: {request_id: 'late',
        decision: {task_id: task, question_id: waiting.result.pending.id, action: 'deny'}}})
      assert.equal(stale.status(), 409)
      await page.goto(url)
      await button('分析原文').waitFor()
      const closed = await result()
      assert.equal(closed.error_code, 'source_invalidated')
      assert.ok(!closed.result.pending)
      assert.equal(await button('待答').count(), 0)
      console.log(task, closed.error_code, closed.result.verified.length)
    } else {
      await page.goto(url)
      await question()
      assert.deepEqual((await result()).result, waiting.result)
      await page.getByRole('textbox', { name: '答复内容' }).fill('林渡本人')
      await button('提交答复').click()
      await page.getByText(/待核对 \d+/).first().waitFor()
      const done = await result()
      assert.equal(done.status, 'succeeded')
      assert.deepEqual(done.result.events, waiting.result.verified)
      assert.equal(done.result.decisions.length, 1)
      await page.reload()
      await page.getByText(/待核对 \d+/).first().waitFor()
      assert.equal(await button('待答').count(), 0)
      assert.deepEqual(await result(), done)
      console.log(task, done.result.decisions)
    }
  } catch (error) {
    console.error(await page.locator('body').innerText())
    throw error
  }
} finally {
  await browser?.close()
  await server.close()
}
