import assert from 'node:assert/strict'
import { comparisonPage } from './comparison-page.mjs'

const { page, origin, cleanup } = await comparisonPage('batch', 4913, 8913)
try {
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
  assert.deepEqual(JSON.parse(await received.textContent()), { intent: 'batch', targets: ['line'], decisions: [
    { id: 'line', choice: 'after', values: [{ id: 'a', value: '新' }, { id: 'b', value: '新' }] },
  ] })
  await page.goto(origin + "/tests/batchComparison.html?objects")
  await page.getByText("更新候选 · 更新需单独核对").waitFor()
  await button("试选可见组").click()
  await button("确认批量采用").click()
  assert.deepEqual(JSON.parse(await received.textContent()), { intent: 'batch', targets: ['普通候选'], decisions: [
    { id: "普通候选", choice: "after", values: [{ id: "普通候选", value: "新" }] },
  ] })
} finally { await cleanup() }
