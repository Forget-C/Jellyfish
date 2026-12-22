import assert from 'node:assert/strict'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

const { origin, device, cleanup, output } = await chapterDeliveryRuntime({
  prefix: 'batch-review-', port: 4913, apiPort: 8913, env: { CANVAS_TEST_CONTEXT: '1' },
})
console.log(output)
try {
  const page = await device({ viewport: { width: 1280, height: 800 } })
  page.setDefaultTimeout(4000)
  await page.goto(origin + '/tests/batchComparison.html')
  const button = name => page.getByRole('button', { name, exact: true })
  const received = page.getByLabel('业务收到')
  await page.getByText('1 / 5').waitFor()
  await page.getByText('可批量采用 2 · 对白、说话人 / 场地').waitFor()
  await page.getByText('动作 · 须单独决定').waitFor()
  await page.getByText('天气、光线 · 只读，无法共同采用').waitFor()
  await page.getByLabel('筛选').fill('对白')
  await page.getByText('可批量采用 1 · 对白、说话人').waitFor()
  await button('试选可见组').press('Enter')
  await page.getByText('说话人 · 新').waitFor()
  await button('取消试选').click()
  assert.equal(await received.textContent(), '')
  await button('试选可见组').click()
  await page.getByLabel('筛选').fill('')
  await button('确认批量采用').click()
  assert.deepEqual(JSON.parse(await received.textContent()), [
    { id: 'line', choice: 'after', values: [{ id: 'a', value: '新' }, { id: 'b', value: '新' }] },
  ])
  await page.goto(origin + "/tests/batchComparison.html?objects")
  await page.getByText("更新候选 · 更新需单独核对").waitFor()
  await button("试选可见组").click()
  await button("确认批量采用").click()
  assert.deepEqual(JSON.parse(await received.textContent()), [
    { id: "普通候选", choice: "after", values: [{ id: "普通候选", value: "新" }] },
  ])
} finally { await cleanup() }
