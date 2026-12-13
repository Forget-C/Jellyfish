import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

const { studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-continuity-range-', port: 4919, apiPort: 8919, env: { CANVAS_TEST_CONTEXT: '1' },
})
try {
  const page = await device()
  const send = async (url, data, method = 'POST') => {
    const response = await page.request.fetch(url, { method, data })
    assert.ok(response.ok(), await response.text())
    return (await response.json()).data
  }
  const text = '甲起乙走丙追丁留'
  const scenes = ['甲', '乙', '丙', '丁'].map((title, i) => ({ id: 's' + i, title,
    span: { start: i * 2, end: i * 2 + 2 }, predecessor_id: [null, 's0', 's1', 's0'][i],
    continuity_text: i === 2 ? '乙已走' : null }))
  const id = crypto.randomUUID()
  const url = origin + '/projects/canvas-project?tab=chapters&canvases=range&draft=' + id + '&step=division'
  const path = studio + '/chapters/range/storyboard-drafts/' + id + '?project_id=canvas-project'
  const read = async () => (await send(path, undefined, 'GET')).scenes
  await send(studio + '/chapters', { id: 'range', project_id: 'canvas-project', index: 0, title: '变更', raw_text: text })
  const division = { revision: 0, stage: 'configure', scenes,
    source_version: createHash('sha256').update(text).digest('hex') }
  const self = await page.request.put(path, { data: { ...division, scenes: [{ ...scenes[0], predecessor_id: 's0' }] } })
  assert.equal(self.status(), 422)
  assert.match(await self.text(), /承接场次必须在当前场次之前/)
  const initial = await send(path, division, 'PUT')
  const button = name => page.getByRole('button', { name, exact: true })
  const node = n => button('场次承接 · ' + n)
  const panel = page.getByRole('dialog', { name: /场次承接 ·/ })
  const apply = async (n, name) => {
    await button('场次 ' + n + ' 操作').click()
    await page.getByRole('menuitem', { name, exact: true }).click()
    await button('确认应用').click()
  }
  const check = async (n, label) => {
    await node(n).click()
    await panel.getByText(label, { exact: true }).waitFor()
    await panel.getByRole('button', { name: /取.*消/ }).click()
  }
  await page.goto(url)
  await apply(2, '拆分场次')
  await check(2, '01 · 甲')
  await node(3).click()
  await panel.getByText('02 · 乙', { exact: true }).waitFor()
  await panel.getByRole('combobox').click()
  await page.getByText('无承接', { exact: true }).last().click()
  await button('确认承接关系').click()
  await check(3, '无承接')
  await button('放弃修改').click()
  await apply(2, '移除场次')
  await button('1 场承接需核对').waitFor()
  await check(2, '无承接')
  await button('确认修改').click()
  await button('确认离开').click()
  const impact = page.getByRole('dialog', { name: '核对改稿影响' })
  await impact.getByText(/清除.*丙.*承接说明/).waitFor()
  await impact.getByRole('button', { name: /取.*消/ }).click()
  await button('放弃修改').click()
  assert.deepEqual(await read(), initial.scenes)
  await apply(1, '与后场合并')
  await button('2 场承接需核对').waitFor()
  await check(2, '01 · 甲')
  await check(3, '无承接')
  await button('确认修改').click()
  await button('确认改稿').click()
  await button('查看场次 · 丙').waitFor()
  await page.reload()
  const merged = await read()
  assert.deepEqual(merged.map(item => item.title), ['甲', '丙', '丁'])
  assert.deepEqual(merged.map(item => item.predecessor_id), [null, merged[0].id, null])
  assert.equal(merged[1].continuity_text, null)
} finally { await cleanup() }
