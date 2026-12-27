import { reopenAnalysis } from './reopenAnalysis.mjs'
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
  for (const [creating, change] of [[true, 'switch'], [true, '晴。'], [false, ''], [true], [false, null], [false]]) {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
    page.setDefaultTimeout(20000)
    await page.addInitScript(() => { window.__ENV = { BACKEND_URL: window.location.origin } })
    const button = name => page.getByRole('button', { name, exact: true })
    const read = async path => (await (await page.request.get(origin + path)).json()).data
    const chapters = '/api/v1/studio/chapters'
    const existing = chapters + '/chapter'
    const before = await read(existing)
    const history = await read(existing + '/history')
    try {
      await page.goto(origin + '/projects/project?tab=chapters')
      await button(creating ? /新建章节/ : /章节 · 编辑章节/).click()
      if (creating) {
        await page.getByText('已有章节内容').click()
        await page.getByLabel('章节名称', { exact: true }).fill('合成稿')
      }
      const raw = page.getByRole('textbox', { name: '章节原文', exact: true })
      await raw.fill('雨停了。')
      if (change === null) {
        // 只延迟真实结果的送达，另一窗口在任务终态后写入新版本。
        await page.route('**/film/tasks/*/result', async route => {
          const response = await route.fetch()
          const patch = await page.request.patch(origin + existing, {
            data: { raw_text: '另一个窗口已保存。', expected_basis_version: before.basis_version },
          })
          assert.ok(patch.ok())
          await route.fulfill({ response })
        }, { times: 1 })
      }
      const accepted = page.waitForResponse(r => r.url().endsWith('/drafts/analysis/tasks'))
      await button('分析原文').click()
      const response = await accepted
      const body = response.request().postDataJSON()
      assert.equal(response.status(), 201)
      assert.equal(body.raw_text, '雨停了。')
      assert.equal(body.chapter_id, creating ? undefined : 'chapter')
      const task = (await response.json()).data.task_id
      console.log(task, body, { change })
      await button('取消分析').waitFor()
      if (change === 'switch') {
        await button('返回').click()
        await button(/新建章节/).click()
        await page.getByRole('radio', { name: '已有章节内容' }).check()
        await raw.fill('另一份工作稿。')
        const path = '/api/v1/film/tasks/' + task
        const deadline = Date.now() + 20000
        while ((await read(path + '/status')).status !== 'succeeded') {
          assert.ok(Date.now() < deadline)
          await new Promise(resolve => setTimeout(resolve, 150))
        }
        assert.equal((await read(path + '/result')).result.draft_id, body.draft_id)
        assert.equal(await raw.inputValue(), '另一份工作稿。')
        await button('分析原文').waitFor()
        assert.equal((await page.request.get(origin + chapters + '/' + body.draft_id)).status(), 404)
        continue
      }
      if (typeof change === 'string') await raw.fill(change)
      await (change === undefined ? page.getByText('理解尚未保存', { exact: true }).first() : button('查看旧分析')).waitFor()
      assert.equal(await raw.inputValue(), change ?? body.raw_text)
      const result = (await read('/api/v1/film/tasks/' + task + '/result')).result
      assert.equal(result.draft_id, body.draft_id)
      assert.equal(result.goal.complete, true)
      if (change === null) {
        await page.getByText('正式章节已更新', { exact: true }).waitFor()
        assert.equal((await read(existing)).raw_text, '另一个窗口已保存。')
        continue
      }
      assert.deepEqual(await read(existing), before)
      assert.deepEqual(await read(existing + '/history'), history)
      const destination = creating ? chapters + '/' + body.draft_id : existing
      if (creating) assert.equal((await page.request.get(origin + destination)).status(), 404)
      if (change === undefined) {
        await reopenAnalysis(page, response, task)
        await page.getByText('理解尚未保存', { exact: true }).first().waitFor()
        assert.equal(await raw.inputValue(), body.raw_text)
        const saved = page.waitForResponse(r => r.request().method() === (creating ? 'POST' : 'PATCH')
          && r.url().endsWith(creating ? chapters : existing))
        await button(creating ? '创建并继续' : '保存').click()
        const res = await saved
        assert.ok(res.ok(), await res.text())
        assert.equal((await read(destination)).raw_text, body.raw_text)
        const after = await read(destination + '/history')
        assert.deepEqual(after[0].understanding.events, result.events)
        console.log('保存记录', after.length)
      }
    } catch (error) {
      console.error(await page.locator('body').innerText())
      throw error
    } finally {
      await page.close()
    }
  }
} finally {
  await browser?.close()
  await server.close()
}
