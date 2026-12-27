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
    await page.goto(origin + '/lab?mode=text')
    for (const [i, text] of ['初次试模', '再次试模', '天气如何'].entries()) {
      if (i === 2) await page.goto(origin + '/lab')
      const input = page.getByRole('textbox', { name: i === 2 ? '聊天消息' : '文本提示词' })
      await input.fill(text)
      if (i === 1) {
        await page.getByRole('button', { name: /gpt-4o/ }).click()
        await page.getByRole('menuitemradio', { name: /gpt-4o/, checked: false }).click()
      }
      const response = page.waitForResponse(r => r.url().endsWith('/turns'))
      await input.press('Enter')
      const result = await response
      assert.equal(result.status(), 202)
      const { session_id, turn_id } = (await result.json()).data
      if (i < 2) assert.equal(result.request().postDataJSON().model_id, i ? 'second' : 'model')
      console.log(session_id, turn_id)
      const answer = page.getByText('雨停', { exact: true }).nth(i === 1 ? 1 : 0)
      await answer.waitFor()
      await page.reload()
      await answer.waitFor()
      const base = result.url().replace(/turns$/, '')
      const snapshot = await page.request.get(base + 'snapshot')
      const { history } = (await snapshot.json()).data
      assert.equal(history.messages.at(-1).content, '雨停')
      assert.equal(history.messages.at(-2).content, text)
      const stream = await page.request.get(base + 'events?follow=false')
      const events = (await stream.text()).split('\n').filter(line => line.startsWith('data: '))
        .map(line => JSON.parse(line.slice(6)))
      assert.equal(events.at(-1).turn_id, turn_id)
      assert.equal(events.at(-1).type, 'turn.completed')
    }
  } catch (error) {
    console.log(await page.locator('body').ariaSnapshot())
    throw error
  }
} finally {
  await browser?.close()
  await server.close()
}
