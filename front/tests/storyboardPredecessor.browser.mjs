import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

const { studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-predecessor-', port: 4915, apiPort: 8915, env: { CANVAS_TEST_CONTEXT: '1' },
})
try {
  const page = await device()
  const send = async (url, data, method = 'POST') => {
    const response = await page.request.fetch(url, { method, data })
    assert.ok(response.ok(), await response.text())
    return (await response.json()).data
  }
  const id = crypto.randomUUID()
  const url = origin + '/projects/canvas-project?tab=chapters&canvases=links&draft=' + id
  const draft = studio + '/chapters/links/storyboard-drafts/' + id + '?project_id=canvas-project'
  const text = '甲乙丙丁'
  const scenes = [...text].map((title, start) => ({ id: 's' + start, title,
    span: { start, end: start + 1 }, selected: start !== 0 }))
  Object.assign(scenes[3], { predecessor_id: 's0', continuity_text: '甲已离开' })
  await send(studio + '/chapters', { id: 'links', project_id: 'canvas-project', index: 0, title: '承接', raw_text: text })
  await send(draft, { revision: 0, stage: 'configure', scenes,
    source_version: createHash('sha256').update(text).digest('hex') }, 'PUT')
  const read = async () => (await send(draft, undefined, 'GET')).scenes
  const button = name => page.getByRole('button', { name, exact: true })
  const node = n => button('场次承接 · ' + n)
  const panel = page.getByRole('dialog', { name: /场次承接 ·/ })
  const change = async name => {
    await panel.getByRole('combobox').click()
    await page.getByText(name, { exact: true }).last().click()
    await button('确认承接关系').click()
  }
  const impact = page.getByRole('dialog', { name: '核对改稿影响' })
  await page.goto(url)
  await node(4).click()
  await change('01 · 甲')
  await panel.waitFor({ state: 'hidden' })
  await node(4).click()
  await change('无承接')
  await impact.getByText(/清除.*丁.*承接说明/).waitFor()
  await impact.getByRole('button', { name: /取.*消/ }).click()
  await panel.getByRole('button', { name: /取.*消/ }).click()
  assert.equal((await read())[3].continuity_text, '甲已离开')
  await page.goto(url + '&step=division')
  await node(1).click()
  await panel.getByText('04 · 丁').waitFor()
  assert.equal(await panel.getByRole('combobox').count(), 0)
  await page.keyboard.press('Escape')
  await node(1).and(page.locator(':focus')).waitFor()
  await button('场次 3 操作').click()
  await page.getByRole('menuitem', { name: '场次承接' }).click()
  await change('01 · 甲')
  await node(4).click()
  await change('02 · 乙')
  assert.equal((await read())[3].continuity_text, '甲已离开')
  await button('确认修改').click()
  await impact.getByText(/清除.*丁.*承接说明/).waitFor()
  await button('确认改稿').click()
  await button('查看场次 · 乙').waitFor()
  assert.deepEqual((await read()).slice(2).map(item => item.predecessor_id), ['s0', 's1'])
  assert.equal((await read())[3].continuity_text, null)
  await button('场次 4 操作').click()
  await page.getByRole('menuitem', { name: '场次承接' }).click()
  await change('01 · 甲')
  await panel.waitFor({ state: 'hidden' })
  await page.reload()
  await node(1).click()
  await panel.getByText('03 · 丙').waitFor()
  await panel.getByText('04 · 丁').waitFor()
  await page.keyboard.press('Escape')
  await node(3).click()
  await change('无承接')
  await panel.waitFor({ state: 'hidden' })
  assert.equal((await read())[2].predecessor_id, null)
  assert.ok(!await page.getByRole('checkbox', { name: '甲', exact: true }).isChecked())
} finally { await cleanup() }
