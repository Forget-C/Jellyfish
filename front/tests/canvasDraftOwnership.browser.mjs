import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
import { createStoryboardCanvas, storyboardCanvasApi, storyboardCanvasPath, withFixedSource } from './storyboard-canvas-fixture.mjs'

// 从实际场次画布重开单用户版本的暂存，观察公开 API 的请求与正式修订。
const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'canvas-owner-', port: 19258, apiPort: 18258, env: { CHAPTER_IDENTITY_TEST: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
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
  await send(endpoint, pending, 'PUT')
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
