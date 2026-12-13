import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

const { studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-range-', port: 4911, apiPort: 8911, env: { CANVAS_TEST_CONTEXT: '1' },
})
try {
  const page = await device()
  const send = async (url, data, method = 'POST') => {
    const response = await page.request.fetch(url, { method, data })
    assert.ok(response.ok(), await response.text())
    return (await response.json()).data
  }
  const id = crypto.randomUUID()
  const url = origin + '/projects/canvas-project?tab=chapters&canvases=range&draft=' + id + '&step=configure'
  const draft = studio + '/chapters/range/storyboard-drafts/' + id + '?project_id=canvas-project'
  const text = '😀\n'.repeat(163) + '甲组'.repeat(259) + '甲组。'.repeat(18)
  const scenes = Array.from({ length: 20 }, (_, index) => {
    const start = index === 0 ? 0 : index === 1 ? 326 : 844 + (index - 2) * 3
    return { id: 's' + index, title: index === 1 ? '长场次名称'.repeat(15) : '场景' + index,
      span: { start, end: index === 0 ? 326 : index === 1 ? 844 : start + 3 } }
  })
  await send(studio + '/chapters', { id: 'range', project_id: 'canvas-project', index: 0, title: '范围', raw_text: text })
  await send(draft, { revision: 0, stage: 'configure', scenes,
    source_version: createHash('sha256').update(text).digest('hex') }, 'PUT')
  const range = page.getByRole('navigation', { name: '场次范围' })
  const button = name => page.getByRole('button', { name, exact: true })
  const row = n => range.getByRole('group', { name: '场次 ' + n, exact: true })
  await page.goto(url)
  await range.waitFor()
  await range.getByRole('checkbox', { name: '全选' }).click()
  await button('已选 0/20').waitFor()
  assert.ok(await button('批量提取对象').isDisabled())
  for (const n of [1, 2, 3]) await row(n).getByRole('checkbox').click()
  await button('查看场次 · 场景4').click()
  await button('已选 3/20').waitFor()
  for (const theme of ['solid', 'gradient']) {
    await page.evaluate(value => localStorage.setItem('jellyfish_appearance', value), theme)
    for (const width of [1366, 375]) {
      await page.setViewportSize({ width, height: 768 })
      await page.goto(url)
      if (width === 375 && await button('生成范围').getAttribute('aria-expanded') === 'false') await button('生成范围').click()
      await button('已选 3/20').waitFor()
      assert.match(await row(2).innerText(), /518 字 · 第 327–844 字/)
      assert.match(await row(5).innerText(), /3 字 · 第 851–853 字/)
      assert.ok(!(await row(5).getByRole('checkbox').isChecked()))
      const { height } = await row(2).boundingBox()
      assert.ok(height >= 52 && height <= 56)
      await row(2).getByRole('button', { name: /^查看场次/ }).focus()
      await page.getByRole('tooltip').getByText(/初始预选.*0 个对象.*无承接/).waitFor()
    }
  }
  await button('批量提取对象').click()
  await button('提取所选（3 场）').click()
  await page.getByRole('dialog', { name: '批量提取对象' }).waitFor({ state: 'hidden' })
  assert.deepEqual(Object.keys((await send(draft, undefined, 'GET')).object_task_ids).sort(), ['s0', 's1', 's2'])
} finally { await cleanup() }
