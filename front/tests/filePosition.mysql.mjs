import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { writeFile, rename } from 'node:fs/promises'
import { chromium, request } from 'playwright'

const { SYNTH_GRANTS: grants, S12A_FRONT: web, S12A_API: backend } = process.env
assert.match(web, /^http:\/\/127\.0\.0\.1:412\d{2}$/)
assert.match(backend, /^http:\/\/127\.0\.0\.1:512\d{2}$/)
assert.match(grants ?? '', /^(?:\/private)?\/tmp\/(?:s12a-env\/)?t\d{2}\.\w+\/grants\.json$/)
const studio = '/api/v1/studio'
const files = studio + '/files'
const id = randomUUID().slice(0, 8)
const chapter = id + '-chapter'
const client = await request.newContext({ baseURL: backend })
async function data(res) {
  assert.ok(res.ok(), await res.text())
  return (await res.json()).data
}
const post = (path, body) => client.post(path, { data: body }).then(data)
const get = path => client.get(path).then(data)
const browser = await chromium.launch()
const page = await browser.newPage({ locale: 'zh-CN' })
page.setDefaultTimeout(15000)
await page.addInitScript(url => { window.__ENV = { BACKEND_URL: url } }, backend)
const other = id + '-B'
const second = chapter + '-2'
const query = '?project_id=' + id
const sample = execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=red:s=64x64', '-frames:v', '1', '-f', 'image2pipe', '-c:v', 'png', '-'])
async function upload(name) {
  const item = await data(await client.post(files + '/upload', { multipart: {
    project_id: id, file: { name: name + '.png', mimeType: 'image/png', buffer: sample },
  } }))
  return item.id
}
async function place(project, target, index, ids) {
  await post(studio + '/chapters', { id: target, project_id: project, index, title: id, raw_text: '开场。' })
  const scope = '?project_id=' + project
  return addCanvas(target, scope, ids)
}
async function addCanvas(target, scope, ids) {
  const canvas = await post(studio + '/chapters/' + target + '/canvases' + scope + '&request_id=' + randomUUID())
  const path = studio + '/generation-canvases/' + canvas.id + scope
  const cards = ids.map((file_id, i) => ({ id: 'sample' + i, type: 'content.image', file_id }))
  await data(await client.put(path, { data: { request_id: randomUUID(), expected_revision: canvas.revision,
    document: { ...canvas.document, name: id, cards: [...canvas.document.cards, ...cards] } } }))
  return canvas.id
}
try {
  for (const project of [id, other]) await post(studio + '/projects', { id: project, name: project, style: '真人都市' })
  const shared = await upload(id + '共用')
  const one = await upload(id + '唯一')
  const unused = await upload(id)
  await data(await client.put(files + '/' + shared + '/projects/' + other + '?request_id=' + randomUUID()))
  const first = await place(id, chapter, 1, [shared, one])
  const next = await place(id, second, 2, [shared])
  const twin = await addCanvas(chapter, query, [one])
  const hidden = await place(other, other + '-chapter', 1, [shared])
  console.log({ id, shared, one, unused, first, next, hidden })
  const matches = async suffix => (await get(files + query + suffix)).items.map(item => item.id).sort()
  assert.deepEqual(await matches('&chapter_id=' + chapter + '&canvas_id=' + first), [shared, one].sort())
  assert.deepEqual(await matches('&canvas_id=' + twin), [one])
  assert.deepEqual(await matches('&chapter_id=' + second + '&canvas_id=' + first), [])
  assert.deepEqual(await matches('&canvas_id=' + hidden), [])
  assert.deepEqual(await matches('&chapter_id=' + second), [shared])
  assert.deepEqual(await matches('&chapter_title=' + id), [shared, one].sort())
  const reader = await request.newContext({ baseURL: backend, extraHTTPHeaders: { 'X-Synth-User': 'reader' } })
  async function authorize(allowed) {
    await writeFile(grants + '.new', JSON.stringify({ default: { reader: allowed ? { [id]: 'read' } : {} } }))
    await rename(grants + '.new', grants)
  }
  await authorize(true)
  const positions = () => reader.get(files + '/filters/positions').then(data)
  const options = await positions()
  assert.deepEqual(options.projects.map(p => p.id), [id])
  assert.deepEqual(options.chapters.map(c => c.id), [chapter, second])
  assert.deepEqual(options.canvases.map(c => c.id).sort(), [first, next, twin].sort())
  assert.ok(!JSON.stringify(options).includes(hidden))
  assert.equal((await data(await reader.get(files + '?canvas_id=' + hidden))).pagination.total, 0)
  await authorize(false)
  assert.deepEqual(await positions(), { projects: [], chapters: [], canvases: [] })
  assert.equal((await data(await reader.get(files + '?chapter_id=' + chapter))).pagination.total, 0)
  await reader.dispose()
  const button = name => page.getByRole('button', { name, exact: true })
  async function choose(label, key) {
    const box = page.getByRole('combobox', { name: label, exact: true })
    await box.fill(key)
    await page.locator('.ant-select-item-option-content:visible').filter({ hasText: key }).first().click()
  }
  for (const global of [true, false]) {
    await page.goto(web + (global ? '/files' : '/projects/' + id + '?tab=files'))
    await button('筛选位置').click()
    if (global) await choose('按项目筛选', id + ' · ' + id)
    else assert.equal(await page.getByRole('combobox', { name: '按项目筛选' }).count(), 0)
    await choose('按章节精确筛选', second)
    await choose('按画布筛选', next)
    await page.setViewportSize({ width: 390, height: 844 })
    await page.waitForFunction(() => document.documentElement.scrollWidth <= innerWidth)
    await page.setViewportSize({ width: 1280, height: 720 })
    await button('筛选位置').click()
    await page.getByText('已显示全部 1 个文件').waitFor()
    await page.getByRole('button', { name: new RegExp('预览' + id + '共用') }).first().waitFor()
    assert.equal(await page.getByText(new RegExp(id + '唯一')).count(), 0)
    await button('清除筛选').click()
    await page.getByRole('button', { name: new RegExp('预览' + id + '唯一') }).first().waitFor()
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  }
  const path = studio + '/chapters/' + second
  const target = path + '/canvases/' + next
  const canvasState = () => get(studio + '/generation-canvases/' + next + query)
  await data(await client.patch(target + '/name' + query, { data: {
    name: '新画布' + id, expected_revision: (await canvasState()).revision,
  } }))
  await data(await client.patch(path, { data: {
    title: '新章节' + id, expected_basis_version: (await get(path)).basis_version,
  } }))
  assert.deepEqual(await matches('&chapter_id=' + second + '&canvas_id=' + next), [shared])
  await page.reload()
  await button('筛选位置').click()
  await choose('按章节精确筛选', '新章节' + id)
  await choose('按画布筛选', '新画布' + id)
  await page.getByText('已显示全部 1 个文件').waitFor()
  await data(await client.delete(target + query + '&expected_revision=' + (await canvasState()).revision))
  assert.deepEqual(await matches('&canvas_id=' + next), [])
  assert.ok(!JSON.stringify(await get(files + '/filters/positions' + query)).includes(next))
} finally {
  await browser.close()
  await client.dispose()
}
