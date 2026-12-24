// 隔离环境和受控主体见 backend/tests/support/file_media_access.py。
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { writeFile, rename } from 'node:fs/promises'
import { chromium, request } from 'playwright'

const { SYNTH_GRANTS: grants, S12A_FRONT: web, S12A_API: baseURL } = process.env
assert.match(web, /^http:\/\/127\.0\.0\.1:412\d{2}$/)
assert.match(baseURL, /^http:\/\/127\.0\.0\.1:512\d{2}$/)
assert.match(grants, /^(?:\/private)?\/tmp\/(?:s12a-env\/)?(?:t\d{2}\.\w+|s12a\d{2})\/grants\.json$/)
const studio = '/api/v1/studio'
const files = studio + '/files'
const run = randomUUID().slice(0, 8)
const [a, b] = ['-a', '-b'].map(s => run + s)
const admin = await request.newContext({ baseURL })
const headers = { 'X-Synth-User': 'operator' }
const member = await request.newContext({ baseURL, extraHTTPHeaders: headers })
async function grant(source, target) {
  await writeFile(grants + '.new', JSON.stringify({ default: { operator: { [a]: source, [b]: target } } }))
  await rename(grants + '.new', grants)
}
async function data(response) {
  assert.ok(response.ok(), await response.text())
  return (await response.json()).data
}
const buffer = execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=red:s=96x64', '-frames:v', '1', '-f', 'image2pipe', '-c:v', 'png', 'pipe:1'])
async function upload(name) {
  const file = { name: run + name + '.png', mimeType: 'image/png', buffer }
  return data(await admin.post(files + '/upload', { multipart: { project_id: a, file } }))
}
const browser = await chromium.launch()
try {
  for (const id of [a, b]) await data(await admin.post(studio + '/projects', { data: { id, name: id, style: '真人都市' } }))
  const image = await upload('shared')
  console.log(run, image.id)
  const path = files + '/' + image.id
  const relation = path + '/projects/' + b
  const join = relation + '?request_id=' + randomUUID()
  const remove = relation + '?request_id=' + randomUUID()
  assert.equal((await admin.put(relation)).status(), 422)
  assert.equal((await admin.delete(relation + '?request_id=bad')).status(), 422)
  assert.equal((await admin.get(join + '&action=join')).status(), 404)
  await admin.put(join) // 调用方未收到响应，按原请求号核实
  assert.deepEqual(await data(await admin.get(join + '&action=join')), { changed: true, present: true })
  const noop = relation + '?request_id=' + randomUUID()
  assert.equal(await data(await admin.put(noop)), false)
  assert.equal((await admin.delete(join)).status(), 409)
  assert.equal((await admin.put(join.replace('/projects/' + b, '/projects/' + a))).status(), 409)
  const sameName = run + '-same-name'
  await data(await admin.post(studio + '/projects', { data: { id: sameName, name: b, style: '真人都市' } }))
  assert.equal((await admin.put(join.replace('/projects/' + b, '/projects/' + sameName))).status(), 409)
  const twin = await upload('shared')
  assert.notEqual(twin.id, image.id)
  assert.equal((await admin.put(join.replace(image.id, twin.id))).status(), 409)
  assert.deepEqual((await data(await admin.get(files + '/' + twin.id))).projects, { [a]: a })
  assert.equal((await admin.get(join + '&action=join', { headers: { 'X-Synth-Tenant': 'other' } })).status(), 404)

  const collision = '?request_id=' + randomUUID()
  const contested = await Promise.all([path, files + '/' + twin.id].map(url =>
    admin.put(url + '/projects/' + sameName + collision)))
  assert.deepEqual(contested.map(res => res.status()).sort(), [200, 409])
  const winner = contested[0].ok() ? path : files + '/' + twin.id
  await data(await admin.delete(winner + '/projects/' + sameName + '?request_id=' + randomUUID()))
  assert.deepEqual((await data(await admin.get(files + '/' + twin.id))).projects, { [a]: a })

  await admin.delete(remove) // 同样丢弃首次移除响应
  assert.deepEqual(await data(await admin.get(remove + '&action=remove')), { changed: true, present: false })
  assert.deepEqual(await data(await admin.get(join + '&action=join')), { changed: true, present: false })
  assert.equal(await data(await admin.put(join)), true)
  assert.equal(await data(await admin.put(noop)), false)
  assert.deepEqual((await data(await admin.get(path))).projects, { [a]: a })
  const rejoin = relation + '?request_id=' + randomUUID()
  const concurrent = await Promise.all([admin.put(rejoin), admin.put(rejoin)])
  assert.deepEqual(await Promise.all(concurrent.map(data)), [true, true])
  await data(await admin.delete(remove))
  const current = await data(await admin.get(path))
  assert.deepEqual(current.usages.map(row => row.project_id).sort(), [a, b])
  assert.deepEqual(await data(await admin.get(remove + '&action=remove')), { changed: true, present: true })
  const legacy = path + '/upload-retention?project_id=' + b
  const usage = { data: { usage: { project_id: b, usage_kind: 'generation_upload' } } }
  await data(await admin.delete(relation + '?request_id=' + randomUUID()))
  await data(await admin.patch(path, usage))
  await data(await admin.delete(legacy))
  assert.equal((await admin.patch(path, usage)).status(), 409)
  assert.deepEqual((await data(await admin.get(path))).projects, { [a]: a })
  await data(await admin.patch(path + '?request_id=' + randomUUID(), usage))
  assert.equal((await admin.delete(legacy)).status(), 409)
  assert.deepEqual((await data(await admin.get(path))).projects, { [a]: a, [b]: b })
  await data(await admin.delete(legacy + '&request_id=' + randomUUID()))
  await grant('operate', 'operate')
  assert.equal((await member.get(join + '&action=join')).status(), 409)
  const own = relation + '?request_id=' + randomUUID()
  await data(await member.put(own))
  await grant('operate', 'read')
  assert.equal((await member.put(own)).status(), 403)
  assert.equal((await member.get(own + '&action=join')).status(), 403)
  await data(await admin.delete(relation + '?request_id=' + randomUUID()))
  await data(await admin.patch(files + '/' + twin.id, { data: { name: run + '-twin.png' } }))
  await grant('operate', 'operate')
  const page = await browser.newPage({ locale: 'zh-CN', extraHTTPHeaders: headers })
  page.setDefaultTimeout(12000)
  await page.addInitScript(url => { window.__ENV = { BACKEND_URL: url } }, baseURL)
  await page.goto(web + '/files')
  const preview = page.getByRole('button', { name: '预览' + image.name })
  const dialog = page.getByRole('dialog')
  await preview.click()
  await dialog.getByLabel('目标项目', { exact: true }).selectOption(b)
  await dialog.getByRole('button', { name: '确认加入项目' }).click()
  await dialog.getByText('已加入项目').waitFor()
  for (const scope of [{}, { project_id: a }, { project_id: b }]) {
    const list = await data(await member.get(files, { params: { ...scope, q: image.name } }))
    assert.deepEqual(list.items.map(item => item.id), [image.id])
  }
  await page.goto(web + '/projects/' + b + '?tab=files')
  await preview.click()
  await dialog.getByRole('link', { name: b }).waitFor()
  await dialog.getByRole('button', { name: '从项目移除' }).click()
  await dialog.getByRole('button', { name: '确认移除' }).click()
  await dialog.waitFor({ state: 'hidden' })
  await page.reload()
  await page.getByText(/暂无文件/).waitFor()
  await page.goto(web + '/files')
  await preview.click()
  await dialog.getByRole('link', { name: a }).waitFor()
  assert.equal(await dialog.getByRole('link', { name: b }).count(), 0)
  assert.deepEqual(await (await member.get(path + '/download')).body(), buffer)
} finally {
  await browser.close()
  await admin.dispose()
  await member.dispose()
}
