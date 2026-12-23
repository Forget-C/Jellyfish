import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const { studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'legacy-facts-', port: 26252, apiPort: 26352,
  env: { CANVAS_TEST_LEGACY_CHAPTERS: 'facts' },
})
try {
  const page = await device()
  const { send } = storyboardRequests(page)
  const endpoint = studio + '/chapters/legacy'
  const read = () => send(endpoint)
  const history = () => send(endpoint + '/history')
  const button = name => page.getByRole('button', { name, exact: true })
  const raw = page.getByRole('textbox', { name: '章节原文', exact: true })
  const original = await read()
  const [record] = await history()
  const old = await send(endpoint + '/fact-use?use=saved&event=0&purpose=action')
  assert.equal(old.status, '无匹配')
  assert.deepEqual(old.sources, [])
  await page.goto(origin + '/projects/canvas-project?tab=chapters')
  await button(/旧渡口 · 编辑章节/).click()
  // 粘贴原文或改回原值都不能选中另一条同文历史。
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.evaluate(value => navigator.clipboard.writeText(value), original.raw_text)
  await raw.selectText()
  await page.keyboard.press('ControlOrMeta+v')
  assert.equal(await raw.inputValue(), original.raw_text)
  await raw.fill(record.raw_text)
  assert.equal(await page.getByRole('textbox', { name: '章节名称' }).inputValue(), original.title)
  await raw.fill(original.raw_text)
  assert.deepEqual(await read(), original)
  await button('版本历史').click()
  await button(new RegExp('比较记录 #' + record.id + ' ·')).click()
  await button('整条恢复到草稿').click()
  assert.equal(await raw.inputValue(), '林渡递出铜表。')
  await page.getByText(/已暂存到本浏览器/).waitFor()
  // 模拟同一用户在旧版本暂存的恢复副本，正文保留，判断须按当前历史重新取回。
  await page.evaluate(() => {
    const key = Object.keys(localStorage).find(k => k.endsWith(':edit:legacy'))
    const draft = JSON.parse(localStorage.getItem(key))
    delete draft.restore.understanding.fact_waits
    draft.restore.understanding.events = [{ action: '递出', excerpt: draft.raw, start: 0, end: 7,
      is_fact: true, participants: [{ name: '林渡', role: '递交者' }] }]
    localStorage.setItem(key, JSON.stringify(draft))
  })
  await page.reload()
  assert.equal(await raw.inputValue(), record.raw_text)
  await button('故事理解').click()
  await button('剧情事实').click()
  await page.getByText(/旧版判断需重新核对/).first().waitFor({ timeout: 5000 })
  assert.deepEqual(await read(), original)
  assert.deepEqual(await history(), [record])
  await button('保存').click()
  await page.getByText('章节已保存').waitFor()
  const current = await read()
  assert.equal(current.condensed_text, '交表')
  assert.deepEqual(current.manual_decisions, [{ reason: '保留旧名', identity: 'lin' }])
  assert.deepEqual(current.understanding.fact_waits.map(item => item.need), ['行动', '关系'])
  assert.deepEqual(current.understanding.relations, [])
  assert.deepEqual(current.understanding.events, [])
  assert.deepEqual((await history()).slice(1), [record])
} finally {
  await cleanup()
}
