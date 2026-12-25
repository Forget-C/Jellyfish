// 复用 fileOwnershipRace 隔离配置及 SYNTH_GRANTS。先停 Worker，看到 start worker 后再启动。
import { rename, writeFile } from 'node:fs/promises'
import { setTimeout as sleep } from 'node:timers/promises'
import { createImageProvider } from './fileGeneration.helpers.mjs'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { run, race, objects } from './fileRace.helpers.mjs'
import { chromium, request } from 'playwright'

const { S12A_FRONT: web, S12A_API: baseURL } = process.env
const studio = '/api/v1/studio'
const files = studio + '/files'
const [a, b] = ['a', 'b'].map(letter => run + '-' + letter)
const admin = await request.newContext({ baseURL })

async function data(response) {
  assert.ok(response.ok(), await response.text())
  return (await response.json()).data
}

const get = path => admin.get(path).then(data)
const scenes = studio + '/entities/scene'
const path = id => files + '/' + id
const join = id => ['PUT', path(id) + '/projects/' + b + '?request_id=' + randomUUID()]
const reference = (id, project = a) => ['POST', scenes, {
  id, name: id, project_id: project, references: [{ file_id: id, role: 'design' }],
}]
const grants = process.env.SYNTH_GRANTS
assert.match(grants, /^(?:\/private)?\/tmp\/(?:s12a-env\/)?t\d{2}\.\w+\/grants\.json$/)
const operator = { headers: { 'X-Synth-User': 'operator' } }
async function grant(level) {
  await writeFile(grants + '.new', JSON.stringify({ default: { operator: { [a]: level } } }))
  await rename(grants + '.new', grants)
}
let provider, browser, release
try {
  for (const id of [a, b]) await data(await admin.post(studio + '/projects', { data: { id, name: id, style: '真人都市' } }))
  const buffer = execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=red:s=96x64', '-frames:v', '1', '-f', 'image2pipe', '-c:v', 'png', 'pipe:1'])
  const file = { name: run + '.png', mimeType: 'image/png', buffer }
  async function fresh(name) {
    const { id } = await data(await admin.post(files + '/upload', { multipart: {
      project_id: a, file: { ...file, name: run + name + '.png' },
    } }))
    const detail = await get(path(id))
    assert.equal(detail.deletion_project_id, a)
    assert.equal(detail.can_request_deletion, false)
    return id
  }
  const retained = []
  const removed = []
  for (const use of [join, reference]) {
    for (const first of [true, false]) {
      const id = await fresh(use.name + first)
      if (use === join && !first) {
        const project = await data(await admin.patch(studio + '/projects/' + b, { data: { cover_file_id: id } }))
        assert.notEqual(project.cover_file_id, id)
        retained.push(project.cover_file_id)
      }
      const remove = ['DELETE', path(id) + '?project_id=' + a]
      const write = use(id)
      const results = await race(...(first ? [write, remove] : [remove, write]), 10)
      const [saved, deleted] = first ? results : results.reverse()
      assert.equal(deleted.status, first ? 409 : 200)
      assert.equal(saved.status, first ? (use === join ? 200 : 201) : 410)
      const detail = await get(path(id))
      if (first) {
        retained.push(id)
        assert.deepEqual(Object.keys(detail.projects).sort(), use === join ? [a, b] : [a])
        assert.deepEqual(await (await admin.get(path(id) + '/download')).body(), buffer)
      } else {
        removed.push(id)
        assert.equal(detail.deletion_status, 'pending')
        assert.equal((await admin.get(path(id) + '/download')).status(), 410)
      }
      if (use === reference) {
        if (first) assert.equal((await get(scenes + '/' + id)).references[0].file_id, id)
        else assert.equal((await admin.get(scenes + '/' + id)).status(), 404)
      }
    }
  }
  const neighbor = { headers: { 'X-Synth-Tenant': 'other' } }
  const other = await data(await admin.post(files + '/upload', { ...neighbor, multipart: { file } }))
  const hidden = await fresh('hidden')
  retained.push(hidden)
  browser = await chromium.launch()
  const page = await browser.newPage({ locale: 'zh-CN' })
  page.setDefaultTimeout(12000)
  await page.addInitScript(url => { window.__ENV = { BACKEND_URL: url } }, baseURL)
  await page.goto(web + '/projects/' + a + '?tab=files')
  const open = page.getByRole('button', { name: '预览' + run + 'hidden' })
  await open.click()
  const dialog = page.getByRole('dialog')
  const remove = dialog.getByRole('button', { name: '删除文件', exact: true })
  await remove.click()
  await dialog.getByRole('button', { name: /取\s*消/ }).click()
  assert.deepEqual(await (await admin.get(path(hidden) + '/download')).body(), buffer)
  await remove.click()
  await grant('operate')
  await data(await admin.get(path(hidden), operator))
  await data(await admin.put(join(hidden)[1]))
  await data(await admin.post(scenes, { data: reference(hidden, b)[2] }))
  await dialog.getByRole('button', { name: '确认删除' }).click()
  await dialog.getByText(/请重新核对文件归属和使用/).waitFor()
  await page.reload()
  await open.click()
  await dialog.getByRole('button', { name: '从项目移除' }).waitFor()
  assert.equal(await remove.count(), 0)
  const limited = await data(await admin.get(path(hidden), operator))
  assert.ok(!JSON.stringify(limited).includes(b))
  assert.deepEqual(limited.asset_locations, [])
  assert.equal((await admin.delete(path(hidden) + '?project_id=' + a)).status(), 409)
  await grant('none')
  assert.equal((await admin.delete(path(hidden) + '?project_id=' + a, operator)).status(), 403)
  assert.equal((await admin.get(path(hidden) + '/download', operator)).status(), 404)
  assert.equal((await get(scenes + '/' + hidden)).references[0].file_id, hidden)

  const input = await fresh('task')
  retained.push(input)
  provider = await createImageProvider(admin)
  release = provider.holdRequests()
  const chapter = run + '-chapter'
  const post = (url, body) => admin.post(url, { data: body }).then(data)
  await post(studio + '/chapters', { id: chapter, project_id: a, index: 1, title: chapter, raw_text: '开场。' })
  const query = '?project_id=' + a
  const canvas = await post(studio + '/chapters/' + chapter + '/canvases' + query + '&request_id=' + randomUUID())
  const url = studio + '/generation-canvases/' + canvas.id
  const document = { ...canvas.document, cards: [...canvas.document.cards,
    { id: 'one', type: 'content.image', file_id: input },
    { id: 'consumer', type: 'model.image', model_id: provider.id, config: { count: 2 },
      prompt: { segments: [{ id: 'p', kind: 'text', text: '画一张新图' }] },
      input_bindings: [{ id: 'source', input_port: 'image',
        source: { canvas_id: canvas.id, card_id: 'one', port_id: 'image', position: 0 } }] }],
    edges: [{ id: 'link', source_card: 'one', source_port: 'image', target_card: 'consumer', target_port: 'image' }],
    input_order: { consumer: { image: ['link'] } } }
  const save = body => admin.put(url + query, { data: {
    document: body, request_id: randomUUID(), expected_revision: canvas.revision,
  } })
  const stale = structuredClone(document)
  stale.cards.find(card => card.id === 'one').file_id = removed[0]
  const rejected = await save(stale)
  console.log('stale', rejected.status(), await rejected.text())
  assert.equal(rejected.status(), 422)
  assert.equal((await rejected.json()).data.code, 'INVALID_MEDIA_FILE')
  assert.deepEqual((await get(url + query)).document, canvas.document)
  await data(await save(document))
  const preview = await post(url + '/precheck' + query, { card_id: 'consumer' })
  assert.ok(preview.can_run, JSON.stringify(preview))
  const [accepted, blocked] = await race(['POST', url + '/runs' + query, {
    request_id: randomUUID(), preview_token: preview.preview_token,
  }], ['DELETE', path(input) + query], 10)
  assert.equal(accepted.status, 200)
  assert.ok(accepted.result.data.run_id)
  assert.equal(blocked.status, 409)
  const task = async () => (await get(path(input))).task_locations.find(row => row.role === 'input')
  assert.equal((await task()).state, 'queued')
  assert.deepEqual(accepted.result.data.task_ids, [(await task()).task_id])
  assert.equal(provider.calls.length, 0)
  console.log('queued', input, await task())
  const check = async pending => {
    const keys = new Set(objects())
    for (const id of [...retained, other.id, ...removed]) {
      const prefix = id === other.id ? 'tenants/' + Buffer.from('other').toString('hex') + '/' : ''
      const present = keys.has(prefix + 'files/' + id + '.png')
      console.log(id, present)
      assert.equal(present, pending || !removed.includes(id))
      if (!removed.includes(id)) {
        assert.deepEqual(await (await admin.get(path(id) + '/download', id === other.id ? neighbor : {})).body(), buffer)
      }
    }
  }
  await check(true)
  console.log('start worker')
  for (let i = 0; !provider.calls.length && i < 180; i++) await sleep(500)
  assert.equal(provider.calls.length, 1)
  assert.equal((await task()).state, 'running')
  assert.equal((await admin.delete(path(input) + query)).status(), 409)
  release()
  for (let i = 0; (await task()).state !== 'history' && i < 100; i++) await sleep(300)
  const result = await get('/api/v1/film/tasks/' + (await task()).task_id + '/result')
  assert.equal(result.status, 'succeeded')
  for (let i = 0; i < 100; i++) {
    if ((await Promise.all(removed.map(id => get(path(id))))).every(item => item.deletion_status === 'deleted')) break
    await sleep(300)
  }
  for (const id of removed) assert.equal((await get(path(id))).deletion_status, 'deleted')
  await check(false)
} finally {
  release?.()
  provider?.close()
  await browser?.close()
  await admin.dispose()
}
