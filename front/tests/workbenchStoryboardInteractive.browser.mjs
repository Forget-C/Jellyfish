import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import { createServer } from 'vite'
import { browserOutput, browserCleanup, captureBackend } from './browser-runtime.mjs'

const { chromium } = createRequire(import.meta.url)('playwright')
const root = fileURLToPath(new URL('..', import.meta.url))
const output = await browserOutput('jellyfish-workbench-storyboard-interactive-')
const backendPort = process.env.STORYBOARD_BROWSER_API_PORT || '8397'
const frontendPort = Number(process.env.STORYBOARD_BROWSER_UI_PORT || '4397')
const api = 'http://127.0.0.1:' + backendPort, studio = api + '/api/v1/studio'
const project = 'canvas-project', chapter = 'workbench-interactive-storyboard'
const backend = spawn('uv', ['run', '--no-sync', 'python', '-m', 'tests.generation_canvas_runtime_browser_server'], {
  cwd: join(root, '../backend'),
  env: { ...process.env, PYTHONPATH: join(root, '../backend'), UV_CACHE_DIR: '/tmp/jellyfish-uv-cache',
    CANVAS_BROWSER_SCENE_OBJECTS: '1', CANVAS_BROWSER_STORYBOARD_REEXTRACT: '1', CANVAS_BROWSER_STORYBOARD_RECOVERY: '1',
    CANVAS_BROWSER_MEDIA_STORAGE: join(output, 'media'), CANVAS_BROWSER_DATABASE: join(output, 'browser.sqlite'),
    CANVAS_BROWSER_PORT: backendPort },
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
  const settings = api + '/api/v1/llm/model-settings'
  await data(settings, 'PUT', { ...await data(settings), default_video_model_id: 'story-video-model' })
  const raw = '前门的阿同拿着信封。后门的阿同等待。'
  await data(studio + '/chapters', 'POST', { id: chapter, project_id: project, index: 0, title: '画布方案', raw_text: raw })
  const chapterApi = studio + '/projects/' + project + '/directing/chapters/' + chapter
  const source = await data(chapterApi)
  const sequence = await data(chapterApi + '/sequences', 'POST', {
    title: '候车', position: 0, source_version: source.source_version, span: { start: 0, end: raw.length },
  })
  const sceneApi = chapterApi + '/sequences/' + sequence.id
  const control = body => request(api + '/test/runtime-controls', 'POST', body)
  const storyboard = id => `${sceneApi}/storyboards/${id}`
  const canvas = id => `${studio}/generation-canvases/${id}?project_id=${project}`
  await data(sceneApi + '/objects/extractions/tasks', 'POST', { request_id: 'prepare-cards' })
  let prepared
  for (let attempt = 0; attempt < 80; attempt++) {
    prepared = await data(sceneApi + '/objects')
    if (prepared.task?.status === 'succeeded') break
    await delay(100)
  }
  assert.equal(prepared.task?.status, 'succeeded')
  server = await createServer({ root, cacheDir: join(output, 'vite-cache'), server: {
    host: '127.0.0.1', port: frontendPort, strictPort: true, hmr: false, proxy: { '/api': api },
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
  const location = 'http://127.0.0.1:' + frontendPort + '/projects/' + project + '/chapters/' + chapter + '/workbench-management?sequence=' + sequence.id + '&step=storyboard'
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
  const enterSavedCanvas = async (accepted, before, screenshot, expectedViewpoint) => {
    assert.deepEqual(applications, [], 'the workbench did not apply the draft from the browser')
    assert.ok(new URL(page.url()).pathname.endsWith('/workbench-management'))
    const persisted = await data(canvas(accepted.canvas_id))
    assert.equal(persisted.revision, before.revision + 1)
    assert.equal(persisted.document.storyboard.task_id, accepted.task_id)
    assert.equal(persisted.document.cards.filter(card => card.type === 'direction.shot').length, 2)
    if (expectedViewpoint) {
      const camera = persisted.document.cards.find(card => card.type === 'direction.camera')
      assert.equal(camera.fields.viewpoint.text, expectedViewpoint)
    }
    const finished = await data(storyboard(accepted.task_id))
    assert.equal(finished.status, 'succeeded')
    assert.equal(finished.review_state, 'passed')
    assert.equal(finished.pending_application, false)
    assert.equal(finished.candidate, null)
    const { result } = await data(`${api}/api/v1/film/tasks/${accepted.task_id}/result`)
    assert.ok(result.skills.some(skill => skill.id === 'storyboard-creation' && skill.version))
    await assistant.getByRole('button', { name: '进入画布', exact: true }).click()
    await page.waitForURL(url => url.pathname.endsWith('/canvas-workbench') && url.searchParams.get('canvas') === accepted.canvas_id)
    const video = persisted.document.cards.find(card => card.type === 'model.video')
    await page.locator(`[data-card-id="${video.id}"]`).waitFor()
    await page.screenshot({ path: join(output, screenshot), animations: 'disabled' })
    assert.deepEqual(applications, [])
    // The previous read already proved persistence; applying at the old revision only replays its receipt.
    const receipt = await data(storyboard(accepted.task_id) + '/apply', 'POST', {
      expected_revision: before.revision, overwrite_card_ids: [],
    })
    assert.equal(receipt.revision, persisted.revision)
    assert.deepEqual(receipt.document, persisted.document)
    return { taskId: accepted.task_id, canvasId: accepted.canvas_id, savedRevision: receipt.revision,
      opened: true, skills: result.skills.map(({ id, version }) => ({ id, version })) }
  }
  await assistant.getByRole('status').getByText('正在审查分镜连续性', { exact: true }).waitFor({ timeout: 5000 })
  assert.equal((await data(storyboard(interactive.task_id))).stage, 'reviewing_storyboard')
  assert.equal(await assistant.getByRole('button', { name: '进入画布', exact: true }).count(), 0)
  const normalBefore = await data(canvas(interactive.canvas_id))
  assert.ok(!normalBefore.document.storyboard, 'the reviewed design is still a draft')
  await control({ storyboard_review_release: 100 })
  await assistant.getByText('分镜已通过审查并保存。', { exact: true }).waitFor()
  await page.screenshot({ path: join(output, 'interactive-storyboard-saved.png'), animations: 'disabled' })
  const normal = await enterSavedCanvas(interactive, normalBefore, 'interactive-storyboard-canvas.png')
  const normalCalls = await request(api + '/test/runtime-controls')
  assert.equal(normalCalls.legacy_storyboard_disabled, true)
  assert.equal(normalCalls.legacy_storyboard_attempts, 0)
  assert.equal(normalCalls.storyboard_calls, 1)
  assert.equal(normalCalls.storyboard_review_calls, 1)
  await control({ storyboard_repair_on: 2, storyboard_repair_release: true })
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
  const paused = await data(chat + '/snapshot')
  const pending = paused.history.pending_question
  assert.equal((await data(storyboard(questioned.task_id))).stage, 'awaiting_storyboard_answer')
  assert.ok(paused.history.tool_calls.some(call => call.name === 'ask_storyboard_question' && call.state === 'paused'))
  const questionedBefore = await data(canvas(questioned.canvas_id))
  assert.ok(!questionedBefore.document.storyboard)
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
  await waitingButton.and(page.locator(':focus')).waitFor()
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
  const frozenBasis = assistant.getByText('本次分镜依据', { exact: true })
  await frozenBasis.click()
  await assistant.getByText(raw, { exact: true }).waitFor()
  await frozenBasis.click()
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
  await notes.fill('为什么建议固定机位？')
  const [followupResponse] = await Promise.all([
    page.waitForResponse(response => response.request().method() === 'POST' && response.url().endsWith('/answer')),
    question.getByRole('button', { name: '确认', exact: true }).click(),
  ])
  await assistant.getByText('为什么建议固定机位？', { exact: true }).waitFor({ timeout: 4500 })
  await assistant.getByText('固定机位保留已准备的前门角色依据。', { exact: true }).waitFor()
  const followup = followupResponse.request().postDataJSON()
  assert.deepEqual(await data(chat + '/turns/' + questioned.task_id + '/answer', 'POST', followup),
    (await followupResponse.json()).data)
  const afterFollowup = (await data(chat + '/snapshot')).history
  assert.equal(afterFollowup.pending_question.id, pending.id)
  assert.equal(afterFollowup.messages.filter(message => message.text === '为什么建议固定机位？').length, 1)
  assert.equal((await data(storyboard(questioned.task_id))).stage, 'awaiting_storyboard_answer')
  await opinion.click()
  await notes.fill('保持原地，固定机位切近')
  const answerRoute = `**/storyboard/${questioned.task_id}/turns/${questioned.task_id}/answer`
  await page.route(answerRoute, route => route.abort(), { times: 1 })
  await question.getByRole('button', { name: '确认', exact: true }).click()
  await question.getByRole('alert').waitFor()
  assert.equal(await notes.inputValue(), '保持原地，固定机位切近')
  await closeAssistant()
  await waitingCard.getByRole('button', { name: '查看提取进度', exact: true }).click()
  await notes.waitFor({ timeout: 4500 })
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
  const answerReceipt = (await answerResponse.json()).data
  assert.equal(answerReceipt.session_id, questioned.task_id)
  assert.equal(answerReceipt.turn_id, questioned.task_id)
  assert.ok(answerReceipt.cursor >= paused.cursor)
  await question.waitFor({ state: 'hidden' })
  await assistant.getByText('「前门的镜头使用固定机位吗？」：其他意见。 保持原地，固定机位切近', { exact: true }).waitFor()
  await assistant.getByRole('status').getByText('正在复核分镜连续性', { exact: true }).waitFor()
  assert.equal((await data(storyboard(questioned.task_id))).stage, 'rechecking_storyboard')
  await control({ storyboard_recheck_release: true })
  await assistant.getByText('分镜已通过复查并写入画布。', { exact: true }).waitFor()
  await assistant.getByText(/已复查镜头 .*及相邻承接。/).waitFor()
  await assistant.getByText('修正已完成并通过复查。', { exact: true }).waitFor()
  await assistant.getByRole('button', { name: '进入画布', exact: true }).waitFor()
  const committed = await data(chat + '/snapshot')
  const { messages, tool_calls: calls } = committed.history
  const answerMessage = messages.find(message => message.role === 'user' && message.question_id === pending.id && message.question_resolved)
  assert.deepEqual(answerMessage.answered_question, pending)
  const followupMessage = messages.find(message => message.role === 'user' && message.text === '为什么建议固定机位？')
  assert.equal(followupMessage.question_id, pending.id)
  assert.equal(followupMessage.question_resolved, false)
  assert.equal(followupMessage.answered_question, undefined)
  assert.ok(messages.some(message => message.role === 'assistant' && message.question_id === pending.id && message.text.includes('写入画布') &&
    message.result_details.some(detail => detail.includes('及相邻承接'))))
  assert.ok(calls.some(call => call.name === 'ask_storyboard_question' && call.state === 'completed'))
  assert.ok(calls.some(call => call.name === 'repair_storyboard_issue' && call.state === 'completed'))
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
  const answeredQuestion = assistant.getByText('查看已处理问题', { exact: true })
  await answeredQuestion.click()
  await assistant.getByText(pending.impact, { exact: true }).waitFor()
  await assistant.getByText(pending.suggestion, { exact: true }).waitFor()
  await answeredQuestion.click()
  await page.screenshot({ path: join(output, 'interactive-storyboard-answer-mobile.png'), animations: 'disabled' })
  const resumed = await enterSavedCanvas(questioned, questionedBefore, 'interactive-storyboard-resumed-canvas.png',
    answerResponse.request().postDataJSON().opinion)
  const finalCalls = await request(api + '/test/runtime-controls')
  assert.equal(finalCalls.legacy_storyboard_disabled, true)
  assert.equal(finalCalls.legacy_storyboard_attempts, 0)
  assert.equal(finalCalls.storyboard_calls, 2, 'continuing the second task reused its draft')
  assert.equal(finalCalls.storyboard_review_calls, 2)
  assert.equal(finalCalls.storyboard_repair_calls, 1)
  assert.equal(finalCalls.storyboard_recheck_calls, 1)
  await control({ storyboard_grounded_repair_on: 3, storyboard_review_release: 2 })
  await page.goto(location)
  await page.getByRole('button', { name: '生成新分镜画布', exact: true }).click()
  await creation.getByRole('textbox', { name: '画布名称', exact: true }).fill('自动修正的分镜')
  const [groundedResponse] = await Promise.all([
    page.waitForResponse(response => response.url().endsWith('/storyboards') && response.request().method() === 'POST'),
    creation.getByRole('button', { name: '开始生成', exact: true }).click(),
  ])
  const grounded = (await groundedResponse.json()).data
  await assistant.waitFor()
  await assistant.getByRole('status').getByText('正在审查分镜连续性', { exact: true }).waitFor()
  const groundedBefore = await data(canvas(grounded.canvas_id))
  assert.ok(!groundedBefore.document.storyboard)
  await control({ storyboard_review_release: 100 })
  await assistant.getByText('已移除「机位与视角卡」不支持的主体关联（镜头 1），保留镜头参与对象和设计正文。', { exact: true }).waitFor()
  await assistant.getByRole('button', { name: '进入画布', exact: true }).waitFor()
  const groundedHistory = await data(studio + '/chat/sessions/storyboard/' + grounded.task_id + '/snapshot')
  assert.equal(groundedHistory.history.pending_question, null)
  assert.equal(groundedHistory.history.messages.some(message => message.role === 'user'), false)
  await enterSavedCanvas(grounded, groundedBefore, 'interactive-storyboard-grounded-canvas.png', '低机位跟拍')
  const groundedSaved = await data(canvas(grounded.canvas_id))
  assert.deepEqual(groundedSaved.document.storyboard.shots.map(shot => shot.object_ids.length), [3, 1])

  const groundedLight = groundedSaved.document.cards.find(item => item.type === 'direction.lighting')
  assert.equal(groundedLight.fields.light_direction.text, '侧光从左方照入。照明对象：前门的阿同。')
  const groundedMovement = groundedSaved.document.cards.find(item => item.type === 'direction.movement')
  assert.equal(groundedMovement.fields.movement_path.text, '镜头跟随前门的阿同')

  await writeFile(join(output, 'harness-cutover.json'), JSON.stringify({
    legacyDisabled: finalCalls.legacy_storyboard_disabled,
    legacyAttempts: finalCalls.legacy_storyboard_attempts,
    normal: { ...normal, draftCalls: normalCalls.storyboard_calls, reviews: normalCalls.storyboard_review_calls },
    resumed: { ...resumed, questionId: pending.id, draftRevision: pending.draft_revision, answerCursor: answerReceipt.cursor,
      finalCursor: committed.cursor, questionAndResult: messages.filter(message => message.question_id === pending.id),
      toolCalls: calls.map(({ name, state }) => ({ name, state })), rechecks: finalCalls.storyboard_recheck_calls },
  }, null, 2) + '\n')
  await control({ storyboard_invalid_name_on: (await request(api + '/test/runtime-controls')).storyboard_calls + 1 })
  await page.goto(location)
  await page.getByRole('button', { name: '生成新分镜画布', exact: true }).click()
  await creation.getByRole('textbox', { name: '画布名称', exact: true }).fill('补漏对象命名失败')
  const [failedResponse] = await Promise.all([
    page.waitForResponse(response => response.request().method() === 'POST' && response.url().endsWith('/storyboards')),
    creation.getByRole('button', { name: '开始生成', exact: true }).click(),
  ])
  const failed = (await failedResponse.json()).data
  const failureCard = assistant.getByRole('region', { name: '处理分镜生成失败' })
  const unavailableRetryBasis = '**/storyboards/' + failed.task_id + '/retry/basis'
  await page.route(unavailableRetryBasis, route => route.fulfill({ status: 503,
    contentType: 'application/json', body: JSON.stringify({ detail: '测试暂不可读取重试依据' }) }), { times: 1 })
  await failureCard.getByText('失败原因', { exact: true }).waitFor()
  await failureCard.getByText(/阿同的前门.*未出现在原文/).waitFor()
  await failureCard.getByText(/镜头 01、镜头 02/).waitFor()
  await failureCard.getByText('处理建议', { exact: true }).waitFor()
  await failureCard.getByText('测试暂不可读取重试依据', { exact: true }).waitFor()
  await failureCard.getByRole('button', { name: '重新读取依据', exact: true }).click()
  await failureCard.getByText(/重新生成整份分镜.*2 个镜头/).waitFor()
  assert.equal(await failureCard.evaluate(element => element.scrollWidth <= element.clientWidth), true)
  assert.equal(await failureCard.getByRole('heading').evaluate(element => document.activeElement === element), true)
  await failureCard.getByRole('button', { name: '输入其他意见', exact: true }).click()
  await failureCard.getByRole('textbox', { name: '其他意见', exact: true }).fill('为什么要重做全部镜头？')
  const failedAnswerRoute = '**/storyboard/' + failed.task_id + '/turns/' + failed.task_id + '/answer'
  let lostFeedback
  await page.route(failedAnswerRoute, async route => {
    lostFeedback = route.request().postDataJSON()
    assert.equal((await route.fetch()).status(), 202)
    await route.abort()
  }, { times: 1 })
  await failureCard.getByRole('button', { name: '确认', exact: true }).click()
  await failureCard.getByRole('alert').waitFor()
  await closeAssistant()
  await card('补漏对象命名失败').getByRole('button', { name: '处理提取问题', exact: true }).click()
  const restoredOpinion = failureCard.getByRole('textbox', { name: '其他意见', exact: true })
  await restoredOpinion.waitFor()
  assert.equal(await restoredOpinion.inputValue(), '为什么要重做全部镜头？')
  const [feedbackReplay] = await Promise.all([
    page.waitForRequest(request => request.url().endsWith('/answer') && request.method() === 'POST'),
    failureCard.getByRole('button', { name: '核实卡片提交', exact: true }).click(),
  ])
  assert.deepEqual(feedbackReplay.postDataJSON(), lostFeedback)
  await restoredOpinion.waitFor({ state: 'hidden' })
  await assistant.getByText('为什么要重做全部镜头？', { exact: true }).waitFor()
  assert.equal(await assistant.getByText('为什么要重做全部镜头？', { exact: true }).count(), 1)
  await assistant.getByText('补漏对象名称超出当前草案的局部纠错能力。', { exact: true }).waitFor()
  assert.equal((await data(storyboard(failed.task_id))).status, 'failed')
  await failureCard.getByRole('button', { name: '重新生成整份分镜', exact: true }).waitFor()

  await assistant.getByRole('button', { name: '关闭助手', exact: true }).click()
  await card('补漏对象命名失败').getByRole('button', { name: '处理提取问题', exact: true }).click()
  await failureCard.getByText('处理建议', { exact: true }).waitFor()
  const [retryResponse] = await Promise.all([
    page.waitForResponse(response => response.request().method() === 'POST' && response.url().endsWith('/retry')),
    failureCard.getByRole('button', { name: '重新生成整份分镜', exact: true }).click(),
  ])
  const retried = (await retryResponse.json()).data
  assert.equal(retried.canvas_id, failed.canvas_id)
  assert.equal(retried.retry_of_task_id, failed.task_id)
  const replayed = await data(storyboard(failed.task_id) + '/retry', 'POST', retryResponse.request().postDataJSON())
  assert.equal(replayed.task_id, retried.task_id)
  assert.equal((await data(storyboard(failed.task_id))).status, 'failed')
  await assistant.getByText(/同意建议.*重新生成整份分镜/).waitFor()
  const retryHistory = await data(studio + '/chat/sessions/storyboard/' + retried.task_id + '/snapshot')
  assert.equal(retryHistory.history.messages.filter(message => message.role === 'user').length, 2)
  await assistant.getByText(/阿同的前门.*未出现在原文/).waitFor()
  await assistant.getByRole('button', { name: '进入画布', exact: true }).waitFor()
  await page.goto(location + '&canvas=' + failed.canvas_id + '&storyboardTask=' + failed.task_id)
  const historicalDetail = page.getByRole('dialog', { name: '分镜任务详情', exact: true })
  await historicalDetail.getByText('分镜生成失败记录', { exact: true }).waitFor()
  await historicalDetail.getByText('失败原因', { exact: true }).waitFor()
  await historicalDetail.getByText('影响范围', { exact: true }).waitFor()
  await historicalDetail.getByText('处理建议', { exact: true }).waitFor()
  assert.equal(await historicalDetail.getByRole('button', { name: '重新生成整份分镜', exact: true }).count(), 0)
  // The model's shared design names the front subject, but extends it to a
  // second shot featuring a separately prepared, identically named subject.
  const ambiguityCall = (await request(api + '/test/runtime-controls')).storyboard_calls + 1
  await control({ storyboard_shared_subject_on: ambiguityCall })
  await page.goto(location)
  await page.getByRole('button', { name: '生成新分镜画布', exact: true }).click()
  await creation.getByRole('textbox', { name: '画布名称', exact: true }).fill('等待共享设计取舍')
  const [ambiguityResponse] = await Promise.all([
    page.waitForResponse(response => response.request().method() === 'POST' && response.url().endsWith('/storyboards')),
    creation.getByRole('button', { name: '开始生成', exact: true }).click(),
  ])
  const ambiguous = (await ambiguityResponse.json()).data
  const ambiguitySession = studio + '/chat/sessions/storyboard/' + ambiguous.task_id
  await question.getByText(/后门的阿同等待/).waitFor({ timeout: 7000 })
  await question.getByText('待确认原因', { exact: true }).waitFor()
  await question.getByText('影响范围', { exact: true }).waitFor()
  await question.getByText('处理建议', { exact: true }).waitFor()
  await question.getByText(/将.*仅应用于镜头 1/).waitFor()
  const ambiguityQuestion = (await data(ambiguitySession + '/snapshot')).history.pending_question
  assert.deepEqual(ambiguityQuestion.shot_ids, ['front', 'back'])
  const ambiguityBefore = await data(canvas(ambiguous.canvas_id))
  assert.equal((await data(storyboard(ambiguous.task_id))).stage, 'awaiting_storyboard_answer')
  assert.ok(!ambiguityBefore.document.storyboard)
  const ambiguityButton = card('等待共享设计取舍').getByRole('button', { name: '查看提取进度', exact: true })
  await closeAssistant()
  await ambiguityButton.click()
  await question.getByText('待确认原因', { exact: true }).waitFor()
  await page.reload()
  await ambiguityButton.click()
  await question.getByText('待确认原因', { exact: true }).waitFor()
  assert.equal((await data(ambiguitySession + '/snapshot')).history.pending_question.id, ambiguityQuestion.id)
  await question.getByRole('button', { name: '输入其他意见', exact: true }).click()
  await question.getByRole('textbox', { name: '其他意见', exact: true }).fill('把前门和后门都改成固定机位。')
  await question.getByRole('button', { name: '确认', exact: true }).click()
  await question.getByText(/仅应用于镜头 1.*两个镜头都使用固定机位/).waitFor()
  const combinedCard = (await data(ambiguitySession + '/snapshot')).history.pending_question
  assert.notEqual(combinedCard.id, ambiguityQuestion.id)
  assert.equal(combinedCard.draft_revision, ambiguityQuestion.draft_revision)
  assert.equal((await data(storyboard(ambiguous.task_id))).stage, 'awaiting_storyboard_answer')
  assert.ok(!(await data(canvas(ambiguous.canvas_id))).document.storyboard)
  await question.getByRole('button', { name: '同意', exact: true }).click()
  await assistant.getByText(/同意建议/).waitFor()
  await assistant.getByRole('button', { name: '进入画布', exact: true }).waitFor()
  const ambiguitySaved = await data(canvas(ambiguous.canvas_id))
  assert.equal(ambiguitySaved.document.storyboard.task_id, ambiguous.task_id)
  const savedStoryboard = ambiguitySaved.document.storyboard
  assert.deepEqual(savedStoryboard.shots.map(shot => shot.object_ids.length), [3, 1])
  const sharedDesign = ambiguitySaved.document.cards.find(item => item.type === 'direction.blocking')
  assert.equal(sharedDesign.position.text, '靠门停留')
  assert.equal(ambiguitySaved.document.cards.filter(item => item.type === 'direction.camera' && item.fields.viewpoint.text === '固定机位').length, 2)
  assert.deepEqual(savedStoryboard.origins[sharedDesign.id].applicability.shot_ids, [savedStoryboard.shots[0].shot_id])
  assert.equal((await request(api + '/test/runtime-controls')).storyboard_calls, ambiguityCall)
  // A wider opinion replaces the visible card without making the Worker runnable.
  const expandedReviewCall = (await request(api + '/test/runtime-controls')).storyboard_review_calls + 1
  await control({ storyboard_repair_on: expandedReviewCall })
  await page.goto(location)
  async function launchAdditionalStoryboard(name) {
    await page.getByRole('button', { name: '生成新分镜画布', exact: true }).click()
    await creation.getByRole('textbox', { name: '画布名称', exact: true }).fill(name)
    const [response] = await Promise.all([
      page.waitForResponse(item => item.url().endsWith('/storyboards') && item.request().method() === 'POST'),
      creation.getByRole('button', { name: '开始生成', exact: true }).click(),
    ])
    return (await response.json()).data
  }
  const expanded = await launchAdditionalStoryboard('扩大分镜意见范围')
  await question.getByText('待确认原因', { exact: true }).waitFor()
  const expandedChat = studio + '/chat/sessions/storyboard/' + expanded.task_id
  const originalQuestion = (await data(expandedChat + '/snapshot')).history.pending_question
  await question.getByRole('button', { name: '输入其他意见', exact: true }).click()
  await question.getByRole('textbox', { name: '其他意见', exact: true }).fill('把前门和后门都改成固定机位。')
  await question.getByRole('button', { name: '确认', exact: true }).click()
  await question.getByText(/两个镜头都使用固定机位/).waitFor()
  const replacement = (await data(expandedChat + '/snapshot')).history.pending_question
  assert.notEqual(replacement.id, originalQuestion.id)
  assert.deepEqual(replacement.shot_ids, ['front', 'back'])
  assert.equal((await data(storyboard(expanded.task_id))).stage, 'awaiting_storyboard_answer')
  assert.ok(!(await data(canvas(expanded.canvas_id))).document.storyboard)
  await question.getByRole('button', { name: '拒绝', exact: true }).click()
  await assistant.getByText(/拒绝建议/).waitFor()
  await question.waitFor({state: 'hidden'})

  // In-scope correction text retries the saved draft exactly once and stays in conversation.
  await control({ storyboard_local_subject_on: (await request(api + '/test/runtime-controls')).storyboard_calls + 1 })
  await page.goto(location)
  const localFailure = await launchAdditionalStoryboard('失败后补全参与关联')
  await failureCard.getByText('从保留草案继续关联纠错。', { exact: true }).waitFor()
  await failureCard.getByRole('button', { name: '输入其他意见', exact: true }).click()
  const localNote = '补回前门阿同的参与关联，保留动作设计。'
  await failureCard.getByRole('textbox', { name: '其他意见', exact: true }).fill(localNote)
  const [localResponse] = await Promise.all([
    page.waitForResponse(response => response.request().method() === 'POST' && response.url().endsWith('/answer')),
    failureCard.getByRole('button', { name: '确认', exact: true }).click(),
  ])
  const receipt = (await localResponse.json()).data
  assert.notEqual(receipt.turn_id, localFailure.task_id)
  const replay = await data(localResponse.url(), 'POST', localResponse.request().postDataJSON())
  assert.deepEqual(replay, receipt)
  const localRetry = await data(storyboard(receipt.turn_id))
  assert.equal(localRetry.retry_of_task_id, localFailure.task_id)
  assert.equal(localRetry.canvas_id, localFailure.canvas_id)
  await assistant.getByText('其他意见。 ' + localNote, { exact: true }).waitFor()
  assert.equal(await assistant.getByText('其他意见。 ' + localNote, { exact: true }).count(), 1)
  await assistant.getByRole('button', { name: '进入画布', exact: true }).waitFor()

  // Rejecting the failure suggestion leaves the original task terminal and closes the card on reopen.
  await control({ storyboard_invalid_name_on: (await request(api + '/test/runtime-controls')).storyboard_calls + 1 })
  await page.goto(location)
  const rejectedFailure = await launchAdditionalStoryboard('拒绝失败后的建议')
  await failureCard.getByRole('button', { name: '拒绝', exact: true }).click()
  await assistant.getByText(/当前没有可执行的替代方案/).waitFor()
  const failureSession = studio + '/chat/sessions/storyboard/' + rejectedFailure.task_id
  assert.equal((await data(failureSession + '/snapshot')).history.failed_suggestion, 'closed')
  assert.equal((await data(storyboard(rejectedFailure.task_id))).status, 'failed')
  assert.ok(!(await data(canvas(rejectedFailure.canvas_id))).document.storyboard)
  await closeAssistant()
  await card('拒绝失败后的建议').getByRole('button', { name: '处理提取问题', exact: true }).click()
  await assistant.getByText(/当前没有可执行的替代方案/).waitFor()
  assert.equal(await failureCard.getByRole('button', { name: '重新生成整份分镜', exact: true }).count(), 0)
  await page.goto(location)
  await control({ design_subject_case: 'blocked' })
  const blockedSubject = await launchAdditionalStoryboard('保留唯一照明依据')
  await failureCard.getByText(/无法无损保存照明对象/).first().waitFor()
  assert.equal((await data(storyboard(blockedSubject.task_id))).status, 'failed')
  assert.ok(!(await data(canvas(blockedSubject.canvas_id))).document.storyboard)
  await closeAssistant()
  await control({ design_subject_case: 'unregistered' })
  const unknownSubject = await launchAdditionalStoryboard('确认照明对象')
  await question.getByText(/无法确定照明对象/).waitFor()
  assert.ok(!(await data(canvas(unknownSubject.canvas_id))).document.storyboard)
  await submitIdentityOpinion('请把照明对象改为前门的阿同')
  await assistant.getByRole('button', { name: '进入画布', exact: true }).waitFor()
  const confirmedLight = (await data(canvas(unknownSubject.canvas_id))).document.cards.find(item => item.type === 'direction.lighting')
  assert.equal(confirmedLight.fields.light_direction.text, '侧光从左方照入。照明对象：前门的阿同。')
  await closeAssistant()
  await control({ design_subject_case: 'conflict' })
  const lightConflict = await launchAdditionalStoryboard('正文和照明对象冲突')
  await question.getByText(/照明对象.*冲突/).first().waitFor()
  await question.getByRole('button', { name: '同意', exact: true }).click()
  await assistant.getByRole('button', { name: '进入画布', exact: true }).waitFor()
  const conflictLight = (await data(canvas(lightConflict.canvas_id))).document.cards.find(item => item.type === 'direction.lighting')
  assert.equal(conflictLight.fields.light_direction.text, '金光仅照亮信封')
  await closeAssistant()
  await control({ design_subject_case: 'negative' })
  await launchAdditionalStoryboard('保留照明否定要求')
  await question.getByText(/照明对象.*冲突/).first().waitFor()
  await closeAssistant()
  await control({ design_subject_case: 'redundant' })
  const expressedSubject = await launchAdditionalStoryboard('多字段保留已写明的照明对象')
  await assistant.getByRole('button', { name: '进入画布', exact: true }).waitFor()
  const expressedLight = (await data(canvas(expressedSubject.canvas_id))).document.cards.find(item => item.type === 'direction.lighting')
  assert.equal(expressedLight.fields.light_direction.text, '金光仅照亮前门的阿同')
  assert.equal(expressedLight.fields.exposure_color.text, '使用青色')
  await closeAssistant()
  await control({ design_subject_case: '' })
  const battleChapter = 'draft-findings'
  const battleSource = '孙悟空举棒。山谷响起雷声。奥特曼落地。双方对峙。孙悟空施展七十二变，化作千只分身围攻。奥特曼击破分身。金光冲天。银光迎击。白芒遮住山谷。'
  await data(studio + '/chapters', 'POST', { id: battleChapter, project_id: project, index: 1, title: '山谷', raw_text: battleSource })
  const battleApi = studio + '/projects/' + project + '/directing/chapters/' + battleChapter
  const battle = await data(battleApi + '/sequences', 'POST', { title: '交手', position: 0,
    source_version: (await data(battleApi)).source_version, span: { start: 0, end: battleSource.length } })
  const battleObjects = battleApi + '/sequences/' + battle.id + '/objects'
  await data(battleObjects + '/extractions/tasks', 'POST', { request_id: 'prepare-battle-cards' })
  for (let attempt = 0; attempt < 80 && (await data(battleObjects)).task?.status !== 'succeeded'; attempt++) await delay(100)
  assert.equal((await data(battleObjects)).task.status, 'succeeded')
  await page.goto(location.replace(chapter, battleChapter).replace(sequence.id, battle.id))
  const mixed = await launchAdditionalStoryboard('九镜草案问题')
  await question.getByText(/镜头 05、06/).waitFor()
  await assistant.getByText('镜头 09 的原有疑问已完整移入待定说明。', { exact: true }).waitFor()
  await assistant.getByText(/镜头 1.*光影与色彩.*已保留照明对象/).waitFor()
  assert.equal(await question.getByText(/原文.*化作千只分身围攻/).count(), 1)
  assert.ok(!(await data(canvas(mixed.canvas_id))).document.storyboard)
  const battleLocation = location.replace(chapter, battleChapter).replace(sequence.id, battle.id)
  // Import a historical terminal record, then perform every recovery action through the workbench.
  await closeAssistant()
  await request(api + '/test/history/storyboard/' + mixed.task_id, 'POST')
  await page.goto(battleLocation)
  await card('九镜草案问题').getByRole('button', { name: '处理提取问题', exact: true }).click()
  await failureCard.getByText(/处理预算已用尽/).first().waitFor()
  await failureCard.getByText(/镜头 05、镜头 06/).first().waitFor()
  await failureCard.getByRole('button', { name: '按建议处理', exact: true }).waitFor({ timeout: 6000 })
  const retryRequest = page.waitForResponse(r => r.request().method() === 'POST' && r.url().endsWith('/retry'))
  await failureCard.getByRole('button', { name: '按建议处理', exact: true }).click({ timeout: 6000 })
  const resumedHistory = (await (await retryRequest).json()).data
  assert.equal(resumedHistory.retry_of_task_id, mixed.task_id)
  assert.equal(resumedHistory.canvas_id, mixed.canvas_id)
  await assistant.getByText(/镜头 1.*光影与色彩.*已保留照明对象/).first().waitFor()
  await question.getByText(/镜头 05、06/).waitFor()
  assert.equal(await question.count(), 1)
  assert.ok(!(await data(canvas(mixed.canvas_id))).document.storyboard)
  await question.getByRole('button', { name: '同意', exact: true }).click()
  await question.getByText(/镜头 3的运动对象/).first().waitFor()
  await question.getByRole('button', { name: '同意', exact: true }).click()
  await assistant.getByText('镜头 09 的原有疑问已完整移入待定说明。', { exact: true }).waitFor()
  await assistant.getByRole('button', { name: '进入画布', exact: true }).click()
  await page.waitForURL(url => url.searchParams.get('canvas') === mixed.canvas_id)
  const recovered = (await data(canvas(mixed.canvas_id))).document
  assert.equal(recovered.storyboard.task_id, resumedHistory.task_id)
  const recoveredShots = recovered.storyboard.shots.map(row => recovered.cards.find(c => c.id === row.card_id))
  assert.equal(recoveredShots.length, 9)
  assert.deepEqual(recoveredShots.slice(0, 8).map(c => c.visible_result.text), [
    '孙悟空举棒。', '山谷响起雷声。', '奥特曼落地。', '双方对峙。',
    '孙悟空施展七十二变，化作千只分身围攻。', '奥特曼击破分身。', '金光冲天。', '银光迎击。',
  ])
  assert.equal(recoveredShots[8].visible_result.extraction_reason, '白芒之后谁胜谁负？')
  assert.ok(recovered.cards.find(c => c.type === 'direction.lighting').fields.light_direction.text.includes('一束窄金光照亮孙悟空的脸'))
  assert.equal(recovered.cards.filter(c => c.type === 'content.character' && c.name.includes('分身')).length, 0)
  const battleTasks = battleApi + '/sequences/' + battle.id + '/storyboards/'
  assert.equal((await data(battleTasks + mixed.task_id)).status, 'failed')
  assert.equal((await data(battleTasks + resumedHistory.task_id)).status, 'succeeded')
  await control({ storyboard_ending: 'open', storyboard_review_release: 100 })
  await page.goto(battleLocation)
  const ending = await launchAdditionalStoryboard('保留开放结局')
  await assistant.getByRole('button', { name: '进入画布', exact: true }).waitFor({ timeout: 20000 })
  await assistant.getByText('镜头 09 的原有疑问已完整移入待定说明。', { exact: true }).waitFor()
  const endingShots = (await data(canvas(ending.canvas_id))).document.cards.filter(row => row.type === 'direction.shot')
  assert.equal(endingShots.length, 9)
  assert.equal(endingShots[8].visible_result.state, 'undecided')
  assert.equal(endingShots[8].visible_result.extraction_reason, '保留悬念。\n白芒之后谁胜谁负？')
  await control({ storyboard_ending: 'conflict' })
  await page.goto(battleLocation)
  const injury = await launchAdditionalStoryboard('伤势影响后续镜头')
  const injuryCard = assistant.getByRole('region', { name: '待确认的分镜问题' })
  await injuryCard.getByText(/镜头 09.*奥特曼拖着受伤的腿离场/).waitFor()
  await injuryCard.getByText(/镜头 08.*谁赢了？奥特曼负伤/).first().waitFor()
  assert.ok(!(await data(canvas(injury.canvas_id))).document.storyboard)
  await injuryCard.getByRole('button', { name: '同意', exact: true }).click()
  await assistant.getByRole('button', { name: '进入画布', exact: true }).waitFor()
  await assistant.getByText('已按本次答复处理镜头 08 及相关剧情，并复查。', { exact: true }).waitFor()
  const injuryShots = (await data(canvas(injury.canvas_id))).document.cards.filter(row => row.type === 'direction.shot')
  assert.equal(injuryShots.length, 9)
  assert.equal(injuryShots[7].visible_result.extraction_reason, '谁赢了？奥特曼负伤。')
  assert.equal(injuryShots[8].visible_result.state, 'undecided')
  assert.equal(injuryShots[8].visible_result.extraction_reason, '奥特曼拖着受伤的腿离场。')
  await control({ storyboard_ending: '' })
  await closeAssistant()
  await control({ storyboard_identity_only: true })
  const identityLocation = page.url()
  async function submitIdentityOpinion(text) {
    await question.getByRole('button', { name: '输入其他意见', exact: true }).click()
    await question.getByRole('textbox', { name: '其他意见', exact: true }).fill(text)
    await question.getByRole('button', { name: '确认', exact: true }).click()
  }
  async function verifyIdentityCanvas(task, independent) {
    const enter = assistant.getByRole('button', { name: '进入画布', exact: true })
    await enter.waitFor()
    const document = (await data(canvas(task.canvas_id))).document
    const shots = document.storyboard.shots
    assert.equal(shots.length, 9)
    const actor = document.cards.find(c => c.type === 'content.character' && c.name === '孙悟空')
    const clones = document.cards.filter(c => c.type === 'content.character' && c.name.includes('分身'))
    assert.equal(clones.length, independent ? 1 : 0)
    for (const [i, shot] of shots.entries()) {
      const active = independent && [4, 5].includes(i)
      const expected = i === 5 ? [] : [actor.object_id]
      if (active) expected.push(clones[0].object_id)
      assert.deepEqual(new Set(shot.object_ids), new Set(expected))
    }
    const design = document.cards.find(c => c.type === 'direction.performance' && c.physical_action?.text === '分身从四面围攻')
    assert.equal(design.input_bindings.find(binding => binding.input_port === 'participant').source.object_id, independent ? clones[0].object_id : actor.object_id)
    await assistant.getByText(independent ? /已按独立角色管理“分身”/ : /已将“分身”作为孙悟空的动作效果/).waitFor()
    assert.ok(JSON.stringify(document.cards.find(c => c.id === shots[4].card_id)).includes('围攻'))
    assert.ok(JSON.stringify(document.cards.find(c => c.id === shots[5].card_id)).includes('击破'))
    await enter.click()
    await page.waitForURL(url => url.searchParams.get('canvas') === task.canvas_id)
    await page.goto(identityLocation)
  }
  const identity = await launchAdditionalStoryboard('同一分身的身份')
  await question.getByText(/化作千只分身围攻/).first().waitFor({ timeout: 8000 })
  const identitySession = studio + '/chat/sessions/storyboard/' + identity.task_id
  const identityQuestion = (await data(identitySession + '/snapshot')).history.pending_question
  assert.deepEqual(identityQuestion.shot_ids, ['s5', 's6'])
  await closeAssistant()
  await card('同一分身的身份').getByRole('button', { name: '查看提取进度', exact: true }).click()
  await submitIdentityOpinion('为什么要核对分身？')
  await assistant.getByText('两镜都引用了分身，它们应采用同一身份。').waitFor()
  assert.equal((await data(identitySession + '/snapshot')).history.pending_question.id, identityQuestion.id)
  const answer = page.waitForResponse(response => response.request().method() === 'POST' && response.url().endsWith('/answer'))
  await question.getByRole('button', { name: '同意', exact: true }).click()
  const acceptedIdentity = await answer
  assert.ok(acceptedIdentity.ok())
  await request(acceptedIdentity.url(), 'POST', acceptedIdentity.request().postDataJSON())
  await verifyIdentityCanvas(identity, false)
  const independent = await launchAdditionalStoryboard('分身独立管理')
  await question.getByText(/没有可核实的角色参考图/).waitFor()
  await submitIdentityOpinion('将分身作为独立角色管理')
  await verifyIdentityCanvas(independent, true)
  const expandedIdentity = await launchAdditionalStoryboard('扩大分身方案')
  await submitIdentityOpinion('把镜头四至六都改成固定机位')
  await question.getByText(/扩大后的|超出原建议范围/).first().waitFor()
  assert.ok(!(await data(canvas(expandedIdentity.canvas_id))).document.storyboard)
  await question.getByRole('button', { name: '拒绝', exact: true }).click()
  await question.waitFor({state: 'hidden'})
  await closeAssistant()
  await control({ storyboard_identity_only: 'source-name' })
  const namedIdentity = await launchAdditionalStoryboard('原文名也需要角色取舍')
  await question.getByText(/化作千只分身围攻/).first().waitFor()
  await question.getByRole('button', { name: '同意', exact: true }).click()
  await verifyIdentityCanvas(namedIdentity, false)
  await control({ storyboard_identity_only: 'source-name-with-light' })
  const repairedIdentity = await launchAdditionalStoryboard('修正灯光后仍需身份取舍')
  await question.getByText(/化作千只分身围攻/).first().waitFor()
  await question.getByRole('button', { name: '同意', exact: true }).click()
  await verifyIdentityCanvas(repairedIdentity, false)
  await control({ storyboard_identity_only: true })
  await control({ storyboard_identity_only: 'shared-identity' })
  const sharedClone = await launchAdditionalStoryboard('共享设计保留独立身份')
  await question.getByText(/建议将“分身”作为独立角色管理/).waitFor()
  await question.getByRole('button', { name: '同意', exact: true }).click()
  await verifyIdentityCanvas(sharedClone, true)
  await control({ storyboard_identity_only: 'two-identities' })
  const twoRoles = await launchAdditionalStoryboard('两个临时角色分别确认')
  await question.getByText(/将“分身”作为/).waitFor()
  await submitIdentityOpinion('将分身作为独立角色管理')
  await question.getByText(/将“七十二变”作为/).waitFor()
  await question.getByRole('button', { name: '同意', exact: true }).click()
  await verifyIdentityCanvas(twoRoles, true)
  await control({ storyboard_identity_only: true })
  const basisVersion = (await data(battleApi)).source_version
  for (const [choice, note] of [[false, '将分身作为孙悟空的动作效果'], [true, '将分身作为独立角色管理']]) {
    const url = battleApi + '/shooting-explanations'
    const before = await data(url + '?source_version=' + basisVersion)
    await data(url, 'PUT', { request_id: 'identity-' + choice, source_version: basisVersion,
      expected_version: before.version, preparation: {notes: [{id: 'role', text: note, choice: 'adopt'}]} })
    await page.goto(identityLocation)
    const decided = await launchAdditionalStoryboard('沿用角色决定' + choice)
    await verifyIdentityCanvas(decided, choice)
    assert.equal((await data(studio + '/chat/sessions/storyboard/' + decided.task_id + '/snapshot')).history.messages
      .filter(message => message.question_id).length, 0)
  }
  process.stdout.write(JSON.stringify({ output, passed: true }) + '\n')

} finally {
  if (backend.exitCode === null) {
    await request(api + '/test/runtime-controls', 'POST', { disconnect: true, storyboard_release: 100,
      storyboard_review_release: 100, storyboard_recheck_release: true }).catch(() => {})
  }
  await cleanup()
}
