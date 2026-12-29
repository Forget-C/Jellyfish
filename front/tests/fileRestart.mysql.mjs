// 用 file_media_access.py 空库环境，私有空桶在 382NN 建好。392NN 仅由本测试转发。
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { createServer, request as forward } from 'node:http'
import { setTimeout as sleep } from 'node:timers/promises'
import { chromium, request } from 'playwright'
import { createImageProvider } from './fileGeneration.helpers.mjs'
import { run } from './fileRace.helpers.mjs'

const { S12A_API: baseURL, S12A_FRONT: web, S12A_PYTHON: python } = process.env
const meter = process.argv.includes('--meter') ? await import('./fileMeter.mjs') : null
const accounting = process.argv.includes('--accounting')
const suffix = baseURL.slice(-2)
assert.equal(process.env.DATABASE_URL, 'mysql+aiomysql://synth:synth@127.0.0.1:332' + suffix + '/synth')
assert.equal(process.env.S3_ENDPOINT_URL, 'http://127.0.0.1:392' + suffix)
// 存储核验直连隔离桶，独立于故障代理。
function objects() {
  return JSON.parse(execFileSync(python, ['-B', '-c', `
import boto3, json
s3 = boto3.client("s3", endpoint_url="http://127.0.0.1:382${suffix}", region_name="us-east-1",
                  aws_access_key_id="synthuser", aws_secret_access_key="synthpass")
print(json.dumps([[item["Key"], item["Size"]] for item in s3.list_objects_v2(Bucket="synth-files").get("Contents", [])]))
`], { encoding: 'utf8' }))
}
assert.match(baseURL, /^http:\/\/127\.0\.0\.1:512\d\d$/)
assert.equal(web, 'http://127.0.0.1:412' + suffix)
assert.equal(process.env.S3_BUCKET_NAME, 'synth-files')
const workers = new Set()
function start() {
  const child = spawn(python, ['-m', 'app.task_worker'], { cwd: 'backend', stdio: 'inherit' })
  workers.add(child)
  child.on('exit', () => workers.delete(child))
  return child
}
async function stop(child) {
  assert.ok(workers.has(child))
  const stopped = new Promise(resolve => child.once('exit', resolve))
  child.kill('SIGKILL')
  await stopped
}
async function until(predicate) {
  for (let i = 0; i < 300; i++) {
    if (await predicate()) return
    await sleep(100)
  }
  assert.fail('worker timeout')
}
const host = '127.0.0.1'
const held = []
const released = []
const checked = new Set()
let phase = 'before'
let deniedKey
let denied = 0
const proxy = createServer((req, res) => {
  const key = req.url.split('?')[0].slice('/synth-files/'.length)
  const query = new URL(req.url, baseURL).searchParams
  if (query.get('list-type') === '2') checked.add(query.get('prefix'))
  const deleting = req.method === 'DELETE'
  if (deleting && key === deniedKey) {
    denied++
    res.writeHead(403).end()
    return
  }
  function send() {
    const upstream = forward({ host, port: Number('382' + suffix), path: req.url,
      method: req.method, headers: req.headers }, response => {
      if (deleting) {
        released.push([key, response.statusCode])
        if (phase === 'after') {
          response.resume()
          return
        }
      }
      res.writeHead(response.statusCode, response.headers)
      response.pipe(res)
    })
    upstream.on('error', () => res.destroy())
    req.pipe(upstream)
  }
  if (deleting && ['before', 'race'].includes(phase)) held.push({ key, send })
  else send()
})
const files = '/api/v1/studio/files/'
const client = await request.newContext({ baseURL })
const other = await request.newContext({ baseURL, extraHTTPHeaders: { 'X-Synth-Tenant': 'other' } })
const browser = await chromium.launch()
async function data(response) {
  assert.ok(response.ok(), await response.text())
  return (await response.json()).data
}
let provider
try {
  await new Promise(resolve => proxy.listen(Number('392' + suffix), host, resolve))
  assert.deepEqual(objects(), [])
  await meter?.firstReads(client)
  provider = await createImageProvider(client)
  const started = new Date()
  const [image, preview] = provider.images
  const page = await browser.newPage({ locale: 'zh-CN' })
  await page.addInitScript(url => { window.__ENV = { BACKEND_URL: url } }, baseURL)
  const upload = async api => {
    const file = { name: run + '.png', mimeType: 'image/png', buffer: image }
    return (await data(await api.post(files + 'upload', { multipart: { file } }))).id
  }
  const original = id => 'files/' + id + '.png'
  const ids = [await upload(client), await upload(client), await upload(client)].sort()
  const sibling = await upload(client)
  const foreign = await upload(other)
  if (meter) console.log('uploads', started, new Date(), provider.received)
  // 旧数据含独立和共享预览，公开上传不能指定。
  const independent = 'previews/' + ids[0] + '.png'
  const shared = 'previews/' + ids[1] + '.png'
  execFileSync(python, ['-B', '-c', `
import boto3, pymysql, sys
db = pymysql.connect(host="127.0.0.1", port=332${suffix}, user="synth", password="synth", database="synth")
s3 = boto3.client("s3", endpoint_url="http://127.0.0.1:382${suffix}", region_name="us-east-1",
                  aws_access_key_id="synthuser", aws_secret_access_key="synthpass")
body = sys.stdin.buffer.read()
with db.cursor() as c:
    for key in sys.argv[4:]:
        s3.put_object(Bucket="synth-files", Key=key, Body=body, ContentType="image/png")
    for file_id, key in zip(sys.argv[1:4], [sys.argv[4], sys.argv[5], sys.argv[5]]):
        assert c.execute("UPDATE files SET thumbnail_key=%s WHERE id=%s AND tenant_id='default' AND thumbnail_key IS NULL", (key, file_id)) == 1
db.commit()
`, ...ids, independent, shared], { input: preview })
  if (meter) console.log('review starts', new Date(), ids, provider.received)
  const detail = async id => data(await client.get(files + id))
  const batch = crypto.randomUUID()
  const endpoint = files + 'deletion/batches'
  const receipt = async () => (await data(await client.get(endpoint + '?batch_id=' + batch))).accounting
  const revisions = {}
  const submit = id => client.delete(files + id, { params: { batch_id: batch, batch_revision: revisions[id] } })
  if (accounting) {
    assert.equal(suffix, '59')
    execFileSync(python, ['-B', '-c', `
import boto3, pymysql, sys
s3 = boto3.client("s3", endpoint_url="http://127.0.0.1:38259", region_name="us-east-1",
                  aws_access_key_id="synthuser", aws_secret_access_key="synthpass")
s3.put_object(Bucket="synth-files", Key="files/"+sys.argv[2]+".png", Body=b"")
with pymysql.connect(host="127.0.0.1", port=33259, user="synth", password="synth", database="synth") as db:
    with db.cursor() as c:
        assert c.execute("UPDATE files SET size_bytes=NULL WHERE id=%s", sys.argv[1]) == 1
        assert c.execute("UPDATE files SET size_bytes=0 WHERE id=%s", sys.argv[2]) == 1
    db.commit()
`, ...ids])
    for (const id of [...ids, sibling, foreign]) revisions[id] = id === foreign ? '0'.repeat(64) : (await detail(id)).batch_revision
    await data(await client.post(endpoint + '/' + batch, { data: { revisions } }))
    assert.equal((await submit(foreign)).status(), 409)
  }
  const status = async id => (await detail(id)).deletion_status
  for (const id of ids) {
    assert.deepEqual(await (await client.get(files + id + '/thumbnail')).body(), preview)
    if (accounting) {
      await data(await submit(id))
      assert.equal(await status(id), 'pending')
      continue
    }
    await page.goto(web + '/files?file=' + id)
    await page.getByRole('button', { name: '删除文件', exact: true }).click()
    await page.getByRole('button', { name: '确认删除' }).click()
    await page.getByText(/删除申请已受理/).waitFor()
    assert.equal(await status(id), 'pending')
  }
  if (accounting) {
    const pending = await receipt()
    assert.equal(pending[ids[0]].estimated_bytes, null)
    assert.equal(pending[ids[1]].estimated_bytes, 0)
    assert.equal(pending[ids[2]].estimated_bytes, image.length)
    assert.equal(pending[sibling].state, 'unknown')
    assert.equal(pending[foreign].state, 'rejected')
    assert.equal(pending[ids[0]].original_bytes, null)
  }
  const same = await upload(client)
  const retained = [original(same), original(sibling), 'tenants/6f74686572/' + original(foreign)]
    .map(key => [key, image.length])
  const targets = [...ids.map(id => [original(id), accounting && id === ids[1] ? 0 : image.length]), [independent, preview.length], [shared, preview.length]]
  assert.deepEqual(objects(), [...targets, ...retained].sort())
  if (meter) console.log('cleanup starts', new Date(), provider.received)
  const first = start()
  await until(() => held.length)
  await stop(first)
  assert.equal(held.shift().key, original(ids[0]))
  assert.deepEqual(objects(), [...targets, ...retained].sort())
  phase = 'after'
  const second = start()
  await until(() => released.length)
  await stop(second)
  assert.deepEqual(released, [[original(ids[0]), 204]])
  assert.deepEqual(objects(), [...targets.slice(1), ...retained].sort())
  assert.equal(await status(ids[0]), 'pending')
  await data(await client.delete(files + ids[0]))
  phase = 'race'
  start()
  await until(() => held.length)
  start()
  await until(() => held.length === 2)
  console.log('concurrent', held.map(item => item.key))
  assert.equal(new Set(held.map(item => item.key)).size, 2)
  assert.deepEqual(held.map(item => item.key).sort(), [original(ids[1]), independent])
  phase = 'finish'
  deniedKey = shared
  for (const item of held) item.send()
  // 共享预览最后一次删除被拒时，不能将整个申请提前登记完成。
  await until(() => denied > 0)
  await until(async () => (await detail(ids[2])).delete_storage_failed)
  assert.ok(checked.has(original(ids[0])))
  await until(async () => await status(ids[0]) === 'deleted' && await status(ids[1]) === 'deleted')
  assert.equal(await status(ids[2]), 'pending')
  assert.deepEqual(objects(), [...retained, [shared, preview.length]].sort())
  await Promise.all([...workers].map(stop))
  if (accounting) {
    const partial = await receipt()
    console.log('partial', partial)
    assert.equal(partial[ids[2]].state, 'failed')
    assert.equal(partial[ids[2]].original_bytes, null)
    assert.equal(partial[ids[0]].original_bytes, image.length)
    assert.equal(partial[ids[1]].original_bytes, 0)
    assert.equal(partial[ids[1]].thumbnail_bytes, 0)
    await page.goto(web + '/files')
    for (const name of ['批量管理', '查看删除申请']) await page.getByRole('button', { name, exact: true }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByText(/失败待重试 1 · 已完成 2/).waitFor()
    await dialog.getByText('原件已释放 ' + image.length + ' B', { exact: true }).waitFor()
  }
  await data(await client.delete(files + ids[2]))
  if (meter) console.log('retry', new Date(), provider.received)
  deniedKey = undefined
  start()
  start()
  for (const id of ids) {
    await until(async () => await status(id) === 'deleted')
    await data(await client.delete(files + id))
    assert.equal(await status(id), 'deleted')
    assert.equal((await detail(id)).delete_storage_failed, false)
    await page.goto(web + '/files?file=' + id)
    await page.getByText('文件已删除', { exact: true }).waitFor()
  }
  for (const [api, id] of [[client, sibling], [client, same], [other, foreign]]) {
    assert.deepEqual(await (await api.get(files + id + '/download')).body(), image)
  }
  assert.ok(checked.has(original(ids[2])))
  assert.deepEqual(objects(), retained.sort())
  assert.deepEqual(released.sort(), targets.map(([key]) => [key, 204]).sort())
  if (accounting) {
    const done = await receipt()
    console.log('final', done)
    for (const id of ids) assert.equal((await submit(id)).status(), 409)
    assert.deepEqual(await receipt(), done)
    assert.deepEqual(ids.map(id => done[id].original_bytes), [image.length, 0, image.length])
    assert.deepEqual(ids.map(id => done[id].thumbnail_bytes), [preview.length, 0, preview.length])
    await page.goto(web + '/files')
    for (const name of ['批量管理', '查看删除申请']) await page.getByRole('button', { name, exact: true }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByText('原件已释放 ' + 2 * image.length + ' B', { exact: true }).waitFor()
    await dialog.getByText('附属对象已释放 ' + 2 * preview.length + ' B', { exact: true }).waitFor()
    console.log(await dialog.innerText())
    // 旧件申请前就缺少对象。原件仍有登记大小，但 Worker 没有删除前长度证据。
    const missing = await upload(client)
    const revision = (await detail(missing)).batch_revision
    const secondBatch = crypto.randomUUID()
    await data(await client.post(endpoint + '/' + secondBatch, { data: { revisions: { [missing]: revision } } }))
    execFileSync(python, ['-B', '-c', `
import boto3, sys
s3 = boto3.client("s3", endpoint_url="http://127.0.0.1:38259", region_name="us-east-1",
                  aws_access_key_id="synthuser", aws_secret_access_key="synthpass")
s3.delete_object(Bucket="synth-files", Key=sys.argv[1])
`, original(missing)])
    await data(await client.delete(files + missing, { params: { batch_id: secondBatch, batch_revision: revision } }))
    await until(async () => await status(missing) === 'deleted')
    const latest = (await data(await client.get(endpoint))).accounting[missing]
    assert.equal(latest.estimated_bytes, image.length)
    assert.equal(latest.original_bytes, null)
    assert.deepEqual(await receipt(), done)
    assert.deepEqual(objects(), retained.sort())
    console.log('missing', latest)
  }
  assert.equal(provider.calls.length, 0)
  console.log('released', targets, 'retained', retained, 'generation', provider.calls.length)
  if (meter) {
    console.log('recovered', new Date(), provider.received)
    assert.deepEqual(provider.received, [])
    await meter.checkProductionAndRemoval({ provider, client, web, page })
  }
} finally {
  await Promise.all([...workers].map(stop))
  provider?.close()
  await browser.close()
  await client.dispose()
  await other.dispose()
  proxy.close()
}
