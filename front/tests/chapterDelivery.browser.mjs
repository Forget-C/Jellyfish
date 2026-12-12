import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import { createServer } from 'vite'
import { browserOutput, browserCleanup, captureBackend } from './browser-runtime.mjs'
const { chromium } = createRequire(import.meta.url)('playwright')
const root = fileURLToPath(new URL('..', import.meta.url))
const output = await browserOutput('jellyfish-chapter-canvas-')
const context = process.env.CANVAS_TEST_CONTEXT !== '0'
const api = 'http://127.0.0.1:8595'
const backend = spawn(process.env.CANVAS_TEST_PYTHON || 'python3', ['-m', 'tests.generation_canvas_runtime_browser_server'], {
  cwd: join(root, '../backend'), env: { ...process.env, CANVAS_BROWSER_SCENE_OBJECTS: '1', CANVAS_BROWSER_STORYBOARD_REEXTRACT: context ? '1' : '0', CANVAS_TEST_CONTEXT: context ? '1' : '0', CANVAS_BROWSER_STORYBOARD_RECOVERY: '1',
    CANVAS_BROWSER_MEDIA_STORAGE: join(output, 'media'), PYTHONPATH: join(root, '../backend'), CANVAS_BROWSER_DATABASE: join(output, 'browser.sqlite'), CANVAS_BROWSER_PORT: '8595' }, stdio: ['ignore', 'pipe', 'pipe'],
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
  server = await createServer({ root, cacheDir: join(output, 'vite-cache'), server: { host: '127.0.0.1', port: 4595, strictPort: true, open: false, proxy: { '/api': api } } })
  await server.listen()
  browser = await chromium.launch({ headless: true, channel: process.env.PLAYWRIGHT_CHANNEL || 'chrome' })
  page = await browser.newPage({ viewport: { width: 1366, height: 768 } })
  page.setDefaultTimeout(12000)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.addInitScript(() => { window.__ENV = { BACKEND_URL: window.location.origin } })
  const chapters = api + '/api/v1/studio/chapters'
  const request = async (url, method = 'GET', body) => {
    const response = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) })
    assert.ok(response.ok, await response.clone().text())
    return (await response.json()).data
  }
  const raw = '序。窗外大雨。'
  await request(chapters, 'POST', { id: 'chapter-a', project_id: 'canvas-project', title: '清晨', index: 1, raw_text: raw })
  await request(api + '/test/runtime-controls', 'POST', { storyboard_review_release: 0 })
  await page.goto('http://127.0.0.1:4595/projects/canvas-project?tab=chapters')
  const button = name => page.getByRole('button', { name, exact: true })
  await button('画布').click()
  await button('新建画布').click()
  await page.getByRole('menuitem', { name: '生成分镜' }).click()
  await page.getByLabel('画布名称').fill('清晨分镜')
  await page.getByLabel('键盘／触屏选择').locator('xpath=ancestor::label').click()
  const input = page.getByLabel('键盘或触屏选择原文')
  await input.press('End')
  for (let i = 0; i < 5; i++) await input.press('Shift+ArrowLeft')
  await button('添加场次').click()
  await page.getByLabel('场次名称').fill('雨夜')
  await button('确认本次划分').click()
  await button('确认离开').click()
  const drawer = page.getByRole('dialog')
  await drawer.getByText('窗外大雨。', { exact: true }).waitFor()
  if (context) {
    await button('核对生成依据').click()
    await page.getByLabel('拍摄解释', { exact: true }).fill('雨景使用低机位')
    await page.getByLabel('视频模型', { exact: true }).click()
    await page.getByText('viduq2', { exact: true }).first().click()
    await button('保存生成依据').click()
    await drawer.getByText('雨景使用低机位').waitFor()
    await page.reload()
    await drawer.getByText('清晨分镜', { exact: true }).first().waitFor()
    await drawer.getByText('viduq2').waitFor()
    await button('核对生成依据').click()

    await button('提取对象').click()
    await page.getByText('小雨', { exact: true }).waitFor()
    await page.reload()
    await button('仅生成分镜设计').click()
    await page.getByLabel('小雨的项目参考').click()
    await page.locator('.ant-select-item-option').filter({ hasText: '已有角色' }).click()
    await button('采用本次对象').click()
    await button('保存生成依据').click()
    await drawer.getByText('小雨 · 窗外').waitFor()
    await button('核对生成依据').click()
    await button('更新对象').click()
    await page.getByText('待采用对象').waitFor()
    await button('沿用已保存参考').click()
    await button('保存生成依据').click()
    await drawer.getByText('雨景使用低机位').waitFor()
  }
  await button('开始生成').click()
  await drawer.getByText('生成中', { exact: true }).waitFor()
  const address = chapters + '/chapter-a/storyboard-drafts/' + new URL(page.url()).searchParams.get('draft')
  const query = '?project_id=canvas-project'
  const draft = await request(address + query)
  assert.ok(draft.canvas_id && draft.runs[0].task_id)
  const replay = await request(address + '/generate' + query, 'POST', { revision: draft.revision })
  assert.equal(replay.canvas_id, draft.canvas_id)
  assert.equal(replay.runs[0].task_id, draft.runs[0].task_id)
  const list = chapters + '/chapter-a/canvases' + query
  assert.equal((await request(list)).pagination.total, 0)
  const canvas = api + '/api/v1/studio/generation-canvases/' + draft.canvas_id + query
  assert.equal((await fetch(canvas)).status, 404)
  await page.reload()
  await drawer.getByText('生成中', { exact: true }).waitFor()
  await request(api + '/test/runtime-controls', 'POST', { storyboard_review_conflict_on: 1, storyboard_review_release: 10 })
  await drawer.getByText('前门的镜头使用固定机位吗？').waitFor()
  await button('返回').click()
  await page.reload()
  await drawer.getByRole('button', { name: /清晨分镜.*待答复/ }).click()
  await drawer.getByText('前门的镜头使用固定机位吗？').waitFor()
  await button('拒绝建议').click()
  await drawer.getByText('待核对', { exact: true }).waitFor()
  await page.reload()
  await drawer.getByText('静止与入场要求冲突').waitFor()
  assert.equal((await request(address + query)).runs[0].task_id, draft.runs[0].task_id)
  const delivery = address + '/deliver' + query
  const body = { revision: draft.revision, task_ids: [draft.runs[0].task_id], accept_issues: true }
  const rejected = await fetch(delivery, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...body, revision: draft.revision + 1 }) })
  assert.equal(rejected.status, 409)
  assert.equal((await request(list)).pagination.total, 0)
  await page.route('**/storyboard-drafts/*/deliver?*', route => route.abort(), { times: 1 })
  await drawer.getByRole('checkbox').check()
  await button('确认并生成画布').click()
  await button('重试保存').waitFor()
  assert.equal((await request(address + query)).runs[0].task_id, draft.runs[0].task_id)
  await button('重试保存').click()
  await page.waitForURL('**/canvases/' + draft.canvas_id)
  await page.getByText('章节原文', { exact: true }).first().waitFor()
  const receipt = await request(delivery, 'POST', body)
  assert.equal(receipt.canvas_id, draft.canvas_id)
  assert.equal(receipt.revision, 1)
  const { document } = await request(canvas)
  assert.equal(document.cards.filter(c => c.type === 'content.basis' && c.text === raw).length, 1)
  const [scene] = document.storyboard.scenes
  assert.equal(scene.title, '雨夜')
  assert.equal(document.cards.find(c => c.id === scene.card_id).text, '窗外大雨。')
  if (context) {
    const note = document.cards.find(c => c.text === '雨景使用低机位')
    assert.equal(document.display_titles['card:' + note.id], '拍摄解释 · 雨夜')
    assert.equal(document.storyboard.origins[note.id].sources[0].start, 2)
    assert.equal(draft.runs[0].context.note, '雨景使用低机位')
    assert.equal(draft.runs[0].context.model_id, null)
    const [object] = draft.runs[0].context.objects
    assert.equal(object.image_file_id, 'object-browser-image')
    assert.deepEqual(document.storyboard.shots[0].object_ids, [object.id])
    const reference = document.cards.find(c => c.id === document.storyboard.objects[0].reference_card_id)
    assert.equal(reference.image_binding.file_id, 'object-browser-image')
  }
  const [shot] = document.storyboard.shots
  assert.equal(document.storyboard.origins[shot.card_id].sources[0].start, 2)
  assert.equal(document.storyboard.origins[shot.card_id].sources[0].end, 7)
  const pageData = await request(list)
  assert.equal(pageData.pagination.total, 1)
  assert.equal(pageData.items[0].scene_summary, '雨夜')
  assert.deepEqual(await request(chapters + '/chapter-a/storyboard-drafts' + query), [])
  const nextId = crypto.randomUUID()
  const next = chapters + '/chapter-a/storyboard-drafts/' + nextId
  const division = { name: '第二套', revision: 0, source_version: draft.source_version, scenes: draft.scenes, stage: 'configure' }
  const { revision } = await request(next + query, 'PUT', division)
  const [a, b] = await Promise.all([1, 2].map(() => request(next + '/generate' + query, 'POST', { revision })))
  assert.equal(a.canvas_id, b.canvas_id)
  assert.equal(a.runs[0].task_id, b.runs[0].task_id)
  assert.notEqual(a.canvas_id, draft.canvas_id)
  assert.deepEqual(a.runs[0].context.objects, [])
  assert.equal(a.runs[0].context.note, '')
  let result
  for (let attempt = 0; attempt < 100; attempt++) {
    result = await request(next + query)
    if (result.runs[0].status === 'succeeded') break
    await delay(100)
  }
  assert.equal(result.runs[0].status, 'succeeded')
  assert.deepEqual(result.runs[0].issues, [])
  const [first, second] = await Promise.all([1, 2].map(() => request(next + '/deliver' + query, 'POST',
    { revision, task_ids: [result.runs[0].task_id] })))
  assert.deepEqual(first, second)
  assert.equal(first.revision, 1)
  assert.equal((await request(list)).pagination.total, 2)
  await page.goto('http://127.0.0.1:4595/projects/canvas-project?tab=chapters&canvases=chapter-a&draft=' + nextId)
  await page.waitForURL('**/canvases/' + a.canvas_id)
  assert.deepEqual(errors, [])
  console.log('Chapter storyboard delivery passed')
} catch (error) {
  console.log(await page?.locator('body').innerText(), output)
  throw error
} finally { await cleanup() }
