// 仅在 file_media_access.py 的空库、私有桶与实际 Worker 中运行。
import assert from 'node:assert/strict'
import { writeFile, rename } from 'node:fs/promises'
import { setTimeout as delay } from 'node:timers/promises'
import { chromium, request } from 'playwright'
import { isolatedFileEnvironment } from './fileEnvironment.mjs'
import { createImageProvider } from './fileGeneration.helpers.mjs'
import { objects } from './fileRace.helpers.mjs'

const { web, baseURL, grants } = isolatedFileEnvironment()
const suffix = baseURL.slice(-2)
assert.equal(process.env.DATABASE_URL, 'mysql+aiomysql://synth:synth@127.0.0.1:332' + suffix + '/synth')
assert.equal(process.env.S3_ENDPOINT_URL, 'http://127.0.0.1:392' + suffix)
assert.equal(process.env.S3_BUCKET_NAME, 'synth-files')
assert.deepEqual(objects(), [])
const extraHTTPHeaders = { 'X-Synth-User': 'operator' }
const admin = await request.newContext({ baseURL })
const owner = await request.newContext({ baseURL, extraHTTPHeaders })
const browser = await chromium.launch()
const files = '/api/v1/studio/files/'
const canvases = '/api/v1/studio/generation-canvases'
const grant = async allowed => {
  await writeFile(grants + '.new', JSON.stringify({ tenant_admins: { default: allowed ? ['operator'] : [] } }))
  await rename(grants + '.new', grants)
}
async function data(response) {
  assert.ok(response.ok(), await response.text())
  return (await response.json()).data
}
const read = path => owner.get(path).then(data)
let provider
try {
  provider = await createImageProvider(admin)
  await grant(true)
  const canvas = await data(await owner.post(canvases, { data: { name: crypto.randomUUID() } }))
  const path = canvases + '/' + canvas.id
  const card = { id: 'm', type: 'model.image', model_id: provider.id,
    prompt: { segments: [{ id: 'p', kind: 'text', text: '红蓝两色' }] },
    config: { count: 2, target_ratio: '1:1', resolution_profile: 'standard' } }
  await data(await owner.put(path, { data: { request_id: crypto.randomUUID(), expected_revision: canvas.revision,
    document: { ...canvas.document, cards: [card] } } }))
  const pre = await data(await owner.post(path + '/precheck', { data: { card_id: 'm' } }))
  const run = await data(await owner.post(path + '/runs', { data: { request_id: crypto.randomUUID(), preview_token: pre.preview_token } }))
  let node
  for (let i = 0; i < 120; i++) {
    node = (await read(path + '/runtime')).runs[0].nodes[0]
    if (node.status === 'succeeded' || node.status === 'failed') break
    await delay(500)
  }
  assert.equal(node.status, 'succeeded', JSON.stringify(node))
  const [first, second] = node.outputs.map(output => output.file_id)
  const file = files + first
  const lifetime = [...provider.received]
  assert.equal(lifetime.length, 1)
  const before = objects()
  assert.equal(before.length, 2)
  assert.equal((await owner.delete(file)).status(), 409)
  await data(await owner.delete(path, { params: { expected_revision: (await read(path)).revision } }))
  const detail = await read(file)
  assert.equal(detail.history_eligibility, 'eligible', JSON.stringify(detail))
  assert.deepEqual(detail.projects, {})
  assert.ok(detail.deletion_revision && detail.batch_revision)
  assert.equal((await owner.delete(file)).status(), 409)
  assert.equal((await owner.delete(file, { params: { confirmed_revision: 'stale' } })).status(), 409)
  const page = await browser.newPage({ locale: 'zh-CN', extraHTTPHeaders })
  await page.addInitScript(url => { window.__ENV = { BACKEND_URL: url } }, baseURL)
  const preview = async () => {
    await page.goto(web + '/files?file=' + first)
    await page.getByRole('button', { name: '删除文件', exact: true }).click()
    await page.getByText(/无项目归属.*不可恢复/).waitFor()
  }
  const confirm = () => page.getByRole('button', { name: '确认删除' }).click()
  const sent = []
  page.on('request', req => { if (req.method() === 'DELETE') sent.push(req.url()) })
  await preview()
  await grant(false)
  const denied = page.waitForResponse(r => r.request().method() === 'POST' && r.url().includes('/deletion/batches/'))
  await confirm()
  assert.equal((await denied).status(), 403)
  assert.equal((await owner.delete(file, { params: { confirmed_revision: detail.deletion_revision } })).status(), 403)
  assert.deepEqual(sent, [])
  assert.deepEqual(objects(), before)
  await grant(true)
  await preview()
  const accepted = page.waitForResponse(r => r.request().method() === 'DELETE')
  await confirm()
  await data(await accepted)
  await page.getByText('删除申请已受理', { exact: true }).waitFor()
  assert.equal(sent.length, 1)
  const params = new URL(sent[0]).searchParams
  assert.equal(params.has('project_id'), false)
  assert.equal(params.get('confirmed_revision'), detail.deletion_revision)
  assert.equal(params.get('batch_revision'), detail.batch_revision)
  const batch = params.get('batch_id')
  assert.ok(batch)
  const receipt = files + 'deletion/batches?batch_id=' + batch
  assert.equal((await read(receipt)).results[first], 'accepted')
  assert.equal(await data(await admin.get(receipt)), null)
  for (let i = 0; i < 90 && (await read(file)).deletion_status === 'pending'; i++) await delay(1000)
  assert.equal((await read(file)).deletion_status, 'deleted')
  assert.equal((await owner.delete(sent[0])).status(), 409)
  assert.equal((await owner.get(file + '/download')).status(), 410)
  assert.deepEqual(await (await owner.get(files + second + '/download')).body(), provider.images[1])
  assert.deepEqual(objects(), before.filter(k => k !== 'generated/' + run.task_ids[0] + '/0'))
  assert.deepEqual(provider.received, lifetime)
  console.log({ canvas: canvas.id, first, second, batch, before, lifetime })
} finally {
  provider?.close()
  await browser.close()
  await owner.dispose()
  await admin.dispose()
}
