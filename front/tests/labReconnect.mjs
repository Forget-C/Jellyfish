import { writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { createServer } from 'vite'
import { chromium } from 'playwright'

const api = process.argv[2]
assert.match(api, /^http:\/\/127\.0\.0\.1:\d+$/)
const server = await createServer({
  cacheDir: process.argv[3] + '/vite',
  server: { host: '127.0.0.1', port: 0, proxy: { '/api': api } },
})
let browser
try {
  await server.listen()
  const origin = 'http://127.0.0.1:' + server.httpServer.address().port
  browser = await chromium.launch({ headless: true, channel: 'chrome' })
  const context = await browser.newContext({ locale: 'zh-CN' })
  context.setDefaultTimeout(9000)
  await context.addInitScript(() => { window.__ENV = { BACKEND_URL: window.location.origin } })
  const mode = process.argv[4]
  let page = await context.newPage()
  await page.goto(origin + (mode === 'text' ? '/lab?mode=text' : '/lab'))
  const input = page.getByRole('textbox', { name: mode === 'text' ? '文本提示词' : '聊天消息' })
  await input.fill('天气如何')
  const response = page.waitForResponse(r => r.url().endsWith('/turns'))
  await input.press('Enter')
  const result = await response
  assert.equal(result.status(), 202)
  const { turn_id } = (await result.json()).data
  const base = result.url().replace(/turns$/, '')
  const snapshot = async () => (await (await context.request.get(base + 'snapshot')).json()).data
  async function events(after) {
    const stream = await context.request.get(base + 'events?follow=false&after=' + after)
    return (await stream.text()).split('\n').filter(line => line.startsWith('data: '))
      .map(line => JSON.parse(line.slice(6)))
  }
  const stages = mode === 'complete' ? ['', '阵转晴'] : ['', '阵', '阵转', '阵转晴']
  const cursors = []
  for (const [index, text] of stages.entries()) {
    const visible = async () => {
      const answer = page.getByText(text || '天气如何', { exact: true })
      await answer.waitFor()
      assert.equal(await answer.count(), 1)
    }
    await visible()
    const snap = await snapshot()
    console.log(mode, turn_id, text, snap.cursor)
    cursors.push(snap.cursor)
    await context.setOffline(true)
    await page.reload().catch(error => assert.match(error.message, /ERR_INTERNET_DISCONNECTED/))
    await context.setOffline(false)
    await page.reload()
    await visible()
    const old = page
    page = await context.newPage()
    await page.goto(old.url())
    await visible()
    await old.close()
    if (index < stages.length - 1) writeFileSync(process.argv[3] + '/' + index, '')
  }
  const all = await events(0)
  assert.ok(all.every(e => e.turn_id === turn_id))
  assert.equal(all.at(-1).type, 'turn.completed')
  assert.equal(all.at(-1).payload.text, '阵转晴')
  for (const cursor of cursors) {
    assert.deepEqual(await events(cursor), all.filter(e => e.cursor > cursor))
  }
  assert.equal((await snapshot()).history.messages.at(-1).content, '阵转晴')
} finally {
  await browser?.close()
  await server.close()
}
