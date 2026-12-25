import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile, writeFile, rename } from 'node:fs/promises'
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
const browser = await chromium.launch()
const page = await browser.newPage({ locale: 'zh-CN' })
page.setDefaultTimeout(7000)
await page.addInitScript(url => { window.__ENV = { BACKEND_URL: url } }, backend)
const other = id + '-B'
const sample = execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=red:s=64x64', '-frames:v', '1', '-f', 'image2pipe', '-c:v', 'png', '-'])
async function upload(name) {
  const item = await data(await client.post(files + '/upload', { multipart: {
    project_id: id, file: { name: name + '.png', mimeType: 'image/png', buffer: sample },
  } }))
  return item.id
}
const button = name => page.getByRole('button', { name, exact: true })
const search = page.getByLabel('搜索文件名或标签')
async function chooseProject(project) {
  await button('筛选位置').click()
  await page.getByRole('combobox', { name: '按项目筛选' }).fill(project + ' · ' + project)
  await page.locator('.ant-select-item-option-content:visible').filter({ hasText: project }).first().click()
  await button('筛选位置').click()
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
  const shared = await upload(id)
  console.log({ id, shared })
  await data(await client.put(files + '/' + shared + '/projects/' + other + '?request_id=' + randomUUID()))
  await upload(id + '仅甲')
  await page.goto(web + '/files')
  await chooseProject(id)
  await page.getByText('已显示全部 2 个文件').waitFor()
  // Slow only the upload body. Both reads and writes still use the actual server.
  const network = await page.context().newCDPSession(page)
  await network.send('Network.enable')
  await network.send('Network.emulateNetworkConditions', {
    offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: 24576,
  })
  const buffer = execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=1024x1024', '-frames:v', '1', '-f', 'image2pipe', '-c:v', 'png', '-'])
  let uploaded = false
  const completed = page.waitForResponse(res => res.url().endsWith(files + '/upload'), { timeout: 30000 }).then(res => { uploaded = true; return res })
  await page.locator('input[type=file]').first().setInputFiles({ name: 'personal.png', mimeType: 'image/png', buffer })
  await chooseProject(other)
  await page.getByText('已显示全部 1 个文件').waitFor()
  await button('批量管理').click()
  await button('选择已加载文件').click()
  await page.getByText('已选 1 项').waitFor()
  assert.equal(uploaded, false, 'selection must precede upload completion')
  assert.ok((await completed).ok())
  await network.detach()
  await button('上传文件').waitFor()
  await page.waitForLoadState('networkidle')
  await page.getByText('已显示全部 1 个文件').waitFor()
  await page.getByText('已选 1 项').waitFor()
  await button('清除筛选').click()
  await button('批量管理').waitFor()
  assert.equal(await page.getByRole('checkbox').count(), 0)

  const ids = [shared]
  while (ids.length < 49) ids.push(await upload(id))
  const canvas = await place(id, id + '-chapter', 1, [...ids, shared])
  await place(other, other + '-chapter', 1, [shared])
  const detail = await get(files + '/' + shared)
  assert.equal(detail.usage_count, 3)
  assert.deepEqual(Object.keys(detail.projects).sort(), [id, other])
  const query = files + '?canvas_id=' + canvas + '&order=name&q=' + id + '&page_size=24'
  const expected = [...ids].sort()
  for (const scope of ['', '&project_id=' + id]) {
    for (let index = 0; index < 4; index++) {
      const result = await get(query + scope + '&page=' + (index + 1))
      assert.equal(result.pagination.total, 49)
      assert.deepEqual(result.items.map(item => item.id), expected.slice(index * 24, index * 24 + 24))
    }
  }
  const saved = await readFile(grants)
  const reader = await request.newContext({ baseURL: backend, extraHTTPHeaders: { 'X-Synth-User': 'reader' } })
  try {
    await writeFile(grants + '.new', JSON.stringify({ default: { reader: { [other]: 'read' } } }))
    await rename(grants + '.new', grants)
    const [hidden, allowed, visible] = await Promise.all([
      reader.get(query).then(data), reader.get(files + '?q=' + id).then(data), get(query),
    ])
    assert.equal(hidden.pagination.total, 0)
    assert.equal(visible.pagination.total, 49)
    assert.deepEqual(allowed.items.map(item => item.id), [shared])
    assert.equal((await data(await reader.get(files + '/' + shared))).visible_usage_count, 1)
  } finally {
    await writeFile(grants + '.new', saved)
    await rename(grants + '.new', grants)
    await reader.dispose()
  }
  for (const global of [true, false]) {
    await page.goto(web + (global ? '/files' : '/projects/' + id + '?tab=files'))
    await button('筛选位置').click()
    await page.getByRole('combobox', { name: '按画布筛选' }).fill(canvas)
    await page.locator('.ant-select-item-option-content:visible').filter({ hasText: canvas }).first().click()
    await button('筛选位置').click()
    const downloads = new Set()
    const track = request => {
      if (request.url().endsWith('/download')) downloads.add(request.url())
    }
    page.on('request', track)
    await search.fill(id)
    await search.press('Enter')
    await page.getByText('已找到 24 项 · 已检查 24 项').waitFor()
    await button(global ? '批量管理' : '批量选择').click()
    await button('选择已加载文件').click()
    await button('继续检索').click()
    await page.getByText('已找到 48 项 · 已检查 48 项').waitFor()
    await button('继续检索').click()
    const end = page.getByText('已显示全部 49 个文件')
    await end.scrollIntoViewIfNeeded()
    const previews = button('预览' + id)
    await previews.last().waitFor()
    assert.ok(await previews.count() < 49)
    assert.ok(downloads.size < 49)
    page.off('request', track)
    const last = previews.last()
    await last.focus()
    await last.press('Enter')
    const dialog = page.getByRole('dialog')
    const image = dialog.getByRole('img', { name: id, exact: true })
    const src = await image.evaluate(async element => { await element.decode(); return element.src })
    const lastId = new URL(src).pathname.split('/').at(-2)
    const result = await get(files + '?canvas_id=' + canvas + '&order=updated_at&is_desc=true&page=3&page_size=24')
    assert.equal(lastId, result.items[0].id)
    assert.deepEqual(await (await client.get(src)).body(), sample)
    await page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'hidden' })
    await page.waitForFunction(el => document.activeElement === el, await last.elementHandle())
    await end.waitFor()
    if (global) {
      await page.getByText('已选 24 项').waitFor()
      await page.context().setOffline(true)
      await page.getByRole('button', { name: /刷新/ }).click()
      await page.getByText('刷新文件失败，仍显示上次结果').waitFor()
      assert.equal(await previews.count(), 0)
      assert.ok(await button('选择已加载文件').isDisabled())
      await page.context().setOffline(false)
      await page.getByRole('button', { name: /重\s*试/ }).click()
      await page.getByText('已找到 24 项 · 已检查 24 项').waitFor()
    } else {
      await button('批量下载（24）').waitFor()
    }
    const oldRead = page.waitForRequest(request => request.url().includes(files + '?') && request.url().includes(canvas))
    await search.fill(id + '-absent')
    await search.press('Enter')
    await oldRead
    await button('清除筛选').click()
    await page.getByText(/已加载 .*共 .* 个文件/).waitFor()
    await page.waitForLoadState('networkidle')
    await button('预览' + id).first().waitFor()
    await button(global ? '批量管理' : '批量选择').waitFor()
    assert.equal(await search.inputValue(), '')
  }
} catch (error) {
  console.error((await page.locator('body').innerText()).slice(0, 600))
  throw error
} finally {
  await browser.close()
  await client.dispose()
}
