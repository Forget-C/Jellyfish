// 使用 file_media_access.py，新空库和私有桶。等 start Worker 后启动实际 Worker。
import { writeFileSync } from 'node:fs'
import { isolatedFileEnvironment } from './fileEnvironment.mjs'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { setTimeout as sleep } from 'node:timers/promises'
import { chromium, request } from 'playwright'
import { createImageProvider } from './fileGeneration.helpers.mjs'
import { objects, run } from './fileRace.helpers.mjs'

const { S12A_FRONT: web, S12A_API: baseURL, S12A_PYTHON: python } = process.env
const suffix = baseURL.slice(-2)
assert.equal(process.env.DATABASE_URL, 'mysql+aiomysql://synth:synth@127.0.0.1:332' + suffix + '/synth')
const admin = await request.newContext({ baseURL })
const browser = await chromium.launch()
async function data(response) {
  assert.ok(response.ok(), await response.text())
  return (await response.json()).data
}
function requestedAt(id) {
  return execFileSync(python, ['-B', '-c', `
import pymysql, sys
with pymysql.connect(host="127.0.0.1", port=332${suffix}, user="synth", password="synth", database="synth") as db:
    with db.cursor() as cursor:
        assert cursor.execute("SELECT delete_requested_at FROM files WHERE id=%s", (sys.argv[1],)) == 1
        value = cursor.fetchone()[0]
        assert value
        print(value)
`, id], { encoding: 'utf8' }).trim()
}
let provider
try {
  assert.deepEqual(objects(), [])
  provider = await createImageProvider(admin)
  const file = { name: run + '.png', mimeType: 'image/png', buffer: provider.images[0] }
  const files = '/api/v1/studio/files/'
  const upload = () => admin.post(files + 'upload', { multipart: { file } }).then(data)
  const original = await upload()
  const path = files + original.id
  const detail = () => admin.get(path).then(data)
  const { grants } = isolatedFileEnvironment()
  writeFileSync(grants, JSON.stringify({ tenant_admins: { default: ['operator'] } }))
  const prepare = async (extraHTTPHeaders = {}) => {
    const page = await browser.newPage({ locale: 'zh-CN', extraHTTPHeaders })
    page.setDefaultTimeout(30000)
    await page.addInitScript(url => { window.__ENV = { BACKEND_URL: url } }, baseURL)
    await page.goto(web + '/files')
    await page.getByRole('button', { name: '预览' + original.name }).click()
    await page.getByRole('button', { name: '删除文件', exact: true }).click()
    return page
  }
  const lost = await prepare()
  const operator = { 'X-Synth-User': 'operator' }
  const late = await prepare(operator)
  const never = await prepare(operator)
  let unsent
  await never.route(baseURL + path + '**', async route => {
    if (route.request().method() !== 'DELETE') return route.continue()
    unsent = route.request().url()
    await route.abort()
  })
  await never.getByRole('button', { name: '确认删除' }).click()
  await never.getByRole('button', { name: '核对原申请' }).waitFor()
  const receipt = (request, headers = {}) => admin.get(files + 'deletion/batches', { headers,
    params: { batch_id: new URL(request).searchParams.get('batch_id') } }).then(data)
  assert.equal((await receipt(unsent, operator)).results[original.id], 'unknown')
  let submissions = 0
  let url
  await lost.route(baseURL + path + '**', async route => {
    if (route.request().method() !== 'DELETE') return route.continue()
    submissions++
    url = route.request().url()
    assert.ok(new URL(url).searchParams.get("batch_id"))
    await data(await route.fetch())
    await route.abort('connectionreset')
  })
  await lost.getByRole('button', { name: '确认删除' }).dblclick()
  await lost.getByText(/未能确认删除结果/).waitFor()
  assert.equal(submissions, 1)
  assert.equal((await detail()).deletion_status, 'pending')
  const stamp = requestedAt(original.id)
  console.log(original.id, stamp)
  await lost.getByText('正在删除', { exact: true }).waitFor()
  const same = await upload()
  assert.notEqual(same.id, original.id)
  const before = objects()
  assert.deepEqual(before, [original, same].map(item => 'files/' + item.id + '.png').sort())
  const held = Promise.withResolvers()
  const release = Promise.withResolvers()
  await late.route(baseURL + path + '**', async route => {
    if (route.request().method() !== 'DELETE') return route.continue()
    const response = await route.fetch()
    held.resolve(response)
    await release.promise
    await route.fulfill({ response })
  })
  await late.getByRole('button', { name: '确认删除' }).click()
  const other = await Promise.race([held.promise, sleep(10000).then(() => assert.fail('未收到重复请求'))])
  assert.equal(other.status(), 409)
  assert.equal((await receipt(other.url(), operator)).results[original.id], 'rejected')
  assert.equal((await receipt(url)).results[original.id], 'accepted')
  assert.equal(await receipt(url, operator), null)
  assert.equal((await admin.delete(url)).status(), 409)
  assert.equal(requestedAt(original.id), stamp)
  assert.deepEqual(objects(), before)
  console.log('start Worker', same.id)
  for (let i = 0; i < 90 && (await detail()).deletion_status === 'pending'; i++) await sleep(1000)
  const final = await detail()
  assert.equal(final.deletion_status, 'deleted')
  release.resolve()
  await late.getByText(/请重新核对文件归属和使用/).waitFor()
  assert.equal(await late.getByText('删除申请已受理').count(), 0)
  await never.getByRole('button', { name: '核对原申请' }).click()
  await never.getByText('待核实', { exact: true }).waitFor()
  assert.equal(await never.getByText('文件已删除').count(), 0)
  assert.equal((await receipt(unsent, operator)).results[original.id], 'unknown')
  assert.equal((await admin.delete(unsent, { headers: operator })).status(), 409)
  assert.equal((await receipt(unsent, operator)).results[original.id], 'rejected')
  await lost.getByRole('button', { name: '核对删除进度' }).click()
  await lost.getByText('文件已删除', { exact: true }).waitFor()
  assert.equal((await admin.delete(url)).status(), 409)
  assert.deepEqual(await detail(), final)
  assert.equal(requestedAt(original.id), stamp)
  assert.deepEqual(objects(), ['files/' + same.id + '.png'])
  assert.deepEqual(await (await admin.get(files + same.id + '/download')).body(), file.buffer)
  assert.equal(provider.calls.length, 0)
} finally {
  provider?.close()
  await browser.close()
  await admin.dispose()
}
