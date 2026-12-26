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
    const accepted = page.waitForResponse(r => r.url().endsWith('/chapter/analysis/tasks'))
    await button('分析原文').click()
    const response = await accepted
    const task = (await response.json()).data.task_id
    const path = '/api/v1/film/tasks/' + task
    const deadline = Date.now() + 45000
    while (!existsSync(process.argv[4])) {
      assert.ok(Date.now() < deadline)
      await page.waitForTimeout(100)
    }
    const next = await context.newPage()
    await next.goto(page.url())
    await next.getByRole('button', { name: '接管编辑' }).click()
    await button('接管编辑').waitFor()
    page = next
    const raw = page.getByRole('textbox', { name: '章节原文', exact: true })
    await raw.fill('本地稿。')
    await page.getByText(/已暂存到本浏览器/).waitFor()
    const device = await browser.newContext()
    const saved = await device.request.patch(origin + chapter, { data: {
      raw_text: '另一设备。', expected_basis_version: (await read(chapter)).basis_version,
    } })
    assert.ok(saved.ok(), await saved.text())
    const current = await read(chapter)
    assert.equal(current.raw_text, '另一设备。')
    assert.equal((await read(path + '/status')).status, 'running')
    writeFileSync(process.argv[5], '')
    while ((await read(path + '/status')).status === 'running') {
      assert.ok(Date.now() < deadline)
      await page.waitForTimeout(100)
    }
    const result = await read(path + '/result')
    console.log(task, result.status, result.error_code)
    assert.equal(result.status, 'succeeded')
    assert.equal(result.result.applied, false)
    assert.equal(result.result.goal.complete, false)
    assert.deepEqual(result.result.goal.adopted_events, [])
    await page.reload()
    await page.getByText('他处已更新 · 待核对', { exact: true }).waitFor()
    assert.equal(await raw.inputValue(), '本地稿。')
    assert.deepEqual(await read(chapter), current)
    assert.equal((await read(chapter + '/history')).length, history.length + 1)
    assert.deepEqual(await read(path + '/result'), result)
  } catch (error) {
    console.error(await page.locator('body').innerText())
    throw error
  }
} finally {
  await browser?.close()
  await server.close()
}
