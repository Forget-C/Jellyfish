// H-04 仅用同一浏览器的窗口观察本地选图，独立 API 会话核对正式状态。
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
  const submitted = []
  page.on('request', req => {
    if (req.method() === 'DELETE') submitted.push(req.url())
  })
  const dialog = page.getByRole('dialog')
  const confirm = dialog.getByRole('button', { name: '确认删除' })
  const review = dialog.getByRole('button', { name: '删除文件', exact: true })
  const cancel = dialog.getByRole('button', { name: /取\s*消/ })
  const protect = async image => {
    await page.goto(web + '/files')
    await page.getByRole('button', { name: '预览' + image.name }).click()
    await review.click()
    await confirm.click()
    await dialog.getByText(/保存或放弃/).waitFor()
    assert.ok(await confirm.isDisabled())
    assert.deepEqual(submitted, [])
    const path = files + image.id
    assert.equal((await data(await admin.get(path))).usage_status, 'unused')
    assert.deepEqual(await (await admin.get(path + '/download')).body(), buffer)
    assert.equal((await admin.get(path, { headers: { 'X-Synth-User': 'reader' } })).status(), 404)
  }

  const saved = await upload('saved')
  const canvases = studio + '/generation-canvases'
  const canvas = await data(await admin.post(canvases, { data: { name: run } }))
  const drawing = await context.newPage()
  await drawing.goto(web + '/canvases/' + canvas.id)
  const settings = await openCanvasSettings(drawing)
  await settings.getByRole('button', { name: '从文件管理选择' }).click()
  await drawing.getByTitle(saved.name, { exact: true }).click()
  const preview = settings.getByRole('img', { name: '画布封面预览' })
  await preview.evaluate(img => img.decode())
  await protect(saved)
  await cancel.click()
  const sibling = await upload('sibling')
  const omitted = await upload('omitted')
  const english = await browser.newPage({ locale: 'en-US', viewport: { width: 375, height: 768 } })
  await english.addInitScript(url => { localStorage.setItem('jellyfish_language', 'en-US'); window.__ENV = { BACKEND_URL: url } }, baseURL)
  const englishDialog = english.getByRole('dialog')
  const button = name => english.getByRole('button', { name, exact: true })
  const history = async () => {
    await english.goto(web + '/files')
    await button('Manage multiple projects').click()
    await button('View deletion requests').click()
  }
  await history()
  await englishDialog.getByText('No deletion requests yet').waitFor()
  await english.route('**/files/deletion/batches', route => route.abort(), { times: 1 })
  await history()
  await englishDialog.getByText('Could not load deletion requests').waitFor()
  await english.keyboard.press('Escape')
  await englishDialog.waitFor({ state: 'hidden' })
  // 仅模拟大文件显示长度，不实际上传大文件或递交删除。
  await english.route('**/files/' + sibling.id, async route => {
    const response = await route.fetch()
    const json = await response.json()
    json.data.size_bytes = Number.MAX_SAFE_INTEGER
    await route.fulfill({ response, json })
  })
  await button('Select all results').click()
  await button('Delete file').click()
  const summary = englishDialog.getByRole('status')
  await summary.getByText(/Unknown size/).waitFor()
  assert.match(await summary.innerText(), /9007/)
  assert.ok(await summary.evaluate(el => el.clientHeight <= parseFloat(getComputedStyle(el).lineHeight) * 2.1),
    'English summary exceeds two lines')
  await english.unrouteAll()
  await page.goto(web + '/files')
  for (const review of ['review=', 'review=' + sibling.id + '&review=%2F']) {
    await page.goto(web + '/files?' + review)
    await page.getByText('无法打开清单，请返回助手逐件核对。').waitFor()
    assert.equal(await page.getByRole('article').count(), 0)
  }
  await page.goto(web + '/files')
  const click = name => page.getByRole('button', { name, exact: true }).click()
  await click('批量管理')
  await click('全选筛选结果')
  await page.getByText('已选 3 项').waitFor()
  await click('删除文件')
  await dialog.getByRole('status').waitFor()
  assert.equal(await dialog.locator('article').count(), 0)
  await page.setViewportSize({ width: 375, height: 768 })
  const summaryLines = await dialog.getByRole('status').evaluate(el => el.clientHeight / parseFloat(getComputedStyle(el).lineHeight))
  assert.ok(summaryLines <= 2.1, '摘要行数 ' + summaryLines)
  await page.setViewportSize({ width: 1280, height: 820 })
  const one = dialog.getByRole('button', { name: '逐项核对' })
  await one.press('Enter')
  await dialog.locator('article:focus').waitFor()
  assert.equal(await dialog.locator('article').count(), 1)
  await click('下一项')
  await dialog.getByText(/2 \/ 3/).waitFor()
  await click('返回总览')
  await dialog.locator('button:focus').getByText('逐项核对').waitFor()
  await click('查看明细')
  const exclude = dialog.locator('[data-review-id="' + omitted.id + '"]').getByRole('checkbox')
  await exclude.uncheck()
  for (const lost of [false, true]) {
    await page.route('**/deletion/batches/*', async route => {
      if (lost) await data(await route.fetch())
      await route.abort()
    }, { times: 1 })
    await click('确认永久删除')
    await dialog.getByText('登记未确认，尚未发送删除请求。').waitFor()
    assert.deepEqual(submitted, [])
    await click('核对原申请')
    await dialog.getByText(lost ? '已登记，尚未发送删除请求。' : '暂无删除申请').waitFor()
    assert.equal(await exclude.isChecked(), false)
    await click('重新核对清单')
    await exclude.waitFor()
    assert.equal(await exclude.isChecked(), false)
  }
  await click('确认永久删除')
  const verify = async () => {
    await dialog.getByText('未受理 · #' + saved.id).waitFor()
    await dialog.getByText('已受理 · #' + sibling.id).waitFor()
    assert.equal(await dialog.locator('article').count(), 2)
  }
  await verify()
  await page.reload()
  await click('批量管理')
  await click('查看删除申请')
  await verify()
  assert.deepEqual(submitted.map(url => new URL(url).pathname), [files + sibling.id])
  await history()
  await englishDialog.getByText(/Originals removed/).waitFor()
  await button('Refresh totals').waitFor()
  assert.doesNotMatch(await englishDialog.innerText(), /[一-龥]/)
  await english.close()
  submitted.length = 0
  await page.goto(web + '/files?file=' + saved.id)
  await review.waitFor()
  assert.ok((await preview.getAttribute('src')).includes(saved.id))
  await settings.getByRole('button', { name: '保存设置' }).click()
  await settings.waitFor({ state: 'hidden' })
  await drawing.reload()
  await (await openCanvasSettings(drawing)).getByRole('img', { name: '画布封面预览' }).evaluate(img => img.decode())
  assert.equal((await data(await admin.get(canvases + '/' + canvas.id))).document.cover_file_id, saved.id)
  const current = await data(await admin.get(files + saved.id))
  assert.equal(current.usage_status, 'in_use')
  assert.equal(current.can_request_deletion, false)
  assert.equal((await admin.delete(files + saved.id)).status(), 409)
  console.log('saved', canvas.id, saved.id)

  const discarded = await upload('discard')
  const project = studio + '/projects/' + run
  await data(await admin.post(studio + '/projects', { data: { id: run, name: run, style: '真人都市' } }))
  const edit = await context.newPage()
  await edit.goto(web + '/projects/' + run + '?tab=settings')
  const description = edit.getByLabel('项目简介')
  await description.fill(run)
  const choose = edit.getByRole('button', { name: '设置封面' })
  await choose.click()
  await edit.getByText('从文件管理选择', { exact: true }).click()
  await edit.getByTitle(discarded.name, { exact: true }).click()
  await edit.getByRole('img', { name: '项目封面预览' }).evaluate(img => img.decode())
  await protect(discarded)
  assert.equal(await description.inputValue(), run)
  await edit.getByRole('form', { name: '项目设置表单' }).getByRole('button', { name: /取\s*消/ }).click()
  await choose.waitFor()
  await edit.reload()
  await choose.waitFor()
  assert.equal(await description.inputValue(), '')
  assert.equal((await data(await admin.get(project))).cover_file_id, null)
  assert.ok(await confirm.isDisabled())
  await cancel.click()
  await review.click()
  await confirm.waitFor()
  assert.deepEqual(submitted, [])
  const path = files + discarded.id
  assert.equal((await data(await admin.get(path))).deletion_status, null)
  assert.deepEqual(await (await admin.get(path + '/download')).body(), buffer)
  await confirm.click()
  await page.getByText(/删除申请已受理/).waitFor()
  assert.deepEqual(submitted.map(url => new URL(url).pathname), [path])
  // 实际 Worker 每 30 秒轮询，另留调度时间。
  for (let attempt = 0; attempt < 90; attempt++) {
    const detail = await data(await admin.get(path))
    if (detail.deletion_status === 'deleted') break
    assert.equal(detail.deletion_status, 'pending')
    await new Promise(resolve => setTimeout(resolve, 500))
  }
  assert.equal((await data(await admin.get(path))).deletion_status, 'deleted')
  assert.equal((await admin.get(path + '/download')).status(), 410)
  assert.deepEqual(await (await admin.get(files + saved.id + '/download')).body(), buffer)
  assert.deepEqual(provider.calls, [])
  console.log('discarded and confirmed', run, discarded.id, 'provider calls', provider.calls.length)
} finally {
  await browser.close()
  provider?.close()
  await admin.dispose()
}
