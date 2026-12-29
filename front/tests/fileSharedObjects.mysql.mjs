// 仅在 file_media_access.py 的一次性空库、空桶运行。待 pending 输出后启动真实 Worker。
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { setTimeout as sleep } from 'node:timers/promises'
import { chromium, request } from 'playwright'
import { createImageProvider } from './fileGeneration.helpers.mjs'
import { objects, run } from './fileRace.helpers.mjs'

const { S12A_API: baseURL, S12A_FRONT: web, S12A_PYTHON: python } = process.env
const suffix = baseURL.slice(-2)
assert.equal(process.env.DATABASE_URL, 'mysql+aiomysql://synth:synth@127.0.0.1:332' + suffix + '/synth')
assert.equal(process.env.S3_ENDPOINT_URL, 'http://127.0.0.1:392' + suffix)
assert.deepEqual(objects(), [])
const studio = '/api/v1/studio'
const files = studio + '/files/'
const client = await request.newContext({ baseURL })
const other = { 'X-Synth-Tenant': 'other' }
const browser = await chromium.launch()
async function data(response) {
  assert.ok(response.ok(), await response.text())
  return (await response.json()).data
}
const key = id => 'files/' + id + '.png'
const read = async (id, kind = 'download', headers = {}) => {
  const response = await client.get(files + id + '/' + kind, { headers })
  assert.equal(response.status(), 200, id)
  return response.body()
}
let provider
try {
  provider = await createImageProvider(client)
  const [image, preview] = provider.images
  const upload = async (name, buffer = image, headers = {}) => {
    const file = { name: run + name + '.png', mimeType: 'image/png', buffer }
    return (await data(await client.post(files + 'upload', { headers, multipart: { file } }))).id
  }
  const plain = await upload('plain')
  const cropped = execFileSync('ffmpeg', ['-v', 'error', '-i', 'pipe:0', '-vf', 'crop=48:32',
    '-frames:v', '1', '-c:v', 'png', '-f', 'image2pipe', 'pipe:1'], { input: await read(plain) })
  const derived = await upload('cropped', cropped)
  const same = await upload('same')
  const separate = await upload('separate')
  const shared = await upload('shared')
  const held = await upload('held')
  const keep = await upload('plain')
  const reader = await upload('reader')
  const pair = [await upload('pair-one'), await upload('pair-two')]
  const neighbor = await upload('plain', image, other)
  const project = studio + '/projects/' + run
  await data(await client.post(studio + '/projects', { data: { id: run, name: run, style: '真人都市' } }))
  const copy = (await data(await client.patch(project, { data: { cover_file_id: plain } }))).cover_file_id
  assert.ok(copy && copy !== plain)
  const thumb = 'previews/' + run + '.png'
  // 只补造上传入口不可指定的旧缩略图关系。业务申请、清理结果均走正式接口。
  execFileSync(python, ['-B', '-c', `
import boto3, pymysql, sys, json
db = pymysql.connect(host="127.0.0.1", port=332${suffix}, user="synth", password="synth", database="synth")
s3 = boto3.client("s3", endpoint_url="http://127.0.0.1:392${suffix}", region_name="us-east-1",
                  aws_access_key_id="synthuser", aws_secret_access_key="synthpass")
s3.put_object(Bucket="synth-files", Key=sys.argv[1], Body=sys.stdin.buffer.read(), ContentType="image/png")
for suffix in (".a", ".b"):
    s3.put_object(Bucket="synth-files", Key=sys.argv[3]+suffix, Body=b"neighbor")
with db.cursor() as c:
    for file_id, key in json.loads(sys.argv[2]).items():
        assert c.execute("UPDATE files SET thumbnail_key=%s WHERE id=%s AND tenant_id='default' AND thumbnail_key IS NULL", (key, file_id)) == 1
db.commit()
`, thumb, JSON.stringify({ [same]: key(same), [separate]: thumb, [shared]: key(keep), [reader]: key(held), [pair[1]]: key(pair[0]) }), key(plain)], { input: preview })
  const targets = [plain, same, separate, shared, held, ...pair]
  const removed = [plain, same, separate, shared, ...pair].map(key).concat(thumb)
  const before = objects()
  for (const k of [...removed, key(held), key(keep), key(plain) + ".a", key(plain) + ".b"]) assert.ok(before.includes(k))
  const survivors = async () => {
    assert.equal((await data(await client.get(project))).cover_file_id, copy)
    for (const id of [copy, keep, reader]) assert.deepEqual(await read(id), image)
    assert.deepEqual(await read(derived), cropped)
    assert.deepEqual(await read(reader, 'thumbnail'), image)
    assert.deepEqual(await read(neighbor, 'download', other), image)
  }
  await survivors()
  for (const id of targets) assert.deepEqual(await read(id), image)
  assert.equal((await client.get(files + plain + '/thumbnail')).status(), 404)
  for (const id of [same, shared, pair[1]]) assert.deepEqual(await read(id, 'thumbnail'), image)
  assert.deepEqual(await read(separate, 'thumbnail'), preview)
  const page = await browser.newPage({ locale: 'zh-CN' })
  await page.addInitScript(url => { window.__ENV = { BACKEND_URL: url } }, baseURL)
  await page.goto(web + '/files?file=' + separate)
  await page.getByRole('button', { name: '删除文件', exact: true }).click()
  await page.getByRole('button', { name: '确认删除' }).click()
  await page.getByText(/删除申请已受理/).waitFor()
  const status = async id => (await data(await client.get(files + id))).deletion_status
  await Promise.all(pair.map(async id => data(await client.delete(files + id))))
  for (const id of targets) {
    if (id !== separate && !pair.includes(id)) await data(await client.delete(files + id))
    assert.equal(await status(id), 'pending')
  }
  assert.deepEqual(objects(), before)
  console.log('pending, verify storage', { targets, keep, reader, copy, derived, neighbor, before, removed })
  for (const id of targets) {
    for (let i = 0; i < 60 && await status(id) === 'pending'; i++) await sleep(1000)
    assert.equal(await status(id), 'deleted')
    for (const kind of ['download', 'thumbnail']) assert.equal((await client.get(files + id + '/' + kind)).status(), 410)
  }
  await page.goto(web + '/files?file=' + separate)
  await page.getByText('文件已删除', { exact: true }).waitFor()
  assert.deepEqual(objects(), before.filter(k => !removed.includes(k)))
  await survivors()
  // 最后一份依赖退出后，先前为它保留的原件也应得到清理。
  await data(await client.delete(files + reader))
  for (let i = 0; i < 60 && await status(reader) === 'pending'; i++) await sleep(1000)
  assert.equal(await status(reader), 'deleted')
  assert.deepEqual(objects(), before.filter(k => ![...removed, key(held), key(reader)].includes(k)))
  assert.equal(provider.calls.length, 0)
} finally {
  provider?.close()
  await browser.close()
  await client.dispose()
}
