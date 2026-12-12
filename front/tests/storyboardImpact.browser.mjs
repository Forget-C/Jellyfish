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
const api = 'http://127.0.0.1:8598'
const backend = spawn(process.env.CANVAS_TEST_PYTHON || 'python3', ['-m', 'tests.generation_canvas_runtime_browser_server'], {
  cwd: join(root, '../backend'), env: { ...process.env, CANVAS_BROWSER_SCENE_OBJECTS: '1', CANVAS_BROWSER_STORYBOARD_REEXTRACT: context ? '1' : '0', CANVAS_TEST_CONTEXT: context ? '1' : '0', CANVAS_BROWSER_STORYBOARD_RECOVERY: '1',
    CANVAS_BROWSER_MEDIA_STORAGE: join(output, 'media'), PYTHONPATH: join(root, '../backend'), CANVAS_BROWSER_DATABASE: join(output, 'browser.sqlite'), CANVAS_BROWSER_PORT: '8598' }, stdio: ['ignore', 'pipe', 'pipe'],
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
  server = await createServer({ root, cacheDir: join(output, 'vite-cache'), server: { host: '127.0.0.1', port: 4598, strictPort: true, open: false, proxy: { '/api': api } } })
  await server.listen()
  browser = await chromium.launch({ headless: true, channel: process.env.PLAYWRIGHT_CHANNEL || 'chrome' })
  page = await browser.newPage({ viewport: { width: 1366, height: 768 } })
  page.setDefaultTimeout(12000)
  let editorWindow
  page.on('request', request => { editorWindow = request.headers()['x-storyboard-window'] || editorWindow })
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.addInitScript(() => { window.__ENV = { BACKEND_URL: window.location.origin } })
  const chapters = api + '/api/v1/studio/chapters'
  const request = async (url, method = 'GET', body) => {
    const headers = { 'Content-Type': 'application/json' }
    if (editorWindow && (method === 'POST' || method === 'PUT' && body?.revision > 0) && url.includes('/storyboard-drafts/')) {
      headers['X-Storyboard-Window'] = editorWindow
    }
    const response = await fetch(url, { method, headers, body: body && JSON.stringify(body) })
    assert.ok(response.ok, await response.clone().text())
    return (await response.json()).data
  }
  const origin = 'http://127.0.0.1:4598'
  const query = '?project_id=canvas-project'
  const controls = api + '/test/runtime-controls'
  const button = name => page.getByRole('button', { name, exact: true })
  const raw = '转身。起身。穿衣。站定。'
  await request(chapters, 'POST', { id: 'queue', project_id: 'canvas-project', title: '改稿', index: 1, raw_text: raw })
  const source_version = Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(raw))).toString('hex')
  const scenes = ['第一场', '第二场', '第三场', '第四场'].map((title, i) => ({
    id: String(i + 1), title, span: { start: i * 3, end: i * 3 + 3 }, predecessor_id: i === 2 ? '2' : null,
  }))
  const create = async () => {
    const id = crypto.randomUUID()
    const path = chapters + '/queue/storyboard-drafts/' + id
    await request(path + query, 'PUT', { revision: 0, stage: 'configure', scenes, source_version })
    return { id, path }
  }
  const { id, path } = await create()
  const read = () => request(path + query)
  await page.goto(origin + '/projects/canvas-project?tab=chapters&canvases=queue&draft=' + id)
  await button('开始生成（4 场）').click()
  await page.getByText('4/4', { exact: true }).waitFor()
  const prior = await read()
  const priorTasks = prior.runs.map(run => run.task_id)
  await button('修改配置').click()
  const toggle = page.getByRole('checkbox', { name: '第二场', exact: true })
  await toggle.click()
  await page.getByText('已选 3/4').waitFor()
  assert.deepEqual((await read()).runs.map(run => run.scene_id), ['1', '4'])
  await toggle.click()
  await page.getByText('已选 4/4').waitFor()
  assert.deepEqual((await read()).runs.map(run => run.task_id), priorTasks)
  await button('查看场次 · 第二场').click()
  await button('核对生成依据').click()
  await page.getByLabel('拍摄解释', { exact: true }).fill('改成低机位')
  await button('保存生成依据').click()
  const modal = page.getByRole('dialog', { name: '核对改稿影响' })
  await modal.getByText('直接影响 · 第二场').waitFor()
  await modal.getByText('依赖后场 · 第三场').waitFor()
  await modal.getByText('保留成果 · 第一场、第四场').waitFor()
  await modal.getByRole('button', { name: /取.*消/ }).click()
  await modal.waitFor({ state: 'hidden' })
  assert.deepEqual((await read()).runs.map(run => run.task_id), priorTasks)
  await button('保存生成依据').click()
  await modal.getByRole('button', { name: '确认改稿' }).click()
  await page.getByText('依据已变化，请重新生成').waitFor()
  const after = await read()
  assert.deepEqual(after.runs.map(run => run.task_id), [priorTasks[0], priorTasks[3]])
  assert.deepEqual(after.stale_scene_ids.sort(), ['2', '3'])
  await page.getByText('旧镜头 · 仅供对照').waitFor()
  await button('分镜生成').click()
  await page.reload()
  await page.getByText('2/4', { exact: true }).waitFor()
  await request(controls, 'POST', { storyboard_review_release: 0 })
  const { path: race } = await create()
  const revision = (await request(race + query)).revision
  const old = await request(race + '/generate' + query, 'POST', { revision, request_id: crypto.randomUUID() })
  await request(race + '/context' + query, 'PUT', { revision, scene_id: '2', note: '换机位' })
  await request(controls, 'POST', { storyboard_review_release: 100 })
  const task = old.runs.find(run => run.scene_id === '2')
  for (let i = 0; i < 100; i++) {
    const late = await request(api + '/api/v1/film/tasks/' + task.task_id + '/status')
    const current = await request(race + query)
    if (late.status === 'succeeded' && current.runs.filter(run => run.review_status === 'passed').length === 2) break
    await delay(100)
  }
  assert.equal((await request(api + '/api/v1/film/tasks/' + task.task_id + '/status')).status, 'succeeded')
  const latest = await request(race + query)
  assert.deepEqual(latest.runs.map(run => run.scene_id), ['1', '4'])
  assert.deepEqual(latest.waiting_scene_ids, [])
  assert.equal(latest.runs.filter(run => run.review_status === 'passed').length, 2)
  const soloId = crypto.randomUUID()
  const solo = chapters + '/queue/storyboard-drafts/' + soloId
  await request(solo + query, 'PUT', { revision: 0, stage: 'configure', scenes: [scenes[1]], source_version })
  await page.goto(origin + '/projects/canvas-project?tab=chapters&canvases=queue&draft=' + soloId)
  await button('开始生成').click()
  await button('确认并生成画布').waitFor()
  const original = await request(solo + query)
  const reviewed = async () => (await (await fetch(controls)).json()).storyboard_review_calls
  const redo = async () => {
    await button('重做本场').click()
    await button('确认重做本场').click()
    await page.getByText('保留原候选', { exact: true }).waitFor()
  }
  await request(controls, 'POST', { storyboard_review_fail_on: await reviewed() + 1 })
  await redo()
  await button('沿用原候选').waitFor()
  const failure = (await request(solo + query)).runs[0]
  const project = origin + '/projects/canvas-project?tab=chapters'
  await page.goto(project)
  await button('查看分镜异常').click()
  await page.waitForURL(url => url.searchParams.get('task') === failure.task_id)
  await button('沿用原候选').waitFor()
  await page.reload()
  await button('沿用原候选').click()
  await button('确认并生成画布').waitFor()
  assert.equal((await request(solo + query)).runs[0].task_id, original.runs[0].task_id)
  await request(controls, 'POST', { storyboard_review_release: 0 })
  await redo()
  await button('取消任务').click()
  await request(controls, 'POST', { storyboard_review_release: 100 })
  await button('沿用原候选').click()
  await button('确认并生成画布').waitFor()
  assert.equal((await request(solo + query)).runs[0].task_id, original.runs[0].task_id)
  await request(controls, 'POST', { storyboard_review_conflict_on: await reviewed() + 1 })
  await redo()
  await button('拒绝建议').waitFor()
  const waiting = (await request(solo + query)).runs[0]
  const pending = await request(api + '/api/v1/film/tasks?project_id=canvas-project')
  const item = pending.items.find(item => item.task_id === waiting.task_id)
  assert.equal(item.source.question_id, waiting.question.id)
  assert.equal(item.source.scene_id, '2')
  await page.goto(project)
  await button('查看分镜问题').click()
  await button('拒绝建议').waitFor()
  const target = new URL(page.url())
  assert.equal(target.searchParams.get('question'), waiting.question.id)
  assert.equal(target.searchParams.get('scene'), '2')
  await page.goto(project)
  await button('任务中心').click()
  const row = page.locator('.app-task-card').filter({ hasText: '生成分镜 · 第二场' }).first()
  await row.getByRole('button', { name: /查.*看/ }).click()
  await page.waitForURL(url => url.searchParams.get('task') === waiting.task_id)
  await button('拒绝建议').waitFor()
  const stale = new URL(target)
  stale.searchParams.set('scene', 'unexpected')
  await page.goto(stale.href)
  await button('返回章节列表').waitFor()
  assert.equal(await button('拒绝建议').count(), 0)
  assert.equal((await fetch(solo + '?project_id=other')).status, 404)
  await page.goto(target.href)
  await button('拒绝建议').click()
  await button('确认本场警告').waitFor()
  assert.ok(await button('确认并生成画布').isDisabled())
  assert.deepEqual((await request(solo + query)).runs[0].previous_shots, ['起身。'])
  await button('确认本场警告').click()
  await page.getByText('本场警告已确认').waitFor()
  const approved = (await request(solo + query)).runs[0]
  assert.notEqual(approved.task_id, original.runs[0].task_id)
  assert.deepEqual(approved.previous_shots, [])
  await button('确认并生成画布').click()
  await page.waitForURL('**/canvases/' + original.canvas_id)
  const formal = await request(api + '/api/v1/studio/generation-canvases/' + original.canvas_id + query)
  assert.equal(formal.document.storyboard.scenes[0].task_id, approved.task_id)
  await page.goto(target.href)
  await page.waitForURL('**/canvases/' + original.canvas_id)
  await page.goto(stale.href)
  await button('返回章节列表').click()
  await page.waitForURL(url => url.searchParams.get('tab') === 'chapters' && !url.searchParams.has('draft'))
  assert.deepEqual(errors, [])
  console.log('Storyboard impact passed')
} catch (error) {
  console.log(await page?.locator('body').innerText(), output)
  throw error
} finally { await cleanup() }
