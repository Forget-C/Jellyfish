import { createServer } from 'node:net'
import { once } from 'node:events'
import assert from 'node:assert/strict'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

// CANVAS_BROWSER_DATABASE_URL must point at a new isolated MySQL database.
assert.match(process.env.CANVAS_BROWSER_DATABASE_URL ?? '', /^mysql\+aiomysql:\/\/[^/?#]+\/jellyfish_check_\w+$/)
// Refuse to drive another test run's backend, including a worker left by a timeout.
for (const port of [4905, 8905]) {
  const server = createServer().listen(port, '127.0.0.1')
  await once(server, 'listening')
  await new Promise(resolve => server.close(resolve))
}
const { studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-search-', port: 4905, apiPort: 8905,
})
try {
  const page = await device()
  const send = async (url, data) => {
    const response = await page.request.fetch(studio + url, { method: data ? 'POST' : 'GET', data })
    assert.ok(response.ok(), await response.text())
    return (await response.json()).data
  }
  const project = async () => (await send('/projects', { id: crypto.randomUUID(), name: crypto.randomUUID(), style: '真人都市' })).id
  const id = await project()
  const path = '/projects/' + id + '/story-identities'
  await page.goto(origin + '/projects/' + id)
  await page.getByText('故事资料', { exact: true }).first().click()
  await page.getByText('尚无故事身份').waitFor()
  const button = name => page.getByRole('button', { name, exact: true })
  const field = name => page.getByLabel(name, { exact: true })
  const save = async () => {
    const [response] = await Promise.all([
      page.waitForResponse(r => r.url().endsWith(path) && r.request().method() === 'POST', { timeout: 20000 }),
      button('保存设定').click({ timeout: 5000 }),
    ])
    const receipt = (await response.json()).data
    assert.deepEqual(await send(path + '/' + receipt.id), receipt)
    await page.getByText(receipt.id, { exact: true }).waitFor()
    return receipt
  }
  await button('新建身份').click()
  await field('显示名称').fill('林渡')
  await field('辨识说明').fill('蓝衣')
  await field('长期特征').fill('左撇子')
  await button('添加称谓').click({ timeout: 5000 })
  await field('称谓原词').fill('林 先生')
  await field('使用者').fill('学生')
  await field('地点').fill('学堂')
  await button('添加称谓').click()
  await field('称谓原词').last().fill('老林')
  await field('条件说明').last().fill('使用者未知')
  const first = await save()
  const second = await send(path, { request_id: crypto.randomUUID(), expected_revision: 0,
    attributes: { kind: 'person', display_name: '林渡', aliases: ['林先生'], identification: '红衣' },
    alias_conditions: [{ occasion: '晚宴' }] })
  await field('姓名或称谓').fill('林先生')
  await button('查找').click()
  const candidates = page.getByRole('region', { name: '身份列表' })
  await candidates.getByText(/林 先生.*学堂/).waitFor()
  await candidates.getByText(/林先生.*晚宴/).waitFor()
  await field('关键词').fill('左撇')
  await button('查找').click()
  await candidates.getByText(/红衣/).waitFor({ state: 'hidden' })
  await candidates.getByText(/蓝衣/).click()
  await field('地点').first().fill('码头')
  const revised = await save()
  assert.equal(revised.id, first.id)
  assert.deepEqual(await send(path + '/' + second.id), second)
  const reopened = await device({ viewport: { width: 390, height: 844 }, hasTouch: true })
  await reopened.goto(origin + '/projects/' + id + '?tab=story')
  await reopened.getByRole('button', { name: /林渡.*蓝衣/ }).tap()
  assert.equal(await reopened.getByLabel('地点', { exact: true }).first().inputValue(), '码头')
  await reopened.getByRole('button', { name: '返回列表' }).tap()
  await reopened.getByRole('button', { name: /林渡.*红衣/ }).tap()
  assert.equal(await reopened.getByLabel('场合', { exact: true }).inputValue(), '晚宴')
  assert.equal(await reopened.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
  await field('关键词').fill('不存在的特征')
  await field('关键词').press('Enter')
  await page.getByText('未找到匹配身份').waitFor()
  for (let n = 0; n < 4; n++) {
    await send(path, { request_id: crypto.randomUUID(), expected_revision: 0,
      attributes: { kind: 'person', display_name: '旅客' + n } })
  }
  await button('清除筛选').click()
  await button('下一页').waitFor()
  const entries = candidates.locator('button[aria-pressed]')
  const firstPage = await entries.allTextContents()
  assert.equal(firstPage.length, 5)
  await button('下一页').click()
  await button('上一页').waitFor()
  assert.equal(await entries.count(), 1)
  await button('上一页').click()
  await button('下一页').waitFor()
  assert.deepEqual(await entries.allTextContents(), firstPage)
  await send(path, { request_id: crypto.randomUUID(), expected_revision: 0,
    attributes: { kind: null, display_name: '新旅客' } })
  await button('下一页').click()
  await page.getByText('资料或范围已变化，请重新查找').waitFor()
  assert.equal(await entries.count(), 0)
  console.log('Story candidate browser checks passed')
} finally {
  await cleanup()
}
