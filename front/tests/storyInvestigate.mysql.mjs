import { createServer } from 'node:net'
import { once } from 'node:events'
import assert from 'node:assert/strict'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

// CANVAS_BROWSER_DATABASE_URL must point at a new isolated MySQL database.
assert.match(process.env.CANVAS_BROWSER_DATABASE_URL ?? '', /^mysql\+aiomysql:\/\/[^/?#]+\/jellyfish_check_\w+$/)
// Refuse to drive another test run's backend, including a worker left by a timeout.
for (const port of [4933, 8933]) {
  const server = createServer().listen(port, '127.0.0.1')
  await once(server, 'listening')
  await new Promise(resolve => server.close(resolve))
}
const { studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-investigate-', port: 4933, apiPort: 8933,
})
try {
  const page = await device()
  const send = async (url, data) => {
    const response = await page.request.fetch(studio + url, { method: data ? 'POST' : 'GET', data })
    assert.ok(response.ok(), await response.text())
    return (await response.json()).data
  }
  const project = async () => (await send('/projects', { id: crypto.randomUUID(), name: crypto.randomUUID(), style: '真人都市' })).id
  const id = await project()
  const path = '/projects/' + id + '/story-relations'
  const person = (display_name, identification) => send('/projects/' + id + '/story-identities', {
    request_id: crypto.randomUUID(), expected_revision: 0, attributes: { display_name, identification, kind: 'person' },
  })
  const jiang = await person('江涛', '剧作家')
  const lin = await person('林渡', '工程师')
  const team = await send('/projects/' + id + '/story-identities', {
    request_id: crypto.randomUUID(), expected_revision: 0, attributes: { display_name: '救援队', kind: 'group' },
  })
  const link = (source_id, start_year, end_year, evidence) => send(path, {
    request_id: crypto.randomUUID(), expected_revision: 0, source_id, target_id: team.id, evidence,
    semantic: 'employed', scope: '全剧', confirmed_setting: true, position: '队长', start_year, end_year,
  })
  const early = await link(jiang.id, 1, 2, '早期聘书')
  const later = await link(jiang.id, 5, 8, '复聘通知')
  await link(jiang.id, null, null, '未注明年份的证件')
  const other = await link(lin.id, 3, 6, '救援队名册')
  const chen = await person('陈松', '画师')
  const he = await person('何清', '书法家')
  const mentor = (source_id, target_id, evidence, start_year = 3, end_year = 7) => send(path, {
    request_id: crypto.randomUUID(), expected_revision: 0, source_id, target_id, evidence, start_year, end_year,
    semantic: 'mentor', scope: '全剧', confirmed_setting: true,
  })
  await mentor(jiang.id, lin.id, '早年师徒', 1, 2)
  await mentor(jiang.id, chen.id, '师承记录')
  await mentor(chen.id, he.id, '师徒名录')
  await mentor(he.id, lin.id, '手稿')
  const read = () => send(path + '/query', { identity: jiang.id })
  const before = await read()
  for (const view of [page, await device({ viewport: { width: 390, height: 844 } })]) {
    view.setDefaultTimeout(45000)
    await view.goto(view === page ? origin + '/projects/' + id : origin + '/projects/' + id + '?tab=story')
    if (view === page) await view.getByText('故事资料', { exact: true }).first().click()
    await view.getByRole('button', { name: /江涛.*剧作家/ }).click()
    await view.getByLabel('关系类型', { exact: true }).selectOption('organization')
    await view.getByRole('button', { name: '打开关系图谱' }).click()
    await view.locator('.story-graph canvas').first().waitFor()
    view.setDefaultTimeout(7000)
    await view.getByText('共同联系', { exact: true }).press('Enter')
    await view.getByLabel('另一身份').selectOption(lin.id)
    const find = view.getByRole('button', { name: '查找共同联系' })
    await find.click()
    const result = view.getByLabel('共同联系结果')
    await result.getByText('曾有关联', { exact: true }).first().waitFor()
    assert.equal(await result.getByText('曾有关联', { exact: true }).count(), 3)
    await view.getByLabel('核对同一时期').check()
    await find.click()
    for (const text of ['共同有效 5 – 6', '不重叠', '时间依据不足']) await result.getByText(text, { exact: true }).waitFor()
    const pair = result.locator('article').filter({ hasText: '共同有效' })
    for (const [index, edge] of [later, other].entries()) {
      const step = pair.locator('details').nth(index)
      await step.locator('summary').click()
      await step.getByText(edge.id, { exact: true }).waitFor()
      await step.getByText(edge.evidence, { exact: true }).waitFor()
      await step.getByText(/全剧.*队长/).waitFor()
      if (index === 0) {
        const locate = step.getByRole('button', { name: '在图谱查看关系' })
        await locate.click()
        const preview = view.getByLabel('图谱详情')
        await preview.getByText(edge.id).waitFor()
        await preview.press('Escape')
        assert.ok(await locate.evaluate(node => node === document.activeElement))
      } else await step.getByText('关系超出当前图谱显示范围').waitFor()
    }
    assert.equal(await view.locator('.story-relations').evaluate(node => node.scrollWidth > node.clientWidth + 1), false)
    if (view !== page) continue
    const button = name => view.getByRole('button', { name, exact: true })
    await view.getByLabel('关系类型', { exact: true }).selectOption('social')
    await view.getByLabel('具体含义', { exact: true }).selectOption('mentor')
    await view.getByLabel('关系方向').selectOption('forward')
    await view.getByLabel('查询起年').fill('4')
    await view.getByLabel('查询止年').fill('6')
    await button('查询关系').click()
    await view.getByText(/局部图 · 3 身份 · 2 关系/).waitFor()
    await view.getByText('最短路径', { exact: true }).press('Enter')
    await view.getByLabel('路径终点').selectOption(lin.id)
    await view.getByRole('button', { name: '查找路径' }).click()
    await view.getByText('共同有效 4 – 6', { exact: true }).waitFor()
    const middle = view.locator('details').filter({ has: view.locator('summary', { hasText: '陈松 → 何清' }) }).last()
    await middle.locator('summary').press('Enter')
    await middle.getByText('师徒名录', { exact: true }).waitFor()
    await middle.getByText('关系超出当前图谱显示范围').waitFor()
    await button('陈松 · 画师').click()
    await button('展开邻居').click()
    await middle.getByText('在图谱查看关系').click()
    const detail = view.getByLabel('图谱详情')
    await detail.getByText(/师徒名录/).waitFor()
    await detail.getByText('明确匹配', { exact: true }).waitFor()
    await detail.getByText('返回', { exact: true }).click()
    await view.getByLabel('整条路径同时成立').uncheck()
    await detail.getByText(/师徒名录/).waitFor({ state: 'hidden' })
    await view.getByRole('button', { name: '查找路径' }).click()
    await view.getByText('江涛 → 林渡 · 正向经过', { exact: true }).waitFor()
    assert.equal(await middle.count(), 0)
    await view.getByLabel('查询起年').fill('1')
    await view.getByLabel('查询止年').fill('2')
    await button('查询关系').click()
    await view.getByText('剧情年份（含首尾） · 1 – 2').waitFor()
    assert.equal(await view.getByText('江涛 → 林渡 · 正向经过', { exact: true }).count(), 0)
  }
  assert.deepEqual(await read(), before)

  assert.ok(before.items.some(item => item.id === early.id))
  await link(lin.id, 8, 9, '次年名册')
  for (let year = 10; year < 14; year++) await mentor(jiang.id, lin.id, '分期' + year, year, year)
  const snapshot = await read()
  await page.reload()
  await page.getByRole('button', { name: /江涛.*剧作家/ }).click()
  await page.getByText('剧情年份（含首尾） · 1 – 2').waitFor()
  assert.equal(await page.getByLabel('关系方向').inputValue(), 'forward')
  assert.equal(await page.getByLabel('具体含义', { exact: true }).inputValue(), 'mentor')
  await page.getByRole('button', { name: '打开关系图谱' }).click()
  await page.getByText('最短路径', { exact: true }).press('Enter')
  await page.getByLabel('路径终点').selectOption(lin.id)
  await page.getByLabel('整条路径同时成立').uncheck()
  await page.getByRole('button', { name: '查找路径' }).click()
  await page.getByText(/返回路径数已达上限/).waitFor()
  await page.getByLabel('具体含义', { exact: true }).selectOption('')
  await page.getByLabel('关系类型', { exact: true }).selectOption('organization')
  await page.getByText('共同联系', { exact: true }).press('Enter')
  assert.equal(await page.getByText(/返回路径数已达上限/).count(), 0)
  await page.getByLabel('另一身份').selectOption(lin.id)
  await page.getByRole('button', { name: '查找共同联系' }).click()
  const pairs = page.getByLabel('共同联系结果').locator('article')
  await pairs.nth(4).waitFor()
  await page.getByRole('button', { name: '下一页联系' }).click()
  await pairs.nth(1).waitFor({ state: 'detached' })
  assert.equal(await pairs.count(), 1)
  assert.deepEqual(await read(), snapshot)
} finally {
  await cleanup()
}
