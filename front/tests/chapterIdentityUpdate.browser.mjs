import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const raw = '林渡坐着。黑衣人开门。\n黑衣人是林渡'
const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'chapter-update-', port: 15141, apiPort: 18141,
  env: { JELLYFISH_SOURCE_AGENT: '1', CANVAS_BROWSER_ANALYSIS: JSON.stringify({ identities: [{
    unit: 1, excerpt: '林渡', name: '林渡', attributes: { kind: 'person' }, reason: '坐着',
  }] }) },
})
try {
  const page = await device()
  const { send } = storyboardRequests(page)
  const button = name => page.getByRole('button', { name, exact: true })
  const calls = async () => (await (await page.request.get(api + '/test/runtime-controls')).json()).analysis_calls
  const url = origin + '/projects/canvas-project?tab=chapters'
  const chapter = studio + '/chapters/identity-update'
  const read = () => send(chapter)
  const created = await page.request.post(studio + '/chapters', { data: {
    id: 'identity-update', index: 98, project_id: 'canvas-project', title: '结尾改稿', raw_text: raw,
  } })
  assert.ok(created.ok(), await created.text())
  await page.goto(url)
  await button(/结尾改稿 · 编辑章节/).click()
  await button('故事理解').click()
  await button('分析设置').click()
  await button('仅全文身份').click()
  await button('自动身份 1').waitFor({ timeout: 12000 })
  const initial = (await read()).understanding.identity_reading.identities[0]
  await button('分析设置').click()
  const accepted = page.waitForResponse(r => r.url().endsWith('/identity-update/analysis/tasks'))
  await button('重新分析全文身份').click({ timeout: 4000 })
  const response = await accepted
  assert.equal(response.status(), 201)
  const { task_id } = (await response.json()).data
  await button('取消分析').waitFor({ state: 'hidden', timeout: 12000 })
  assert.equal((await send(api + '/api/v1/film/tasks/' + task_id + '/result')).status, 'succeeded')
  await button('分析设置').waitFor({ timeout: 12000 })
  assert.deepEqual(JSON.parse((await calls())[1]).units.map(row => row.text), raw.split('\n'))
  const field = page.getByRole('textbox', { name: '章节原文', exact: true })
  await field.fill(raw + '的哥哥')
  await field.fill(raw)
  await button('自动身份 1').waitFor({ timeout: 4000 })
  await button('编辑原文').click()
  await page.setViewportSize({ width: 390, height: 844 })
  assert.equal(await field.inputValue(), raw)
  await page.setViewportSize({ width: 1440, height: 900 })
  assert.equal((await calls()).length, 2)
  await field.fill(raw + '的哥哥')
  await button('分析设置').click()
  await button('更新全文身份').click({ timeout: 4000 })
  await button('自动身份 1').waitFor({ timeout: 12000 })
  const request = JSON.parse((await calls())[2])
  assert.deepEqual(request.units.map(row => row.text), [raw.split('\n')[0], '黑衣人是林渡的哥哥'])
  assert.equal(request.previous[0].name, '林渡')
  await button('保存').click()
  await page.getByText('章节已保存').waitFor({ timeout: 5000 })
  assert.equal((await read()).understanding.identity_reading.identities[0].id, initial.id)
} finally {
  await cleanup()
}
