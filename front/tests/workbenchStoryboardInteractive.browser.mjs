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
const output = await browserOutput('jellyfish-workbench-storyboard-interactive-')
const api = 'http://127.0.0.1:8397', studio = api + '/api/v1/studio'
const project = 'canvas-project', chapter = 'workbench-interactive-storyboard'
const backend = spawn('uv', ['run', '--no-sync', 'python', '-m', 'tests.generation_canvas_runtime_browser_server'], {
  cwd: join(root, '../backend'),
  env: { ...process.env, PYTHONPATH: join(root, '../backend'), UV_CACHE_DIR: '/tmp/jellyfish-uv-cache',
    CANVAS_BROWSER_SCENE_OBJECTS: '1', CANVAS_BROWSER_STORYBOARD_RECOVERY: '1',
    CANVAS_BROWSER_MEDIA_STORAGE: join(output, 'media'), CANVAS_BROWSER_DATABASE: join(output, 'browser.sqlite'),
    CANVAS_BROWSER_PORT: '8397' },
  stdio: ['ignore', 'pipe', 'pipe'],
})
captureBackend(backend, output)
let server, browser
const cleanup = browserCleanup(() => ({ browser, server, backend }))
const request = async (url, method = 'GET', body) => {
  const response = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) })
  assert.ok(response.ok, await response.clone().text())
  return await response.json()
}
const data = async (...args) => (await request(...args)).data

try {
  let ready = false
  for (let attempt = 0; attempt < 80; attempt++) {
    if (backend.exitCode !== null) throw new Error('isolated backend exited')
    try { if ((await fetch(api + '/health')).ok) { ready = true; break } } catch {}
    await delay(250)
  }
  assert.ok(ready, 'isolated backend is ready')
  const raw = '前门的阿同拿着信封。后门的阿同等待。'
  await data(studio + '/chapters', 'POST', { id: chapter, project_id: project, index: 0, title: '画布方案', raw_text: raw })
  const chapterApi = studio + '/projects/' + project + '/directing/chapters/' + chapter
  const source = await data(chapterApi)
  const sequence = await data(chapterApi + '/sequences', 'POST', {
    title: '候车', position: 0, source_version: source.source_version, span: { start: 0, end: raw.length },
  })
  const sceneApi = chapterApi + '/sequences/' + sequence.id
  const control = body => request(api + '/test/runtime-controls', 'POST', body)
  await data(sceneApi + '/objects/extractions', 'POST', { request_id: 'prepare-cards' })
  let prepared
  for (let attempt = 0; attempt < 80; attempt++) {
    prepared = await data(sceneApi + '/objects')
    if (prepared.task?.status === 'succeeded') break
    await delay(100)
  }
  assert.equal(prepared.task?.status, 'succeeded')
  server = await createServer({ root, cacheDir: join(output, 'vite-cache'), server: {
    host: '127.0.0.1', port: 4397, strictPort: true, hmr: false, proxy: { '/api': api },
  } })
  await server.listen()
  browser = await chromium.launch({ headless: true, channel: process.env.PLAYWRIGHT_CHANNEL })
  const context = await browser.newContext({ viewport: { width: 1366, height: 900 } })
  await context.addInitScript(() => {
    window.__ENV = { BACKEND_URL: window.location.origin }
    localStorage.setItem('jellyfish_language', 'zh-CN')
    const request = window.fetch.bind(window)
    let storyboardStream
    window.fetch = (input, options) => {
      const url = new URL(input instanceof Request ? input.url : input, location.href)
      if (!/\/studio\/chat\/sessions\/storyboard\/[^/]+\/events$/.test(url.pathname)) return request(input, options)
      storyboardStream = new AbortController()
      const signals = [storyboardStream.signal, options?.signal].filter(Boolean)
      return request(input, { ...options, signal: AbortSignal.any(signals) })
    }
    window.disconnectStoryboardStream = () => storyboardStream?.abort()
  })
  const page = await context.newPage()
  page.setDefaultTimeout(12000)
  const location = 'http://127.0.0.1:4397/projects/' + project + '/chapters/' + chapter + '/workbench-management?sequence=' + sequence.id + '&step=storyboard'
  const list = page.getByRole('list', { name: '本场画布' })
  const card = name => list.getByRole('listitem').filter({ has: page.getByRole('heading', { name, exact: true }) })
  await control({ storyboard_release: 100, legacy_storyboard_disabled: true, storyboard_review_release: 0 })
  await page.goto(location)
  await page.getByRole('button', { name: '生成新分镜画布', exact: true }).click()
  const creation = page.getByRole('dialog', { name: '生成新分镜画布', exact: true })
  await creation.getByRole('textbox', { name: '画布名称', exact: true }).fill('助手生成的分镜')
  await creation.getByText('本次采用的场次摘录', { exact: true }).waitFor()
  assert.equal(await creation.getByText('忠实提取', { exact: true }).count(), 0)
  const [interactiveResponse] = await Promise.all([
    page.waitForResponse(response => response.request().method() === 'POST' && response.url().endsWith('/storyboards')),
    creation.getByRole('button', { name: '开始生成', exact: true }).click(),
  ])
  assert.equal(interactiveResponse.request().postDataJSON().interactive, true)
  const interactive = (await interactiveResponse.json()).data
  const assistant = page.getByRole('dialog', { name: '分镜生成助手', exact: true })
  await assistant.waitFor()
  await assistant.getByRole('button', { name: '关闭助手', exact: true }).click()
  await assistant.waitFor({ state: 'hidden' })
  const interactiveCard = card('助手生成的分镜')
  await interactiveCard.getByRole('button', { name: '查看提取进度', exact: true }).click()
  await assistant.waitFor()
  const applications = []
  page.on('request', request => { if (request.method() === 'POST' && request.url().endsWith('/apply')) applications.push(request.url()) })
  await control({ storyboard_review_release: 100 })
  await assistant.getByText('分镜已通过审查并保存。', { exact: true }).waitFor()
  await page.screenshot({ path: join(output, 'interactive-storyboard-saved.png'), animations: 'disabled' })
  assert.equal(new URL(page.url()).searchParams.get('canvas'), null)
  await assistant.getByRole('button', { name: '进入画布', exact: true }).click()
  await page.waitForURL(url => url.searchParams.get('canvas') === interactive.canvas_id)
  const saved = await data(`${studio}/generation-canvases/${interactive.canvas_id}?project_id=${project}`)
  assert.equal(saved.document.storyboard.task_id, interactive.task_id)
  assert.equal(saved.document.cards.filter(card => card.type === 'direction.shot').length, 2)
  const video = saved.document.cards.find(card => card.type === 'model.video')
  await page.locator(`[data-card-id="${video.id}"]`).waitFor()
  await page.screenshot({ path: join(output, 'interactive-storyboard-canvas.png'), animations: 'disabled' })
  assert.deepEqual(applications, [])
  await control({ storyboard_repair_on: 2, storyboard_repair_release: true, storyboard_recheck_release: true })
  await page.goto(location)
  await page.getByRole('button', { name: '生成新分镜画布', exact: true }).click()
  await creation.getByRole('textbox', { name: '画布名称', exact: true }).fill('等待意见的分镜')
  const [questionResponse] = await Promise.all([
    page.waitForResponse(response => response.request().method() === 'POST' && response.url().endsWith('/storyboards')),
    creation.getByRole('button', { name: '开始生成', exact: true }).click(),
  ])
  const questioned = (await questionResponse.json()).data
  const question = assistant.getByRole('region', { name: '待确认的分镜问题' })
  await question.getByText('前门的镜头使用固定机位吗？', { exact: true }).waitFor()
  const chat = `${studio}/chat/sessions/storyboard/${questioned.task_id}`
  const pending = (await data(chat + '/snapshot')).history.pending_question
  const waitingCard = card('等待意见的分镜')
  const waitingButton = waitingCard.getByRole('button', { name: '查看提取进度', exact: true })
  const closeAssistant = async () => {
    await assistant.getByRole('button', { name: '关闭助手', exact: true }).click()
    await assistant.waitFor({ state: 'hidden' })
  }
  await closeAssistant()
  await waitingCard.getByText('待你确认', { exact: true }).waitFor()
  await waitingButton.click()
  await question.getByText(pending.question, { exact: true }).waitFor()
  await closeAssistant()
  assert.equal(await waitingButton.evaluate(element => document.activeElement === element), true)
  await page.reload()
  await waitingCard.getByText('待你确认', { exact: true }).waitFor()
  await page.getByRole('button', { name: '任务中心', exact: true }).click()
  const center = page.getByRole('dialog', { name: '任务中心', exact: true })
  const waitingTask = center.locator('.app-task-card').filter({ has: page.getByText('待你确认', { exact: true }) })
  await waitingTask.getByText('待你确认', { exact: true }).waitFor()
  await page.screenshot({ path: join(output, 'interactive-storyboard-waiting-task-center.png'), animations: 'disabled' })
  await waitingTask.getByRole('button', { name: /查\s*看/ }).click()
  await page.waitForURL(url => url.searchParams.get('storyboardTask') === questioned.task_id)
  await question.getByText(pending.question, { exact: true }).waitFor()
  await page.reload()
  await question.getByText(pending.question, { exact: true }).waitFor()
  await question.getByRole('button', { name: '同意', exact: true }).waitFor()
  await page.screenshot({ path: join(output, 'interactive-storyboard-question-desktop.png'), animations: 'disabled' })
  await page.setViewportSize({ width: 390, height: 844 })
  await question.getByText('镜头 1', { exact: true }).waitFor()
  await question.getByText('保持原地，固定机位切近', { exact: true }).waitFor()
  const [agree, reject, opinion] = ['同意', '拒绝', '输入其他意见'].map(name => question.getByRole('button', { name, exact: true }))
  assert.ok(await agree.isEnabled() && await reject.isEnabled())
  assert.equal(await page.getByRole('textbox', { name: '其他意见', exact: true }).count(), 0)
  await page.screenshot({ path: join(output, 'interactive-storyboard-question-mobile.png'), animations: 'disabled' })
  await opinion.click()
  const notes = question.getByRole('textbox', { name: '其他意见', exact: true })
  await notes.waitFor()
  assert.equal(await notes.evaluate(element => document.activeElement === element), true)
  await question.getByRole('button', { name: '取消', exact: true }).click()
  assert.equal(await opinion.evaluate(element => document.activeElement === element), true)
  await opinion.click()
  await notes.fill('保持原地，固定机位切近')
  const answerRoute = `**/storyboard/${questioned.task_id}/turns/${questioned.task_id}/answer`
  await page.route(answerRoute, route => route.abort(), { times: 1 })
  await question.getByRole('button', { name: '确认', exact: true }).click()
  await question.getByRole('alert').waitFor()
  assert.equal(await notes.inputValue(), '保持原地，固定机位切近')
  const [answerResponse] = await Promise.all([
    page.waitForResponse(response => response.request().method() === 'POST' && response.url().endsWith('/answer')),
    question.getByRole('button', { name: '确认', exact: true }).click(),
  ])
  assert.ok(answerResponse.url().includes('/storyboard/' + questioned.task_id + '/turns/' + questioned.task_id))
  assert.equal(answerResponse.request().postDataJSON().action, 'opinion')
  assert.equal(answerResponse.request().postDataJSON().opinion, '保持原地，固定机位切近')
  assert.equal(answerResponse.request().postDataJSON().question_id, pending.id)
  assert.equal(answerResponse.request().postDataJSON().draft_revision, pending.draft_revision)
  await question.waitFor({ state: 'hidden' })
  await assistant.getByText('「前门的镜头使用固定机位吗？」：其他意见。 保持原地，固定机位切近', { exact: true }).waitFor()
  await assistant.getByText('分镜已通过复查并写入画布。', { exact: true }).waitFor()
  await assistant.getByRole('button', { name: '进入画布', exact: true }).waitFor()
  const committed = await data(chat + '/snapshot')
  const replayConnection = page.waitForRequest(request => {
    const url = new URL(request.url())
    return url.pathname.endsWith('/storyboard/' + questioned.task_id + '/events') && Number(url.searchParams.get('after')) === committed.cursor
  })
  await page.evaluate(() => window.disconnectStoryboardStream())
  await replayConnection
  await assistant.getByText('正在重新连接分镜助手。', { exact: true }).waitFor({ state: 'hidden' })
  assert.equal(await assistant.getByText('「前门的镜头使用固定机位吗？」：其他意见。 保持原地，固定机位切近', { exact: true }).count(), 1)
  assert.equal(await assistant.getByText('分镜已通过复查并写入画布。', { exact: true }).count(), 1)
  assert.equal(await assistant.getByText('分镜正在生成，关闭助手后会继续。', { exact: true }).count(), 0)
  await page.screenshot({ path: join(output, 'interactive-storyboard-answer-mobile.png'), animations: 'disabled' })
  const applied = await data(`${studio}/generation-canvases/${questioned.canvas_id}?project_id=${project}`)
  assert.equal(applied.document.storyboard.task_id, questioned.task_id)
  assert.deepEqual(applications, [])
  process.stdout.write(JSON.stringify({ output, passed: true }) + '\n')

} finally {
  if (backend.exitCode === null) {
    await request(api + '/test/runtime-controls', 'POST', { disconnect: true, storyboard_release: 100 }).catch(() => {})
  }
  await cleanup()
}
