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
  const smart = crypto.randomUUID()
  const source = '阿青推门。十年前另一个阿青在家。接着跨进门。门仍开着。天亮。日落。星起。夜深。天明。'
  const route = studio + '/chapters/smart/storyboard-drafts/' + smart + '?project_id=canvas-project'
  await send(studio + '/chapters', { id: 'smart', project_id: 'canvas-project', index: 1, title: '插叙', raw_text: source })
  await send(route, { revision: 0, stage: 'division', scenes: [],
    source_version: createHash('sha256').update(source).digest('hex') }, 'PUT')
  await page.goto(origin + '/projects/canvas-project?tab=chapters&canvases=smart&draft=' + smart)
  await button('智能划分').click()
  await button('4 场承接需核对').click()
  await page.getByRole('menuitem', { name: '05 · 早' }).click()
  await panel.getByText('无承接', { exact: true }).waitFor()
  await page.keyboard.press('Escape')
  await node(3).click()
  await panel.getByText('智能识别 · 延续开门后的动作').waitFor()
  await page.keyboard.press('Escape')
  assert.deepEqual((await send(route, undefined, 'GET')).scenes, [])
  await button('放弃候选').click()
  await button('智能划分').click()
  await button('4 场承接需核对').waitFor()
  await node(4).click()
  await change('03 · 进门')
  await button('确认划分').click()
  await button('查看场次 · 进门').waitFor()
  await page.reload()
  await node(4).click()
  await panel.getByText('手动设置', { exact: true }).waitFor()
  const confirmed = await send(route, undefined, 'GET')
  const rows = confirmed.scenes
  assert.deepEqual(rows.map(item => item.predecessor_id), [null, null, rows[0].id, rows[2].id, null, null, null, null, null])
  assert.equal(rows[2].continuity_reason, '延续开门后的动作')
  assert.equal(rows[3].continuity_reason, null)
  assert.deepEqual(rows.map(item => source.slice(item.span.start, item.span.end)), source.slice(0, -1).split('。').map(t => t + '。'))
  assert.deepEqual(confirmed.runs, [])
} finally { await cleanup() }
