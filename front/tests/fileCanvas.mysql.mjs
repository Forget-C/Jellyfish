// 复用 file_media_access.py 的隔离环境，另在相同环境的 backend 运行 python -m app.task_worker。
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { writeFile, rename } from 'node:fs/promises'
import { createImageProvider, generateImages } from './fileGeneration.helpers.mjs'
import { chromium, request } from 'playwright'
import { openCanvasCard, closeCanvasDetails, toggleRunHistory, openRunHistoryRecord } from './generationCanvasWorkbench.browser-helpers.mjs'

const { SYNTH_GRANTS: grants, S12A_FRONT: web, S12A_API: backend } = process.env
assert.match(web, /^http:\/\/127\.0\.0\.1:412\d{2}$/)
assert.match(backend, /^http:\/\/127\.0\.0\.1:512\d{2}$/)
assert.match(grants ?? '', /^(?:\/private)?\/tmp\/(?:s12a-env\/)?t\d{2}\.\w+\/grants\.json$/)
const studio = '/api/v1/studio'
const files = studio + '/files'
const id = randomUUID().slice(0, 8)
const chapter = id + '-chapter'
const client = await request.newContext({ baseURL: backend })
async function data(res) {
  assert.ok(res.ok(), await res.text())
  return (await res.json()).data
}
const post = (path, body) => client.post(path, { data: body }).then(data)
const get = path => client.get(path).then(data)
const browser = await chromium.launch()
const page = await browser.newPage({ locale: 'zh-CN' })
page.setDefaultTimeout(15000)
await page.addInitScript(url => { window.__ENV = { BACKEND_URL: url } }, backend)
let provider
try {
  provider = await createImageProvider(client)
  const { calls, images } = provider
  await post(studio + '/projects', { id, name: id, style: '真人都市' })
  await post(studio + '/chapters', { id: chapter, project_id: id, index: 1, title: chapter, raw_text: '开场。' })
  const query = '?project_id=' + id
  const initial = (await get(files)).pagination.total
  const options = { client, web, page, id, chapter, modelId: provider.id }
  const { canvas, path, url, receipt } = await generateImages(options)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].path, '/images/generations')
  assert.equal(calls[0].body.n, 2)
  assert.equal(calls[0].body.prompt, '红蓝两色')
  const items = (await get(files + query)).items
  assert.equal(items.length, 2)
  assert.equal((await get(files)).pagination.total, initial + 2)
  assert.equal(new Set(items.map(item => item.id)).size, 2)
  console.log(id, canvas.id, items.map(item => item.id))
  const locations = async file => (await get(files + '/' + file)).canvas_locations
  async function checkOutputs() {
    for (const item of items) {
      const rows = await locations(item.id)
      assert.equal(rows?.length, 1)
      const row = rows[0]
      assert.deepEqual([row.project_id, row.chapter_id, row.canvas_id, row.card_id, row.kind],
        [id, chapter, canvas.id, 'm', 'current_output'])
    }
  }
  await checkOutputs()
  const second = id + '-other'
  await post(studio + '/projects', { id: second, name: second, style: '真人都市' })
  const original = (await get(path + '/runtime' + query)).current_outputs.m
  const [first, saved] = original.map(row => row.file_id)
  for (const [i, output] of original.entries()) {
    assert.deepEqual(await (await client.get(files + '/' + output.file_id + '/download')).body(), images[i])
  }
  const join = files + '/' + first + '/projects/' + second
  assert.equal(await data(await client.put(join + '?request_id=' + randomUUID())), true)
  assert.equal(await data(await client.put(join + '?request_id=' + randomUUID())), false)
  await writeFile(grants + '.new', JSON.stringify({ default: { reader: { [second]: 'read' } } }))
  await rename(grants + '.new', grants)
  const headers = { 'X-Synth-User': 'reader' }
  const restricted = await data(await client.get(files + '/' + first, { headers }))
  assert.deepEqual(restricted.canvas_locations, [])
  assert.equal(restricted.visible_usage_count, 0)
  assert.equal(restricted.usage_count, null)
  assert.ok(!JSON.stringify(restricted).includes(canvas.id))
  assert.equal((await client.get(files + '/' + first, { headers: { 'X-Synth-Tenant': 'other' } })).status(), 404)
  await closeCanvasDetails(page)
  await toggleRunHistory(page)
  const history = page.getByRole('region', { name: '画布运行历史', exact: true })
  const record = await openRunHistoryRecord(history, { cardId: 'm', runId: receipt.run_id })
  await record.getByRole('button', { name: '预览输出 2', exact: true }).click()
  await checkOutputs()
  await record.getByRole('button', { name: '另存为图片内容卡', exact: true }).click()
  await record.getByRole('status').filter({ hasText: '已另存为独立内容卡' }).waitFor()
  const copy = (await get(path + query)).document.cards.find(card => card.file_id === saved)
  assert.ok(copy)
  assert.deepEqual((await locations(saved)).map(row => row.kind).sort(), ['card_content', 'current_output'])
  await toggleRunHistory(page)
  const detail = await openCanvasCard(page, 'm')
  await detail.getByRole('button', { name: '预检运行', exact: true }).click()
  await page.getByRole('dialog', { name: '运行预检' }).getByRole('button', { name: /^(?:仍然)?生成图片$/ }).click()
  await page.waitForFunction(() => document.body.innerText.includes('已完成'))
  const runtime = async () => (await get(path + '/runtime' + query)).current_outputs.m
  for (let i = 0; i < 80 && (await runtime())[0]?.file_id === first; i++) await page.waitForTimeout(150)
  const fresh = await runtime()
  assert.equal(fresh.length, 2)
  for (const result of fresh) {
    assert.ok(![first, saved].includes(result.file_id))
    assert.deepEqual((await locations(result.file_id)).map(row => row.kind), ['current_output'])
  }
  assert.deepEqual(await locations(first), [])
  const taskRows = async file => (await get(files + '/' + file)).task_locations
  assert.deepEqual((await taskRows(first)).map(row => [row.role, row.state]), [['output', 'history']])
  assert.equal((await get(files + '/' + first)).deletion_project_id, null)
  assert.equal((await client.delete(files + '/' + first + query)).status(), 409)
  assert.deepEqual(await (await client.get(files + '/' + first + '/download')).body(), images[0])
  assert.deepEqual((await data(await client.get(files + '/' + first, { headers }))).task_locations, [])
  assert.deepEqual((await locations(saved)).map(row => row.card_id), [copy.id])
  const preview = await browser.newPage({ locale: 'zh-CN' })
  await preview.addInitScript(url => { window.__ENV = { BACKEND_URL: url } }, backend)
  preview.setDefaultTimeout(6000)
  async function reopen() {
    await preview.goto(web + '/projects/' + id + '?tab=files')
    await preview.getByRole('button', { name: '预览' + items.find(item => item.id === first).name }).click()
  }
  const filtered = status => get(files + query + '&usage_status=' + status)
  for (const state of ['unused', 'history']) {
    assert.deepEqual((await filtered(state)).items.map(row => [row.id, row.usage_status]), [[first, 'history']])
    assert.equal((await data(await client.get(files + '?project_id=' + second + '&usage_status=' + state, { headers }))).pagination.total, 0)
  }
  const shortcuts = value => get(files + query + '&shortcut=' + value)
  assert.deepEqual((await shortcuts('unselected')).items.map(row => row.id), [first])
  assert.equal((await data(await client.get(files + '?project_id=' + second + '&shortcut=unselected', { headers }))).pagination.total, 0)
  const active = await filtered('in_use')
  assert.equal(active.pagination.total, 3)
  assert.equal(active.items.find(row => row.id === saved)?.usage_status, 'in_use')
  assert.equal((await get(files + '/' + saved)).usage_status, 'in_use')
  assert.equal((await filtered('history&canvas_id=' + canvas.id)).pagination.total, 1)
  for (const url of [web + '/projects/' + id + '?tab=files', web + '/files']) {
    await preview.goto(url)
    const selector = preview.getByRole('combobox', { name: '按使用状态筛选' })
    await selector.click()
    await preview.locator('.ant-select-item-option-content:visible').filter({ hasText: /^未使用$/ }).click()
    await preview.getByText('仅历史使用', { exact: true }).first().waitFor()
    await selector.click()
    await preview.locator('.ant-select-item-option-content:visible').filter({ hasText: '仅历史使用' }).click()
    await preview.getByRole('button', { name: '预览' + items.find(item => item.id === first).name }).click()
    await preview.getByRole('dialog').getByText('仅历史使用', { exact: true }).waitFor()
  }
  await preview.goto(web + '/projects/' + id + '?tab=files')
  await preview.getByRole('button', { name: '预览' + items.find(item => item.id === saved).name }).click()
  await preview.getByRole('dialog').getByText('使用中 · 1 处', { exact: true }).waitFor()
  await reopen()
  await preview.getByRole('dialog').getByText('仅历史使用', { exact: true }).waitFor()
  assert.equal((await get(files + '/' + first)).usage_count, 0)
  assert.equal((await get(files + '/' + saved)).usage_count, 1)
  const other = await post(studio + '/chapters/' + chapter + '/canvases' + query + '&request_id=' + randomUUID())
  const otherPath = studio + '/generation-canvases/' + other.id + query
  const body = { request_id: randomUUID(), expected_revision: other.revision, document: {
    ...other.document, cards: [...other.document.cards,
      { id: 'one', type: 'content.image', file_id: first },
      { id: 'two', type: 'content.image', file_id: first },
      { id: 'consumer', type: 'model.image', model_id: provider.id, prompt: { segments: [{ id: 'p', kind: 'text', text: '画一张新图' }] }, config: { count: 2 } }],
    edges: [{ id: 'link', source_card: 'one', source_port: 'image', target_card: 'consumer', target_port: 'image' }],
    input_order: { consumer: { image: ['link'] } },
  } }
  for (let attempt = 0; attempt < 2; attempt++) await data(await client.put(otherPath, { data: body }))
  const cards = async () => (await locations(first)).map(row => row.card_id).sort()
  assert.deepEqual(await cards(), ['one', 'two'])
  assert.equal((await filtered('unused')).pagination.total, 0)
  assert.equal((await filtered('history')).pagination.total, 0)
  assert.deepEqual((await get(path + '/files' + query)).items.find(row => row.file_id === first).used_by, [])
  await page.goto(url.replace(canvas.id, other.id))
  const consumer = await openCanvasCard(page, 'consumer')
  await consumer.getByRole('region', { name: '关联来源' }).getByRole('button', { name: /@图片1/ }).click()
  const candidate = page.getByRole('region', { name: '素材候选详情' })
  await candidate.getByRole('img', { name: '图片预览' }).waitFor()
  assert.deepEqual(await cards(), ['one', 'two'])
  const persisted = page.waitForResponse(r => r.request().method() === 'PUT' && r.url().includes(other.id))
  await candidate.getByRole('button', { name: '采用为参考图' }).click()
  await data(await persisted)
  assert.deepEqual(await cards(), ['consumer', 'one', 'two'])
  assert.equal((await locations(first)).find(row => row.card_id === 'consumer').kind, 'adopted_input')
  await page.reload()
  await openCanvasCard(page, 'consumer')
  await page.getByRole('button', { name: '取消采用 @图片1' }).waitFor()
  console.log('saved, regenerated, scoped, adopted', first, saved, copy.id, other.id)
  // 第二客户端在提供方仍被阻塞时尝试删卡及其各层来源。
  async function checkBusy(state) {
    const canvasPath = studio + '/generation-canvases/' + other.id
    const current = await get(otherPath)
    const remove = await page.request.put(backend + otherPath, { data: {
      request_id: randomUUID(), expected_revision: current.revision,
      document: { ...current.document, cards: current.document.cards.filter(card => card.id !== 'consumer'),
        edges: [], input_order: {} },
    } })
    assert.equal(remove.status(), 409, await remove.text())
    for (const target of [canvasPath + query + '&expected_revision=' + current.revision,
      studio + '/chapters/' + chapter, studio + '/projects/' + id,
      files + '/' + first + '/projects/' + id + '?request_id=' + randomUUID()]) {
      const denied = await page.request.delete(backend + target)
      assert.equal(denied.status(), 409, target + ' ' + await denied.text())
    }
    assert.deepEqual((await get(otherPath)).document, current.document)
    assert.deepEqual(await cards(), ['consumer', 'one', 'two'])
    assert.deepEqual(await (await client.get(files + '/' + first + '/download')).body(), images[0])
    console.log('protected', state, other.id)
  }
  const release = provider.holdRequests()
  const secondImage = provider.holdSecondImage()
  await consumer.getByRole('button', { name: '预检运行', exact: true }).click()
  await page.getByRole('dialog', { name: '运行预检' }).getByRole('button', { name: /^(?:仍然)?生成图片$/ }).click()
  try {
    for (let i = 0; calls.length < 3 && i < 100; i++) await page.waitForTimeout(150)
    assert.equal(calls.length, 3)
    const active = (await taskRows(first)).find(row => row.role === 'input')
    assert.equal(active.state, 'running')
    assert.equal((await get(files + '/' + first)).usage_count, 4)
    console.log('active input', active.task_id)
    await checkBusy(active.state)
    const task = '/api/v1/film/tasks/' + active.task_id + '/result'
    assert.equal((await client.get(task, { headers })).status(), 404)
    assert.deepEqual((await data(await client.get(files + '/' + first, { headers }))).task_locations, [])
    assert.equal((await client.delete(files + '/' + first)).status(), 409)
    assert.deepEqual(await (await client.get(files + '/' + first + '/download')).body(), images[0])
    await reopen()
    const [result] = await Promise.all([
      preview.waitForResponse(r => r.url().endsWith(task)),
      preview.getByRole('button', { name: /查看输入任务/ }).click(),
    ])
    assert.equal((await data(result)).status, 'running')
    await preview.getByRole('dialog', { name: '任务结果' }).getByText('运行中', { exact: true }).waitFor()
    release()
    await Promise.race([secondImage.requested, page.waitForTimeout(12000).then(() => assert.fail('未请求第二张输出'))])
    const saving = await get(task)
    assert.equal(saving.stage, 'saving')
    assert.equal(saving.outputs.length, 1)
    const pending = saving.outputs[0].file_id
    console.log('saving', pending)
    await checkBusy(saving.stage)
    const unjoin = files + '/' + pending + '/projects/' + id + '?request_id=' + randomUUID()
    assert.equal((await page.request.delete(backend + unjoin)).status(), 409)
    assert.equal((await taskRows(pending))[0].state, 'pending')
    assert.equal((await client.delete(files + '/' + pending)).status(), 409)
    assert.deepEqual(await (await client.get(files + '/' + pending + '/download')).body(), images[0])
  } finally {
    release()
    secondImage.release()
  }
  await consumer.getByRole('region', { name: '本次运行', exact: true }).getByRole('status').filter({ hasText: '已完成' }).waitFor()
  await reopen()
  await preview.getByText('任务历史', { exact: true }).waitFor()
  assert.equal(await preview.getByText('仅历史使用', { exact: true }).count(), 0)
  assert.deepEqual((await taskRows(first)).map(row => [row.role, row.state]), [['input', 'history'], ['output', 'history']])
  assert.equal((await get(files + '/' + first)).usage_count, 3)
  assert.equal(calls[2].path, '/images/edits')
  assert.equal(calls[2].body.images.length, 1)
  const sent = calls[2].body.images[0].image_url
  assert.match(sent, /^data:image\/png;base64,/)
  assert.deepEqual(Buffer.from(sent.split(',')[1], 'base64'), images[0])
  // 可选时序联验。仅在隔离环境暂停本票 Worker，看到 queued 后恢复，interrupt 后正常停止。
  if (process.env.S12A_INTERRUPT_WORKER === '1') {
    const resume = provider.holdRequests()
    try {
      console.log('pause worker')
      await page.waitForTimeout(1500)
      await consumer.getByRole('button', { name: '预检运行', exact: true }).press('Enter')
      await page.getByRole('dialog', { name: '运行预检' }).getByRole('button', { name: /^(?:仍然)?生成图片$/ }).click()
      await reopen()
      await preview.getByText(/排队中 · #/).waitFor()
      const queued = (await taskRows(first)).find(row => row.state === 'queued')
      assert.equal(queued.role, 'input')
      assert.equal((await client.delete(files + '/' + first)).status(), 409)
      await checkBusy(queued.state)
      console.log('queued', queued.task_id)
      for (let i = 0; calls.length < 4 && i < 100; i++) await page.waitForTimeout(150)
      assert.equal(calls.length, 4)
      console.log('interrupt worker')
      const task = '/api/v1/film/tasks/' + queued.task_id + '/result'
      for (let i = 0; i < 100 && (await get(task)).status === 'running'; i++) await page.waitForTimeout(150)
      assert.equal((await get(task)).status, 'failed')
      assert.deepEqual(await cards(), ['consumer', 'one', 'two'])
      assert.equal((await taskRows(first)).find(row => row.task_id === queued.task_id).state, 'unknown')
      await reopen()
      await preview.getByText(/结果未核清，保留依赖/).waitFor()
      assert.equal((await client.delete(files + '/' + first)).status(), 409)
      assert.deepEqual(await (await client.get(files + '/' + first + '/download')).body(), images[0])
      console.log('uncertain input protected')
    } finally {
      resume()
    }
  }
  const cancelSaved = page.waitForResponse(r => r.request().method() === 'PUT' && r.url().includes(other.id))
  await page.getByRole('button', { name: '取消采用 @图片1' }).click()
  await data(await cancelSaved)
  assert.deepEqual(await cards(), ['one', 'two'])
  const third = id + '-third'
  await post(studio + '/projects', { id: third, name: third, style: '真人都市' })
  assert.equal(await data(await client.put(files + '/' + saved + '/projects/' + third + '?request_id=' + randomUUID())), true)
  const joined = await client.put(files + '/' + first + '/projects/' + third + '?request_id=' + randomUUID())
  if (process.env.S12A_INTERRUPT_WORKER === '1') assert.equal(joined.status(), 403)
  else assert.equal(await data(joined), true)
  const item = items.find(value => value.id === saved)
  for (const entry of ['/projects/' + id + '?tab=files', '/files']) {
    await page.goto(web + entry)
    await page.getByRole('button', { name: '预览' + item.name }).click()
    await page.getByRole('button', { name: '查看生成任务' }).waitFor()
    const link = page.getByRole('link', { name: /卡片持有/ })
    assert.equal(await link.count(), 1)
    assert.ok((await link.innerText()).includes(chapter))
    const opened = page.waitForEvent('popup')
    await link.press('Enter')
    const target = await opened
    await target.waitForURL(url + '?card=' + copy.id)
    await target.locator('.wb-details:visible img[src*="' + saved + '"]').first().waitFor()
    await target.close()
    await link.waitFor()
  }
  const actor = randomUUID()
  await post(studio + '/entities/actor', { id: actor, name: actor, project_id: id })
  await post(studio + '/entities/actor/' + actor + '/images', { file_id: first })
  const fourth = id + '-fourth'
  await post(studio + '/projects', { id: fourth, name: fourth, style: '真人都市' })
  assert.equal((await client.put(files + '/' + first + '/projects/' + fourth + '?request_id=' + randomUUID())).status(), 403)
  const mixed = await get(files + '/' + first)
  assert.equal(mixed.canvas_locations.length, 2)
  if (process.env.S12A_INTERRUPT_WORKER !== '1') {
    assert.equal(mixed.usage_count, 3)
    assert.deepEqual(await data(await client.get(files + '/' + first, { headers })), restricted)
    await reopen()
    await preview.getByText('使用中 · 3 处', { exact: true }).waitFor()
  }
  assert.ok(mixed.asset_locations.some(row => row.asset_id === actor))
  await writeFile(grants + '.new', JSON.stringify({ default: { reader: { [id]: 'read' } } }))
  await rename(grants + '.new', grants)
  const shared = await data(await client.get(files + '/' + first, { headers }))
  assert.ok(!shared.task_locations.some(row => row.role === 'input'))
  assert.ok(!shared.usages.some(row => row.usage_kind === 'canvas_run'))
  assert.equal(shared.visible_usage_count, 3)
  assert.equal(shared.usage_count, null)
  await writeFile(grants + '.new', '{}')
  await rename(grants + '.new', grants)
  assert.equal((await client.get(files + '/' + first, { headers })).status(), 404)
  assert.equal((await shortcuts('deleted_card')).pagination.total, 0)
  const source = await get(path + query)
  await data(await client.put(path + query, { data: {
    request_id: randomUUID(), expected_revision: source.revision,
    document: { ...source.document, cards: source.document.cards.filter(card => card.id !== 'm') },
  } }))
  const deleted = await shortcuts('deleted_card&canvas_id=' + canvas.id)
  assert.equal(deleted.pagination.total, 4)
  assert.equal(deleted.items.find(row => row.id === saved)?.usage_status, 'in_use')
  assert.equal((await shortcuts('deleted_card&canvas_id=' + other.id)).pagination.total, 0)
  assert.equal((await client.get(files + query + '&shortcut=invalid')).status(), 422)
  for (const entry of ['/projects/' + id + '?tab=files', '/files']) {
    await preview.goto(web + entry)
    const select = async label => {
      await preview.getByRole('combobox', { name: '按使用状态筛选' }).click()
      await preview.locator('.ant-select-item-option-content:visible').filter({ hasText: label }).click()
    }
    await select('未选用历史成果')
    await preview.getByRole('button', { name: '预览' + deleted.items.find(row => row.id === fresh[0].file_id).name, exact: true }).waitFor()
    await select('来源卡已删除')
    await preview.getByRole('button', { name: '预览' + item.name, exact: true }).click()
    await preview.getByRole('dialog').getByText('使用中 · 1 处', { exact: true }).waitFor()
    await preview.getByRole('button', { name: '查看生成任务' }).click()
    await preview.getByRole('dialog', { name: '任务结果' }).waitFor()
    await preview.reload()
    await preview.getByRole('button', { name: '预览' + item.name, exact: true }).waitFor()
  }
  assert.deepEqual(await (await client.get(files + '/' + saved + '/download')).body(), images[1])
  console.log('exclusive protected', actor)
} finally {
  provider?.close()
  await browser.close()
  await client.dispose()
}
