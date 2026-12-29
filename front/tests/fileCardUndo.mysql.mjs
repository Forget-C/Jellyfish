import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { chromium, request } from 'playwright'
import { isolatedFileEnvironment } from './fileEnvironment.mjs'
import { createImageProvider } from './fileGeneration.helpers.mjs'
import { openCanvasCard, openSummaryMenu } from './generationCanvasWorkbench.browser-helpers.mjs'

const { web, baseURL } = isolatedFileEnvironment()
const studio = '/api/v1/studio'
const files = studio + '/files/'
const paired = process.argv.includes('--paired')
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
  const source = { canvas_id: canvas.id, card_id: 'pic', port_id: 'image', position: 0 }
  const pair = paired ? {
    edges: [{ id: 'link', source_card: 'pic', source_port: 'image', target_card: 'ref', target_port: 'image_source' }],
    input_order: { ref: { image_source: ['link'] } },
  } : {}
  const cards = [note, { id: 'pic', type: 'content.image', file_id: original.id }]
  if (paired) cards.push({ id: 'spare', type: 'content.text', text: '旁注' })
  if (paired) cards.push({ id: 'ref', type: 'reference.character', name: '林渡', image_binding: { file_id: original.id, source } })
  await data(await admin.put(endpoint, { data: {
    expected_revision: canvas.revision, request_id: randomUUID(),
    document: { ...canvas.document, cards, ...pair },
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
  const ref = page.locator('[data-card-id="ref"]')
  if (paired) {
    await card.getByRole('button', { name: '选择多个' }).press('Enter')
    await ref.press('Enter')
    await page.getByText('2 张卡片', { exact: true }).waitFor()
    await ref.press('Delete')
  } else await card.getByRole('button', { name: '删除卡片', exact: true }).press('Enter')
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
  if (paired) {
    // 先在另一条编辑记录上撤销，保留一条可重做的独立操作。
    const textCard = page.locator('[data-card-id="note"]')
    const redoButton = page.getByRole('button', { name: '重做操作', exact: true })
    await openSummaryMenu(textCard)
    await textCard.getByRole('button', { name: '删除卡片', exact: true }).press('Enter')
    await page.getByRole('button', { name: '确认删除', exact: true }).click()
    await textCard.waitFor({ state: 'detached' })
    const restoreNote = async () => {
      const pending = page.waitForResponse(r => r.request().method() === 'PUT' && r.url().includes(endpoint))
      await page.getByRole('button', { name: '保存画布', exact: true }).click()
      await data(await pending)
      assert.ok(!(await read()).document.cards.some(c => c.id === 'note'))
      await page.getByRole('button', { name: '撤销操作', exact: true }).click()
      await textCard.waitFor()
      assert.equal(await save(), undefined)
    }
    await restoreNote()
    await page.getByRole('button', { name: '重做操作', exact: true, disabled: false }).waitFor()
    const saved = await read()
    const writes = []
    page.on('request', r => {
      if (r.url().includes(endpoint) && r.method() === 'PUT') writes.push(r.url())
    })
    const undoButton = page.getByRole('button', { name: '撤销操作', exact: true })
    await undoButton.click()
    await page.getByText(/林渡.*原件.*整组/).first().waitFor()
    assert.equal(await card.count(), 0)
    assert.equal(await ref.count(), 0)
    assert.ok(await undoButton.isEnabled())
    assert.deepEqual(writes, [])
    assert.equal((await read()).revision, saved.revision)
    await redoButton.click()
    await textCard.waitFor({ state: 'detached' })
    await restoreNote()
    await page.reload()
    await page.locator('[data-card-id="note"]').waitFor()
    assert.equal(await card.count(), 0)
    assert.equal(await ref.count(), 0)
    const reopened = await read()
    assert.deepEqual(reopened.document, saved.document)
    assert.deepEqual(reopened.document.cards.map(c => c.id), ['note', 'spare'])
    assert.deepEqual(reopened.document.edges, [])
    assert.ok(!JSON.stringify(reopened.document).includes(original.id))
  } else {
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
    assert.equal((await data(await admin.get(files + selected.file_id))).usage_status, 'in_use')
  }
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
  assert.deepEqual(provider.calls, [])
  console.log(paired, 'deleted, provider calls', provider.calls.length)
} finally {
  await browser.close()
  provider?.close()
  await admin.dispose()
}
