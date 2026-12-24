// 隔离环境和受控主体见 backend/tests/support/file_media_access.py。
import { openCanvasSettings } from './generationCanvasWorkbench.browser-helpers.mjs'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { chromium, request } from 'playwright'

const { SYNTH_GRANTS: grants, S12A_FRONT: web, S12A_API: baseURL } = process.env
assert.match(web, /^http:\/\/127\.0\.0\.1:412\d{2}$/)
assert.match(baseURL, /^http:\/\/127\.0\.0\.1:512\d{2}$/)
assert.match(grants, /^(?:\/private)?\/tmp\/(?:s12a-env\/)?(?:t\d{2}\.\w+|s12a\d{2})\/grants\.json$/)
const studio = '/api/v1/studio'
const files = studio + '/files'
const run = randomUUID().slice(0, 8)
const a = run
const admin = await request.newContext({ baseURL })
async function data(response) {
  assert.ok(response.ok(), await response.text())
  return (await response.json()).data
}
const buffer = execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=red:s=96x64', '-frames:v', '1', '-f', 'image2pipe', '-c:v', 'png', 'pipe:1'])
async function upload(name) {
  const file = { name: run + name + '.png', mimeType: 'image/png', buffer }
  return data(await admin.post(files + '/upload', { multipart: { file } }))
}
const browser = await chromium.launch()
try {
  const image = await upload('ordinary')
  const path = files + '/' + image.id
  const unused = async () => (await data(await admin.get(files, {
    params: { q: run, usage_status: 'unused' },
  }))).items.map(item => item.id)
  assert.deepEqual(await unused(), [image.id])
  console.log(run, image.id)
  await data(await admin.post(studio + '/projects', { data: { id: a, name: a, style: '真人都市' } }))
  const context = await browser.newContext({ locale: 'zh-CN' })
  context.setDefaultTimeout(10000)
  await context.addInitScript(url => { window.__ENV = { BACKEND_URL: url } }, baseURL)
  const edit = await context.newPage()
  await edit.goto(web + '/projects/' + a + '?tab=settings')
  const description = edit.getByLabel('项目简介')
  await description.fill(run)
  async function select(label) {
    await edit.getByRole('button', { name: label }).click()
    await edit.getByText('从文件管理选择', { exact: true }).click()
    await edit.getByTitle(image.name, { exact: true }).click()
    await edit.getByRole('dialog').waitFor({ state: 'hidden' })
  }
  const canvases = studio + '/generation-canvases'
  const canvas = await data(await admin.post(canvases, { data: { name: run } }))
  const drawing = await context.newPage()
  await drawing.goto(web + '/canvases/' + canvas.id)
  const settings = await openCanvasSettings(drawing)
  await settings.getByRole('button', { name: '从文件管理选择' }).click()
  await drawing.getByTitle(image.name, { exact: true }).click()
  await settings.getByRole('img', { name: '画布封面预览' }).evaluate(img => img.decode())
  const page = await context.newPage()
  async function checkDraft() {
    await page.goto(web + '/files')
    await page.getByRole('button', { name: '预览' + image.name }).click()
    await page.getByRole('button', { name: '删除文件', exact: true }).click()
    await page.getByRole('button', { name: '确认删除' }).click()
    await page.getByText(/保存或放弃/).waitFor()
    assert.deepEqual(await (await admin.get(path + '/download')).body(), buffer)
  }
  await checkDraft()
  await settings.getByRole('button', { name: '取消', exact: true }).click()
  await settings.waitFor({ state: 'hidden' })
  assert.notEqual((await data(await admin.get(canvases + '/' + canvas.id))).document.cover_file_id, image.id)
  await drawing.close()
  await select('设置封面')
  await checkDraft()
  console.log('canvas and project draft protected', canvas.id)
  const remote = await browser.newPage({ locale: 'zh-CN' })
  remote.setDefaultTimeout(10000)
  await remote.addInitScript(url => { window.__ENV = { BACKEND_URL: url } }, baseURL)
  await remote.goto(web + '/files')
  const open = remote.getByRole('button', { name: '预览' + image.name })
  await open.click()
  await remote.getByRole('button', { name: '删除文件', exact: true }).click()
  await remote.getByRole('button', { name: '确认删除' }).click()
  await remote.getByText(/删除申请已受理/).waitFor()
  assert.equal((await data(await admin.get(path))).deletion_status, 'pending')
  assert.equal((await admin.get(path + '/download')).status(), 410)
  assert.deepEqual(await unused(), [])
  const other = { 'X-Synth-Tenant': 'other' }
  assert.equal((await admin.get(path, { headers: other })).status(), 404)
  assert.equal((await admin.get(path, { headers: { 'X-Synth-User': 'reader' } })).status(), 404)
  assert.ok([404, 409, 410].includes((await admin.put(path + '/projects/' + a + '?request_id=' + randomUUID())).status()))
  const scene = await admin.post(studio + '/entities/scene', {
    data: { id: a, name: a, project_id: a, references: [{ file_id: image.id, role: 'design' }] },
  })
  assert.ok([404, 409, 410].includes(scene.status()), await scene.text())
  const reload = page.waitForResponse(response => response.url().includes(files + '?order='))
  await page.reload()
  await data(await reload)
  assert.equal(await page.getByRole('button', { name: '预览' + image.name }).count(), 0)
  const listed = await data(await admin.get(files + '?q=' + run))
  assert.equal(listed.items.length, 0)
  const neighbor = await data(await admin.post(files + '/upload', { headers: other, multipart: {
    file: { name: run + '.png', mimeType: 'image/png', buffer },
  } }))
  console.log('neighbor', neighbor.id)
  const same = await upload('ordinary')
  assert.notEqual(same.id, image.id)
  console.log('same name', same.id)
  const save = edit.getByRole('button', { name: /保\s*存/ })
  await save.click()
  await edit.getByText(/请重新选择封面/).first().waitFor()
  assert.equal(await description.inputValue(), run)
  await select('更换封面')
  await save.click()
  await edit.getByText('项目已更新').waitFor()
  await edit.reload()
  await edit.getByRole('img', { name: '项目封面预览' }).evaluate(img => img.decode())
  assert.equal(await description.inputValue(), run)
  await remote.getByRole('button', { name: '核对删除进度' }).click()
  await remote.getByText('正在删除', { exact: true }).waitFor()
  await remote.context().setExtraHTTPHeaders({ 'X-Synth-User': 'reader' })
  await remote.getByRole('button', { name: '核对删除进度' }).click()
  await remote.getByText('无法读取文件详情', { exact: true }).waitFor()
  assert.equal(await remote.getByText('文件已删除', { exact: true }).count(), 0)
  await remote.context().setExtraHTTPHeaders({})
  console.log('pending, verify storage before starting Worker')
  if (process.env.S12A_WAIT_WORKER === '1') {
    for (let i = 0; i < 180; i++) {
      if ((await data(await admin.get(path))).deletion_status === 'deleted') break
      await new Promise(resolve => setTimeout(resolve, 1000))
    }
    await remote.getByRole('button', { name: '核对删除进度' }).click()
    await remote.getByText('文件已删除', { exact: true }).waitFor()
    assert.equal((await admin.get(path + '/download')).status(), 410)
    assert.deepEqual(await (await admin.get(files + '/' + same.id + '/download')).body(), buffer)
    assert.deepEqual(await (await admin.get(files + '/' + neighbor.id + '/download', { headers: other })).body(), buffer)
    assert.deepEqual(await unused(), [same.id])
    console.log('unused before, pending, deleted', image.id, [], same.id)
    console.log('deleted, controls readable')
  }
} finally {
  await browser.close()
  await admin.dispose()
}
