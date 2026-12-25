// 启动步骤见 backend/tests/support/file_media_access.py。每次运行独占隔离实例和授权文件。
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { readFile, rename, writeFile } from 'node:fs/promises'
import { chromium, request } from 'playwright'

const privateStorage = /storage_key|thumbnail_key|https?:|X-Amz-|tenants\//i
const { SYNTH_GRANTS: grants, S12A_FRONT: web, S12A_API: backend } = process.env
assert.match(web, /^http:\/\/127\.0\.0\.1:412\d{2}$/)
assert.match(backend, /^http:\/\/127\.0\.0\.1:512\d{2}$/)
assert.match(grants ?? '', /^(?:\/private)?\/tmp\/(?:s12a-env\/)?t\d{2}\.\w+\/grants\.json$/)
async function allowRead(...ids) {
  const reader = Object.fromEntries(ids.map(id => [id, 'read']))
  await writeFile(grants + '.new', JSON.stringify({ default: { reader } }))
  await rename(grants + '.new', grants)
  console.log(run, new Date().toISOString(), 'reader', ids)
}

const studio = '/api/v1/studio'
const files = studio + '/files'
const run = randomUUID().slice(0, 8)
const project = run + '-a'
const owner = await request.newContext({ baseURL: backend })
const browser = await chromium.launch()
async function openReader() {
  const page = await browser.newPage({ locale: 'zh-CN', extraHTTPHeaders: { 'X-Synth-User': 'reader' } })
  page.setDefaultTimeout(15000)
  await page.addInitScript(url => { window.__ENV = { BACKEND_URL: url } }, backend)
  return page
}

async function data(response) {
  assert.ok(response.ok(), await response.text())
  return (await response.json()).data
}

async function createProject(id) {
  await data(await owner.post(studio + '/projects', { data: { id, name: id, style: '真人都市' } }))
}

async function upload(type, ext, source, ...args) {
  const buffer = execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', source, ...args, 'pipe:1'])
  const file = { name: run + '-' + type + '.' + ext, mimeType: type + '/' + ext, buffer }
  const result = await data(await owner.post(files + '/upload', { multipart: { project_id: project, file } }))
  assert.doesNotMatch(JSON.stringify(result), privateStorage)
  return { ...result, file, download: files + '/' + result.id + '/download' }
}

try {
  const page = await openReader()
  await createProject(project)
  const image = await upload('image', 'png', 'color=blue:s=96x64', '-frames:v', '1', '-f', 'image2pipe', '-c:v', 'png')
  await allowRead(project)
  await page.goto(web + '/files')
  const thumb = page.getByRole('img', { name: image.name + '缩略图' })
  assert.equal(await thumb.evaluate(async img => { await img.decode(); return img.naturalWidth }), 96)
  assert.equal(await thumb.getAttribute('src'), backend + image.thumbnail)
  await page.getByRole('button', { name: '预览' + image.name }).click()
  const dialog = page.getByRole('dialog')
  assert.equal(await dialog.locator('img').evaluate(async img => { await img.decode(); return img.naturalHeight }), 64)
  const original = await page.request.get(backend + image.download)
  assert.deepEqual(await original.body(), image.file.buffer)
  assert.match(original.headers()['cache-control'], /no-store/)
  await page.goto(web + '/projects/' + project + '?tab=files')
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: '下载' + image.name }).click()
  const saved = await download
  assert.deepEqual(await readFile(await saved.path()), image.file.buffer)
  console.log('image, thumbnail and original OK')

  const audio = await upload('audio', 'wav', 'sine=frequency=440:duration=1', '-f', 'wav')
  const video = await upload('video', 'webm', 'testsrc2=s=128x72:r=10:d=1', '-c:v', 'libvpx', '-f', 'webm')
  await page.goto(web + '/files')
  for (const item of [audio, video]) {
    await page.getByRole('button', { name: '预览' + item.name }).click()
    const media = dialog.locator(item.type)
    assert.equal(await media.getAttribute('src'), backend + item.download)
    await media.evaluate(async el => {
      el.muted = true
      await el.play()
    })
    await page.waitForFunction(type => document.querySelector('[role=dialog] ' + type)?.currentTime > 0, item.type)
    await dialog.getByRole('button', { name: /Close|关闭/ }).click()
    await dialog.waitFor({ state: 'hidden' })
    const part = await page.request.get(backend + item.download, { headers: { Range: 'bytes=7-80' } })
    assert.equal(part.status(), 206)
    assert.equal(part.headers()['content-range'], 'bytes 7-80/' + item.file.buffer.length)
    assert.deepEqual(await part.body(), item.file.buffer.subarray(7, 81))
  }
  console.log('audio and video playback and ranges OK')

  const second = run + '-b'
  await createProject(second)
  const detail = backend + files + '/' + video.id
  const usage = { project_id: second, usage_kind: 'upload', source_ref: 'shared-' + run }
  await data(await owner.patch(detail, { data: { usage } }))
  await allowRead(project, second)
  const both = await data(await page.request.get(detail))
  assert.deepEqual(both.usages.map(row => row.project_id).sort(), [project, second])
  await allowRead(second)
  const remaining = await data(await page.request.get(detail))
  assert.deepEqual(remaining.usages.map(row => row.project_id), [second])
  assert.ok(!JSON.stringify(remaining).includes(project))
  assert.equal((await page.request.get(backend + studio + '/projects/' + project)).status(), 403)
  await page.getByRole('button', { name: '预览' + video.name }).click()
  await dialog.getByRole('link', { name: second, exact: true }).waitFor()
  assert.equal(await dialog.getByRole('link', { name: project, exact: true }).count(), 0)
  const shared = await page.request.get(backend + video.download)
  assert.deepEqual(await shared.body(), video.file.buffer)
  console.log('second project still grants access without the revoked source', project, second, video.id)

  // A separate browser context knows the entry but never played this video.
  const fresh = await openReader()
  await fresh.goto(web + '/files')
  const preview = fresh.getByRole('button', { name: '预览' + video.name })
  await preview.waitFor()
  await allowRead()
  const deniedPreview = fresh.waitForResponse(res => res.url() === detail && res.request().method() === 'GET')
  await preview.click()
  assert.equal((await deniedPreview).status(), 404)
  const unavailable = fresh.getByRole('dialog')
  await unavailable.getByText('文件不可用', { exact: true }).waitFor()
  await unavailable.locator('video').waitFor({ state: 'detached' })
  async function assertDenied(client) {
    for (const item of [image, audio, video]) {
      for (const [path, headers] of [
        [item.download, {}],
        [item.download, { Range: 'bytes=7-80' }],
        [files + '/' + item.id + '/thumbnail', {}],
      ]) {
        const res = await client.get(backend + path, { headers, maxRedirects: 0 })
        assert.equal(res.status(), 404)
        assert.equal(res.headers()['content-range'], undefined)
        assert.match(res.headers()['content-type'], /application\/json/)
      }
    }
    assert.equal((await client.get(detail)).status(), 404)
  }
  await assertDenied(page.request)
  assert.deepEqual(await (await owner.get(detail + '/download')).body(), video.file.buffer)
  console.log('new requests denied after final revocation, owner copy intact')

  const other = await request.newContext({ baseURL: backend, extraHTTPHeaders: { 'X-Synth-Tenant': 'other' } })
  try {
    const copy = await data(await other.post(files + '/upload', { multipart: { file: video.file } }))
    assert.notEqual(copy.id, video.id)
    const matches = await data(await other.get(files, { params: { q: video.name } }))
    assert.deepEqual(matches.items.map(row => row.id), [copy.id])
    const ownBytes = await other.get(files + '/' + copy.id + '/download')
    assert.deepEqual(await ownBytes.body(), video.file.buffer)
    await assertDenied(other)
    assert.equal((await owner.get(files + '/' + copy.id + '/download')).status(), 404)
    for (const dto of [both, remaining, matches, copy]) {
      assert.doesNotMatch(JSON.stringify(dto), privateStorage)
    }
    assert.match(image.thumbnail, new RegExp('^' + files + '/' + image.id + '/(download|thumbnail)$'))
    console.log('same name and bytes isolated between tenants, no direct object links')
  } finally {
    await other.dispose()
  }
} finally {
  await browser.close()
  await owner.dispose()
}
