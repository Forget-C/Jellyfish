// 复用 file_media_access.py 的隔离环境，另在相同环境的 backend 运行 python -m app.task_worker。
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { writeFile, rename } from 'node:fs/promises'
import { createImageProvider, generateImages } from './fileGeneration.helpers.mjs'
import { chromium, request } from 'playwright'
import { openCanvasCard, openCardList } from './generationCanvasWorkbench.browser-helpers.mjs'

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
  const { canvas, path, url, receipt, submission } = await generateImages(options)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].path, '/images/generations')
  assert.equal(calls[0].body.n, 2)
  assert.equal(calls[0].body.prompt, '红蓝两色')
  const items = (await get(files + query)).items
  assert.equal(items.length, 2)
  assert.equal((await get(files)).pagination.total, initial + 2)
  assert.equal(new Set(items.map(item => item.id)).size, 2)
  const original = await get(files + '/' + items[0].id)
  assert.ok(original.generation_task_id)
  const result = await get('/api/v1/film/tasks/' + original.generation_task_id + '/result')
  assert.equal(result.status, 'succeeded')
  assert.deepEqual(result.outputs.map(output => output.file_id).sort(), items.map(item => item.id).sort())
  for (const output of result.outputs) {
    assert.deepEqual(await (await client.get(files + '/' + output.file_id + '/download')).body(), images[output.ordinal])
  }
  console.log('generation → task result → original bytes OK')
  for (const entry of ['/projects/' + id + '?tab=files', '/files']) {
    await page.goto(web + entry)
    await page.getByRole('button', { name: '预览' + original.name }).click()
    const button = page.getByRole('button', { name: '查看生成任务' })
    await button.waitFor()
    const response = page.waitForResponse(r => r.url().includes('/tasks/' + result.task_id + '/result'))
    await button.click()
    assert.equal((await data(await response)).task_id, result.task_id)
    await page.getByRole('dialog', { name: '任务结果' }).waitFor()
  }
  const replay = await data(await page.request.post(backend + path + '/runs' + query, { data: submission }))
  assert.equal(replay.run_id, receipt.run_id)
  assert.equal((await get(files + query)).pagination.total, 2)
  assert.equal(calls.length, 1)
  console.log('task previews and replay OK')
  await page.goto(web + '/files')
  await data(await client.delete(path + query + '&expected_revision=1'))
  assert.equal((await get(files + query)).pagination.total, 2)
  const retained = await get(files + '/' + original.id)
  assert.equal(retained.generation_task_id, null)
  assert.equal(retained.usages.filter(row => row.usage_kind === 'generated').length, 1)
  console.log('history', id, original.id)
  assert.equal((await client.delete(files + '/' + original.id + '/projects/' + id + '?request_id=' + randomUUID())).status(), 409)
  const next = await post(studio + '/chapters/' + chapter + '/canvases' + query + '&request_id=' + randomUUID())
  await page.goto(url.replace(canvas.id, next.id))
  await openCardList(page)
  await page.getByRole('button', { name: '图片卡', exact: true }).click()
  const picker = await page.locator('[data-card-id][data-card-type="content.image"]').getAttribute('data-card-id')
  const edit = await openCanvasCard(page, picker)
  await edit.getByRole('button', { name: '从素材中选择', exact: true }).click()
  const library = page.getByRole('dialog', { name: '项目文件库' })
  await library.getByRole('button', { name: '选用 ' + original.name, exact: true }).click()
  const saved = page.waitForResponse(r => r.request().method() === 'PUT' && r.url().includes(next.id))
  await page.getByRole('button', { name: '保存画布', exact: true }).click()
  assert.equal((await saved).status(), 200)
  const reopened = await get(studio + '/generation-canvases/' + next.id + query)
  assert.equal(reopened.document.cards.find(card => card.id === picker).file_id, original.id)
  assert.equal(calls.length, 1)
  console.log('retained and selected OK')
  const forged = await client.patch(files + '/' + original.id, {
    data: { usage: { project_id: id, usage_kind: 'generated', source_ref: 'forged' } },
  })
  assert.equal(forged.status(), 422)
  const upload = await client.post(files + '/upload', { multipart: {
    project_id: id, usage_kind: 'Generated ', file: { name: 'forged.png', mimeType: 'image/png', buffer: images[0] },
  } })
  assert.equal(upload.status(), 422)
  const nextPage = await browser.newPage({ locale: 'zh-CN' })
  nextPage.setDefaultTimeout(20000)
  await nextPage.addInitScript(url => { window.__ENV = { BACKEND_URL: url } }, backend)
  const another = await generateImages({ ...options, page: nextPage })
  const independent = (await get(files + query)).items.filter(item => !items.some(old => old.id === item.id))
  assert.equal(independent.length, 2)
  const repeated = await get(files + '/' + independent[0].id)
  assert.ok(repeated.generation_task_id)
  assert.notEqual(repeated.generation_task_id, result.task_id)
  const second = id + '-reader'
  await post(studio + '/projects', { id: second, name: second, style: '真人都市' })
  const filePath = files + '/' + repeated.id
  const draft = studio + '/chapters/' + chapter + '/storyboard-drafts/' + randomUUID()
  await data(await client.put(draft + query, { data: {
    revision: 0, stage: 'configure', source_version: createHash('sha256').update('开场。').digest('hex'),
    scenes: [{ id: 'opening', title: '开场', span: { start: 0, end: 3 } }],
  } }))
  const entities = studio + '/entities/'
  const actor = await post(entities + 'actor', { id, name: id, project_id: id })
  const picture = await post(entities + 'actor/' + actor.id + '/images', { file_id: original.id })
  const references = ['style', 'identity'].map(role => ({
    role, file_id: original.id, source_kind: 'actor', source_id: actor.id, source_image_id: picture.id,
  }))
  await post(entities + 'character', { id, name: id, project_id: id, references })
  for (const kind of ['costume', 'prop']) {
    await post(entities + kind, { id, name: id, project_id: id })
    await post(entities + kind + '/' + id + '/images', { file_id: original.id })
  }
  const checkScope = async () => {
    for (const resource of ['/chapters', '/entities/actor', '/entities/character', '/entities/costume', '/entities/prop']) {
      const list = project => get(studio + resource + '?project_id=' + project)
      assert.equal((await list(id)).pagination.total, 1)
      assert.equal((await list(second)).pagination.total, 0)
    }
    assert.equal((await get(draft + query)).scenes[0].title, '开场')
    assert.equal((await get(entities + 'character/' + id)).references.length, 2)
  }
  await checkScope()
  const join = filePath + '/projects/' + second
  assert.equal(await data(await client.put(join + '?request_id=' + randomUUID())), true)
  assert.equal(await data(await client.put(join + '?request_id=' + randomUUID())), false)
  await checkScope()
  assert.ok(repeated.canvas_locations.length > 0)
  assert.ok(repeated.task_locations.length > 0)
  const joined = await get(filePath)
  assert.equal(joined.generation_task_id, repeated.generation_task_id)
  assert.equal((await get(files + query)).items.filter(item => item.id === repeated.id).length, 1)
  assert.deepEqual(Object.keys(joined.projects).sort(), [id, second])
  assert.deepEqual(joined.canvas_locations, repeated.canvas_locations)
  assert.deepEqual(joined.task_locations, repeated.task_locations)
  assert.deepEqual((await get(files + '?project_id=' + second)).items.map(row => row.id), [repeated.id])
  assert.equal((await get(files)).pagination.total, initial + 4)
  assert.equal(calls.length, 2)
  console.log('shared once, source relations unchanged, management calls 0', repeated.id, draft)
  await nextPage.goto(web + '/files')
  await data(await client.delete(another.path + query + '&expected_revision=1'))
  assert.equal(await data(await client.put(join + '?request_id=' + randomUUID())), false)
  await writeFile(grants + '.new', JSON.stringify({ default: { reader: { [second]: 'read' } } }))
  await rename(grants + '.new', grants)
  const headers = { 'X-Synth-User': 'reader' }
  const limited = await data(await client.get(filePath, { headers }))
  assert.deepEqual(Object.keys(limited.projects), [second])
  assert.equal(limited.generation_task_id, null)
  assert.equal(JSON.stringify(limited).includes(repeated.generation_task_id), false, "文件信息不应泄露无权访问的来源任务编号")
  assert.equal((await client.get('/api/v1/film/tasks/' + repeated.generation_task_id + '/result', { headers })).status(), 404)
  const ownerBytes = await (await client.get(filePath + '/download')).body()
  assert.deepEqual(await (await client.get(filePath + '/download', { headers })).body(), ownerBytes)
  assert.ok(images.some(image => image.equals(ownerBytes)))
  assert.equal((await get(files)).pagination.total, initial + 4)
  const before = await get(files)
  provider.failRequests()
  await generateImages({ ...options, page: nextPage, failure: true })
  assert.equal(calls.length, 3)
  assert.equal((await get(files + query)).pagination.total, 4)
  assert.equal((await get(files)).pagination.total, before.pagination.total)
  const target = await post(entities + 'actor', { id: second, name: second, project_id: second })
  const targetImages = entities + 'actor/' + target.id + '/images'
  const targetFiles = async () => (await get(targetImages)).items.map(item => item.file_id).filter(file => file != null)
  assert.deepEqual(await targetFiles(), [])
  const selected = await post(targetImages, { file_id: repeated.id })
  assert.equal(selected.file_id, repeated.id)
  assert.deepEqual(await targetFiles(), [repeated.id])
  assert.equal(calls.length, 3)
  console.log('target selected shared original', repeated.id, target.id)
  console.log('independent save, restricted origin and unsaved failure OK', id, result.task_id, original.id)
} catch (error) {
  console.error(provider?.calls, (await page.locator('body').innerText()).slice(-700))
  throw error
} finally {
  provider?.close()
  await browser.close()
  await client.dispose()
}
