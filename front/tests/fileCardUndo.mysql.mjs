import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { chromium, request } from 'playwright'
import { isolatedFileEnvironment } from './fileEnvironment.mjs'
import { createImageProvider } from './fileGeneration.helpers.mjs'
import { openCanvasCard, openSummaryMenu } from './generationCanvasWorkbench.browser-helpers.mjs'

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
  const read = () => admin.get(endpoint).then(data)
  const note = { id: 'note', type: 'content.text', text: '保留文字' }
  await data(await admin.put(endpoint, { data: {
    expected_revision: canvas.revision, request_id: randomUUID(),
    document: { ...canvas.document, cards: [note, { id: 'pic', type: 'content.image', file_id: original.id }] },
  } }))
  await page.goto(url)
  const card = page.locator('[data-card-id="pic"]')
  const save = async () => {
    const pending = page.waitForResponse(r => r.request().method() === 'PUT' && r.url().includes(endpoint))
    await page.getByRole('button', { name: '保存画布', exact: true }).click()
    await data(await pending)
    const { document } = await read()
    assert.equal(document.cards.find(c => c.id === 'note').text, note.text)
    assert.ok(!JSON.stringify(document).includes(original.id))
    return document.cards.find(c => c.id === 'pic')
  }
  await openSummaryMenu(card)
  await card.getByRole('button', { name: '删除卡片', exact: true }).press('Enter')
  await page.getByRole('button', { name: '确认删除', exact: true }).click()
  await card.waitFor({ state: 'detached' })
  assert.equal(await save(), undefined)
  const remote = await browser.newPage()
  await remote.addInitScript(url => { window.__ENV = { BACKEND_URL: url } }, baseURL)
  await remote.goto(web + '/files')
  await remote.getByRole('button', { name: '预览' + original.name }).click()
  await remote.getByRole('button', { name: '删除文件', exact: true }).click()
  await remote.getByRole('button', { name: '确认删除' }).click()
  await remote.getByText(/删除申请已受理/).waitFor()
  const replacement = await upload(run)
  console.log(canvas.id, original.id, replacement.id)
  const undo = async (checkMissing = false) => {
    await page.getByRole('button', { name: '撤销操作', exact: true }).click()
    await card.waitFor()
    if (checkMissing) await page.getByText(/原件.*重新选择/).first().waitFor()
    assert.equal((await save()).file_id ?? null, null)
  }
  await undo(true)
  await page.getByRole('button', { name: '重做操作', exact: true }).click()
  await card.waitFor({ state: 'detached' })
  assert.equal(await save(), undefined)
  await undo()
  await page.reload()
  const editor = await openCanvasCard(page, 'pic')
  const uploaded = page.waitForResponse(r => r.url().includes(files + 'upload') && r.request().method() === 'POST')
  await editor.getByLabel('上传媒体文件').setInputFiles({ name: run + '.png', mimeType: 'image/png', buffer })
  const chosen = await data(await uploaded)
  const selected = await save()
  assert.equal(selected.file_id, chosen.id)
  assert.ok(selected.file_id && selected.file_id !== replacement.id)
  await page.reload()
  await card.waitFor()
  assert.equal((await read()).document.cards.find(c => c.id === 'pic').file_id, selected.file_id)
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
  assert.equal((await data(await admin.get(files + selected.file_id))).usage_status, 'in_use')
  assert.deepEqual(provider.calls, [])
  console.log(selected.file_id, 'deleted, provider calls', provider.calls.length)
} finally {
  await browser.close()
  provider?.close()
  await admin.dispose()
}
