// 先用 ab4fd668d API/Worker 跑 fileLegacy.mysql.mjs seed，同库同桶换当前 API/Worker 后执行本文件。
// --current 仅创建本轮隔离样本，跳过旧版预置数据。
import { createImageProvider, generateImages } from './fileGeneration.helpers.mjs'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile, writeFile, rename } from 'node:fs/promises'
import { createServer } from 'node:http'
import { chromium, request } from 'playwright'
import { openCanvasCard, openCardList, closeCanvasDetails, openSummaryMenu } from './generationCanvasWorkbench.browser-helpers.mjs'

const { SYNTH_GRANTS: grants, S12A_FRONT: web, S12A_API: baseURL } = process.env
assert.match(web, /^http:\/\/127\.0\.0\.1:412\d{2}$/)
assert.match(baseURL, /^http:\/\/127\.0\.0\.1:512\d{2}$/)
assert.match(grants, /^(?:\/private)?\/tmp\/(?:s12a-env\/)?t\d{2}\.\w+\/grants\.json$/)
const old = process.argv.includes('--current') ? null : JSON.parse(await readFile(grants + '.samples'))
if (old) assert.ok(old.providerPort > 1024)
// 旧 Worker 退出后继续监听唯一注册的提供方地址，意外请求计数并拒绝。
let sourceProvider
const calls = []
const provider = createServer((req, res) => {
  calls.push(req.url)
  res.writeHead(503).end()
})
const studio = '/api/v1/studio'
const files = studio + '/files'
const client = await request.newContext({ baseURL })
const observer = await request.newContext({ baseURL })
async function data(res) {
  assert.ok(res.ok(), await res.text())
  return (await res.json()).data
}
const get = path => observer.get(path).then(data)
const post = (path, body) => client.post(studio + path, { data: body }).then(data)
const browser = await chromium.launch()
const page = await browser.newPage({ locale: 'zh-CN' })
page.setDefaultTimeout(12000)
const button = name => page.getByRole('button', { name, exact: true })
const modal = page.getByRole('dialog')
const project = id => web + '/projects/' + id + '?tab=files'
async function makeProject() {
  const id = randomUUID().slice(0, 8)
  await post('/projects', { id, name: id, style: '真人都市' })
  await post('/chapters', { id: id + '-chapter', project_id: id, index: 1, title: id, raw_text: '开场。' })
  return id
}

async function journey(legacy) {
  const a = legacy ? old.id : await makeProject()
  const b = await makeProject()
  if (!old) {
    // 仅在甲显式运行一次，给共享前后的任务、历史和同字节原件提供阳性对照。
    sourceProvider = await createImageProvider(client)
    await generateImages({ client, web, page, id: a, chapter: a + '-chapter', modelId: sourceProvider.id })
    assert.equal(sourceProvider.calls.length, 1)
    const tasks = (await get('/api/v1/film/tasks?project_id=' + a)).items
    assert.ok(tasks.length)
    console.log('source tasks', tasks.map(task => task.task_id))
    await post('/entities/character', { id: a, name: a, project_id: a })
  }
  const buffer = old ? Buffer.from(old.bytes[legacy ? 0 : 1], 'base64') : sourceProvider.images[1]
  await page.goto(project(a))
  const name = legacy ? old.street.name : a + '-street'
  if (!legacy) {
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), button('上传文件').click()])
    await chooser.setFiles({ name: name + '.png', mimeType: 'image/png', buffer })
    await button('下载' + name).waitFor()
  }
  await page.reload()
  await button('预览' + name).click()
  const [file] = (await get(files + '?project_id=' + a + '&q=' + name)).items
  if (legacy) assert.equal(file.id, old.street.id)
  const path = files + '/' + file.id
  console.log({ legacy, a, b, file: file.id })
  await modal.getByText('#' + file.id, { exact: true }).first().waitFor()
  async function check(owners, uses) {
    const detail = await get(path)
    assert.deepEqual(Object.keys(detail.projects).sort(), [...owners].sort())
    assert.equal(detail.usage_count, uses.length)
    assert.deepEqual(detail.canvas_locations.map(loc =>
      [loc.project_id, loc.canvas_id, loc.card_id]).sort(), uses.map(loc => [loc.id, loc.canvas, loc.card]).sort())
    for (const scope of ['', a, b]) {
      const list = await get(files + '?q=' + name + (scope ? '&project_id=' + scope : ''))
      assert.deepEqual(list.items.map(item => item.id), !scope || owners.includes(scope) ? [file.id] : [])
    }
    assert.deepEqual(await (await observer.get(path + '/download')).body(), buffer)
    assert.deepEqual(calls, [])
    console.log('verified', owners, uses.map(loc => loc.card))
  }
  await check([a], [])
  const reader = { headers: { 'X-Synth-User': 'reader' } }
  if (!old) {
    await writeFile(grants + '.new', JSON.stringify({ default: { reader: { [a]: 'read' } } }))
    await rename(grants + '.new', grants)
    assert.deepEqual(await (await observer.get(path + '/download', reader)).body(), buffer)
  }
  await page.goto(web + '/files')
  await button('预览' + name).click()
  await modal.getByLabel('目标项目', { exact: true }).selectOption(b)
  await button('确认加入项目').click()
  await modal.getByText('已加入项目').waitFor()
  const duplicate = path + '/projects/' + b + '?request_id=' + randomUUID()
  assert.equal(await data(await client.put(duplicate)), false)
  assert.equal(await data(await client.put(duplicate)), false)
  await check([a, b], [])
  if (!old) {
    const visible = await data(await observer.get(path, reader))
    assert.deepEqual(Object.keys(visible.projects), [a])
    assert.equal((await client.delete(path + '?project_id=' + a)).status(), 409)
  }
  const first = await select(a)
  assert.equal((await client.delete(path + '/projects/' + a + '?request_id=' + randomUUID())).status(), 409)
  await check([a, b], [first])
  for (const collection of [studio + '/entities/character', studio + '/chapters/' + b + '-chapter/canvases', '/api/v1/film/tasks']) {
    assert.deepEqual((await get(collection + '?project_id=' + b)).items, [])
  }
  assert.deepEqual((await get(studio + '/chapters?project_id=' + b)).items.map(row => row.id), [b + '-chapter'])
  async function save(canvas) {
    const saved = page.waitForResponse(r => r.request().method() === 'PUT' && r.url().includes(canvas))
    await button('保存画布').click()
    await data(await saved)
  }
  async function select(id) {
    const chapter = id + '-chapter'
    const { id: canvas } = await post('/chapters/' + chapter + '/canvases?project_id=' + id + '&request_id=' + randomUUID())
    const url = web + '/projects/' + id + '/chapters/' + chapter + '/canvases/' + canvas
    await page.goto(url)
    await openCardList(page)
    await button('图片卡').click()
    const card = await page.locator('[data-card-id][data-card-type="content.image"]').getAttribute('data-card-id')
    const edit = await openCanvasCard(page, card)
    await edit.getByRole('button', { name: '从素材中选择', exact: true }).click()
    await button('选用 ' + name).click()
    await save(canvas)
    await page.reload()
    const reopened = await openCanvasCard(page, card)
    await reopened.locator('img[src*="' + file.id + '"]').first().waitFor()
    await closeCanvasDetails(page)
    console.log('selected', url, card)
    return { id, canvas, card, url }
  }
  async function release(loc) {
    await page.goto(loc.url)
    const card = page.locator('[data-card-id="' + loc.card + '"]')
    await openSummaryMenu(card)
    await card.getByRole('button', { name: '删除卡片', exact: true }).press('Enter')
    await button('确认删除').click()
    await card.waitFor({ state: 'detached' })
    await save(loc.canvas)
  }
  const second = await select(b)
  await check([a, b], [first, second])
  // 选用的外部原件不属于画布产物。从文件管理进入乙的用处，返回原预览再转到甲。
  await page.goto(web + '/files')
  const search = page.getByLabel('搜索文件名或标签')
  await search.fill(name)
  await search.press('Enter')
  await button('预览' + name).click()
  for (const loc of [second, first]) {
    await modal.getByText('#' + file.id, { exact: true }).first().waitFor()
    const link = modal.getByRole('link', { name: /卡片持有/ }).filter({ hasText: loc.id })
    const [target] = await Promise.all([page.waitForEvent('popup'), link.press('Enter')])
    await target.waitForURL(loc.url + '?card=' + loc.card)
    await target.locator('.wb-details:visible img[src*="' + file.id + '"]').first().waitFor()
    await target.close()
    await page.bringToFront()
    await link.waitFor()
    assert.equal(await search.inputValue(), name)
  }

  const removal = () => path + '/projects/' + a + '?request_id=' + randomUUID()
  await modal.getByText('使用中 · 2 处', { exact: true }).waitFor()
  await button('从项目移除').click()
  await modal.getByLabel('移除归属的项目').selectOption(a)
  const denied = page.waitForResponse(r => r.request().method() === 'DELETE' && r.url().includes(path + '/projects/' + a))
  await button('确认移除').click()
  assert.equal((await denied).status(), 409)
  await modal.getByText(/本项目仍有使用或保护尚未核清/).waitFor()
  await check([a, b], [first, second])
  if (legacy) {
    await release(second)
    await check([a, b], [first])
  }
  await release(first)
  const remaining = legacy ? [] : [second]
  await check([a, b], remaining)
  if (legacy) {
    // 客户端放弃首次响应，改用原请求号核实回执和当前关系。
    const operation = removal()
    await client.delete(operation)
    assert.deepEqual(await get(operation + '&action=remove'), { changed: true, present: false })
    console.log('receipt', operation)
  } else {
    await page.goto(project(a))
    await button('预览' + name).click()
    await button('从项目移除').click()
    await button('确认移除').click()
    await modal.waitFor({ state: 'hidden' })
  }
  await check([b], remaining)
  if (!old) assert.ok([403, 404].includes((await observer.get(path + '/download', reader)).status()))
  for (const url of [project(b), web + '/files']) {
    await page.goto(url)
    await button('预览' + name).click()
    await modal.getByText('#' + file.id, { exact: true }).first().waitFor()
    await modal.getByRole('link', { name: b, exact: true }).waitFor()
    assert.equal(await modal.getByRole('link', { name: a, exact: true }).count(), 0)
  }
  if (!legacy) {
    await release(second)
    await check([b], [])
    await check([b], [await select(b)])
  }
}
try {
  if (old) await new Promise((resolve, reject) => provider.once('error', reject).listen(old.providerPort, '127.0.0.1', resolve))
  await journey(false)
  if (old) await journey(true)
} finally {
  await browser.close()
  await client.dispose()
  await observer.dispose()
  if (old) provider.close()
  if (sourceProvider) {
    sourceProvider.close()
    console.log('total provider calls including source', sourceProvider.calls.length)
    assert.equal(sourceProvider.calls.length, 1)
  }
  console.log('management', calls)
  assert.deepEqual(calls, [])
}
