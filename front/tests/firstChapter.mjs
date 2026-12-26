import { reopenAnalysis } from './reopenAnalysis.mjs'
import assert from 'node:assert/strict'
import { createServer } from 'vite'
import { existsSync, writeFileSync } from 'node:fs'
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
    const history = await read(chapter + '/history')
    await button(/章节 · 编辑章节/).click()
    const accepted = page.waitForResponse(response => response.url().endsWith('/chapter/analysis/tasks'))
    await button('分析原文').click()
    const response = await accepted
    const body = response.request().postDataJSON()
    assert.equal(body.basis_version, process.argv[4])
    assert.equal(body.scope ?? 'first', 'first')
    assert.equal(response.status(), 201)
    const task = (await response.json()).data.task_id
    console.log(JSON.stringify({task, body}))
    if (process.argv[5]) {
      const deadline = Date.now() + 20000
      while (!existsSync(process.argv[5])) {
        assert.ok(Date.now() < deadline)
        await new Promise(resolve => setTimeout(resolve, 50))
      }
      const status = '/api/v1/film/tasks/' + task + '/status'
      assert.equal((await read(status)).status, 'running')
      const url = page.url()
      await page.close()
      page = await context.newPage()
      await page.goto(url)
      await page.getByRole('textbox', { name: '章节原文', exact: true }).waitFor()
      const reopened = await read(status)
      assert.equal(reopened.status, 'running')
      assert.ok(!reopened.cancel_requested)
      assert.deepEqual(await read(chapter + '/history'), history)
      console.log('运行中重开', task, reopened.stage)
      writeFileSync(process.argv[6], '')
    }
    await page.getByText('待核对 0', { exact: true }).waitFor()
    await reopenAnalysis(page, response, task)
    await page.getByText('待核对 0', { exact: true }).waitFor()
    const automatic = await read(chapter)
    assert.equal(automatic.understanding_unsaved, true)
    assert.deepEqual(await read(chapter + '/history'), history)
    const result = (await read('/api/v1/film/tasks/' + task + '/result')).result
    assert.equal(result.applied, true)
    assert.deepEqual(result.events, automatic.understanding.events)
    console.log(JSON.stringify({ stages: result.stages, goal: result.goal, adoption: result.adoption }))
    const saved = page.waitForResponse(r => r.request().method() === 'PATCH' && r.url().endsWith(chapter))
    await button('保存').click()
    assert.ok((await saved).ok())
    assert.equal((await read(chapter)).understanding_unsaved, false)
    const after = await read(chapter + '/history')
    assert.equal(after.length, history.length + 1)
    assert.deepEqual(after[0].understanding.events, result.events)
    console.log('保存记录', history.length, after.length)
  } catch (error) {
    console.error(await page.locator('body').innerText())
    throw error
  }
} finally {
  await browser?.close()
  await server.close()
}
