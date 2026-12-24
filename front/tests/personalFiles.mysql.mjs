// 使用 fileMedia.mysql.mjs 同款隔离环境，所有样本经应用公开入口创建。
import { writeFile, rename } from 'node:fs/promises'
import { openCardList, openSummaryMenu } from './generationCanvasWorkbench.browser-helpers.mjs'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { chromium } from 'playwright'

const { SYNTH_GRANTS: grants, S12A_FRONT: web, S12A_API: backend } = process.env
assert.match(web, /^http:\/\/127\.0\.0\.1:412\d{2}$/)
assert.match(backend, /^http:\/\/127\.0\.0\.1:512\d{2}$/)
assert.match(grants ?? '', /^(?:\/private)?\/tmp\/(?:s12a-env\/)?t\d{2}\.\w+\/grants\.json$/)
const studio = backend + '/api/v1/studio'
const files = studio + '/files'
const run = randomUUID().slice(0, 8)
const browser = await chromium.launch()
const page = await browser.newPage({ locale: 'zh-CN', extraHTTPHeaders: { 'X-Synth-User': 'operator' } })
page.setDefaultTimeout(12000)
await page.addInitScript(url => { window.__ENV = { BACKEND_URL: url } }, backend)
const button = name => page.getByRole('button', { name, exact: true })
async function data(res) {
  assert.ok(res.ok(), await res.text())
  return (await res.json()).data
}
async function upload(name, color, canvas = false) {
  const buffer = execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=' + color + ':s=96x64', '-frames:v', '1', '-f', 'image2pipe', '-c:v', 'png', 'pipe:1'])
  const file = { name, mimeType: 'image/png', buffer }
  if (!canvas) await button('上传文件').click({ trial: true })
  const response = page.waitForResponse(res => res.url() === files + '/upload' && res.request().method() === 'POST')
  if (canvas) await page.getByLabel('上传媒体文件', { exact: true }).setInputFiles(file)
  else {
    const chooser = page.waitForEvent('filechooser')
    await button('上传文件').press('Enter')
    await (await chooser).setFiles(file)
  }
  const { id, name: displayName } = await data(await response)
  if (!canvas) await page.getByRole('article', { name: displayName, exact: true }).filter({ hasText: id.slice(0, 8) }).waitFor()
  return { name: displayName, id, buffer }
}
async function reopen({ name, id, buffer }) {
  await page.goto(web + '/files')
  const detail = await data(await page.request.get(files + '/' + id))
  assert.deepEqual(detail.projects, {})
  const card = page.getByRole('article', { name, exact: true }).filter({ hasText: id.slice(0, 8) })
  await card.getByRole('button', { name: '预览' + name }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByText('#' + id, { exact: true }).waitFor()
  const src = await dialog.locator('img').getAttribute('src')
  assert.equal(src, files + '/' + id + '/download')
  assert.deepEqual(await (await page.request.get(src)).body(), buffer)
}
try {
  await data(await page.request.post(studio + '/projects', { headers: { 'X-Synth-User': 'admin' }, data: { id: run, name: run, style: '真人都市' } }))
  await writeFile(grants + '.new', JSON.stringify({ default: { operator: { [run]: 'operate' } } }))
  await rename(grants + '.new', grants)
  await page.goto(web + '/projects/' + run + '?tab=files')
  await button('上传文件').waitFor()
  await page.goto(web + '/files')
  await button('批量管理').waitFor()
  assert.equal(await button('上传文件').count(), 1)
  const personal = await upload(run + '.png', 'blue')
  await reopen(personal)
  await page.goto(web + '/canvases')
  await page.getByRole('button', { name: /新建画布/ }).click()
  await page.waitForURL(/\/canvases\/[^/]+$/)
  const canvasUrl = page.url()
  const canvasApi = studio + '/generation-canvases/' + canvasUrl.split('/').at(-1)
  await openCardList(page)
  await button('图片卡').click()
  const artwork = await upload(run + '-canvas.png', 'red', true)
  const saved = page.getByRole('status').filter({ hasText: '已保存' })
  await saved.waitFor()
  const canvas = await data(await page.request.get(canvasApi))
  assert.equal(canvas.document.cards[0].file_id, artwork.id)
  await reopen(artwork)
  console.log('personal and free canvas bytes OK')
  await page.goto(web + '/files')
  const different = await upload(run + '.png', 'green')
  const identical = await upload(run + '.png', 'blue')
  const copies = [personal, different, identical]
  assert.equal(new Set(copies.map(item => item.id)).size, 3)
  assert.equal(new Set(copies.map(item => item.name)).size, 1)
  assert.deepEqual(personal.buffer, identical.buffer)
  assert.notDeepEqual(personal.buffer, different.buffer)
  for (const item of copies) await reopen(item)
  async function checkPrivacy() {
    for (const headers of [{ 'X-Synth-User': 'reader' }, { 'X-Synth-Tenant': 'other', 'X-Synth-User': 'operator' }]) {
      const stranger = await browser.newPage({ locale: 'zh-CN', extraHTTPHeaders: headers })
      await stranger.addInitScript(url => { window.__ENV = { BACKEND_URL: url } }, backend)
      await stranger.goto(web + '/files')
      await stranger.getByText('暂无文件', { exact: true }).waitFor({ timeout: 10000 })
      const list = await data(await stranger.request.get(files))
      assert.equal(list.pagination.total, 0)
      for (const item of [...copies, artwork]) {
        for (const path of ['', '/download', '/thumbnail']) {
          const response = await stranger.request.get(files + '/' + item.id + path, { maxRedirects: 0 })
          assert.equal(response.status(), 404)
        }
      }
      await stranger.close()
    }
  }
  await checkPrivacy()
  console.log('distinct originals and restricted access OK')
  await page.goto(canvasUrl)
  const card = page.locator('[data-card-id="' + canvas.document.cards[0].id + '"]')
  await openSummaryMenu(card)
  await card.getByRole('button', { name: '删除卡片', exact: true }).press('Enter')
  await button('确认删除').click()
  await card.waitFor({ state: 'detached' })
  await saved.waitFor()
  const cleared = await data(await page.request.get(canvasApi))
  assert.deepEqual(cleared.document.cards, [])
  await reopen(artwork)
  await checkPrivacy()
  console.log('personal access survives card removal', run, artwork.id)
} finally {
  await browser.close()
}
