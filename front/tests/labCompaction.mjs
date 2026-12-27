import { existsSync, writeFileSync } from "node:fs"
import { setTimeout as delay } from "node:timers/promises"
import assert from 'node:assert/strict'
import { createServer } from 'vite'
import { chromium } from 'playwright'

const api = process.argv[2]
assert.match(api, /^http:\/\/127\.0\.0\.1:\d+$/)
const server = await createServer({
  cacheDir: process.argv[3] + "/vite",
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
  const [, , , root, text] = process.argv
  const send = async (prompt, reply) => {
    const input = page.getByRole('textbox', { name: '聊天消息' })
    await input.fill(prompt)
    const response = page.waitForResponse(r => r.url().endsWith('/turns'))
    await input.press('Enter')
    const result = await response
    assert.equal(result.status(), 202)
    await page.getByText(reply, { exact: true }).waitFor()
    return result.url().replace(/turns$/, '')
  }
  const until = async check => {
    for (let i = 0; i < 200; i++) {
      if (await check()) return
      await delay(100)
    }
    throw Error(String(check))
  }
  const compact = async (label, action, expected) => {
    const response = page.waitForResponse(r => r.url().endsWith('/compact'), { timeout: 30000 })
    await page.getByRole('button', { name: '压缩对话' }).click()
    await until(() => existsSync(root + '/' + label))
    await action()
    writeFileSync(root + '/' + label + '-done', '')
    const result = await response
    console.log(label, result.status(), await result.text())
    assert.equal(result.status(), expected)
  }
  try {
    await page.goto(origin + '/lab')
    const base = await send('提交后台精简，决定保留海岸。' + text, '已受理精简')
    const get = async url => (await (await page.request.get(url)).json()).data
    const messages = async () => (await get(base + 'snapshot')).history.messages
    const card = async () => (await messages()).find(m => m.role === 'task')
    const original = await card()
    assert.equal(original.status, 'queued')
    const endpoint = origin + '/api/v1/film/tasks/' + original.task_id
    for (let i = 0; i < 3; i++) assert.equal(await send('海景' + i, '答复' + i), base)
    await compact('worker', async () => {
      await until(async () => (await get(endpoint + '/status')).status === 'succeeded')
      await until(async () => (await card()).status === 'succeeded')
    }, 200)
    await page.reload()
    await page.getByRole('status').filter({ hasText: '已完成' }).waitFor()
    assert.equal((await card()).id, original.id)
    const result = (await get(endpoint + '/result')).result
    assert.deepEqual((await card()).payload.result, result)
    assert.equal(await send('选择颜色', '等待选择'), base)
    await compact('new', () => send('改用绿色', '选定绿色'), 409)
    await page.reload()
    await page.getByText('选定绿色', { exact: true }).waitFor()
    assert.equal(await send('确认配色', '收到绿色'), base)
    const stream = await page.request.get(base + 'events?follow=false')
    const events = (await stream.text()).split('\n').filter(line => line.startsWith('data: '))
      .map(line => JSON.parse(line.slice(6)))
    assert.ok(events.some(e => e.type === 'turn.completed' && e.turn_id === original.payload.turn_id))
    assert.ok(events.some(e => e.detail?.message?.id === original.id && e.detail.message.status === 'succeeded'))
    await compact('reset', async () => {
      await page.getByRole('button', { name: '更多会话操作' }).click()
      await page.getByText('重置对话', { exact: true }).click()
      const reset = page.waitForResponse(r => r.url().endsWith('/reset'))
      await page.getByRole('button', { name: '永久清除对话' }).click()
      assert.ok((await reset).ok())
      assert.deepEqual(await messages(), [])
    }, 409)
    await page.reload()
    assert.equal(await send('全新提问', '新的回答'), base)
    assert.deepEqual((await messages()).map(m => m.content), ['全新提问', '新的回答'])
    assert.deepEqual((await get(endpoint + '/result')).result, result)
  } catch (error) {
    console.log(await page.locator('body').ariaSnapshot())
    throw error
  }
} finally {
  await browser?.close()
  await server.close()
}
