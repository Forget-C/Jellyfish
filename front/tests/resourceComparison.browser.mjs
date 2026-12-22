import assert from 'node:assert/strict'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

const { origin, device, cleanup, output } = await chapterDeliveryRuntime({
  prefix: 'resource-review-', port: 4908, apiPort: 8908, env: { CANVAS_TEST_CONTEXT: '1' },
})
console.log(output)
try {
  const page = await device({ viewport: { width: 1280, height: 800 } })
  page.setDefaultTimeout(4000)
  const writes = []
  page.on('request', request => { if (request.method() !== 'GET') writes.push(request.url()) })
  await page.goto(origin + '/tests/resourceComparison.html')
  const notes = page.getByLabel('备注')
  await notes.fill('保留')
  const group = page.getByRole('region', { name: '第二幕背景' })
  for (const [side, id, width] of [['原引用', 'A', 120], ['新引用', 'B', 160]]) {
    await group.getByText(side + ' · 灯塔 · ' + id).waitFor()
    const button = group.getByRole('button', { name: '放大' + id })
    await button.focus()
    await page.keyboard.press('Enter')
    await page.waitForFunction(w => [...document.images].filter(img =>
      img.naturalWidth === w && img.getBoundingClientRect().width).length === 2, width)
    await page.keyboard.press('Escape')
    await page.waitForFunction(el => el === document.activeElement, await button.elementHandle())
    assert.equal(await notes.inputValue(), '保留')
  }
  for (const text of ['已解除引用', '预览不可用，尚未出图', '资料获取失败，网络中断', '重新查询']) {
    await page.getByText(text, { exact: true }).waitFor()
  }
  assert.equal(await page.getByRole('region', { name: '远景' }).getByRole('button').count(), 0)
  assert.deepEqual(writes, [])
} finally { await cleanup() }
