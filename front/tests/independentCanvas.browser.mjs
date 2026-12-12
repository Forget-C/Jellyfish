import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import { createServer } from 'vite'
import { browserOutput, browserCleanup, captureBackend } from './browser-runtime.mjs'
import { renameFreeCanvas, openCardList, openCanvasCard, closeCanvasDetails } from './generationCanvasWorkbench.browser-helpers.mjs'
const { chromium } = createRequire(import.meta.url)('playwright')
const root = fileURLToPath(new URL('..', import.meta.url))
const output = await browserOutput('jellyfish-independent-canvas-')
const api = 'http://127.0.0.1:8471'
const backend = spawn(process.env.CANVAS_TEST_PYTHON || 'python3', ['-m', 'tests.generation_canvas_browser_server'], {
  cwd: join(root, '../backend'), env: { ...process.env, PYTHONPATH: join(root, '../backend'), CANVAS_BROWSER_DATABASE: join(output, 'browser.sqlite'), CANVAS_BROWSER_PORT: '8471' }, stdio: ['ignore', 'pipe', 'pipe'],
})
captureBackend(backend, output)
let server, browser, page
const cleanup = browserCleanup(() => ({ browser, server, backend }))
try {
  let ready = false
  for (let i = 0; i < 80; i++) {
    if (backend.exitCode !== null) throw new Error('isolated backend exited: ' + output)
    try { if ((await fetch(`${api}/health`)).ok) { ready = true; break } } catch {}
    await delay(250)
  }
  assert.ok(ready)
  server = await createServer({ root, cacheDir: join(output, 'vite-cache'), server: { host: '127.0.0.1', port: 4471, strictPort: true, open: false, proxy: { '/api': api } } })
  await server.listen()
  browser = await chromium.launch({ headless: true, channel: process.env.PLAYWRIGHT_CHANNEL || 'chrome' })
  page = await browser.newPage({ viewport: { width: 1440, height: 960 } })
  page.setDefaultTimeout(12000)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.addInitScript(() => { window.__ENV = { BACKEND_URL: window.location.origin } })
  await page.goto('http://127.0.0.1:4471/canvases')
  await page.getByRole('link', { name: '画布', exact: true }).waitFor()
  await page.getByRole('button', { name: /新建画布/ }).click()
  await page.waitForURL(/\/canvases\/[^/]+$/)
  const listCount = async () => (await (await fetch(`${api}/api/v1/studio/generation-canvases`)).json()).data.pagination.total
  await page.getByRole('toolbar', { name: '卡片分类' }).waitFor()
  assert.equal(await listCount(), 0)
  await page.getByRole('button', { name: '保存画布', exact: true }).click()
  await page.reload()
  await page.getByLabel('画布保存状态').filter({ hasText: '尚未创建' }).waitFor()
  await page.getByRole('button', { name: '返回画布列表' }).click()
  await page.getByText('暂无画布', { exact: true }).waitFor()
  assert.equal(await listCount(), 0)
  await page.getByRole('button', { name: /新建画布/ }).click()
  await page.waitForURL(/\/canvases\/[^/]+$/)
  const canvasId = new URL(page.url()).pathname.split('/').at(-1)
  const toolbar = page.getByRole('toolbar', { name: '卡片分类', exact: true })
  await toolbar.waitFor()
  const checkCatalog = async path => {
    const response = await fetch(api + '/api/v1/studio/generation-canvases/' + path)
    const { cards } = (await response.json()).data
    const types = cards.map(card => card.type)
    assert.deepEqual(types.filter(type => type.startsWith('direction.')).sort(), ['direction.criterion', 'direction.shot'])
    for (const type of ['review.check', 'content.text', 'content.image', 'model.text', 'model.image', 'model.video', 'processor.last_frame']) {
      assert.ok(types.includes(type), 'missing ' + type)
    }
  }
  await checkCatalog('catalog/free')
  await toolbar.getByRole('button', { name: '设计与验收', exact: true }).waitFor()
  await openCardList(page, '媒体处理')
  await page.getByRole('button', { name: '提取尾帧', exact: true }).waitFor()
  await page.keyboard.press('Escape')
  for (const category of ['画面设计', '表演与调度', '声音设计']) {
    assert.equal(await toolbar.getByRole('button', { name: category, exact: true }).count(), 0)
  }
  await page.evaluate(() => sessionStorage.setItem('jellyfish:card-clipboard:', JSON.stringify({
    schema: 1, projectId: '', cards: [{ id: 'forbidden', type: 'direction.style' }], positions: [{ x: 0, y: 0 }],
  })))
  await page.locator('.generation-surface').focus()
  await page.keyboard.press('ControlOrMeta+v')
  await page.getByText('无法粘贴：包含当前画布不支持的卡片', { exact: true }).waitFor()
  assert.equal(await page.locator('[data-card-id]').count(), 0)
  // 服务端完成首次写入，模拟浏览器在看到回执前断线并刷新。
  const firstSaves = []
  const draftUrl = `**/generation-canvases/drafts/${canvasId}`
  await page.route(draftUrl, async route => {
    if (route.request().method() !== 'PUT') return route.continue()
    firstSaves.push(route.request().postDataJSON().request_id)
    if (firstSaves.length > 1) return route.continue()
    const response = await route.fetch()
    assert.equal(response.status(), 200)
    await route.abort('failed')
  })
  await openCardList(page, '设计与验收')
  await page.getByRole('button', { name: '镜头卡', exact: true }).click()
  await page.locator('[data-card-id]').first().waitFor()
  await page.getByRole('alert').filter({ hasText: '请求结果未知' }).waitFor()
  assert.equal(await listCount(), 1)
  await page.reload()
  await page.getByRole('button', { name: '恢复本地内容' }).click()
  await page.getByRole('dialog', { name: '核对画布内容' }).waitFor({ state: 'hidden' })
  await page.getByLabel('画布保存状态').filter({ hasText: '已保存' }).waitFor()
  assert.equal(firstSaves.length, 2)
  assert.equal(firstSaves[1], firstSaves[0])
  assert.equal(await listCount(), 1)
  await page.unroute(draftUrl)
  await page.reload()
  const firstShot = page.locator('[data-card-type="direction.shot"]').first()
  await firstShot.waitFor()
  await firstShot.click({ button: 'right' })
  await page.getByRole('menuitem', { name: '复制副本', exact: true }).click()
  await page.locator('[data-card-type="direction.shot"]').nth(1).waitFor()
  await page.getByLabel('画布保存状态').filter({ hasText: '已保存' }).waitFor()
  const shotUrl = api + '/api/v1/studio/generation-canvases/' + canvasId
  const state = (await (await fetch(shotUrl)).json()).data
  const [shot, other] = state.document.cards
  const names = ['开场', '收尾', '停步', '回头', '另一种拍法', '开场候选', '收尾候选', '对白']
  const models = names.map((_, index) => ({ id: 'model-' + index, type: index === 7 ? 'model.text' : [0, 1, 5, 6].includes(index) ? 'model.image' : 'model.video' }))
  const seed = await fetch(shotUrl, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
    expected_revision: state.revision, request_id: 'production-options', document: { ...state.document, cards: [...state.document.cards, ...models],
      display_titles: Object.fromEntries(models.map((card, index) => ['card:' + card.id, names[index]])) },
  }) })
  assert.ok(seed.ok, await seed.text())
  await page.reload()
  const detail = await openCanvasCard(page, shot.id)
  const add = detail.getByRole('button', { name: '关联制作', exact: true })
  const search = detail.getByRole('combobox', { name: '搜索生成卡' })
  assert.equal(await search.count(), 0)
  await add.press('Enter')
  await search.fill('开场候选')
  await search.press('Enter')
  assert.ok(await detail.getByRole('button', { name: '确认关联' }).isDisabled())
  await detail.getByRole('button', { name: '取消', exact: true }).click()
  for (const [name, role] of [['开场', '起始图'], ['开场候选', '起始图'], ['收尾', '结束图'], ['收尾候选', '结束图'], ['停步'], ['对白'], ['回头'], ['另一种拍法', '备选拍法']]) {
    await add.press('Enter')
    await search.fill(name)
    await page.getByRole('option', { name, exact: true }).click()
    if (name === '对白') continue
    if (role) {
      await detail.getByRole('combobox', { name: '制作用途', exact: true }).click()
      await page.getByRole('option', { name: role, exact: true }).click()
    }
    await detail.getByRole('button', { name: '确认关联' }).click()
  }
  await detail.getByRole('combobox', { name: '开场的制作用途' }).click()
  await page.getByRole('option', { name: '画面制作', exact: true }).click()
  await detail.getByRole('button', { name: '撤销', exact: true }).click()
  await detail.getByRole('button', { name: '解除制作归属 对白' }).click()
  await detail.getByRole('button', { name: '撤销', exact: true }).click()
  await detail.getByRole('button', { name: '上移回头', exact: true }).click()
  await closeCanvasDetails(page)
  await page.getByLabel('画布保存状态').filter({ hasText: '已保存' }).waitFor()
  await page.reload()
  await openCanvasCard(page, shot.id)
  await detail.getByText('1. 回头', { exact: true }).waitFor()
  await detail.getByText('2. 停步', { exact: true }).waitFor()
  const reloaded = (await (await fetch(shotUrl)).json()).data.document
  const roles = reloaded.cards.find(card => card.id === shot.id).productions
  assert.deepEqual(roles.map(item => item.role), ['start_frame', 'start_frame', 'end_frame', 'end_frame', 'segment', 'text', 'segment', 'alternative'])
  assert.deepEqual(roles.map(item => item.model_card_id), ['model-0', 'model-5', 'model-1', 'model-6', 'model-3', 'model-7', 'model-2', 'model-4'])
  assert.equal(reloaded.edges?.length || 0, 0)
  await openCanvasCard(page, other.id)
  await add.press('Enter')
  await search.fill('对白')
  await page.getByRole('option', { name: '对白', exact: true }).click()
  const transfer = page.getByRole('dialog', { name: '转移制作归属' })
  await transfer.getByText('文本制作', { exact: true }).waitFor()
  await transfer.getByRole('button', { name: '取消' }).click()
  await closeCanvasDetails(page)
  const alternative = page.locator('[data-card-id="model-4"]')
  await alternative.press('Shift+F10')
  await page.getByRole('menuitem', { name: '删除', exact: true }).click()
  await page.getByRole('button', { name: '确认删除', exact: true }).click()
  await page.getByLabel('画布保存状态').filter({ hasText: '已保存' }).waitFor()
  const afterDelete = (await (await fetch(shotUrl)).json()).data.document
  assert.deepEqual(afterDelete.cards.find(card => card.id === shot.id).productions, roles.slice(0, -1))
  const createFrameFromMenu = async (name, type) => {
    await page.getByLabel('生成画布视口', { exact: true }).press('Shift+F10')
    await page.getByRole('menuitem', { name: '新建节点', exact: true }).hover()
    await page.getByRole('menuitem', { name: '媒体处理', exact: true }).hover()
    await page.getByRole('menuitem', { name: '选帧为图片', exact: true }).waitFor()
    await page.getByRole('menuitem', { name: '提取音轨', exact: true }).waitFor()
    await page.getByRole('menuitem', { name: '提取尾帧', exact: true }).waitFor()
    await page.getByRole('menuitem', { name, exact: true }).click()
    await page.locator(`[data-card-type="${type}"]`).getByText('请连接视频来源', { exact: true }).waitFor()
    await page.locator(`[data-card-type="${type}"]`).press('Enter')
    await page.locator('.wb-details:visible').getByRole('region', { name: '处理结果预览' }).getByText('请连接视频来源', { exact: true }).waitFor()
    await page.getByRole('button', { name: '关闭详情', exact: true }).click()
  }
  await createFrameFromMenu('提取首帧', 'processor.first_frame')
  await createFrameFromMenu('选帧为图片', 'processor.pick_frame')
  await renameFreeCanvas(page, '独立画布验收')
  await page.getByRole('status', { name: '画布保存状态' }).filter({ hasText: '已保存' }).waitFor()
  await page.getByRole('button', { name: '返回画布列表', exact: true }).click()
  await page.getByRole('link', { name: /独立画布验收/ }).waitFor()
  await page.getByRole('button', { name: '独立画布验收的更多操作' }).press('Enter')
  await page.getByRole('menuitem', { name: '重命名' }).click()
  await page.getByRole('textbox', { name: '画布名称' }).fill('列表重命名')
  await page.getByRole('button', { name: '确 定', exact: true }).click()
  await page.getByRole('link', { name: /列表重命名/ }).waitFor()
  await page.getByRole('dialog', { name: '重命名画布' }).waitFor({ state: 'hidden' })
  const data = (await (await fetch(`${api}/api/v1/studio/generation-canvases/${canvasId}`)).json()).data
  assert.equal(data.project_id, null)
  const shots = data.document.cards.filter(card => card.type === 'direction.shot')
  assert.equal(shots.length, 2)
  assert.ok(shots.every(card => card.shot_id))
  assert.notEqual(shots[0].shot_id, shots[1].shot_id)
  assert.ok(data.document.cards.some(card => card.type === 'processor.first_frame'))
  await page.screenshot({ path: join(output, 'canvas-list.png') })
  await page.setViewportSize({ width: 390, height: 844 })
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true)
  await page.getByRole('link', { name: '画布', exact: true }).waitFor()
  await page.screenshot({ path: join(output, 'canvas-list-mobile.png') })
  await page.setViewportSize({ width: 1440, height: 960 })
  await page.getByRole('button', { name: '列表重命名的更多操作' }).click()
  await page.getByRole('menuitem', { name: '删除' }).click()
  await page.getByRole('dialog').getByRole('button', { name: '确认删除', exact: true }).click()
  await page.getByText('暂无画布', { exact: true }).waitFor()
  const studio = `${api}/api/v1/studio`
  const request = async (url, body) => {
    const response = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    assert.ok(response.ok, await response.clone().text())
    return (await response.json()).data
  }
  const chapter = 'separation-chapter', text = '门打开了。', project = 'canvas-project'
  await request(`${studio}/chapters`, { id: chapter, project_id: project, index: 0, title: '画布隔离', raw_text: text })
  const scope = `${studio}/projects/${project}/directing/chapters/${chapter}/sequences`
  const sequence = await request(scope, { title: '开门', position: 0, source_version: createHash('sha256').update(text).digest('hex'), span: { start: 0, end: Array.from(text).length } })
  const scene = await request(`${scope}/${sequence.id}/canvases`, { name: '分镜方案' })
  await checkCatalog(scene.id + '/catalog?project_id=' + project)
  assert.equal((await fetch(`${studio}/generation-canvases/${scene.id}`)).status, 404)
  assert.equal((await (await fetch(`${studio}/generation-canvases`)).json()).data.pagination.total, 0)
  await page.goto(`http://127.0.0.1:4471/projects/${project}/chapters/${chapter}/sequences/${sequence.id}/canvas-workbench?canvas=${scene.id}`)
  await page.getByRole('toolbar', { name: '卡片分类', exact: true }).waitFor()
  await toolbar.getByRole('button', { name: '设计与验收', exact: true }).waitFor()
  assert.equal(await toolbar.getByRole('button').count(), 5)
  await createFrameFromMenu('提取首帧', 'processor.first_frame')
  await createFrameFromMenu('选帧为图片', 'processor.pick_frame')
  await openCardList(page, '基础卡')
  await page.getByRole('button', { name: '文本卡', exact: true }).click()
  await page.getByRole('button', { name: '保存画布', exact: true }).click()
  await page.getByRole('status', { name: '画布保存状态' }).filter({ hasText: '已保存' }).waitFor()
  const savedScene = (await (await fetch(`${studio}/generation-canvases/${scene.id}?project_id=${project}`)).json()).data
  assert.ok(savedScene.document.fixed_source)
  assert.ok(savedScene.document.cards.some(card => card.type === 'processor.first_frame'))
  assert.ok(savedScene.document.cards.some(card => card.type === 'content.text'))
  await page.getByRole('button', { name: '返回章节画布', exact: true }).click()
  await page.waitForURL(url => url.searchParams.get('canvases') === chapter)
  for (let index = 1; index <= 13; index++) {
    await request(`${studio}/generation-canvases`, { name: `分页画布 ${String(index).padStart(2, '0')}` })
  }
  await page.goto('http://127.0.0.1:4471/canvases')
  await page.getByText('共 13 张画布', { exact: true }).waitFor()
  const pagination = page.getByRole('navigation', { name: '画布列表分页' })
  const firstFooter = await pagination.boundingBox()
  assert.ok(firstFooter.x > 1000 && firstFooter.y > 900, '分页栏位于桌面右下角')
  assert.equal(await page.getByRole('article').count(), 12, '桌面四列三行显示 12 张')
  const cards = page.getByRole('article')
  const [first, second, nextRow] = await Promise.all([0, 1, 4].map(index => cards.nth(index).boundingBox()))
  const cover = await cards.first().locator('.canvas-list-cover').boundingBox()
  const near = (actual, expected, message) => assert.ok(Math.abs(actual - expected) <= 1,
    `${message}（实际 ${actual}px，预期 ${expected}px）`)
  near(second.x - first.x - first.width, 16, '卡片列间距')
  near(nextRow.y - first.y - first.height, 16, '卡片行间距')
  near(cover.x, first.x, '封面贴合卡片左边缘')
  near(cover.y, first.y, '封面贴合卡片上边缘')
  near(cover.width, first.width, '封面与卡片等宽')
  const summaries = (await (await fetch(`${studio}/generation-canvases?page_size=100`)).json()).data.items
  const lastName = summaries.at(-1).name
  const oldest = page.getByRole('link', { name: lastName, exact: true })
  assert.equal(await oldest.count(), 0)
  await page.screenshot({ path: join(output, 'canvas-list-paginated-desktop.png') })
  const searchCanvas = page.getByRole('textbox', { name: '搜索画布' })
  await searchCanvas.fill(lastName)
  await page.getByText('匹配 1 张画布', { exact: true }).waitFor()
  await oldest.waitFor()
  assert.equal(await pagination.count(), 0)
  await searchCanvas.fill('分页画布')
  await page.getByText('匹配 13 张画布', { exact: true }).waitFor()
  await pagination.getByText('2', { exact: true }).click()
  await oldest.waitFor()
  assert.equal((await pagination.boundingBox()).y, firstFooter.y)
  assert.equal(await cards.count(), 1)
  const lastCard = await cards.first().boundingBox()
  near(lastCard.width, first.width, '末页卡片与满页卡片等宽')
  near(lastCard.x, first.x, '末页卡片保留网格首列位置')
  await oldest.click()
  await page.reload()
  await page.getByRole('button', { name: '返回画布列表', exact: true }).click()
  await oldest.waitFor()
  assert.equal(await searchCanvas.inputValue(), '分页画布')
  assert.equal(await page.getByRole('article').count(), 1)

  await page.setViewportSize({ width: 390, height: 844 })
  await pagination.getByRole('button', { name: '上一页' }).waitFor()
  await pagination.getByText('7 / 7', { exact: true }).waitFor()
  await page.waitForFunction(() => document.querySelector('.canvas-list-grid') && getComputedStyle(document.querySelector('.canvas-list-grid')).gridTemplateColumns.split(' ').length === 1)
  await oldest.waitFor()
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true)
  await page.screenshot({ path: join(output, 'canvas-list-paginated-mobile.png') })

  await page.setViewportSize({ width: 1440, height: 960 })
  await page.waitForFunction(() => document.querySelector('.canvas-list-grid') && getComputedStyle(document.querySelector('.canvas-list-grid')).gridTemplateColumns.split(' ').length === 4)
  await pagination.locator('.ant-pagination-item-active').filter({ hasText: /^2$/ }).waitFor()
  await oldest.waitFor()
  await page.getByRole('button', { name: `${lastName}的更多操作` }).click()
  await page.getByRole('menuitem', { name: '删除' }).click()
  await page.getByRole('dialog').getByRole('button', { name: '确认删除', exact: true }).click()
  await page.getByText('匹配 12 张画布', { exact: true }).waitFor()
  assert.equal(await pagination.count(), 0)
  assert.equal(await page.getByRole('article').count(), 12)
  assert.equal(new URL(page.url()).searchParams.has('offset'), false)

  assert.deepEqual(errors, [])
  console.log('Independent canvas browser journey passed; evidence: ' + output)
} catch (error) {
  console.log(await page?.locator('body').innerText())
  await page?.screenshot({ path: join(output, 'failure.png') })
  console.log('Failure evidence: ' + output)
  throw error
} finally { await cleanup() }
