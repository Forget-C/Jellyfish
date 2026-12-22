import assert from 'node:assert/strict'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

const { origin, device, cleanup, output } = await chapterDeliveryRuntime({
  prefix: 'linked-review-', port: 4912, apiPort: 8912, env: { CANVAS_TEST_CONTEXT: '1' },
})
console.log(output)
try {
  const page = await device({ viewport: { width: 1280, height: 800 } })
  page.setDefaultTimeout(4000)
  await page.goto(origin + '/tests/linkedComparison.html')
  await page.getByLabel('筛选').fill('对白')
  await page.getByText('说话人、对白 · 待决定').waitFor()
  const button = name => page.getByRole('button', { name, exact: true })
  await button('整体采用').press('Enter')
  await page.getByText('1 / 3').waitFor()
  await page.getByText('说话人 · 乙').waitFor()
  await button('交回已决定项').click()
  const received = async () => JSON.parse(await page.getByLabel('业务收到').textContent())
  const pair = { id: 'line', choice: 'after', values: [
    { id: 'speaker', value: '乙' }, { id: 'words', value: '再见' },
  ] }
  assert.deepEqual(await received(), [pair])
  await page.getByLabel('筛选').fill('说话人')
  await button('整体保留').click()
  await page.getByText('对白 · 你好').waitFor()
  await button('交回已决定项').click()
  assert.deepEqual(await received(), [{ id: 'line', choice: 'before', values: [
    { id: 'speaker', value: '甲' }, { id: 'words', value: '你好' },
  ] }])
  await page.reload()
  await page.getByLabel('筛选').fill('场次')
  assert.equal(await button('整体采用').count(), 0)
  await button('整体保留').waitFor()
  await button('转到手动编辑').click()
  await page.getByText('正在编辑场次').waitFor()
  await page.getByText(/场次无效/).waitFor()
  assert.equal(await button("整体保留").count(), 0)
  await page.getByLabel('筛选').fill('场地')
  assert.equal(await button('整体保留').count(), 0)
  await button('整体采用').click()
  await button('交回已决定项').click()
  assert.deepEqual(await received(), [{ id: 'place', choice: 'after', values: [
    { id: 'room', value: '室外' },
  ] }])
} finally { await cleanup() }
