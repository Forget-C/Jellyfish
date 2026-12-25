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
  return data(await admin.post(files + '/upload', { multipart: { project_id: a, usage_kind: 'generation_upload', file } }))
}
try {
  console.log(run)
  for (const id of [a, b]) await data(await admin.post(studio + '/projects', { data: { id, name: id, style: '真人都市' } }))
  const ids = []
  for (let i = 0; i < 101; i++) ids.push((await upload('same')).id)
  const query = files + '?project_id=' + a + '&usage_status=unused&page_size=50'
  async function check(expected) {
    const seen = []
    for (let page = 1; page <= Math.ceil(expected.length / 50); page++) {
      const result = await data(await admin.get(query + '&page=' + page))
      assert.equal(result.pagination.total, expected.length)
      seen.push(...result.items.map(item => item.id))
    }
    assert.deepEqual(seen.sort(), [...expected].sort())
  }
  await check(ids)
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage({ locale: 'zh-CN' })
    for (const url of [web + '/projects/' + a + '?tab=files', web + '/files']) {
      await page.goto(url)
      await page.getByRole('combobox', { name: '按使用状态筛选' }).click()
      await page.locator('.ant-select-item-option-content:visible').filter({ hasText: /^未使用$/ }).click()
      await page.getByRole('button', { name: '预览' + run + 'same' }).first().click()
      await page.getByRole('dialog').getByText('未使用 · 0 处', { exact: true }).waitFor()
      await page.reload()
      await page.getByText('未使用', { exact: true }).first().waitFor()
    }
  } finally {
    await browser.close()
  }
  await grant('read', 'none')
  assert.equal((await data(await member.get(query))).pagination.total, 0)
  const actor = studio + '/entities/actor'
  await data(await admin.post(actor, { data: { id: run, name: run, project_id: b } }))
  const image = files + '/' + ids[0]
  await data(await admin.put(image + '/projects/' + b + '?request_id=' + randomUUID()))
  const images = actor + '/' + run + '/images'
  const added = await data(await admin.post(images, { data: { file_id: ids[0] } }))
  await check(ids.slice(1))
  assert.equal((await data(await member.get(query))).pagination.total, 0)
  assert.equal((await data(await member.get(query.replace('unused', 'in_use')))).pagination.total, 0)
  assert.equal((await data(await admin.get(query.replace('unused', 'in_use')))).pagination.total, 1)
  const removedPhotoPath = images + '/' + added.id
  const { review } = await data(await admin.get(removedPhotoPath + '/removal'))
  await data(await admin.delete(removedPhotoPath, { params: { review } }))
  await check(ids)
  assert.deepEqual(await (await admin.get(image + '/download')).body(), buffer)
  assert.equal((await admin.get(query.replace('unused', 'invalid'))).status(), 422)
  const file = { name: run + 'disposable.png', mimeType: 'image/png', buffer }
  const personal = await data(await admin.post(files + '/upload', { multipart: { file } }))
  const find = () => admin.get(files + '?usage_status=unused&q=' + run + 'disposable').then(data)
  assert.deepEqual((await find()).items.map(row => row.id), [personal.id])
  assert.ok((await admin.delete(files + '/' + personal.id)).ok())
  assert.equal((await find()).pagination.total, 0)
  assert.equal((await admin.get(files + '/' + personal.id + '/download')).status(), 410)
} finally {
  await admin.dispose()
  await member.dispose()
}
