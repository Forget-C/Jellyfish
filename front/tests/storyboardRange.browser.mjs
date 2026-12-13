import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

const { output, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-range-', port: 4911, apiPort: 8911, env: { CANVAS_TEST_CONTEXT: '1' },
})
try {
  const page = await device({ hasTouch: true })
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
  for (const index of [3, 5, 19]) scenes[index].predecessor_id = 's2'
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
    for (const width of [1366, 375, 390]) {
      await page.setViewportSize({ width, height: 768 })
      await page.goto(url)
      if (width < 400 && await button('生成范围').getAttribute('aria-expanded') === 'false') await button('生成范围').click()
      await button('已选 3/20').waitFor()
      assert.match(await row(2).innerText(), /518 字 · 第 327–844 字/)
      assert.match(await row(5).innerText(), /3 字 · 第 851–853 字/)
      assert.ok(!(await row(5).getByRole('checkbox').isChecked()))
      const { height } = await row(2).boundingBox()
      assert.ok(height >= 52 && height <= 56)
      await row(20).getByText('接 03', { exact: true }).waitFor()
      assert.doesNotMatch(await row(4).innerText(), /接 03/)
      const panel = page.getByRole('dialog', { name: /场次承接 ·/ })
      if (width < 400) {
        await button('当前场次承接').tap()
        await panel.waitFor()
        await panel.getByRole('button', { name: /关闭|Close/ }).tap()
        await button('场次承接 · 20').tap()
      } else {
        await button('场次承接 · 20').focus()
        await page.keyboard.press('Enter')
      }
      await panel.getByRole('button', { name: '定位前场' }).click()
      await button('场次承接 · 3').and(page.locator(':focus')).waitFor()
      assert.ok(await row(3).evaluate(el => el.parentElement.scrollWidth <= el.parentElement.clientWidth))
      assert.equal(await row(3).getByRole('checkbox').isChecked(), true)
      const ink = n => button('场次承接 · ' + n).evaluate(node => getComputedStyle(node).color)
      await page.mouse.move(1, 1)
      await panel.waitFor({ state: 'hidden' })
      await row(3).evaluate(async node => Promise.all(node.parentElement.getAnimations({ subtree: true }).filter(a => a.effect.getTiming().iterations === 1).map(a => a.finished.catch(() => {}))))
      assert.equal(await ink(3), await ink(4))
      assert.equal(await ink(3), await ink(20))
      assert.notEqual(await ink(3), await ink(5))
      await page.screenshot({ path: output + '/links-' + theme + '-' + width + '.png' })
      await button('场次承接 · 3').click()
      await panel.getByRole('button', { name: '20 · 场景19' }).click()
      await button('场次承接 · 20').and(page.locator(':focus')).waitFor()
      assert.equal(await row(20).getByRole('checkbox').isChecked(), false)
      await row(2).getByRole('button', { name: /^查看场次/ }).focus()
      await page.getByRole('tooltip').getByText(/长场次名称.*初始预选.*0 个对象.*无承接/).waitFor()
    }
  }
  await button('批量提取对象').click()
  await button('提取所选（3 场）').click()
  await page.getByRole('dialog', { name: '批量提取对象' }).waitFor({ state: 'hidden' })
  assert.deepEqual(Object.keys((await send(draft, undefined, 'GET')).object_task_ids).sort(), ['s0', 's1', 's2'])
} finally { await cleanup() }
