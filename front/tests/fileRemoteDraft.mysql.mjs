import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { chromium, request } from 'playwright'
import { isolatedFileEnvironment } from './fileEnvironment.mjs'
import { createImageProvider } from './fileGeneration.helpers.mjs'
import { openCanvasSettings } from './generationCanvasWorkbench.browser-helpers.mjs'

const { web, baseURL } = isolatedFileEnvironment()
const studio = '/api/v1/studio'
const files = studio + '/files/'
const run = randomUUID()
const admin = await request.newContext({ baseURL })
const browser = await chromium.launch()
async function data(response) {
  assert.ok(response.ok(), await response.text())
  return (await response.json()).data
}
let provider
try {
  provider = await createImageProvider(admin)
  const context = await browser.newContext({ locale: 'zh-CN' })
  context.setDefaultTimeout(15000)
  await context.addInitScript(url => { window.__ENV = { BACKEND_URL: url } }, baseURL)
  const page = await context.newPage()
  const buffer = await page.screenshot()
  const upload = async name => {
    const file = { name: name + '.png', mimeType: 'image/png', buffer }
    return data(await admin.post(files + 'upload', { multipart: { file } }))
  }
  const original = await upload(run)
  const canvases = studio + '/generation-canvases'
  const canvas = await data(await admin.post(canvases, { data: { name: run } }))
  const url = web + '/canvases/' + canvas.id
  const endpoint = canvases + '/' + canvas.id
  await page.goto(url)
  const settings = await openCanvasSettings(page)
  const name = settings.getByLabel('画布名称')
  await name.fill('保留此名称')
  const choose = async (window, dialog, image) => {
    await dialog.getByRole('button', { name: '从文件管理选择' }).click()
    await window.getByTitle(image.name, { exact: true }).click()
    const preview = dialog.getByRole('img', { name: '画布封面预览' })
    await preview.evaluate(img => img.decode())
    assert.ok((await preview.getAttribute('src')).includes(image.id))
  }
  await choose(page, settings, original)
  const remote = await browser.newPage()
  await remote.addInitScript(url => { window.__ENV = { BACKEND_URL: url } }, baseURL)
  await remote.goto(web + '/files')
  await remote.getByRole('button', { name: '预览' + original.name }).click()
  await remote.getByRole('button', { name: '删除文件', exact: true }).click()
  await remote.getByRole('button', { name: '确认删除' }).click()
  await remote.getByText(/删除申请已受理/).waitFor()
  const replacement = await upload(run)
  const rejected = page.waitForResponse(r => r.url().includes(endpoint) && r.request().method() === 'PUT')
  await settings.getByRole('button', { name: '保存设置' }).click()
  const response = await rejected
  console.log(canvas.id, original.id, replacement.id, response.status(), await response.text())
  assert.equal(response.status(), 422)
  assert.equal((await response.json()).data.code, 'INVALID_MEDIA_FILE')
  assert.equal(await name.inputValue(), '保留此名称')
  await settings.getByText(/封面.*重新选择|重新选择.*封面/).waitFor()
  assert.equal((await data(await admin.get(endpoint))).revision, canvas.revision)
  const old = response.request()
  assert.equal(old.postDataJSON().document.cover_file_id, original.id)
  assert.ok((await settings.getByRole('img', { name: '画布封面预览' }).getAttribute('src')).includes(original.id))
  await choose(page, settings, replacement)
  await settings.getByRole('button', { name: '保存设置' }).click()
  await settings.waitFor({ state: 'hidden' })
  const saved = await data(await admin.get(endpoint))
  assert.equal(saved.document.name, '保留此名称')
  assert.equal(saved.document.cover_file_id, replacement.id)

  const owner = await context.newPage()
  await owner.goto(url)
  await owner.getByRole('button', { name: '取得编辑权', exact: true }).click()
  await page.getByText('此画布当前只读', { exact: true }).waitFor()
  const current = await openCanvasSettings(owner)
  await current.getByLabel('画布名称').fill('接管后的决定')
  await current.getByRole('button', { name: '保存设置' }).click()
  await current.waitFor({ state: 'hidden' })
  const beforeReplay = await data(await admin.get(endpoint))
  assert.equal(beforeReplay.document.name, '接管后的决定')
  const replay = await page.request.put(old.url(), { data: old.postDataJSON() })
  assert.equal(replay.status(), 409)
  assert.deepEqual(await data(await admin.get(endpoint)), beforeReplay)
  await owner.reload()
  const reopened = await openCanvasSettings(owner)
  assert.equal(await reopened.getByLabel('画布名称').inputValue(), '接管后的决定')
  const preview = reopened.getByRole('img', { name: '画布封面预览' })
  await preview.evaluate(img => img.decode())
  assert.ok((await preview.getAttribute('src')).includes(replacement.id))
  const path = files + original.id
  for (let attempt = 0; attempt < 90; attempt++) {
    const detail = await data(await admin.get(path))
    if (detail.deletion_status === 'deleted') break
    assert.equal(detail.deletion_status, 'pending')
    await new Promise(resolve => setTimeout(resolve, 500))
  }
  assert.equal((await data(await admin.get(path))).deletion_status, 'deleted')
  assert.equal((await admin.get(path + '/download')).status(), 410)
  assert.equal((await admin.get(path, { headers: { 'X-Synth-User': 'reader' } })).status(), 404)
  assert.equal((await data(await admin.get(files + replacement.id))).usage_status, 'in_use')
  assert.deepEqual(provider.calls, [])
  console.log('replay', replay.status(), beforeReplay.revision, 'deleted, provider calls', provider.calls.length)
} finally {
  await browser.close()
  provider?.close()
  await admin.dispose()
}
