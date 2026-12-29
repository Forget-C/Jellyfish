// 复用 file_media_access.py 的隔离环境，另在相同环境的 backend 运行 python -m app.task_worker。
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { writeFile, rename } from 'node:fs/promises'
import { createImageProvider, generateImages } from './fileGeneration.helpers.mjs'
import { chromium, request } from 'playwright'
import { closeCanvasDetails } from './generationCanvasWorkbench.browser-helpers.mjs'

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
let provider
try {
  provider = await createImageProvider(client)
  await post(studio + '/projects', { id, name: id, style: '真人都市' })
  await post(studio + '/chapters', { id: chapter, project_id: id, index: 1, title: chapter, raw_text: '开场。' })
  const query = '?project_id=' + id
  const options = { client, web, page, id, chapter, modelId: provider.id }
  const { canvas, path, url } = await generateImages(options)
  const runtime = async () => (await get(path + '/runtime' + query)).current_outputs
  const original = await runtime()
  const file = original.m[0].file_id
  const detail = await get(files + '/' + file)
  const calls = provider.calls.length
  assert.equal(detail.visible_usage_count, 1)
  console.log(id, canvas.id, file)
  const actor = studio + '/entities/actor'
  await post(actor, { id, name: id, project_id: id })
  const image = await post(actor + '/' + id + '/images', { file_id: file })
  const twin = await post(studio + '/chapters/' + chapter + '/canvases' + query + '&request_id=' + randomUUID())
  await data(await client.put(studio + '/generation-canvases/' + twin.id + query, { data: {
    request_id: randomUUID(), expected_revision: twin.revision, document: { ...twin.document, name: canvas.document.name },
  } }))
  await closeCanvasDetails(page)
  const button = name => page.getByRole('button', { name, exact: true })
  await button('画布成果').click()
  const chosen = page.getByRole('checkbox', { name: '选择 ' + detail.name })
  await chosen.check()
  await button('预览 ' + detail.name).click()
  const preview = page.getByRole('region', { name: '媒体预览' })
  async function verifyFile(region) {
    for (const label of ['#' + file, '当前可见范围', '读取依据 · 租户管理员', '使用中 · 2 处', '暂不可删除文件']) {
      await region.getByText(label, { exact: true }).waitFor()
    }
    await region.getByRole('link', { name: id, exact: true }).waitFor()
  }
  await verifyFile(preview)
  const project = await browser.newPage({ locale: 'zh-CN' })
  await project.addInitScript(url => { window.__ENV = { BACKEND_URL: url } }, backend)
  await project.goto(web + '/projects/' + id + '?tab=files')
  await project.getByRole('button', { name: '预览' + detail.name, exact: true }).click()
  await verifyFile(project.getByRole('dialog'))
  await project.close()
  await preview.getByRole('link', { name: /演员/ }).waitFor()
  await preview.getByText('1 张卡片在用').waitFor()
  const link = preview.getByRole('link', { name: '在文件管理中查看当前画布' })
  await link.waitFor({ timeout: 4000 })
  const [target] = await Promise.all([page.waitForEvent('popup'), link.press('Enter')])
  const params = new URL(target.url()).searchParams
  assert.deepEqual(['project', 'chapter', 'canvas', 'file'].map(key => params.get(key)), [id, chapter, canvas.id, file])
  await verifyFile(target.getByRole('dialog'))
  await target.keyboard.press('Escape')
  await target.getByText('已显示全部 2 个文件').waitFor()
  await target.locator('[data-file-id="' + file + '"] button:focus').waitFor({ timeout: 2500 })
  const headers = { 'X-Synth-User': 'reader' }
  const reader = await request.newContext({ baseURL: backend, extraHTTPHeaders: headers })
  const grant = async rights => {
    await writeFile(grants + '.new', JSON.stringify({ default: { reader: rights } }))
    await rename(grants + '.new', grants)
  }
  await grant({ [id]: 'read' })
  const restricted = await data(await reader.get(files + '/' + file))
  assert.equal(restricted.read_basis, 'project')
  assert.equal(restricted.visible_usage_count, 2)
  assert.equal(restricted.can_request_deletion, false)
  assert.equal(restricted.deletion_project_id, null)
  const readOnly = await browser.newPage({ locale: 'zh-CN', extraHTTPHeaders: headers })
  await readOnly.addInitScript(url => { window.__ENV = { BACKEND_URL: url } }, backend)
  for (const entry of [web + '/projects/' + id + '?tab=files', web + '/files', url]) {
    await readOnly.goto(entry)
    const inCanvas = entry === url
    if (inCanvas) await readOnly.getByRole('button', { name: '画布成果', exact: true }).click()
    await readOnly.getByRole('button', { name: (inCanvas ? '预览 ' : '预览') + detail.name, exact: true }).click()
    const region = inCanvas ? readOnly.getByRole('region', { name: '媒体预览' }) : readOnly.getByRole('dialog')
    for (const label of ['#' + file, '读取依据 · 项目权限', '使用中 · 可见位置 2 处，完整使用情况未核清', '暂不可删除文件']) {
      await region.getByText(label, { exact: true }).waitFor({ timeout: 8000 })
    }
    assert.equal(await region.getByRole('button', { name: '删除文件', exact: true }).count(), 0)
  }
  await readOnly.close()
  await grant({})
  assert.equal((await reader.get(files + '/' + file)).status(), 404)
  assert.deepEqual(await data(await reader.get(files + '/selection')), [])
  await reader.dispose()
  await target.setExtraHTTPHeaders(headers)
  await target.reload()
  await target.getByText('当前画布范围内无法定位原件，请返回画布或清除筛选。').waitFor({ timeout: 4000 })
  assert.equal(await target.getByRole('dialog').count(), 0)
  await target.getByRole('button', { name: '清除筛选' }).click()
  assert.equal(new URL(target.url()).search, '')
  await target.close()
  await page.bringToFront()
  assert.equal(page.url(), url)
  await preview.getByText('#' + file).waitFor()
  await button('返回画布文件').click()
  assert.ok(await button('预览 ' + detail.name).evaluate(el => document.activeElement === el))
  assert.ok(await chosen.isChecked())
  assert.deepEqual(await runtime(), original)
  await page.close()
  assert.equal(provider.calls.length, calls)
  console.log('Verified three file detail views, reader access, revocation and zero new generation requests')

  const sizes = [[1920,1080], [1440,900], [1366,768], [1024,768], [1024,440], [390,844],
    [375,768], [767,800], [768,800], [683,384]]
  for (const locale of ['zh-CN', 'en-US']) for (const theme of ['mist', 'solid']) {
    const layout = await browser.newPage({ locale, hasTouch: true })
    layout.setDefaultTimeout(8000)
    await layout.addInitScript(({ locale, theme }) => {
      localStorage.setItem('jellyfish_language', locale)
      localStorage.setItem('jellyfish_appearance', theme)
    }, { locale, theme })
    await layout.goto(url)
    const zh = locale === 'zh-CN'
    const action = name => layout.getByRole('button', { name, exact: true })
    await action(zh ? '画布成果' : 'Canvas results').click()
    await action((zh ? '预览 ' : 'Preview ') + detail.name).click()
    const jump = layout.getByRole('link', { name: zh ? '在文件管理中查看当前画布' : 'View this canvas in File Manager' })
    for (const [width, height] of sizes) {
      await layout.setViewportSize({ width, height })
      if (width < 768) await jump.tap({ trial: true })
      else await jump.click({ trial: true })
      assert.ok(await jump.evaluate(el => {
        const box = el.closest('section')
        return box.scrollWidth <= box.clientWidth + 1
      }), [locale, theme, width, height].join('/'))
    }
    const [opened] = await Promise.all([layout.waitForEvent('popup'), jump.tap()])
    await opened.getByRole('dialog').getByText('#' + file).waitFor()
    await opened.close()
    console.log(locale, theme, sizes.length)
    await layout.close()
  }
  // 同名画布接手同一原件，原画布仅保留生成来源。
  const member = actor + '/' + id + '/images/' + image.id
  const removal = await get(member + '/removal')
  await data(await client.delete(member, { params: { review: removal.review } }))
  const copies = []
  for (let i = 0; i < 25; i++) {
    const copy = await data(await client.post(files + '/upload', { multipart: {
      project_id: id, file: { name: id + '.png', mimeType: 'image/png', buffer: provider.images[0] },
    } }))
    copies.push({ id: 'copy' + i, type: 'content.image', file_id: copy.id })
  }
  const marked = copies[0].file_id
  await data(await client.patch(files + '/' + marked, { data: { tags: ['范围', 'Alpha'] } }))
  await data(await client.patch(files + '/' + copies[1].file_id, { data: { tags: ['范围外', 'Alpha'] } }))
  const update = async (endpoint, change) => {
    const current = await get(endpoint + query)
    await data(await client.put(endpoint + query, { data: {
      request_id: randomUUID(), expected_revision: current.revision,
      document: { ...current.document, cards: change(current.document.cards) },
    } }))
  }
  await update(studio + '/generation-canvases/' + twin.id, cards =>
    [...cards, { id: 'reuse', type: 'content.image', file_id: file }, ...copies])
  await update(path, cards => cards.filter(card => card.id !== 'm'))
  const scope = new URLSearchParams({
    project_id: id, chapter_id: chapter, canvas_id: twin.id, file_type: 'image',
    usage_status: 'in_use', tag: '范围', search: 'ALPH', page_size: '1',
  })
  const snapshot = files + '/selection?'
  assert.deepEqual(await get(snapshot + scope), [marked])
  assert.deepEqual(new Set(await get(snapshot + query.slice(1) + '&search=' + id)), new Set(copies.map(card => card.file_id)))
  const hit = await get(files + '?' + scope)
  assert.equal(hit.pagination.total, 1)
  assert.deepEqual(hit.items.map(row => row.id), [marked])
  for (const suffix of ['&search=missing', '&tag=围', '&file_type=audio', '&usage_status=unused', '&canvas_id=' + canvas.id]) {
    assert.equal((await get(files + '?' + scope + suffix)).pagination.total, 0, suffix)
  }
  const histories = await get(files + query + '&canvas_id=' + canvas.id + '&usage_status=unused')
  assert.deepEqual(histories.items.map(row => [row.id, row.usage_status]), [[original.m[1].file_id, 'history']])
  const protectedFile = await get(files + '/' + file)
  assert.equal(protectedFile.usage_count, 1)
  assert.equal(protectedFile.can_request_deletion, false)
  await grant({ [id]: 'read' })
  const other = await request.newContext({ baseURL: backend, extraHTTPHeaders: headers })
  const reread = await data(await other.get(files + '/' + file))
  await other.dispose()
  assert.deepEqual(reread.canvas_locations.map(row => [row.canvas_id, row.card_id]), [[twin.id, 'reuse']])
  assert.equal(reread.can_request_deletion, false)
  const source = await browser.newPage({ locale: 'zh-CN' })
  await source.addInitScript(endpoint => { window.__ENV = { BACKEND_URL: endpoint } }, backend)
  await source.goto(url)
  await source.getByRole('button', { name: '画布成果', exact: true }).click()
  await source.getByRole('button', { name: '预览 ' + detail.name, exact: true }).click()
  const version = source.getByRole('region', { name: '媒体预览' })
  await version.getByText('本画布未在用', { exact: true }).waitFor({ timeout: 4000 })
  await version.getByText('暂不可删除文件').waitFor()
  const [manager] = await Promise.all([source.waitForEvent('popup'),
    version.getByRole('link', { name: '在文件管理中查看当前画布' }).click()])
  const dialog = manager.getByRole('dialog')
  await dialog.getByText('#' + file).waitFor()
  const use = dialog.locator('a[href$="/' + twin.id + '?card=reuse"]')
  const [used] = await Promise.all([manager.waitForEvent('popup'), use.click()])
  await used.locator('[data-card-id="reuse"]').waitFor()
  await used.close()
  await manager.bringToFront()
  await manager.keyboard.press('Escape')
  const action = name => manager.getByRole('button', { name, exact: true })
  await action('批量管理').click()
  await action('全选筛选结果').click({ timeout: 4000 })
  await manager.getByText('已选 2 项').waitFor()
  await action('筛选位置').click()
  await manager.getByRole('combobox', { name: '按画布筛选' }).fill(twin.id)
  await manager.locator('.ant-select-item-option-content:visible').filter({ hasText: twin.id }).first().click()
  await action('筛选位置').click()
  await action('批量管理').waitFor()
  const search = manager.getByLabel('搜索文件名或标签')
  await search.fill(id)
  await search.press('Enter')
  const next = action('继续检索')
  await next.or(manager.getByText('已显示全部 25 个文件')).waitFor()
  await action('批量管理').click()
  await action('全选筛选结果').click()
  await manager.getByText('已选 25 项').waitFor()
  const excluded = await manager.locator('[data-file-id]').first().getAttribute('data-file-id')
  const check = key => manager.locator('[data-file-id="' + key + '"]').getByRole('checkbox')
  await check(excluded).uncheck()
  await manager.getByText('已选 24 项').waitFor()
  if (await next.isVisible()) await next.click()
  await manager.getByText('已显示全部 25 个文件').scrollIntoViewIfNeeded()
  await action('预览' + id).last().click()
  const selected = await dialog.getByText(/^#[\w-]+$/).innerText()
  assert.ok(copies.some(card => '#' + card.file_id === selected))
  await manager.keyboard.press('Escape')
  await manager.locator('[data-file-id="' + selected.slice(1) + '"] button:focus').waitFor({ timeout: 4000 })
  assert.equal(await search.inputValue(), id)
  await manager.getByText('已选 24 项').waitFor()
  const later = await data(await client.post(files + '/upload', { multipart: {
    project_id: id, file: { name: id + '.png', mimeType: 'image/png', buffer: provider.images[0] },
  } }))
  await update(studio + '/generation-canvases/' + twin.id, cards =>
    [...cards, { id: 'later', type: 'content.image', file_id: later.id }])
  await manager.getByRole('button', { name: /刷\s*新/ }).click()
  await check(later.id).waitFor()
  assert.equal(await check(later.id).isChecked(), false)
  assert.equal(await check(excluded).isChecked(), false)
  await action('时间与大小').click()
  await manager.getByRole('combobox', { name: '文件排序' }).click()
  await manager.getByText('文件大小升序', { exact: true }).click()
  await action('应用筛选').click()
  await next.waitFor()
  await manager.getByText('已选 24 项').waitFor()
  const observed = new Set()
  const verifyWindow = async () => {
    const windowRows = await manager.locator('[data-file-id]').evaluateAll(rows =>
      rows.map(row => [row.dataset.fileId, row.querySelector('input[type=checkbox]')?.checked]))
    assert.ok(windowRows.length > 0)
    for (const [key, checked] of windowRows) {
      observed.add(key)
      assert.equal(checked, key !== later.id && key !== excluded)
    }
  }
  await verifyWindow()
  await next.click()
  await manager.getByText('已显示全部 26 个文件').scrollIntoViewIfNeeded()
  const expectedIds = [...copies.map(card => card.file_id), later.id].sort()
  await check(expectedIds.at(-1)).waitFor()
  await verifyWindow()
  assert.deepEqual([...observed].sort(), expectedIds)
  await action('退出批量管理').click()
  await action('批量管理').click()
  await manager.getByText('已选 0 项').waitFor()
  await action('全选筛选结果').click()
  await manager.getByText('已选 26 项').waitFor()
  const filteredRequest = manager.waitForResponse(response => {
    const endpoint = new URL(response.url())
    return endpoint.pathname === files && endpoint.searchParams.get('tag') === '范围'
      && endpoint.searchParams.get('search') === id && endpoint.searchParams.get('canvas_id') === twin.id
  }, { timeout: 7000 })
  await manager.getByRole('combobox', { name: '按标签筛选' }).click()
  await manager.locator('.ant-select-item-option-content:visible').filter({ hasText: /^范围$/ }).click()
  assert.deepEqual((await data(await filteredRequest)).items.map(row => row.id), [marked])
  await manager.getByText('已显示全部 1 个文件').waitFor()
  await action('批量管理').click()
  await manager.getByText('已选 0 项').waitFor()
  await action('预览' + id).click()
  await dialog.getByText('#' + marked).waitFor()
  await manager.close()
  await source.bringToFront()
  await version.getByText('#' + file).waitFor()
  await source.close()
  const projectFiles = await browser.newPage({ locale: 'zh-CN' })
  await projectFiles.addInitScript(endpoint => { window.__ENV = { BACKEND_URL: endpoint } }, backend)
  await projectFiles.goto(web + '/projects/' + id + '?tab=files')
  const projectSearch = projectFiles.getByLabel('搜索文件名或标签')
  await projectSearch.fill(id)
  await projectSearch.press('Enter')
  const projectButton = name => projectFiles.getByRole('button', { name, exact: true })
  await projectButton('继续检索').waitFor()
  await projectButton('批量选择').click()
  await projectButton('全选筛选结果').click()
  await projectButton('批量下载（26）').waitFor()
  await projectButton('退出批量选择').click()
  await projectFiles.close()
  const audit = await request.newContext({ baseURL: backend })
  const after = await data(await audit.get(files + query + '&search=' + id + '&page_size=100'))
  assert.deepEqual(after.items.map(row => row.id).sort(), expectedIds)
  await audit.dispose()
  console.log('Scoped return', canvas.id, twin.id, file, selected, { id, excluded, later: later.id, total: after.items.length })
  assert.equal(provider.calls.length, calls)
} finally {
  provider?.close()
  await browser.close()
  await client.dispose()
}
