import { createServer } from 'node:net'
import { once } from 'node:events'
import assert from 'node:assert/strict'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

// CANVAS_BROWSER_DATABASE_URL must point at a new isolated MySQL database.
assert.match(process.env.CANVAS_BROWSER_DATABASE_URL ?? '', /^mysql\+aiomysql:\/\/[^/?#]+\/jellyfish_check_\w+$/)
// Refuse to drive another test run's backend, including a worker left by a timeout.
for (const port of [4935, 8935]) {
  const server = createServer().listen(port, '127.0.0.1')
  await once(server, 'listening')
  await new Promise(resolve => server.close(resolve))
}
const { studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-graph-scale-', port: 4935, apiPort: 8935,
})
try {
  const page = await device()
  page.setDefaultTimeout(45000)
  const errors = []
  page.on('pageerror', error => errors.push(error.stack))
  const send = async (url, data) => {
    const response = await page.request.fetch(studio + url, { method: data ? 'POST' : 'GET', data })
    assert.ok(response.ok(), await response.text())
    return (await response.json()).data
  }
  const project = async () => (await send('/projects', { id: crypto.randomUUID(), name: crypto.randomUUID(), style: '真人都市' })).id
  const button = name => page.getByRole('button', { name })
  const plot = page.locator('.story-graph')
  const zoom = page.getByLabel('图谱缩放比例')
  const cdp = await page.context().newCDPSession(page)
  async function sample() {
    await cdp.send('HeapProfiler.collectGarbage')
    const { nodes, jsEventListeners } = await cdp.send('Memory.getDOMCounters')
    const { usedSize } = await cdp.send('Runtime.getHeapUsage')
    const { result } = await cdp.send('Runtime.evaluate', {
      includeCommandLineAPI: true,
      expression: '[window, document].flatMap(target => Object.values(getEventListeners(target)).flat()).length',
    })
    assert.equal(result.type, 'number')
    return { globalListeners: result.value, nodes, jsEventListeners, heapMB: Math.round(usedSize / 1e5) / 10 }
  }
  async function seed(size, hubEnd) {
    const id = await project()
    const base = '/projects/' + id
    const people = []
    const edges = []
    for (let i = 0; i < size; i++) {
      people.push(await send(base + '/story-identities', {
        request_id: crypto.randomUUID(), expected_revision: 0,
        attributes: { display_name: '成员' + i, identification: '项目' + size, kind: 'person' },
      }))
    }
    async function connect(a, b, year) {
      edges.push(await send(base + '/story-relations', {
        source_id: people[a].id, target_id: people[b].id, semantic: 'partner',
        scope: '全剧', start_year: year, end_year: year, evidence: '契约' + year,
        expected_revision: 0, confirmed_setting: true, request_id: crypto.randomUUID(),
      }))
    }
    for (let i = 1; i <= 4; i++) await connect(0, 1, i)
    for (let i = 2; i < size; i++) await connect(i <= hubEnd ? 1 : i - 1, i, 10)
    return { base, size, people, edges, hubEnd }
  }
  const chain = await seed(6, 2)
  const star = await seed(31, 25)
  async function enter({ base, size }, view = page) {
    await view.goto(origin + base)
    await view.getByText('故事资料', { exact: true }).first().click()
    await view.getByLabel('姓名或称谓', { exact: true }).fill('成员0')
    await view.getByRole('button', { name: '查找', exact: true }).click()
    await view.getByRole('button', { name: new RegExp('成员0.*项目' + size) }).click()
    await view.getByRole('button', { name: '打开关系图谱' }).waitFor()
  }
  async function open() {
    const start = performance.now()
    await button('打开关系图谱').click()
    await page.locator('.story-graph canvas').first().waitFor()
    await button('定位身份').click()
    await plot.evaluate(el => {
      window.oldCanvases ??= []
      for (const canvas of el.querySelectorAll('canvas')) window.oldCanvases.push(new WeakRef(canvas))
    })
    return Math.round(performance.now() - start)
  }
  const painted = () => page.evaluate(() =>
    new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
  async function close() {
    await button('收起关系图谱').click()
    await plot.waitFor({ state: 'detached' })
    // Destruction follows the pending G6 render, including an immediate close on re-entry.
    for (let check = 0; check < 10; check++) {
      await painted()
      const after = await sample()
      const retained = await page.evaluate(() => window.oldCanvases.filter(ref => ref.deref()).length)
      if (!retained) return { ...after, retained, check }
    }
    assert.fail('Detached graph canvases still reachable after 10 collections')
  }
  const member = (i, size) => button(new RegExp('成员' + i + ' · 项目' + size))
  const counts = n => page.getByText('局部图 · ' + n + ' 身份 · ' + (n + 2) + ' 关系', { exact: true })
  async function expand(i, n, size) {
    const focus = member(i, size)
    await focus.click()
    await button('定位身份').click()
    const scale = await zoom.innerText()
    await button('展开邻居').click()
    await counts(n).waitFor()
    assert.equal(await zoom.innerText(), scale)
    assert.equal(await focus.getAttribute('aria-pressed'), 'true')
  }
  for (const fixture of [chain, star, chain, star]) {
    const { size, edges, hubEnd } = fixture
    await enter(fixture)
    const globals = []
    for (let round = 0; round < 5; round++) {
      const loadMs = await open()
      await button('放大图谱').click()
      const start = performance.now()
      const n = Math.min(size, 30)
      await expand(1, hubEnd + 1, size)
      for (let i = hubEnd; i < n - 1; i++) await expand(i, i + 2, size)
      await member(n - 1, size).click()
      await button('定位身份').click()
      const expandMs = Math.round(performance.now() - start)
      // Changing the selection alone keeps the just-located neighbour at the centre.
      await member(1, size).click()
      await plot.click()
      assert.equal(await member(n - 1, size).getAttribute('aria-pressed'), 'true')
      const rows = page.locator('.story-relations button.story-source')
      const labels = (await rows.allTextContents()).join(' ')
      for (const edge of edges.slice(0, n + 2)) assert.ok(labels.includes(edge.id), edge.id)
      const previous = await plot.screenshot()
      const layout = performance.now()
      await button('重新布局').click()
      await painted()
      const layoutMs = Math.round(performance.now() - layout)
      assert.ok(!previous.equals(await plot.screenshot()), 'Layout should move the focused graph')
      const displayed = await counts(n).innerText()
      const before = await sample()
      const after = await close()
      globals.push(after.globalListeners)
      console.log(JSON.stringify({ size, round, displayed, loadMs, expandMs, layoutMs, before, after }))
    }
    // Ant Design click waves retain temporary React roots for up to 5 seconds.
    await page.waitForTimeout(5500)
    console.log(JSON.stringify({ size, settled: await sample(), globals }))
    assert.ok(globals.at(-1) <= globals[0])
    assert.equal(await button(fixture === star ? /项目6/ : /项目31/).count(), 0)
  }
  // Limit paths independently of the graph, then leave both warnings visible.
  await open()
  const overflow = page.getByText(/图谱超出显示范围/)
  const limited = page.getByText(/返回路径数已达上限，结果不完整/)
  await button('查看全图').click()
  await overflow.waitFor()
  await counts(2).waitFor()
  assert.equal(await limited.count(), 0)
  await expand(1, 26, star.size)
  assert.equal(await overflow.count(), 0)
  await page.getByText('最短路径', { exact: true }).press('Enter')
  const peer = page.getByLabel('路径终点')
  await peer.locator('option').nth(1).waitFor({ state: 'attached' })
  if (!await peer.locator('option[value="' + star.people[1].id + '"]').count()) {
    await page.locator('details').filter({ has: peer }).getByRole('button', { name: '下一页' }).click()
  }
  await peer.selectOption(star.people[1].id)
  const result = page.waitForResponse(response => response.url().endsWith('/story-relations/paths'))
  await button('查找路径').click()
  const { data } = await (await result).json()
  assert.equal(data.reason, 'paths')
  assert.equal(data.paths.length, 3)
  await limited.waitFor()
  await button('查看全图').click()
  await overflow.waitFor()
  assert.ok(await limited.isVisible())
  await counts(26).waitFor()
  await page.getByLabel('关系方向').selectOption('forward')
  await limited.waitFor({ state: 'detached' })
  await overflow.waitFor({ state: 'detached' })
  await button('收起关系图谱').click()
  await page.getByLabel('关系方向').selectOption('both')
  await open()
  await member(1, star.size).click()
  const query = request => request.url().endsWith('/story-relations/query')
  await cdp.send('Network.enable')
  await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 700, downloadThroughput: -1, uploadThroughput: -1 })
  const requests = []
  const record = request => { if (query(request)) requests.push(request) }
  page.on('request', record)
  const started = page.waitForRequest(query)
  await button('展开邻居').click()
  const request = await started
  await close()
  const response = await request.response()
  if (response) {
    await response.finished()
    assert.ok(response.ok())
  } else assert.ok(request.failure())
  await cdp.send('Network.disable')
  await open()
  await counts(2).waitFor()
  await close()
  page.off('request', record)
  assert.equal(requests.length, 1, 'Closing the graph must stop the second page request')
  const fresh = await device()
  fresh.on('pageerror', error => errors.push(error.stack))
  await enter(chain, fresh)
  const enterGraph = fresh.getByRole('button', { name: '打开关系图谱' })
  // No peers need fetching, so offline mode specifically interrupts the G6 import.
  await fresh.getByLabel('具体含义', { exact: true }).selectOption('mentor')
  await fresh.getByText('没有匹配的关系', { exact: true }).waitFor()
  const failedImport = fresh.waitForEvent('requestfailed', request => /@antv_g6\.js/.test(request.url()))
  await fresh.context().setOffline(true)
  await enterGraph.click()
  await fresh.getByText('图谱加载失败，请使用列表').waitFor()
  await failedImport
  await fresh.context().setOffline(false)
  await fresh.getByRole('button', { name: '收起关系图谱' }).click()
  // A failed dynamic import can be cached for the lifetime of this document.
  await enter(chain, fresh)
  await enterGraph.click()
  await fresh.locator('.story-graph canvas').first().waitFor()
  await fresh.getByRole('button', { name: '收起关系图谱' }).click()
  await fresh.getByRole('button', { name: '新建社会关系' }).click()
  await fresh.getByLabel('另一端身份').waitFor()
  const read = await fresh.request.post(studio + star.base + '/story-relations/query', { data: { identity: star.people[0].id } })
  assert.deepEqual((await read.json()).data.items.map(item => item.id).sort(), star.edges.slice(0, 4).map(item => item.id).sort())
  assert.deepEqual(errors, [])
  console.log('story graph scale and release passed')
} finally { await cleanup() }
