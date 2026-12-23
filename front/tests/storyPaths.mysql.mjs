import { createServer } from 'node:net'
import { once } from 'node:events'
import assert from 'node:assert/strict'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

// CANVAS_BROWSER_DATABASE_URL must point at a new isolated MySQL database.
assert.match(process.env.CANVAS_BROWSER_DATABASE_URL ?? '', /^mysql\+aiomysql:\/\/[^/?#]+\/jellyfish_check_\w+$/)
// Refuse to drive another test run's backend, including a worker left by a timeout.
for (const port of [4926, 8926]) {
  const server = createServer().listen(port, '127.0.0.1')
  await once(server, 'listening')
  await new Promise(resolve => server.close(resolve))
}
const { studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-paths-', port: 4926, apiPort: 8926,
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
  const third = await person('白舟', '医生')
  const link = (source_id, target_id, evidence, start_year, end_year) => send(path, {
    request_id: crypto.randomUUID(), expected_revision: 0, source_id, target_id, evidence, start_year, end_year,
    semantic: 'older_sibling', scope: '全剧', confirmed_setting: true, term: '哥哥', kinship_type: '收养',
  })
  const first = await link(jiang.id, lin.id, '江涛是林渡的哥哥', 1, 2)
  const second = await link(third.id, lin.id, '白舟是林渡的哥哥', 2, 3)
  const fourth = await person('任晴', '记者')
  await link(third.id, fourth.id, '白舟是任晴的哥哥', 3, 4)
  const fifth = await person('程晓', '律师')
  await link(lin.id, fifth.id, '林渡是程晓的哥哥')
  for (const view of [page, await device({ viewport: { width: 390, height: 844 } })]) {
    await view.goto(view === page ? origin + '/projects/' + id : origin + '/projects/' + id + '?tab=story')
    if (view === page) await view.getByText('故事资料', { exact: true }).first().click()
    await view.getByRole('button', { name: /江涛.*剧作家/ }).click()
    await view.getByText('最短路径', { exact: true }).click()
    await view.getByLabel('路径终点').selectOption(third.id)
    const find = view.getByRole('button', { name: '查找路径' })
    await view.getByLabel('最多跳数').selectOption('1')
    await find.click()
    await view.getByText('限定范围内没有路径').waitFor()
    await view.getByLabel('最多跳数').selectOption('2')
    await find.click()
    for (const [edge, direction] of [[first, '正向经过'], [second, '反向经过']]) {
      const step = view.locator('details').filter({ has: view.locator('summary', { hasText: direction }) }).last()
      await step.locator('summary').click()
      await step.getByText(edge.id, { exact: true }).waitFor()
      await step.getByText(edge.evidence, { exact: true }).waitFor()
    }
    const check = view.getByRole('checkbox', { name: '整条路径同时成立' })
    await check.check()
    await find.click()
    await view.getByText('共同有效 2 – 2', { exact: true }).waitFor()
    await view.getByLabel('最多跳数').selectOption('3')
    await view.getByLabel('路径终点').selectOption(fourth.id)
    await find.click()
    await view.getByText('限定范围内没有路径').waitFor()
    await check.uncheck()
    await find.click()
    await view.getByText('已显示全部最短路径').waitFor()
    await view.getByLabel('路径终点').selectOption(fifth.id)
    await check.check()
    await find.click()
    await view.getByText('时间依据不足', { exact: true }).waitFor()
    await view.getByLabel('查询起年').fill('3')
    await view.getByLabel('查询止年').fill('4')
    await view.getByRole('button', { name: '查询关系', exact: true }).click()
    await view.getByText('最短路径', { exact: true }).click()
    await view.getByText('共同有效年份 · 3 – 4', { exact: true }).waitFor()
    assert.equal(await view.getByText('时间依据不足', { exact: true }).count(), 0)
    await view.getByLabel('路径终点').selectOption(third.id)
    await find.click()
    await view.getByText('限定范围内没有路径').waitFor()
    assert.equal(await view.locator('.story-relations').evaluate(node => node.scrollWidth > node.clientWidth + 1), false)
  }
  assert.deepEqual((await send(path + '/' + jiang.id)).items, [first])
} finally {
  await cleanup()
}
