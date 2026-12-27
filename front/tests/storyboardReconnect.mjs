// Run through backend/tests/agent_validation/card_browser.py
import { writeFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { createServer } from 'vite'

const [api, output, task, kind, workbench, impact] = process.argv.slice(2)
assert.match(api, /^http:\/\/127\.0\.0\.1:\d+$/)
const server = await createServer({ cacheDir: join(output, 'vite'),
  server: { host: '127.0.0.1', port: 18254, strictPort: true, proxy: { '/api': api } } })
let browser, page
try {
  await server.listen()
  browser = await chromium.launch({ channel: 'chrome' })
  page = await browser.newPage({ viewport: { width: kind === 'failed' ? 390 : 1440, height: 900 } })
  page.setDefaultTimeout(45000)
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
  await page.goto(server.resolvedUrls.local[0] + (workbench || 'projects/project?tab=chapters'), { timeout: 45000 })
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
  if (workbench) assert.ok(page.url().endsWith(workbench))
  await click('分镜对话')
  const input = page.getByLabel('分镜意见')
  const opinion = workbench && kind === 'failed' ? '能否只补齐兄弟出镜关联？先不要修改。' : '为什么需要调整？'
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
  const receipts = []
  const submit = async name => {
    const response = page.waitForResponse(r => r.url().endsWith('/turns/' + task + '/answer') && r.status() === 202)
    await click(name)
    receipts.push((await (await response).json()).data)
  }
  await submit('提交意见')
  await page.getByText('已收到意见').waitFor()
  await page.reload()
  await openTasks()
  await click('分镜对话')
  const reply = page.getByText(workbench && kind === 'failed' ? '可以补齐关联。' : '核对交谈时的站位。', { exact: true })
  await reply.waitFor()
  assert.equal(await reply.count(), 1)
  assert.equal(await input.inputValue(), '')
  assert.equal(submissions.length, 3)
  assert.ok(submissions[0].feedback_id)
  assert.deepEqual(submissions[0], submissions[1])
  assert.deepEqual(submissions[0], submissions[2])
  if (workbench) {
    if (kind !== 'failed') {
      await page.getByText('两人要坐下交谈吗？', { exact: true }).first().waitFor()
      assert.ok(impact)
      await page.getByText(impact, { exact: true }).first().waitFor()
      await input.fill('再看看')
      await submit('提交意见')
      await page.getByText('请说明要调整的站位。').waitFor()
    }
    if (kind === 'reject') await submit('拒绝建议')
    else {
      await input.fill(kind === 'failed' ? '请立即修复，仅补齐兄弟出镜关联。' : '请让两人靠窗站立交谈。')
      await submit('提交意见')
    }
    await page.getByText(kind === 'failed' ? /已受理关联任务/ : kind === 'reject' ? /已收到决定/ : /已收到意见/).waitFor()
    await writeFile(join(output, 'answers.json'), JSON.stringify(receipts))
  }
  console.log(kind, task, submissions[0])
} catch (error) {
  console.error(error, await page?.locator('body').innerText())
  throw error
} finally {
  await browser?.close()
  await server.close()
}
