import { existsSync, readFileSync, writeFileSync } from "node:fs"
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
  const [, , , root, text, outcome] = process.argv
  const send = async prompt => {
    const input = page.getByRole('textbox', { name: '聊天消息' })
    await input.fill(prompt + text)
    const response = page.waitForResponse(r => r.url().endsWith('/turns'))
    await input.press('Enter')
    const result = await response
    assert.equal(result.status(), 202)
    return result
  }
  try {
    await page.goto(origin + '/lab')
    const first = await send('直接精简。')
    await page.getByText('即时精简完成', { exact: true }).waitFor()
    const base = first.url().replace(/turns$/, '')
    const get = async url => (await (await page.request.get(url)).json()).data
    const cards = async () => (await get(base + 'snapshot')).history.messages.filter(m => m.role === 'task')
    assert.deepEqual(await cards(), [])
    const until = async check => {
      for (let i = 0; i < 150; i++) {
        if (await check()) return
        await delay(100)
      }
      throw Error(String(check))
    }
    let submitted, request
    if (process.env.LAB_DROP_ACCEPTANCE) {
      // Hold the turn response until the provider has received the task receipt.
      await page.route(first.url(), async route => {
        request = route.request()
        submitted = await route.fetch()
        await until(() => existsSync(root + '/accepted'))
        await route.abort()
      }, { times: 1 })
      const failed = page.waitForEvent('requestfailed', r => r.url() === first.url())
      const input = page.getByRole('textbox', { name: '聊天消息' })
      await input.fill('提交后台精简。' + text)
      await input.press('Enter')
      assert.equal(await failed, request)
      assert.equal(submitted.status(), 202)
      await page.reload()
    } else {
      submitted = await send('提交后台精简。')
      request = submitted.request()
      await until(() => existsSync(root + '/accepted'))
    }
    assert.equal(submitted.url(), first.url())
    const { turn_id } = (await submitted.json()).data
    const task = readFileSync(root + '/accepted', 'utf8')
    const [queued] = await cards()
    assert.equal(queued.task_id, task)
    assert.equal(queued.status, 'queued')
    assert.equal(queued.payload.turn_id, turn_id)
    const stop = page.waitForResponse(r => r.url().endsWith('/stop'))
    await page.getByRole('button', { name: '停止回复' }).click()
    assert.ok((await stop).ok())
    const url = page.url()
    await page.goto('about:blank')
    writeFileSync(root + '/stopped', '')
    const endpoint = origin + '/api/v1/film/tasks/' + task
    await until(async () => (await get(endpoint + '/status')).status === outcome)
    await page.goto(url)
    await page.getByRole('status').filter({ hasText: outcome === 'failed' ? '失败' : '已完成' }).waitFor()
    const replay = await page.request.post(submitted.url(), { data: request.postDataJSON() })
    assert.equal(replay.status(), 202)
    assert.equal((await replay.json()).data.turn_id, turn_id)
    const final = await cards()
    assert.equal(final.length, 1)
    assert.equal(final[0].id, queued.id)
    assert.equal(final[0].status, outcome)
    const result = await get(endpoint + '/result')
    const key = outcome === 'failed' ? 'error' : 'result'
    assert.ok(result[key])
    assert.deepEqual(final[0].payload[key], result[key])
    const stream = await page.request.get(base + 'events?follow=false')
    const events = (await stream.text()).split('\n').filter(line => line.startsWith('data: '))
      .map(line => JSON.parse(line.slice(6)))
    assert.ok(events.some(e => e.type === 'turn.stopped' && e.turn_id === turn_id))
    const states = events.filter(e => e.detail?.message?.id === queued.id).map(e => e.detail.message.status)
    console.log(turn_id, task, states)
    assert.equal(states[0], 'queued')
    assert.ok(states.includes('running'))
    assert.equal(states.at(-1), outcome)
  } catch (error) {
    console.log(await page.locator('body').ariaSnapshot())
    throw error
  }
} finally {
  await browser?.close()
  await server.close()
}
