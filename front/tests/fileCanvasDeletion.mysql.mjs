// 复用 file_media_access.py 的隔离环境，另在相同环境的 backend 运行 python -m app.task_worker。
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { createImageProvider, generateImages } from './fileGeneration.helpers.mjs'
import { chromium, request } from 'playwright'
import { openCanvasCard, closeCanvasDetails, openSummaryMenu } from './generationCanvasWorkbench.browser-helpers.mjs'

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
  const { images } = provider
  await post(studio + '/projects', { id, name: id, style: '真人都市' })
  await post(studio + '/chapters', { id: chapter, project_id: id, index: 1, title: chapter, raw_text: '开场。' })
  const query = '?project_id=' + id
  const options = { client, web, page, id, chapter, modelId: provider.id }
  const { canvas, path, url, submission, receipt } = await generateImages(options)
  const outputs = (await get(files + query)).items
  const [kept, historical] = outputs.map(item => item.id)
  const detail = file => get(files + '/' + file)
  const locations = async file => (await detail(file)).canvas_locations.map(row => [row.canvas_id, row.card_id])
  const before = await get(path + query)
  await data(await client.put(path + query, { data: { expected_revision: before.revision, request_id: randomUUID(),
    document: { ...before.document, cards: [...before.document.cards, { id: 'upload', type: 'content.image' }] } } }))
  await page.reload()
  const editor = await openCanvasCard(page, 'upload')
  const uploaded = page.waitForResponse(r => r.url().includes(files + '/upload') && r.request().method() === 'POST')
  await editor.getByLabel('上传媒体文件').setInputFiles({ name: id + '.png', mimeType: 'image/png', buffer: images[0] })
  const original = (await data(await uploaded)).id
  const save = async canvasId => {
    const pending = page.waitForResponse(r => r.request().method() === 'PUT' && r.url().includes(canvasId))
    await page.getByRole('button', { name: '保存画布', exact: true }).click()
    assert.equal((await pending).status(), 200)
  }
  await save(canvas.id)
  await closeCanvasDetails(page)
  const other = await post(studio + '/chapters/' + chapter + '/canvases' + query + '&request_id=' + randomUUID())
  const otherPath = studio + '/generation-canvases/' + other.id + query
  await data(await client.put(otherPath, { data: { request_id: randomUUID(), expected_revision: other.revision,
    document: { ...other.document, cards: [...other.document.cards, { id: 'reuse', type: 'content.image', file_id: kept },
      { id: 'empty', type: 'content.image' }] } } }))
  console.log(id, canvas.id, other.id, original, kept, historical)
  const deletedSource = async () => (await get(files + query + '&shortcut=deleted_card&canvas_id=' + canvas.id))
    .items.map(item => item.id).sort()
  assert.deepEqual(await deletedSource(), [])
  const card = page.locator('[data-card-id="m"]')
  await openSummaryMenu(card)
  await card.getByRole('button', { name: '删除卡片', exact: true }).press('Enter')
  await page.getByRole('button', { name: '确认删除', exact: true }).click()
  await card.waitFor({ state: 'detached' })
  await save(canvas.id)
  const replay = () => page.request.post(backend + path + '/runs' + query, { data: submission })
  const check = async deleted => {
    assert.deepEqual(await locations(kept), [[other.id, 'reuse']])
    assert.equal((await detail(kept)).usage_status, 'in_use')
    assert.deepEqual(await locations(historical), [])
    const old = await detail(historical)
    // 原画布消失后任务目标无从授权，不能把不可见的历史当作零处。
    assert.equal(old.usage_status, deleted ? 'unknown' : 'history')
    if (deleted) {
      assert.equal((await replay()).status(), 404)
      assert.equal((await client.get(path + query)).status(), 404)
      assert.equal(provider.calls.length, 1)
      assert.equal(old.usage_count, null)
      assert.deepEqual(old.task_locations, [])
      assert.equal((await client.delete(files + '/' + historical)).status(), 409)
    }
  }
  // 迟到的原请求可以读旧回执，不能在最新文档重建已删除的卡。
  assert.equal((await data(await replay())).run_id, receipt.run_id)
  assert.ok(!(await get(path + query)).document.cards.some(row => row.id === 'm'))
  await check(false)
  assert.deepEqual(await deletedSource(), [kept, historical].sort())
  const unknown = await data(await client.post(files + '/upload', { multipart: {
    project_id: id, usage_kind: 'generation_upload', source_ref: canvas.id + ':unverified:upload',
    file: { name: 'unknown.png', mimeType: 'image/png', buffer: images[0] },
  } }))
  const dialog = page.getByRole('dialog', { name: '删除画布' })
  const openDeletion = async () => {
    await page.getByRole('button', { name: '更多操作', exact: true }).click()
    await page.getByRole('group', { name: '更多操作选项' }).getByRole('button', { name: '删除画布' }).click()
    await dialog.waitFor()
  }
  await openDeletion()
  await dialog.getByRole('button', { name: /取\s*消/ }).click()
  assert.deepEqual(await locations(original), [[canvas.id, 'upload']])
  assert.equal((await client.delete(path + query + '&expected_revision=' + before.revision)).status(), 409)
  assert.deepEqual(await locations(original), [[canvas.id, 'upload']])
  await openDeletion()
  const removed = page.waitForResponse(r => r.request().method() === 'DELETE' && r.url().includes(canvas.id))
  await dialog.getByRole('button', { name: '确认删除' }).click()
  assert.equal((await removed).status(), 200)
  await check(true)
  const protectedFile = await detail(unknown.id)
  assert.equal(protectedFile.usage_status, 'unknown')
  assert.equal(protectedFile.projects[id], id)
  assert.equal((await client.delete(files + '/' + unknown.id + query)).status(), 409)
  assert.deepEqual(await locations(original), [])
  assert.equal((await detail(original)).usage_status, 'unused')
  assert.deepEqual(await (await client.get(files + '/' + original + '/download')).body(), images[0])
  await page.goto(web + '/projects/' + id + '?tab=files')
  await page.getByRole('button', { name: '预览' + id }).waitFor()
  await page.goto(url.replace(canvas.id, other.id))
  const edit = await openCanvasCard(page, 'empty')
  await edit.getByRole('button', { name: '从素材中选择' }).click()
  await page.getByRole('dialog', { name: '项目文件库' }).getByRole('button', { name: '选用 ' + id, exact: true }).click()
  await save(other.id)
  await page.reload()
  await openCanvasCard(page, 'empty')
  const reopened = await get(otherPath)
  assert.equal(reopened.document.cards.find(row => row.id === 'empty').file_id, original)
  assert.deepEqual(await locations(original), [[other.id, 'empty']])
  await check(true)
  assert.equal(provider.calls.length, 1)
  console.log('reopened')
} finally {
  provider?.close()
  await browser.close()
  await client.dispose()
}
