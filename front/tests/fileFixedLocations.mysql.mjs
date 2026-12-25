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
  for (const id of [a, b]) await data(await admin.post(studio + '/projects', { data: { id, name: id, style: '真人都市' } }))
  const image = await upload('ordinary')
  console.log(run, image.id)
  const path = files + '/' + image.id
  await grant('read', 'none')
  const unused = async client => data(await client.get(files + '?project_id=' + a + '&usage_status=unused'))
  assert.deepEqual((await unused(admin)).items.map(row => [row.id, row.usage_status]), [[image.id, 'unused']])
  assert.equal((await unused(member)).pagination.total, 0)
  const before = await data(await member.get(path))
  await data(await admin.patch(path, { data: { usage: { project_id: b, usage_kind: 'generation_upload' } } }))
  // 只登记来源，不能把它当作有实际 Take 的证明。
  const usage = { project_id: b, usage_kind: 'directing_take', source_ref: run }
  await data(await admin.patch(path, { data: { usage } }))
  assert.deepEqual(await data(await member.get(path)), before)
  for (const client of [admin, member]) {
    assert.equal((await unused(client)).pagination.total, 0)
    assert.equal((await data(await client.get(files + '?project_id=' + a))).items[0].usage_status, 'unknown')
  }
  const detail = await data(await admin.get(path))
  assert.deepEqual(detail.fixed_locations, [])
  assert.deepEqual(detail.unverified_directing_usages, detail.usages.filter(row => row.usage_kind === 'directing_take').map(row => row.id))
  assert.equal((await admin.delete(path)).status(), 409)
  assert.deepEqual(await (await member.get(path + '/download')).body(), buffer)
  await grant('read', 'read')
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage({ locale: 'zh-CN', extraHTTPHeaders: headers })
    page.setDefaultTimeout(6000)
    for (const url of [web + '/files', web + '/projects/' + b + '?tab=files']) {
      await page.goto(url)
      for (const width of [1440, 390]) {
        await page.setViewportSize({ width, height: 844 })
        await page.reload()
        await page.getByRole('button', { name: '预览' + image.name, exact: true }).click()
        const modal = page.getByRole('dialog')
        await modal.getByText('制作登记未核实，保留原件').waitFor()
        assert.ok(await modal.evaluate(el => el.scrollWidth <= el.clientWidth))
        await page.keyboard.press('Escape')
      }
    }
  } finally {
    await browser.close()
  }
  assert.ok((await admin.delete(path + '/upload-retention?project_id=' + a)).ok())
  assert.equal((await admin.delete(path + '/upload-retention?project_id=' + b)).status(), 409)
  assert.equal((await admin.delete(path)).status(), 409)
  assert.deepEqual(await (await member.get(path + '/download')).body(), buffer)
  assert.deepEqual((await data(await member.get(path))).projects, { [b]: b })
  assert.equal((await member.get(path, { headers: { 'X-Synth-Tenant': 'other' } })).status(), 404)
  await grant('none', 'none')
  assert.equal((await member.get(path)).status(), 404)
} finally {
  await member.dispose()
  await admin.dispose()
}
