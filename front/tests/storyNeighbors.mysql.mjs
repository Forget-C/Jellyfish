import { createServer } from 'node:net'
import { once } from 'node:events'
import assert from 'node:assert/strict'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

// CANVAS_BROWSER_DATABASE_URL must point at a new isolated MySQL database.
assert.match(process.env.CANVAS_BROWSER_DATABASE_URL ?? '', /^mysql\+aiomysql:\/\/[^/?#]+\/jellyfish_check_\w+$/)
// Refuse to drive another test run's backend, including a worker left by a timeout.
for (const port of [4924, 8924]) {
  const server = createServer().listen(port, '127.0.0.1')
  await once(server, 'listening')
  await new Promise(resolve => server.close(resolve))
}
const { studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-neighbors-', port: 4924, apiPort: 8924,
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
  for (const view of [page, await device({ viewport: { width: 390, height: 844 } })]) {
    await view.goto(view === page ? origin + '/projects/' + id : origin + '/projects/' + id + '?tab=story')
    if (view === page) await view.getByText('故事资料', { exact: true }).first().click()
    await view.getByRole('button', { name: /江涛.*剧作家/ }).click()
    await view.getByText('共同联系', { exact: true }).click()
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
    }
    assert.equal(await view.locator('.story-relations').evaluate(node => node.scrollWidth > node.clientWidth + 1), false)
  }
  assert.deepEqual((await send(path + '/' + lin.id)).items, [other])
  assert.ok((await send(path + '/' + jiang.id)).items.some(item => item.id === early.id))
} finally {
  await cleanup()
}
