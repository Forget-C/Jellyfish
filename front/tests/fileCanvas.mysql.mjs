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
  assert.equal(await data(await client.put(join)), true)
  assert.equal(await data(await client.put(join)), false)
  await writeFile(grants + '.new', JSON.stringify({ default: { reader: { [second]: 'read' } } }))
  await rename(grants + '.new', grants)
  const headers = { 'X-Synth-User': 'reader' }
  const restricted = await data(await client.get(files + '/' + first, { headers }))
  assert.deepEqual(restricted.canvas_locations, [])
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
  assert.deepEqual((await locations(saved)).map(row => row.card_id), [copy.id])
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
  await consumer.getByRole('button', { name: '预检运行', exact: true }).click()
  await page.getByRole('dialog', { name: '运行预检' }).getByRole('button', { name: /^(?:仍然)?生成图片$/ }).click()
  await consumer.getByRole('region', { name: '本次运行', exact: true }).getByRole('status').filter({ hasText: '已完成' }).waitFor()
  assert.equal(calls[2].path, '/images/edits')
  assert.equal(calls[2].body.images.length, 1)
  const sent = calls[2].body.images[0].image_url
  assert.match(sent, /^data:image\/png;base64,/)
  assert.deepEqual(Buffer.from(sent.split(',')[1], 'base64'), images[0])
  const cancelSaved = page.waitForResponse(r => r.request().method() === 'PUT' && r.url().includes(other.id))
  await page.getByRole('button', { name: '取消采用 @图片1' }).click()
  await data(await cancelSaved)
  assert.deepEqual(await cards(), ['one', 'two'])
  const third = id + '-third'
  await post(studio + '/projects', { id: third, name: third, style: '真人都市' })
  assert.equal(await data(await client.put(files + '/' + saved + '/projects/' + third)), true)
  assert.equal(await data(await client.put(files + '/' + first + '/projects/' + third)), true)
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
  assert.equal((await client.put(files + '/' + first + '/projects/' + fourth)).status(), 403)
  const mixed = await get(files + '/' + first)
  assert.equal(mixed.canvas_locations.length, 2)
  assert.ok(mixed.asset_locations.some(row => row.asset_id === actor))
  console.log('exclusive protected', actor)
} finally {
  provider?.close()
  await browser.close()
  await client.dispose()
}
