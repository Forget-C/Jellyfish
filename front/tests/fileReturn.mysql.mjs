import { execFileSync, spawn } from 'node:child_process'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, readFile, writeFile, rename } from 'node:fs/promises'
import { createImageProvider, generateImages } from './fileGeneration.helpers.mjs'
import { chromium, request } from 'playwright'

const { SYNTH_GRANTS: grants, S12A_FRONT: web, S12A_API: backend } = process.env
assert.match(web, /^http:\/\/127\.0\.0\.1:412\d{2}$/)
assert.match(backend, /^http:\/\/127\.0\.0\.1:512\d{2}$/)
assert.match(grants ?? '', /^(?:\/private)?\/tmp\/(?:s12a-env\/)?t\d{2}\.\w+\/grants\.json$/)
const studio = '/api/v1/studio'
const files = studio + '/files'
const id = randomUUID().slice(0, 8)
const client = await request.newContext({ baseURL: backend })
async function data(res) {
  assert.ok(res.ok(), await res.text())
  return (await res.json()).data
}
const post = (path, body) => client.post(path, { data: body }).then(data)
const get = path => client.get(path).then(data)
// Playwright's default focus emulation keeps background tabs active.
const profile = await mkdtemp(grants + '.chromium-')
const proc = spawn(chromium.executablePath(), ['--headless', '--window-size=1440,900', '--no-first-run', '--lang=zh-CN',
  '--user-data-dir=' + profile, '--remote-debugging-port=0', 'about:blank'])
let endpoint
for await (const line of proc.stderr) {
  endpoint = line.toString().match(/DevTools listening on (ws:\/\/127[.]0[.]0[.]1:\d+\/[^\s]+)/)?.[1]
  if (endpoint) break
}
const browser = await chromium.connectOverCDP(endpoint, { noDefaults: true })
const context = browser.contexts()[0]
const page = context.pages()[0]
await page.addInitScript(() => localStorage.setItem('jellyfish_language', 'zh-CN'))
page.setDefaultTimeout(12000)
const sample = execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=red:s=64x64', '-frames:v', '1', '-f', 'image2pipe', '-c:v', 'png', '-'])
async function upload(name) {
  const item = await data(await client.post(files + '/upload', { multipart: {
    project_id: id, file: { name: name + '.png', mimeType: 'image/png', buffer: sample },
  } }))
  return item.id
}
const button = name => page.getByRole('button', { name, exact: true })
const search = page.getByLabel('搜索文件名或标签')
const actor = studio + '/entities/actor'
const modal = page.getByRole('dialog')
const link = modal.getByRole('link', { name: /演员/ })
const focused = locator => page.waitForFunction(el => document.activeElement === el, locator)
async function popup(trigger) {
  const [target] = await Promise.all([page.waitForEvent('popup'), trigger.press('Enter')])
  await target.bringToFront()
  return target
}
const saved = await readFile(grants)
async function grant(value) {
  await writeFile(grants + '.next', value)
  await rename(grants + '.next', grants)
}
let provider
try {
  await post(studio + '/projects', { id, name: id, style: '真人都市' })
  const file = await upload(id)
  console.log(id, file)
  await post(actor, { id, name: id, project_id: id })
  const image = await post(actor + '/' + id + '/images', { file_id: file })
  await page.waitForTimeout(1100) // 上传时间按秒排序，保证目标落在第二页。
  const twin = await upload(id)
  assert.notEqual(twin, file)
  await page.waitForTimeout(1100)
  for (let i = 0; i < 24; i++) await upload(id + i)
  await page.goto(web + '/projects/' + id + '?tab=files')
  await search.fill(id)
  await search.press('Enter')
  await button('继续检索').press('Enter')
  await page.getByText('已显示全部 26 个文件').scrollIntoViewIfNeeded()
  const cell = key => page.locator('[data-file-id="' + key + '"]')
  const preview = cell(file).getByRole('button', { name: '预览' + id, exact: true })
  assert.equal(await button('预览' + id).count(), 2)
  await button('批量选择').click()
  await cell(twin).getByRole('checkbox').check()
  await preview.focus()
  const position = (await preview.boundingBox()).y
  await preview.press('Enter')
  await modal.getByText('#' + file, { exact: true }).waitFor()
  const project = modal.getByRole('link', { name: id, exact: true })
  const projectTab = await popup(project)
  await projectTab.waitForURL(web + '/projects/' + id + '?tab=files')
  await projectTab.getByLabel('搜索文件名或标签').waitFor()
  await projectTab.close()
  await page.bringToFront()
  await focused(await project.elementHandle())
  await page.keyboard.press('Escape')
  await modal.waitFor({ state: 'hidden' })
  await focused(await preview.elementHandle())
  assert.equal(await search.inputValue(), id)
  assert.ok(Math.abs((await preview.boundingBox()).y - position) < 2)
  assert.ok(await cell(twin).getByRole('checkbox').isChecked())
  assert.equal(await cell(file).getByRole('checkbox').isChecked(), false)
  await button('批量下载（1）').waitFor()
  await preview.press('Enter')
  const asset = await popup(link)
  await asset.getByRole('button', { name: '预览正面图片 ' + image.id, pressed: true, exact: true }).waitFor()
  assert.ok(await page.evaluate(() => document.hidden))
  await data(await client.patch(actor + '/' + id, { data: { name: 'renamed-' + id, expected_settings: { name: id } } }))
  await asset.close()
  await page.bringToFront()

  await link.filter({ hasText: 'renamed-' }).waitFor()
  await focused(await link.elementHandle())
  const renamed = await popup(link)
  await renamed.getByRole('button', { name: '预览正面图片 ' + image.id, pressed: true, exact: true }).waitFor()
  const removedPhotoPath = actor + '/' + id + '/images/' + image.id
  const removedPhotoPathReview = await data(await client.get(removedPhotoPath + '/removal'))
  await data(await client.delete(removedPhotoPath, { params: { review: removedPhotoPathReview.review } }))
  const impact = await get(actor + '/' + id + '/removal')
  assert.equal(impact.roles.length, 0)
  assert.equal(impact.blockers.length, 0)
  await data(await client.delete(actor + '/' + id, { params: { review: impact.review } }))
  await post(actor, { id: id + '-new', name: 'renamed-' + id, project_id: id })
  const [missing] = await Promise.all([
    renamed.waitForResponse(r => r.url() === backend + actor + '/' + id), renamed.reload(),
  ])
  assert.equal(missing.status(), 404)
  assert.equal(await renamed.getByRole('button', { name: /预览正面图片/ }).count(), 0)
  assert.equal((await get(actor + '/' + id + '-new')).name, 'renamed-' + id)
  await renamed.close()
  await page.bringToFront()
  await modal.getByText('未使用 · 0 处').waitFor()
  assert.equal(await link.count(), 0)
  await focused(await modal.getByText('当前可见范围', { exact: true }).locator('..').elementHandle())
  const tab = await context.newPage()
  await context.setOffline(true)
  await tab.close()
  await page.bringToFront()
  await modal.getByText('无法读取文件详情').waitFor()
  assert.equal(await modal.getByRole('button', { name: '删除文件' }).count(), 0)
  await context.setOffline(false)
  await modal.getByRole('button', { name: /重\s*试/ }).press('Enter')
  await modal.getByText('未使用 · 0 处').waitFor()
  const original = await get(files + '?project_id=' + id + '&page=2&page_size=24&order=updated_at&is_desc=true')
  assert.equal(original.items.at(-1).id, file)
  const next = cell(twin).getByRole('button', { name: '预览' + id, exact: true })
  const away = await context.newPage()
  await data(await client.delete(files + '/' + file + '/projects/' + id + '?request_id=' + randomUUID()))
  await away.close()
  await page.bringToFront()
  await modal.getByText('文件不可用或不属于当前项目').waitFor()
  await page.keyboard.press('Escape')
  await modal.waitFor({ state: 'hidden' })
  await page.getByText('已显示全部 25 个文件').waitFor()
  await focused(await next.elementHandle())
  assert.equal(await search.inputValue(), id)
  assert.equal(await preview.count(), 0)
  provider = await createImageProvider(client)
  const chapter = id + '-chapter'
  await post(studio + '/chapters', { id: chapter, project_id: id, index: 1, title: chapter, raw_text: '开场。' })
  const { url, path } = await generateImages({ client, web, page, id, chapter, modelId: provider.id })
  const query = '?project_id=' + id
  const before = await get(path + '/runtime' + query)
  const generated = await get(files + '/' + before.current_outputs.m[0].file_id)
  console.log(generated.name, generated.id, generated.generation_task_id, url)
  await page.waitForTimeout(1100)
  for (let i = 0; i < 24; i++) await upload(generated.name + '-' + i)
  await page.goto(web + '/files')
  await button('筛选位置').press('Enter')
  await page.getByRole('combobox', { name: '按项目筛选' }).fill(id + ' · ' + id)
  await page.locator('.ant-select-item-option-content:visible').filter({ hasText: id }).first().click()
  await button('筛选位置').press('Enter')
  await search.fill(generated.name)
  await search.press('Enter')
  await button('继续检索').press('Enter')
  await page.getByText(/已显示全部 .* 个文件/).scrollIntoViewIfNeeded()
  const generatedButton = button('预览' + generated.name)
  await generatedButton.focus()
  const top = (await generatedButton.boundingBox()).y
  await page.keyboard.press('Enter')
  await modal.getByText('#' + generated.id, { exact: true }).waitFor()
  const card = modal.getByRole('link', { name: /当前输出/ })
  const canvas = await popup(card)
  await canvas.waitForURL(url + '?card=m')
  const editor = canvas.locator('.wb-details:visible')
  await editor.getByLabel('管理候选与采用', { exact: true }).press('Enter')
  await editor.getByText('运行状态与正式输出', { exact: true }).press('Enter')
  await canvas.getByRole('region', { name: '当前正式输出', exact: true }).locator('img[src*="' + generated.id + '"]:visible').first().waitFor({ timeout: 10000 })
  await canvas.close()
  await page.bringToFront()
  await focused(await card.elementHandle())
  const task = button('查看生成任务')
  await task.press('Enter')
  const result = page.getByRole('dialog', { name: '任务结果' })
  await result.getByText(new RegExp(generated.generation_task_id)).waitFor()
  await page.keyboard.press('Escape')
  await result.waitFor({ state: 'hidden' })
  await focused(await task.elementHandle())
  await page.keyboard.press('Escape')
  await modal.waitFor({ state: 'hidden' })
  await focused(await generatedButton.elementHandle())
  assert.equal(await search.inputValue(), generated.name)
  assert.ok(Math.abs((await generatedButton.boundingBox()).y - top) < 2)
  assert.deepEqual((await get(path + '/runtime' + query)).current_outputs, before.current_outputs)
  const other = id + '-shared'
  await post(studio + '/projects', { id: other, name: other, style: '真人都市' })
  const detailPath = files + '/' + generated.id
  await data(await client.put(detailPath + '/projects/' + other + '?request_id=' + randomUUID()))
  const headers = { 'X-Synth-User': 'reader' }
  await grant(JSON.stringify({ default: { reader: { [id]: 'read', [other]: 'read' } } }))
  await context.setExtraHTTPHeaders(headers)
  await page.goto(web + "/projects/" + other + "?tab=files")
  await generatedButton.press('Enter')
  await card.waitFor()
  // 文件仍可通过乙读取，但打开原链接时必须按甲的当前权限重新核对。
  await grant(JSON.stringify({ default: { reader: { [other]: 'read' } } }))
  const [blocked, hidden] = await Promise.all([
    context.waitForEvent('response', r => r.url() === backend + path + query), popup(card),
  ])
  assert.equal(blocked.status(), 403)
  await hidden.getByRole('alert').first().waitFor()
  for (const secret of [chapter, '红蓝两色', generated.generation_task_id]) {
    assert.ok(!(await blocked.text()).includes(secret))
    assert.ok(!(await hidden.locator('body').innerText()).includes(secret))
  }
  const response = page.waitForResponse(r => r.url().endsWith(detailPath))
  await hidden.close()
  await page.bringToFront()
  const limited = await data(await response)
  assert.deepEqual(Object.keys(limited.projects), [other])
  assert.equal(limited.generation_task_id, null)
  await card.waitFor({ state: 'hidden' })
  assert.ok(!(await modal.innerText()).includes(generated.generation_task_id))
  assert.equal((await client.get(path + query, { headers })).status(), 403)
  assert.equal((await client.get('/api/v1/film/tasks/' + generated.generation_task_id + '/result', { headers })).status(), 404)
  await page.keyboard.press("Escape")
  await modal.waitFor({ state: "hidden" })
  assert.equal(await page.getByText("使用中", { exact: true }).count(), 0)
  assert.deepEqual((await get(path + '/runtime' + query)).current_outputs, before.current_outputs)
  assert.equal(provider.calls.length, 1)
  console.log('项目与演员、卡片、结果及失权返回通过', { twin, other, calls: provider.calls.length })
} catch (error) {
  console.error((await page.locator('body').innerText()).slice(-600))
  throw error
} finally {
  await grant(saved)
  provider?.close()
  proc.kill()
  await browser.close()
  await client.dispose()
}
