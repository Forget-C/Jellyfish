import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
import { createStoryboardCanvas, storyboardCanvasApi, storyboardCanvasPath, withFixedSource } from './storyboard-canvas-fixture.mjs'

// 从实际场次画布重开单用户版本的暂存，观察公开 API 的请求与正式修订。
const { api, studio, origin, browser, cleanup } = await chapterDeliveryRuntime({
  prefix: 'canvas-owner-', port: 19258, apiPort: 18258, env: { CHAPTER_IDENTITY_TEST: '1' },
})
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  await context.addInitScript(() => { window.__ENV = { BACKEND_URL: window.location.origin } })
  const page = await context.newPage()
  page.setDefaultTimeout(10000)
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const base = studio + '/generation-canvases'
  const canvas = await createStoryboardCanvas(base, '旧画布')
  const endpoint = storyboardCanvasApi(base, canvas.id)
  const url = origin + storyboardCanvasPath(canvas)
  const key = 'jellyfish:generation:canvas-project:' + canvas.id + ':recovery'
  const document = withFixedSource(canvas, { ...canvas.document, cards: [
    { id: 'shot', type: 'direction.shot', name: '未公开的镜头', visible_result: { text: '走向窗口', authorship: 'user' } },
    { id: 'source', type: 'model.text' },
  ], edges: [{ id: 'basis', source_card: 'shot', source_port: 'text', target_card: 'source', target_port: 'text' }],
  input_order: { source: { text: ['basis'] } } })
  const pending = { request_id: crypto.randomUUID(), expected_revision: canvas.revision, document }
  const saved = { schema: 1, baseline: canvas, document, pending }
  const restore = page.getByRole('button', { name: '恢复本地内容', exact: true })
  const enter = async subject => {
    await send(controls, { subject: ['default', subject] })
    await page.goto(url)
    await page.getByRole('button', { name: '保存画布', exact: true }).waitFor({state: 'attached'})
  }
  await enter('admin')
  // 同一浏览器中方案的服务端凭据与画布的本机编辑锁互不抢占。
  const chapter = canvas.scene.chapter_id
  const draft = crypto.randomUUID()
  const path = studio + '/chapters/' + chapter + '/storyboard-drafts/' + draft
  await send(path + '?project_id=canvas-project', {
    revision: 0, stage: 'division', scenes: [],
    source_version: createHash('sha256').update('测试场次的固定原文。').digest('hex'),
  }, 'PUT')
  const tab = async target => {
    const next = await page.context().newPage()
    next.setDefaultTimeout(10000)
    await next.goto(target)
    return next
  }
  const draftUrl = origin + '/projects/canvas-project?tab=chapters&canvases=' + chapter + '&draft=' + draft + '&step=division'
  const plan = await tab(draftUrl)
  const planInput = plan.getByLabel('画布名称', { exact: true })
  await planInput.and(plan.locator(':enabled')).waitFor()
  const second = await tab(url)
  const take = second.getByRole('button', { name: '取得编辑权' })
  await take.waitFor()
  const checks = []
  second.on('request', request => checks.push(request.url()))
  await take.click()
  await page.getByText('此画布当前只读', { exact: true }).waitFor()
  await take.waitFor({ state: 'hidden' })
  assert.ok(checks.some(url => url.endsWith('/users/me')), '画布接管须重新确认主体')
  assert.ok(await planInput.isEnabled())
  const viewer = await tab(draftUrl)
  const takeover = viewer.getByRole('button', { name: '接管编辑', exact: true })
  await takeover.waitFor()
  const planChecks = []
  viewer.on('request', request => planChecks.push(request.url()))
  await takeover.click()
  await planInput.and(plan.locator(':disabled')).waitFor()
  assert.ok(planChecks.some(url => url.endsWith('/users/me')), '方案接管须重新确认主体')
  const newName = viewer.getByLabel('画布名称', { exact: true })
  await newName.fill('接管新名称')
  await newName.press('Enter')
  await viewer.getByText('已保存', { exact: true }).waitFor()
  assert.ok(await second.getByRole('button', { name: '保存画布', exact: true }).isEnabled())
  await viewer.close()
  await second.close()
  await plan.close()
  await enter('admin')
  await page.evaluate(({ key, saved }) => localStorage.setItem(key, JSON.stringify(saved)), { key, saved })
  await enter('other')
  assert.equal(await restore.count(), 0, '其他项目操作者不能读取单用户旧暂存')
  await enter('admin')
  await restore.waitFor()
  const writes = []
  page.on('request', req => {
    if (req.method() === 'PUT' || req.url().includes('/runs?')) writes.push(req.url())
  })
  await restore.click()
  await page.waitForTimeout(1250)
  assert.deepEqual(writes, [], '旧命令在核实中不得首次写入')
  assert.equal((await send(endpoint)).revision, canvas.revision)
  assert.equal(await page.evaluate(key => localStorage.getItem(key), key), null)
  // 有未决保存和运行的原用户被降为只读，核实只能查询，不能清理本机内容。
  const runKey = 'jellyfish:generation-run:canvas-project:' + canvas.id
  await page.evaluate(key => localStorage.setItem(key, JSON.stringify({
    cardId: 'source', command: { request_id: crypto.randomUUID(), preview_token: 'unknown' },
  })), runKey)
  await enter('admin')
  await restore.waitFor()
  const readonly = async read_only => {
    await send(controls, { subject: ['default', 'admin'], read_only })
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  }
  await readonly(true)
  await restore.and(page.locator(':disabled')).waitFor()
  const drafts = () => page.evaluate(() => Object.entries(localStorage).filter(([key]) =>
    key.includes(':canvas:v1:') && /:(run|recovery)$/.test(key)).sort())
  const before = await drafts()
  assert.equal(before.length, 2)
  const dialog = page.getByRole('dialog', { name: '核对画布内容' })
  await dialog.getByRole('button', { name: '核实保存请求' }).click()
  await dialog.getByText('尚未查到保存回执。', { exact: true }).waitFor()
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'hidden' })
  await page.getByRole('button', { name: '核实运行请求', exact: true }).click()
  await page.getByText('尚未查到运行回执。', { exact: true }).waitFor()
  assert.deepEqual(await drafts(), before)
  assert.deepEqual(writes, [])
  // 原主体在已只读状态直入场次画布，无需重新聚焦也能核对自己的暂存。
  await page.goto(url)
  await dialog.getByRole('button', { name: '核实保存请求' }).waitFor()
  await restore.and(page.locator(':disabled')).waitFor()
  assert.deepEqual(await drafts(), before)
  await readonly(false)
  await restore.and(page.locator(':enabled')).waitFor()
  await send(endpoint, pending, 'PUT')
  await readonly(true)
  await restore.and(page.locator(':disabled')).waitFor()
  await dialog.getByRole('button', { name: '核实保存请求' }).click()
  await dialog.getByText('已查到保存回执。', { exact: true }).waitFor()
  assert.deepEqual(await drafts(), before)
  await readonly(false)
  await restore.and(page.locator(':enabled')).waitFor()
  await restore.click()
  await restore.waitFor({ state: 'hidden' })
  await page.locator('[data-card-id="shot"]').waitFor()
  assert.equal((await send(endpoint)).revision, canvas.revision + 1)
  assert.deepEqual(writes, [], '有回执不重放')
  const baseline = await send(endpoint)
  const older = { schema: 1, baseline, document: { ...baseline.document, name: '较早的独立修改' } }
  const newer = { ...older, document: { ...baseline.document, name: '最近的修改' } }
  const seed = value => page.evaluate(({ key, value }) => localStorage.setItem(key, JSON.stringify(value)), { key, value })
  await seed(newer)
  await enter('admin')
  await restore.waitFor()
  await seed(older)
  await enter('admin')
  const alternate = page.getByRole('button', { name: '查看旧稿', exact: true })
  await alternate.click()
  await page.getByText('较早的独立修改', { exact: true }).waitFor()
  await page.getByRole('button', { name: '查看当前稿', exact: true }).click()
  await restore.click()
  await restore.waitFor({ state: 'hidden' })
  await page.waitForTimeout(1200)
  assert.deepEqual(writes, [], '恢复独立输入后不得自动写入')
  assert.equal((await send(endpoint)).document.name, baseline.document.name)
  assert.equal(await page.evaluate(key => JSON.parse(localStorage.getItem(key)).document.name, key), older.document.name)
} finally {
  await cleanup()
}
