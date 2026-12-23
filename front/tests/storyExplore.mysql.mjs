import { createServer } from 'node:net'
import { once } from 'node:events'
import assert from 'node:assert/strict'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

// CANVAS_BROWSER_DATABASE_URL must point at a new isolated MySQL database.
assert.match(process.env.CANVAS_BROWSER_DATABASE_URL ?? '', /^mysql\+aiomysql:\/\/[^/?#]+\/jellyfish_check_\w+$/)
// Refuse to drive another test run's backend, including a worker left by a timeout.
for (const port of [4932, 8932]) {
  const server = createServer().listen(port, '127.0.0.1')
  await once(server, 'listening')
  await new Promise(resolve => server.close(resolve))
}
const { studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-explore-', port: 4932, apiPort: 8932,
})
try {
  const page = await device()
  const errors = []
  page.on('pageerror', error => errors.push(error.stack))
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
  const chen = await person('陈潇', '邻居')
  await person('吴生', '演员')
  const add = (from, to, semantic = 'partner') => send(path, {
    source_id: from.id, target_id: to.id, semantic, scope: '全剧', evidence: '独立设定',
    expected_revision: 0, confirmed_setting: true, request_id: crypto.randomUUID(),
  })
  await add(jiang, lin)
  await add(lin, chen)
  const mentor = await add(lin, chen, 'mentor')
  const read = () => send(path + '/query', { identity: lin.id })
  const before = await read()
  await page.goto(origin + '/projects/' + id)
  await page.getByText('故事资料', { exact: true }).first().click()
  const button = name => page.getByRole('button', { name })
  await button(/江涛.*剧作家/).click()
  await button('打开关系图谱').click()
  await page.locator('.story-graph canvas').first().waitFor()
  await button(/林渡 · 工程师/).click()
  await button('定位身份').click()
  const zoom = page.getByLabel('图谱缩放比例')
  const original = await zoom.innerText()
  await button('放大图谱').click({ timeout: 3000 })
  const scale = await zoom.innerText()
  assert.notEqual(scale, original)
  await button('展开邻居').click({ timeout: 3000 })
  await button(/陈潇 · 邻居/).waitFor()
  await page.getByText(/局部图 · 3 身份 · 3 关系/).waitFor()
  assert.equal(await zoom.innerText(), scale)
  assert.equal(await button(/林渡 · 工程师/).getAttribute('aria-pressed'), 'true')
  const plot = page.locator('.story-graph')
  await plot.scrollIntoViewIfNeeded()
  await plot.hover({ position: { x: 48, y: 110 } })
  const pixels = await plot.screenshot()
  const box = await plot.boundingBox()
  await page.mouse.down()
  await page.mouse.move(box.x + 130, box.y + 155, { steps: 24 })
  await page.mouse.up()
  assert.ok(!pixels.equals(await plot.screenshot()), 'Panning should move the graph')
  await button(/陈潇 · 邻居/).click()
  await button('定位身份').click()
  await button('展开邻居').click()
  await button('查看全图').click({ timeout: 4000 })
  await page.getByText(/全图 · 4 身份 · 3 关系/).waitFor()
  await button(/吴生 · 演员/).click()
  await button('定位身份').click()
  await button('适应视图').click()
  await button('重新布局').click()
  await button(new RegExp(mentor.id)).click()
  await page.getByRole('region', { name: '图谱详情' }).getByText(mentor.id).waitFor()
  await button('返回局部图').click()
  await page.getByText(/局部图 · 3 身份 · 3 关系/).waitFor()
  assert.deepEqual(await read(), before)
  // Interrupt an active multi-query traversal with a new filter.
  const started = page.waitForRequest(request => request.url().endsWith('/story-relations/query'))
  await button('查看全图').click()
  await started
  await page.getByLabel('具体含义', { exact: true }).selectOption('mentor')
  await page.getByText(/局部图 · 1 身份 · 0 关系/).waitFor()
  await button('查看全图').click()
  await page.getByText(/全图 · 4 身份 · 1 关系/).waitFor()
  await button('返回局部图').click()
  assert.deepEqual(await read(), before)
  for (let i = 0; i < 26; i++) await person('路人' + i, '群众')
  await button('重新查阅').click()
  await button('查看全图').click()
  await page.getByText(/全图 · 30 身份 · 1 关系/).waitFor()
  await button('适应视图').click()
  await button('返回局部图').click()
  await person('最后一人', '群众')
  await button('重新查阅').click()
  await button('查看全图').click()
  await page.getByText(/图谱超出显示范围/).waitFor()
  await page.getByText(/局部图 · 1 身份 · 0 关系/).waitFor()
  await button('收起关系图谱').click()
  await page.getByLabel('具体含义', { exact: true }).selectOption('partner')
  await button(/林渡.*合伙人/).waitFor()
  const fresh = await device()
  const response = await fresh.request.post(studio + path + '/query', { data: { identity: lin.id } })
  assert.deepEqual((await response.json()).data.items, before.items)
  assert.deepEqual(errors, [])
  console.log('story graph exploration passed')
} finally { await cleanup() }
