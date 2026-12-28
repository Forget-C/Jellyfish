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
  const page = await browser.newPage({ locale: 'zh-CN' })
  page.setDefaultTimeout(9000)
  await page.addInitScript(() => { window.__ENV = { BACKEND_URL: window.location.origin } })
  try {
    const [, , , , session, text, answer] = process.argv
    await page.route('https://example.test/**', route => route.abort())
    await page.goto(origin + '/lab?session=' + session)
    const input = page.getByRole('textbox', { name: '聊天消息' })
    await input.fill(text)
    const response = page.waitForResponse(r => r.url().endsWith('/turns'))
    await input.press('Enter')
    const result = await response
    assert.equal(result.status(), 202)
    const { session_id, turn_id } = (await result.json()).data
    assert.equal(session_id, session)
    console.log(session, turn_id)
    const conclusion = page.getByText(answer, { exact: true })
    await conclusion.waitFor()
    await page.reload()
    await conclusion.waitFor()
  } catch (error) {
    console.log(await page.locator('body').ariaSnapshot())
    throw error
  }
} finally {
  await browser?.close()
  await server.close()
}
