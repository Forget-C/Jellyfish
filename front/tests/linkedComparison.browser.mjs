import assert from 'node:assert/strict'
import { comparisonPage } from './comparison-page.mjs'

const { page, cleanup } = await comparisonPage('linked', 4912, 8912)
try {
  await page.getByLabel('筛选').fill('对白')
  await page.getByText('说话人、对白 · 待决定').waitFor()
  const button = name => page.getByRole('button', { name, exact: true })
  await button('整体采用').press('Enter')
  await page.getByText('1 / 3').waitFor()
  await page.getByText('说话人 · 乙').waitFor()
  await button('交回已决定项').click()
  const received = async () => {
    const result = JSON.parse(await page.getByLabel('业务收到').textContent())
    assert.equal(result.intent, 'submit')
    assert.deepEqual(result.targets, result.decisions.map(item => item.id))
    return result.decisions
  }
  const pair = { id: 'line', choice: 'after', values: [
    { id: 'speaker', value: '乙' }, { id: 'words', value: '再见' },
  ] }
  assert.deepEqual(await received(), [pair])
  await button('自定义').click()
  await page.getByLabel('自定义对白').fill('稍后见')
  await button('交回已决定项').click()
  await page.getByText('提交中').waitFor()
  assert.ok(await button('交回已决定项').isDisabled())
  assert.ok(await button('整体保留').isDisabled())
  await button('模拟失败').click()
  await page.getByText('保存失败').waitFor()
  assert.equal(await page.getByLabel('自定义对白').inputValue(), '稍后见')
  assert.deepEqual(await received(), [{ id: 'line', choice: 'custom', values: [
    { id: 'speaker', value: '乙' }, { id: 'words', value: '稍后见' },
  ] }])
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
  assert.equal(await button('整体保留').count(), 0)
  await page.getByLabel('筛选').fill('场地')
  assert.equal(await button('整体保留').count(), 0)
  await button('整体采用').click()
  await button('交回已决定项').click()
  assert.deepEqual(await received(), [{ id: 'place', choice: 'after', values: [
    { id: 'room', value: '室外' },
  ] }])
} finally { await cleanup() }
