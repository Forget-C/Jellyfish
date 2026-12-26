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
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  page.setDefaultTimeout(20000)
  await page.addInitScript(() => { window.__ENV = { BACKEND_URL: window.location.origin } })
  const button = name => page.getByRole('button', { name, exact: true })
  await page.goto(origin + '/projects/project?tab=chapters')
  await button(/新建章节/).click()
  await page.getByText('已有章节内容').click()
  await page.getByLabel('章节名称', { exact: true }).fill('合成稿')
  const raw = page.getByRole('textbox', { name: '章节原文', exact: true })
  let previous
  for (const [line, action] of [['天亮了。', '仅内容分类'], ['起风了。', '继续内容分类']]) {
    await raw.fill('雨停了。\n' + line)
    await button('分析设置').click()
    await button(action).waitFor()
    const accepted = page.waitForResponse(r => r.url().endsWith('/drafts/analysis/tasks'))
    await button(action).click()
    const response = await accepted
    assert.equal(response.status(), 201, await response.text())
    const body = response.request().postDataJSON()
    if (previous) assert.deepEqual(body.followup, { task_id: previous, intent: 'revise' })
    const id = (await response.json()).data.task_id
    await page.getByText('理解尚未保存', { exact: true }).first().waitFor()
    const receipt = (await (await page.request.get(origin + '/api/v1/film/tasks/' + id + '/result')).json()).data
    assert.equal(receipt.result.budget.operation.used.requests, previous ? 2 : 1)
    assert.deepEqual(receipt.result.classifications.map(r => r.excerpt), ['雨停了。', line])
    console.log(id, receipt.result.goal)
    previous = id
  }
} finally {
  await browser?.close()
  await server.close()
}
