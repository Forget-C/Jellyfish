// Run through backend/tests/agent_validation/card_browser.py
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { createServer } from 'vite'

const [api, output, task, kind] = process.argv.slice(2)
assert.match(api, /^http:\/\/127\.0\.0\.1:\d+$/)
const server = await createServer({ cacheDir: join(output, 'vite'),
  server: { host: '127.0.0.1', port: 18254, strictPort: true, proxy: { '/api': api } } })
let browser, page
try {
  await server.listen()
  browser = await chromium.launch({ channel: 'chrome' })
  page = await browser.newPage({ viewport: { width: kind === 'failed' ? 390 : 1440, height: 900 } })
  page.setDefaultTimeout(12000)
  await page.addInitScript(() => { window.__ENV = { BACKEND_URL: window.location.origin } })
  const submissions = []
  await page.route('**/storyboard/' + task + '/turns/' + task + '/answer', async route => {
    submissions.push(route.request().postDataJSON())
    if (submissions.length === 1) return route.abort()
    if (submissions.length === 2) {
      assert.equal((await route.fetch()).status(), 202)
      return route.abort()
    }
    return route.continue()
  })
  await page.goto(server.resolvedUrls.local[0] + 'projects/project?tab=chapters', { timeout: 45000 })
  const click = name => page.getByRole('button', { name, exact: true }).click()
  const openTasks = async () => {
    const trigger = page.getByRole('button', { name: '任务中心', exact: true })
    await trigger.waitFor()
    if (await trigger.getAttribute('aria-expanded') !== 'true') await trigger.click()
    if (kind === 'failed') {
      await page.getByRole('button', { name: /历\s*史/ }).click()
      await click('查看结果')
    }
  }
  await openTasks()
  await click('分镜对话')
  const input = page.getByLabel('分镜意见')
  const opinion = '为什么需要调整？'
  await input.fill(opinion)
  for (let i = 0; i < 2; i++) {
    await click('提交意见')
    await page.getByText('提交结果未确认，请核对原卡后重试。').waitFor()
    assert.equal(await input.inputValue(), opinion)
    await page.reload()
    await openTasks()
    await click('分镜对话')
    assert.equal(await input.inputValue(), opinion)
  }
  await click('提交意见')
  await page.getByText('已收到意见').waitFor()
  await page.reload()
  await openTasks()
  await click('分镜对话')
  const reply = page.getByText('核对交谈时的站位。', { exact: true })
  await reply.waitFor()
  assert.equal(await reply.count(), 1)
  assert.equal(await input.inputValue(), '')
  assert.equal(submissions.length, 3)
  assert.ok(submissions[0].feedback_id)
  assert.deepEqual(submissions[0], submissions[1])
  assert.deepEqual(submissions[0], submissions[2])
  console.log(kind, task, submissions[0])
} catch (error) {
  console.error(error, await page?.locator('body').innerText())
  throw error
} finally {
  await browser?.close()
  await server.close()
}
