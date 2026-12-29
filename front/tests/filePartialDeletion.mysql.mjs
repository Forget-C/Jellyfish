// 用 file_media_access.py 空库环境，私有空桶在 382NN 建好。392NN 仅由本测试转发。
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createServer, request as forward } from 'node:http'
import { setTimeout as sleep } from 'node:timers/promises'
import { randomUUID } from 'node:crypto'
import { chromium, request } from 'playwright'
import { createImageProvider } from './fileGeneration.helpers.mjs'
import { run } from './fileRace.helpers.mjs'

const { S12A_API: baseURL, S12A_FRONT: web, S12A_PYTHON: python } = process.env
const suffix = baseURL.slice(-2)
assert.equal(process.env.DATABASE_URL, 'mysql+aiomysql://synth:synth@127.0.0.1:332' + suffix + '/synth')
assert.equal(process.env.S3_ENDPOINT_URL, 'http://127.0.0.1:392' + suffix)
// 存储核验直连隔离桶，独立于故障代理。
function objects() {
  return JSON.parse(execFileSync(python, ['-B', '-c', `
import boto3, json
s3 = boto3.client("s3", endpoint_url="http://127.0.0.1:382${suffix}", region_name="us-east-1",
                  aws_access_key_id="synthuser", aws_secret_access_key="synthpass")
print(json.dumps([item["Key"] for item in s3.list_objects_v2(Bucket="synth-files").get("Contents", [])]))
`], { encoding: 'utf8' }))
}
const persistent = process.env.S12B_PERSISTENT === '1'
let bucketOffline = false
let bucketChecks = 0
const faults = new Map()
const failed = new Set()
const released = []
const host = '127.0.0.1'
const proxy = createServer((req, res) => {
  if (bucketOffline) {
    if (req.method === 'GET') bucketChecks++
    res.writeHead(404).end()
    return
  }
  const key = req.url.split('?')[0].slice('/synth-files/'.length)
  if (faults.get(key) === req.method) {
    failed.add(key)
    res.writeHead(403).end()
    return
  }
  const upstream = forward({ host, port: Number('382' + suffix), path: req.url,
    method: req.method, headers: req.headers }, response => {
    if (req.method === 'DELETE') released.push([key, response.statusCode])
    res.writeHead(response.statusCode, response.headers)
    response.pipe(res)
  })
  upstream.on('error', () => res.destroy())
  req.pipe(upstream)
})
const studio = '/api/v1/studio'
const files = studio + '/files/'
const client = await request.newContext({ baseURL })
const browser = await chromium.launch()
async function data(response) {
  assert.ok(response.ok(), await response.text())
  return (await response.json()).data
}
let provider
try {
  await new Promise(resolve => proxy.listen(Number('392' + suffix), host, resolve))
  assert.deepEqual(objects(), [])
  provider = await createImageProvider(client)
  const [image, preview] = provider.images
  const canvasPath = studio + '/generation-canvases'
  const canvas = await data(await client.post(canvasPath, { data: { name: run } }))
  const page = await browser.newPage({ locale: 'zh-CN' })
  if (process.argv.includes('--wide')) await page.setViewportSize({ width: 1920, height: 1080 })
  if (process.argv.includes('--narrow')) await page.setViewportSize({ width: 375, height: 768 })
  await page.addInitScript(url => { window.__ENV = { BACKEND_URL: url } }, baseURL)
  const ids = []
  for (const name of ['original', 'preview', 'unreadable']) {
    const file = { name: run + name + '.png', mimeType: 'image/png', buffer: image }
    ids.push((await data(await client.post(files + 'upload', { multipart: { file } }))).id)
  }
  // 上传接口无法指定独立预览，补造旧关系后逐一通过 HTTP 验证。
  execFileSync(python, ['-B', '-c', `
import boto3, pymysql, sys
db = pymysql.connect(host="127.0.0.1", port=332${suffix}, user="synth", password="synth", database="synth")
s3 = boto3.client("s3", endpoint_url="http://127.0.0.1:382${suffix}", region_name="us-east-1",
                  aws_access_key_id="synthuser", aws_secret_access_key="synthpass")
body = sys.stdin.buffer.read()
with db.cursor() as c:
    for file_id in sys.argv[1:3]:
        key = "previews/" + file_id + ".png"
        s3.put_object(Bucket="synth-files", Key=key, Body=body, ContentType="image/png")
        assert c.execute("UPDATE files SET thumbnail_key=%s WHERE id=%s AND tenant_id='default' AND thumbnail_key IS NULL", (key, file_id)) == 1
db.commit()
`, ...ids], { input: preview })
  const original = id => 'files/' + id + '.png'
  const thumb = id => 'previews/' + id + '.png'
  const before = objects()
  assert.deepEqual(before, [...ids.map(original), ...ids.slice(0, 2).map(thumb)].sort())
  const status = async id => (await data(await client.get(files + id))).deletion_status
  for (const id of ids) {
    assert.deepEqual(await (await client.get(files + id + '/download')).body(), image)
    if (id !== ids[2]) assert.deepEqual(await (await client.get(files + id + '/thumbnail')).body(), preview)
    await page.goto(web + '/files?file=' + id)
    await page.getByRole('button', { name: '删除文件', exact: true }).click()
    await page.getByRole('button', { name: '确认删除' }).click()
    await page.getByText(/删除申请已受理/).waitFor()
    assert.equal(await status(id), 'pending')
  }
  faults.set(original(ids[0]), 'DELETE')
  faults.set(thumb(ids[1]), 'DELETE')
  faults.set(original(ids[2]), 'HEAD')
  bucketOffline = persistent
  console.log('pending, verify storage', ids)
  if (persistent) {
    for (let i = 0; i < 250 && bucketChecks < before.length; i++) await sleep(200)
    assert.equal(bucketChecks, before.length)
    assert.deepEqual(objects(), before)
    for (const id of ids) assert.equal(await status(id), 'pending')
    bucketOffline = false
    await page.goto(web + '/files')
    await page.getByText(/存储操作失败/).first().waitFor({ timeout: 10000 })
    for (const id of ids) await page.getByText('#' + id, { exact: false }).waitFor()
    assert.doesNotMatch(await page.locator('body').innerText(), /synthpass|synthuser|synth-files|NoSuchBucket/)
    console.log('bucket unavailable', bucketChecks, objects())
  }
  for (let i = 0; i < 250 && (failed.size < 3 || released.length < 2); i++) await sleep(200)
  assert.deepEqual(failed, new Set(faults.keys()))
  assert.deepEqual(objects(), [...faults.keys()].sort())
  for (const id of ids) {
    await page.goto(web + '/files?file=' + id)
    await page.getByText('正在删除', { exact: true }).waitFor()
    assert.equal(await status(id), 'pending')
    for (const kind of ['download', 'thumbnail']) assert.equal((await client.get(files + id + '/' + kind)).status(), 410)
    const bind = await client.put(canvasPath + '/' + canvas.id, { data: {
      expected_revision: canvas.revision, request_id: randomUUID(),
      document: { ...canvas.document, cards: [{ id: 'one', type: 'content.image', file_id: id }] },
    } })
    assert.equal(bind.status(), 422)
    assert.equal((await bind.json()).data.code, 'INVALID_MEDIA_FILE')
  }
  console.log('partial', released, objects())
  if (persistent) {
    faults.delete(thumb(ids[1]))
    faults.delete(original(ids[2]))
    await page.goto(web + '/files?file=' + ids[0])
    const refresh = page.getByRole('button', { name: '核对删除进度' }).first()
    await refresh.click()
    await page.getByText(/存储操作失败/).first().waitFor()
    const upload = page.getByRole('button', { name: '上传文件' })
    await upload.focus()
    for (let i = 0; i < 60 && (await status(ids[1]) !== 'deleted' || await status(ids[2]) !== 'deleted'); i++) await sleep(1000)
    assert.equal(await status(ids[1]), 'deleted')
    assert.equal(await status(ids[2]), 'deleted')
    assert.equal(await status(ids[0]), 'pending')
    assert.deepEqual(objects(), [original(ids[0])])
    assert.ok(await upload.evaluate(button => button === document.activeElement))
    console.log('persistent', objects(), released)
  }
  faults.clear()
  for (const id of ids) {
    for (let i = 0; i < 70 && await status(id) === 'pending'; i++) await sleep(1000)
    assert.equal(await status(id), 'deleted')
    await page.goto(web + '/files?file=' + id)
    await page.getByText('文件已删除', { exact: true }).waitFor()
  }
  assert.deepEqual(objects(), [])
  assert.deepEqual(released.sort(), before.map(key => [key, 204]))
  assert.equal(provider.calls.length, 0)
  console.log('completed', released, provider.calls.length)
} finally {
  provider?.close()
  await browser.close()
  await client.dispose()
  proxy.close()
}
