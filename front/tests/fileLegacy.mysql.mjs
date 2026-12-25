// 复用 file_media_access.py 的隔离环境，另在相同环境的 backend 运行 python -m app.task_worker。
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { writeFile, rename, readFile } from 'node:fs/promises'
import { createImageProvider, generateImages } from './fileGeneration.helpers.mjs'
import { chromium, request } from 'playwright'
import { openCanvasCard, openCardList } from './generationCanvasWorkbench.browser-helpers.mjs'

const { SYNTH_GRANTS: grants, S12A_FRONT: web, S12A_API: backend } = process.env
assert.match(web, /^http:\/\/127\.0\.0\.1:412\d{2}$/)
assert.match(backend, /^http:\/\/127\.0\.0\.1:512\d{2}$/)
assert.match(grants ?? '', /^(?:\/private)?\/tmp\/(?:s12a-env\/)?t\d{2}\.\w+\/grants\.json$/)
const studio = '/api/v1/studio'
const files = studio + '/files'
const seed = process.argv[2] === 'seed'
const manifest = grants + '.samples'
const samples = seed ? {} : JSON.parse(await readFile(manifest))
const id = samples.id ?? randomUUID().slice(0, 8)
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
// 先用 ab4fd668d 后端和 Worker 执行 seed，再切回当前后端，保留同一隔离实例。
const query = '?project_id=' + id
try {
  if (seed) {
    provider = await createImageProvider(client)
    await post(studio + '/projects', { id, name: id, style: '真人都市' })
    await post(studio + '/chapters', { id: chapter, project_id: id, index: 1, title: chapter, raw_text: '开场。' })
    const runs = []
    for (let i = 0; i < 2; i++) {
      const { path, canvas, url } = await generateImages({ client, web, page, id, chapter, modelId: provider.id })
      const output = (await get(files + query)).items.find(item => !runs.some(run => item.name.startsWith(run.task)))
      assert.match(output.name, /^[a-f0-9]{32}-[01]$/)
      runs.push({ path, canvas: canvas.id, url, output, task: output.name.split('-')[0] })
    }
    const file = { name: id + '.png', mimeType: 'image/png', buffer: provider.images[0] }
    const upload = fields => client.post(files + '/upload', { multipart: { file, ...fields } }).then(data)
    const retained = await upload({ project_id: id, usage_kind: 'generation_upload' })
    const street = await upload({ project_id: id, usage_kind: 'generation_upload', file: { ...file, name: id + '-street.png' } })
    const unknown = await upload({ project_id: id, usage_kind: 'legacy_unknown', source_ref: 'old' })
    const independent = await upload({})
    const asset = await upload({ project_id: id })
    await post(studio + '/entities/actor', { id, name: id, project_id: id })
    const selected = await post(studio + '/entities/actor/' + id + '/images', { file_id: asset.id })
    await writeFile(manifest, JSON.stringify({ id, street, providerPort: provider.port, runs, retained, unknown, independent, asset, selected,
      bytes: provider.images.map(image => image.toString('base64')) }))
    console.log('seed', street.id, provider.calls.map(call => call.path))
    assert.equal(provider.calls.length, 2)
    console.log(id, runs.map(run => run.output.id), retained.id, unknown.id, independent.id, asset.id)
  } else if (process.argv[2] === 'original') {
    // 旧后端重读，确认新版本没有回写名称。
    for (const { output } of samples.runs) {
      assert.equal((await get(files + '/' + output.id)).name, output.name)
    }
    console.log('unchanged legacy names OK')
  } else {
    const { task, output, path, canvas, url } = samples.runs[Number(process.argv[2] ?? 0)]
    const detail = await get(files + '/' + output.id)
    assert.equal(detail.name.includes(task), false, '旧默认名称不应暴露任务编号')
    for (const [url, suffix] of [[web + '/files', '?'], [web + '/projects/' + id + '?tab=files', query + '&']]) {
      assert.equal((await get(files + suffix + 'q=' + task)).pagination.total, 0)
      assert.equal((await get(files + suffix + 'q=' + detail.name)).items[0].id, output.id)
      await page.goto(url)
      await page.getByRole('button', { name: '预览' + detail.name, exact: true }).click()
      await page.getByRole('dialog').getByText('#' + output.id, { exact: true }).first().waitFor()
    }
    console.log('legacy display and search OK')
    if (process.argv[3] !== 'after') {
      assert.equal(detail.generation_task_id, task)
      await data(await client.delete(path + query + '&expected_revision=1'))
      assert.ok((await get(files + query)).items.some(row => row.id === output.id), '旧画布删除后原项目仍能找到原件')
    }
    const { retained, asset, selected, independent, unknown, bytes } = samples
    const contents = Buffer.from(bytes[Number(output.name.split('-')[1])], 'base64')
    const projectFiles = (await get(files + query)).items
    const globalFiles = (await get(files + '?page_size=100')).items
    assert.ok(!projectFiles.some(row => row.id === independent.id))
    assert.ok(globalFiles.some(row => row.id === independent.id))
    for (const file of [retained, asset, output, unknown]) {
      for (const list of [projectFiles, globalFiles]) assert.equal(list.filter(row => row.id === file.id).length, 1)
      const original = await client.get(files + '/' + file.id + '/download')
      assert.ok(!original.headers()['content-disposition'].includes(task))
      assert.deepEqual(await original.body(), file === output ? contents : Buffer.from(bytes[0], 'base64'))
    }
    const actor = await get(files + '/' + asset.id)
    assert.equal(actor.asset_locations[0].image_id, selected.id)
    const old = await get(files + '/' + unknown.id)
    assert.equal(old.usage_count, null)
    assert.equal((await client.delete(files + '/' + unknown.id)).status(), 409)
    assert.deepEqual(await get(files + '/' + unknown.id), old)
    await page.goto(web + '/projects/' + id + '?tab=files')
    const savedDownload = page.waitForEvent('download')
    await page.getByRole('button', { name: '下载' + detail.name }).click()
    const download = await savedDownload
    assert.ok(!download.suggestedFilename().includes(task))
    assert.deepEqual(await readFile(await download.path()), contents)
    console.log('legacy asset, upload, independent, unknown and download OK')
    const second = randomUUID().slice(0, 8)
    await post(studio + '/projects', { id: second, name: second, style: '真人都市' })
    await data(await client.put(files + '/' + output.id + '/projects/' + second + '?request_id=' + randomUUID()))
    await writeFile(grants + '.new', JSON.stringify({ default: { reader: { [second]: 'read' } } }))
    await rename(grants + '.new', grants)
    const headers = { 'X-Synth-User': 'reader' }
    const limited = await data(await client.get(files + '/' + output.id, { headers }))
    assert.deepEqual(Object.keys(limited.projects), [second])
    assert.ok(!JSON.stringify(limited).includes(task))
    assert.equal((await client.get(files + '/' + independent.id, { headers })).status(), 404)
    assert.deepEqual(await (await client.get(files + '/' + output.id + '/download', { headers })).body(), contents)
    console.log('restricted reader OK')
    const next = await post(studio + '/chapters/' + chapter + '/canvases' + query + '&request_id=' + randomUUID())
    await page.goto(url.replace(canvas, next.id))
    await openCardList(page)
    await page.getByRole('button', { name: '图片卡', exact: true }).click()
    const picker = await page.locator('[data-card-id][data-card-type="content.image"]').getAttribute('data-card-id')
    const edit = await openCanvasCard(page, picker)
    await edit.getByRole('button', { name: '从素材中选择', exact: true }).click()
    const library = page.getByRole('dialog', { name: '项目文件库' })
    await library.getByRole('button', { name: '选用 ' + detail.name, exact: true }).click()
    const saved = page.waitForResponse(r => r.request().method() === 'PUT' && r.url().includes(next.id))
    await page.getByRole('button', { name: '保存画布', exact: true }).click()
    assert.equal((await saved).status(), 200)
    const reopened = await get(studio + '/generation-canvases/' + next.id + query)
    assert.equal(reopened.document.cards.find(card => card.id === picker).file_id, detail.id)
    console.log('reselected', output.id)
  }
} finally {
  provider?.close()
  await browser.close()
  await client.dispose()
}
