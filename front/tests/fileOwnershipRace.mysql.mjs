// 仅用于 file_media_access.py 的隔离实例。S12A_PYTHON 指向装有 boto3 的后端解释器。
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { request as send } from 'node:http'
import { setTimeout as sleep } from 'node:timers/promises'
import { chromium, request } from 'playwright'

const { S12A_FRONT: web, S12A_API: baseURL, S12A_PYTHON: python } = process.env
assert.match(baseURL, /^http:\/\/127\.0\.0\.1:512\d{2}$/)
const suffix = baseURL.slice(-2)
assert.equal(web, 'http://127.0.0.1:412' + suffix)
const studio = '/api/v1/studio'
const files = studio + '/files'
const run = randomUUID().slice(0, 8)
const [a, b, c, d] = ['a', 'b', 'c', 'd'].map(letter => run + '-' + letter)
const admin = await request.newContext({ baseURL })

async function data(response) {
  assert.ok(response.ok(), await response.text())
  return (await response.json()).data
}

// 两个独立连接。以请求写完至响应头到达为窗口，不把排队和读取响应体计为重叠。
function client(method, path, payload) {
  return new Promise((resolve, reject) => {
    const body = payload && JSON.stringify(payload)
    let sent
    const req = send(baseURL + path, {
      method, agent: false,
      headers: body ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) } : {},
    }, async res => {
      const received = performance.now()
      let text = ''
      for await (const chunk of res.setEncoding('utf8')) text += chunk
      resolve({ method, path, sent, received, status: res.statusCode, result: JSON.parse(text) })
    })
    req.once('error', reject)
    req.once('finish', () => { sent = performance.now() })
    req.end(body)
  })
}

async function race(left, right, delay = 0) {
  const results = await Promise.all([client(...left), sleep(delay).then(() => client(...right))])
  const overlap = Math.min(...results.map(r => r.received)) - Math.max(...results.map(r => r.sent))
  console.log(JSON.stringify({ run, results, overlap }))
  assert.ok(overlap > 0, '两次请求没有重叠')
  return results
}

try {
  for (const id of [a, b, c, d]) await data(await admin.post(studio + '/projects', { data: { id, name: id, style: '真人都市' } }))
  const buffer = execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=red:s=96x64', '-frames:v', '1', '-f', 'image2pipe', '-c:v', 'png', 'pipe:1'])
  const file = { name: run + '.png', mimeType: 'image/png', buffer }
  const objects = () => JSON.parse(execFileSync(python, ['-B', '-c', `
import boto3, json
s3 = boto3.client("s3", endpoint_url="http://127.0.0.1:392${suffix}", region_name="us-east-1",
                  aws_access_key_id="synthuser", aws_secret_access_key="synthpass")
print(json.dumps([row["Key"] for page in s3.get_paginator("list_objects_v2").paginate(Bucket="synth-files")
                  for row in page.get("Contents", [])]))
`], { encoding: 'utf8' }))
  assert.ok(python, 'S12A_PYTHON required')
  const before = new Set(objects())
  const image = await data(await admin.post(files + '/upload', { multipart: { project_id: a, file } }))
  const path = files + '/' + image.id
  const relation = id => path + '/projects/' + id + '?request_id=' + randomUUID()
  async function check(ids, assets = []) {
    assert.deepEqual(objects().filter(key => !before.has(key)), ['files/' + image.id + '.png'])
    const detail = await data(await admin.get(path))
    console.log(run, image.id, detail.projects, detail.asset_locations.map(row => row.asset_id))
    assert.deepEqual(detail.projects, Object.fromEntries(ids.map(id => [id, id])))
    assert.deepEqual(detail.usages.map(row => row.project_id).sort(), ids)
    assert.deepEqual(detail.asset_locations.map(row => row.asset_id).sort(), assets)
    assert.deepEqual(await (await admin.get(path + '/download')).body(), buffer)
  }
  await check([a])
  const same = await race(['PUT', relation(b)], ['PUT', relation(b)])
  assert.deepEqual(same.map(r => r.status), [200, 200])
  assert.deepEqual(same.map(r => r.result.data).sort(), [false, true])
  await check([a, b])
  const different = await race(['PUT', relation(c)], ['PUT', relation(d)])
  for (const r of different) {
    assert.equal(r.status, 200)
    assert.equal(r.result.data, true)
  }
  await check([a, b, c, d])
  // 客户端丢弃首次成功响应，重新查询原请求，核对原结果与当前状态。
  const remove = relation(d)
  const join = relation(d)
  await admin.delete(remove)
  const receipt = async (url, action, present) => {
    const result = await data(await admin.get(url + '&action=' + action))
    console.log(url, action, result)
    assert.deepEqual(result, { changed: true, present })
  }
  await receipt(remove, 'remove', false)
  await check([a, b, c])
  await admin.put(join)
  await receipt(join, 'join', true)
  const replays = await race(['PUT', join], ['DELETE', remove])
  assert.deepEqual(replays.map(r => r.status), [200, 200])
  assert.equal(replays[0].result.data, true)
  await receipt(remove, 'remove', true)
  await check([a, b, c, d])
  const scenes = studio + '/entities/scene'
  const create = id => ['POST', scenes, {
    id, project_id: id, name: 'scene-' + id, references: [{ file_id: image.id, role: 'design' }],
  }]
  await data(await admin.post(scenes, { data: create(a)[2] }))
  await check([a, b, c, d], [a])
  const [removed, stale] = await race(['DELETE', relation(b)], create(b), 8)
  assert.equal(removed.status, 200)
  assert.equal(stale.status, 403)
  await check([a, c, d], [a])
  const [saved, blocked] = await race(create(c), ['DELETE', relation(c)], 8)
  assert.equal(saved.status, 201)
  assert.equal(blocked.status, 409)
  await check([a, c, d], [a, c])
  for (const id of [a, c]) {
    const scene = await data(await admin.get(scenes + '/' + id))
    assert.deepEqual(scene.references.map(ref => ref.file_id), [image.id])
  }
  assert.equal((await admin.get(scenes + '/' + b)).status(), 404)
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage({ locale: 'zh-CN' })
    page.setDefaultTimeout(12000)
    await page.addInitScript(url => { window.__ENV = { BACKEND_URL: url } }, baseURL)
    const preview = page.getByRole('button', { name: '预览' + image.name })
    const dialog = page.getByRole('dialog')
    await page.goto(web + '/projects/' + c + '?tab=files')
    await preview.click()
    await dialog.getByRole('button', { name: '从项目移除' }).click()
    await dialog.getByRole('button', { name: '确认移除' }).click()
    await dialog.getByText(/仍有使用或保护尚未核清/).waitFor()
    await page.reload()
    await preview.click()
    await dialog.getByText('scene-' + c, { exact: false }).first().waitFor()
    await page.goto(web + '/projects/' + b + '?tab=files')
    await page.getByText(/暂无文件/).waitFor()
    assert.equal(await preview.count(), 0)
    await page.goto(web + '/projects/' + d + '?tab=files')
    await preview.click()
    for (const id of [a, c, d]) await dialog.getByRole('link', { name: id, exact: true }).waitFor()
    assert.equal(await dialog.getByRole('link', { name: b, exact: true }).count(), 0)
    await check([a, c, d], [a, c])
    console.log(run, 'Chromium OK')
  } finally {
    await browser.close()
  }
} finally {
  await admin.dispose()
}
