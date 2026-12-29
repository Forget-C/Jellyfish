import assert from 'node:assert/strict'
import { closeCanvasDetails, openCanvasCard } from './generationCanvasWorkbench.browser-helpers.mjs'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { readFile, rm, writeFile } from 'node:fs/promises'
import { createServer as createHttpServer } from 'node:http'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import { chromium } from 'playwright'
import { createServer as createViteServer } from 'vite'
import { browserCleanup, browserOutput, captureBackend } from './browser-runtime.mjs'
import { createStoryboardCanvas, storyboardCanvasApi, storyboardCanvasPath } from './storyboard-canvas-fixture.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))
const output = await browserOutput('jellyfish-canvas-assistant-')
const apiPort = Number(process.env.CANVAS_ASSISTANT_TEST_API_PORT || 8462)
const webPort = Number(process.env.CANVAS_ASSISTANT_TEST_WEB_PORT || 4462)
const api = 'http://127.0.0.1:' + apiPort
const freeTrial = process.env.CANVAS_ASSISTANT_CARD_REVIEW_ONLY === 'trial'
const canvasApi = api + '/api/v1/studio/generation-canvases'
const canvasChatApi = api + '/api/v1/studio/chat/sessions/canvas'
const readCanvasChat = async (id, query = '') => (
  await (await fetch(canvasChatApi + '/' + id + '/snapshot' + query)).json()
).data.history
const automaticMove = '把这张卡向右移动70像素'
const layoutRecovery = '把这张卡的推近放慢并向右移动'
const journey = '把镜头三的推近放慢并整理目标卡片布局，生成一版，再审看'
const raceConflicts = !!process.env.CANVAS_ASSISTANT_CONFLICT_RACE_ONLY
const conflictRequest = '请修改四张测试构图卡的正文'
const linkRevisionNote = '将冲突连线改用关联参考'
const historyMatrix = process.env.CANVAS_ASSISTANT_PARAMETER_ONLY === 'history'
const matrix = historyMatrix || process.env.CANVAS_ASSISTANT_PARAMETER_ONLY === 'matrix'
const parameterRequest = '确认 2.5 秒设计时长并更新构图说明'
const parameterDesign = '用 2.5 秒留出半拍，再切到近景。'
let continuationRequests = 0
let elapsed = 0
const parameterMode = process.env.CANVAS_ASSISTANT_PARAMETER_ONLY
const partialPreview = parameterMode?.startsWith('partial')
const expireAnswer = parameterMode === 'partial-expire'
const lastCorrection = parameterMode === 'partial-final'
const repeatAnswer = parameterMode === 'partial-repeat'
const retryAnswer = repeatAnswer || parameterMode === 'partial-retry'
let linkedCorrection = false
let previewReports
async function advanceClock(seconds) {
  elapsed += seconds
  await writeFile(join(output, 'elapsed'), String(elapsed))
}
let parameterRequests = 0
let matrixRequests = 0
const parameterQuestion = '镜头时长组只支持整秒。延长半拍到 3 秒，还是保留 2.5 秒设计、暂缓修改？'
const parameterChoices = ['将镜头时长参数改为 3 秒，并在视频卡的设计正文中保留原先 2.5 秒的节奏说明，方便后续剪辑时对照', '暂缓这一项', '保留并结束']
const consecutiveQuestions = '/plan 依次确认情绪和视角'
const replayedQuestion = '这一段要用哪种视角？'
const replayedReply = '已确认情绪和视角'
const clipPath = join(output, 'known-silent-clip.mp4')
execFileSync('ffmpeg', ['-y', '-hide_banner', '-loglevel', 'error', '-f', 'lavfi',
  '-i', 'color=red:size=64x64:rate=24:duration=2', '-an', '-c:v', 'libx264', '-bf', '0',
  '-pix_fmt', 'yuv420p', clipPath])
const clip = await readFile(clipPath)
const videoRequests = []
const admissions = process.env.CANVAS_ASSISTANT_AUTHORIZATION_ONLY === 'receipts'
  ? { release: false } : undefined
const reviewCalls = []
const repairGenerations = []
const recoverHistory = process.env.CANVAS_ASSISTANT_RECOVER_HISTORY
const stopVariants = recoverHistory || process.env.CANVAS_ASSISTANT_STOP_VARIANTS
const variants = '请按当前配置生成三版'
const multiReport = process.env.CANVAS_ASSISTANT_MULTI_REPORT
const reconnect = process.env.CANVAS_ASSISTANT_REPAIR_ONLY === 'reconnect'
if (reconnect) {
  const db = new URL(process.env.CANVAS_ASSISTANT_MYSQL_URL)
  assert.equal(db.hostname, '127.0.0.1')
  assert.match(db.pathname, /^\/jellyfish_check_\w+$/)
}
const question = reconnect ? '刚才提交的生成进度如何？' : '只给我一句提示词建议'
let providerCalls = 0
let holdGeneration
const submitText = '请按当前配置生成一版'
const approvalReviews = []
const reviewInputs = []
const prompts = []
const stopOnly = process.env.CANVAS_ASSISTANT_STOP_ONLY
const dispatchOnly = process.env.CANVAS_ASSISTANT_DISPATCH_ONLY
const refreshOnly = dispatchOnly || stopOnly || process.env.CANVAS_ASSISTANT_REFRESH_ONLY
const refreshRequests = []
const locationRequests = []
const intentOnly = process.env.CANVAS_ASSISTANT_INTENT_ONLY
const namedEdit = '把窗边特写的推近放慢，先给我看改动'
const readCoverageOnly = process.env.CANVAS_ASSISTANT_READ_ONLY
const groupsOnly = process.env.CANVAS_ASSISTANT_GROUPS_ONLY
const singleCard = process.env.CANVAS_ASSISTANT_SINGLE_ONLY
const reviewFailure = singleCard === 'automatic' && process.env.CANVAS_ASSISTANT_REVIEW_FAILURE === '1'
let reviewResult
const unchangedRequest = '核对这张卡是否为缓慢推近，一致则不用改'
const batchOnly = ['mixed', 'failed', 'approval'].includes(singleCard)
const batchRequest = '按这张卡设计镜头，预演修改和新增卡片连线'
const durationRequest = '把这张卡改为 3.0 秒，另建一个 2.5 秒的镜头，先核对参数'
const videoCompletion = process.env.CANVAS_ASSISTANT_VIDEO_COMPLETION
const failedCompletion = videoCompletion === 'failure'
const stopCompletion = videoCompletion === 'stop'
const delegateRequest = '请委派分镜专业设计雨巷构图'
const freshRequest = '只回答新的问题，雨巷用什么色调？'
const proposalOnly = videoCompletion || singleCard || readCoverageOnly || intentOnly || process.env.CANVAS_ASSISTANT_PROPOSAL_ONLY
const proposalRequests = []
const dialogue = new Map([
  ['只讨论把这张卡的推近放慢', '放慢推近能延长窗边的停顿。'],
  ['先列计划，把这张卡的推近放慢', '复用窗边特写，缺少推近速度说明。只需修改一处正文，停在核对差异，未提交制作。'],
  ['这张卡的正文是什么？', '当前正文是已保存正文。'],
  ['全部完成', '目前只讨论了放慢窗边特写，是否仅修改这处正文？本轮仅有对话推理，未提交独立模型任务或媒体制作。'],
])
const dialogueTools = []
function slowPush(read) {
  assert.deepEqual(read.cards.map(card => card.id), ['target'])
  const [card] = read.cards
  if (singleCard === 'automatic') {
    assert.equal(card.text, '快速推近')
    return [{ title: '推近速度', changes: [{ kind: 'edit_field', change: {
      card_id: card.id, target: { kind: 'card_text' }, text: '缓慢推近',
    } }] }]
  }
  const initial = singleCard === 'saved' ? '已保存正文' : '快速推近'
  const segment = card.prompt.segments.find(item => item.text === (singleCard === 'unchanged' ? '缓慢推近' : initial))
  assert.ok(segment)
  return [{ title: '推近速度', changes: [{ kind: 'edit_field', change: {
    card_id: card.id, target: { kind: 'video_prompt_segment', segment_id: segment.id }, text: '缓慢推近',
  } }] }]
}
const observed = []
const replyGates = new Map()
const multipleToolRequest = '核对连续与并行画布读取'
const parallelToolId = 'parallel-' + 'long-call-'.repeat(15)
const longToken = 'abcdefghijklmnop'.repeat(14)
const designDelivery = '先用空镜交代环境，再以近景跟随人物。'
const layoutMarkdown = [
  '| 镜头 | 景别 | 动作 | 参考 |',
  '| --- | --- | --- | --- |',
  '| 01 | 中景 | 推镜 | ' + longToken + ' |',
  '', '[https://example.com/' + longToken + '](https://example.com/' + longToken + ')',
  '', '```text', longToken, '```', '',
  '| 镜头 | 景别 | 调度 | 灯光 | 收音 | 转场 |',
  '| --- | --- | --- | --- | --- | --- |',
  '| 02 | 全景 | 入场 | 自然光 | 同期 | 淡出 |',
].join('\n')
let acceptSlowReply
let slowReplyArrived
const slowReplyStarted = new Promise(resolve => { slowReplyArrived = resolve })
const slowReplyAllowed = new Promise(resolve => { acceptSlowReply = resolve })
let releaseSteerSource
let noteSteerSource
const steerSourceStarted = new Promise(resolve => { noteSteerSource = resolve })
const steerSourceReleased = new Promise(resolve => { releaseSteerSource = resolve })
let releaseSceneSource
let noteSceneSource
const sceneSourceStarted = new Promise(resolve => { noteSceneSource = resolve })
const sceneSourceReleased = new Promise(resolve => { releaseSceneSource = resolve })
const provider = createHttpServer(async (request, response) => {
  if (reconnect) providerCalls++
  if (matrix) matrixRequests++
  const chunks = []
  for await (const chunk of request) chunks.push(chunk)
  if (refreshOnly || recoverHistory) refreshRequests.push(JSON.parse(Buffer.concat(chunks).toString()))
  if (process.env.CANVAS_ASSISTANT_LOCATION_ONLY) locationRequests.push(Buffer.concat(chunks).toString())
  const pathname = new URL(request.url, 'http://localhost').pathname
  if (/\/videos\/fixture-\d+\/content$/.test(pathname)) {
    response.writeHead(200, { 'Content-Type': 'video/mp4' })
    response.end(clip)
    return
  }
  if (pathname.endsWith('/videos') && request.method === 'POST') {
    videoRequests.push(JSON.parse(Buffer.concat(chunks).toString()))
    response.writeHead(200, { 'Content-Type': 'application/json' })
    if (admissions && videoRequests.length === 2) {
      response.destroy()
      return
    }
    response.end(JSON.stringify({ id: 'fixture-' + videoRequests.length }))
    return
  }
  if (pathname.includes('/videos/fixture-')) {
    if (admissions) {
      response.writeHead(200, { 'Content-Type': 'application/json' })
      response.end(JSON.stringify(admissions.release
        ? { status: 'failed', error: { message: '受控后台失败' } } : { status: 'running' }))
      return
    }
    response.writeHead(200, { 'Content-Type': 'application/json' })
    response.end(JSON.stringify({ status: 'succeeded' }))
    return
  }
  const { model, messages, tools, stream } = JSON.parse(Buffer.concat(chunks).toString())
  if (process.env.CANVAS_ASSISTANT_PREPARE_ONLY) assert.doesNotMatch(JSON.stringify(messages), /无关背景配色/)
  if (freeTrial || proposalOnly || groupsOnly || raceConflicts || process.env.CANVAS_ASSISTANT_PREPARE_ONLY || (process.env.CANVAS_ASSISTANT_REPAIR_ONLY && tools)) proposalRequests.push(messages)
  const feedbackText = messages.findLast(message => message.role === 'user')?.content
  if (videoCompletion && !tools && feedbackText?.includes('逐卡核对')) {
    if (stopCompletion) await new Promise(resolve => replyGates.set('writer', resolve))
    const continuing = messages.some(item => item.role === 'user' && JSON.stringify(item.content).includes('按此方案继续'))
    const content = failedCompletion && continuing ? '' : JSON.stringify({
      segments: [{ title: 'S01 · 雨巷', prompt: '沿街缓慢推近', seconds: failedCompletion ? 2.5 : 8 }],
    })
    if (stream) {
      response.writeHead(200, { 'Content-Type': 'text/event-stream' })
      response.end('data: ' + JSON.stringify({ choices: [{ index: 0, delta: { role: 'assistant', content },
        finish_reason: 'stop' }] }) + '\n\ndata: [DONE]\n\n')
      return
    }
    response.writeHead(200, { 'Content-Type': 'application/json' })
    response.end(JSON.stringify({ id: 'segments', object: 'chat.completion', created: 1, model,
      choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content } }] }))
    return
  }
  if ((stopVariants || process.env.CANVAS_ASSISTANT_REPAIR_ONLY) && !tools && stream) {
    repairGenerations.push(feedbackText)
    if (!multiReport && !stopVariants && repairGenerations.length === 2) await new Promise(resolve => replyGates.set(submitText, resolve))
    if (repairGenerations.length === holdGeneration) await new Promise(resolve => replyGates.set(variants, resolve))
    const delta = { role: 'assistant', content: feedbackText }
    response.writeHead(200, { 'Content-Type': 'text/event-stream' })
    response.end('data: ' + JSON.stringify({ id: 'generated', model, choices: [{ index: 0, delta, finish_reason: 'stop' }] }) + '\n\ndata: [DONE]\n\n')
    return
  }
  if ((process.env.CANVAS_ASSISTANT_REPAIR_ONLY || process.env.CANVAS_ASSISTANT_CHECK_ONLY) && !tools) {
    const data = JSON.parse(feedbackText)
    reviewCalls.push(data)
    const content = JSON.stringify({ results: data.requirements.map(item => ({ item_id: item.item_id,
      outcome: 'risk', ...(data.materials
        ? { evidence: data.materials.map(row => ({ token: row.token, description: row.text })) }
        : { submitted_excerpt: data.output_text || '左手持伞' }),
      ...item.text === '保留铜扣' ? { message: '铜扣缺失', suggestion: '补上铜扣' }
        : { message: '左手持伞需复核', suggestion: '核对换手时机' } })) })
    response.writeHead(200, { 'Content-Type': 'application/json' })
    response.end(JSON.stringify({ id: 'check', object: 'chat.completion', created: 1, model,
      choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content } }] }))
    return
  }
  if (messages.some(message => message.role === 'system' && typeof message.content === 'string'
    && message.content.startsWith('压缩较早的对话'))) {
    assert.equal(tools, undefined)
    assert.ok(feedbackText.includes(recoverHistory ? '据第一版确定固定机位，雨势待定' : '压缩前的约束'))
    assert.ok(!feedbackText.includes('最近讨论三'))
    response.writeHead(200, { 'Content-Type': 'application/json' })
    response.end(JSON.stringify({ id: 'compacted-history', object: 'chat.completion', created: 1, model,
      choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: recoverHistory ? '据第一版确定固定机位，雨势待定' : '已确认固定机位' } }],
    }))
    return
  }
  if (messages.some(message => message.role === 'system' && message.content.includes('先判断用户最新输入对当前卡的意图'))) {
    assert.equal(tools, undefined)
    const results = {
      '明确一下冲突值': { intent: 'answer', reply: '这张构图卡的冲突值已逐项核对。' },
      '这次会影响哪些卡': { intent: 'answer', reply: '这次只涉及界面所示的关联卡。' },
      '构图要不要调整一下？': { intent: 'clarify', reply: '你希望了解冲突值，还是希望调整构图？' },
      [linkRevisionNote]: { intent: 'revise', reply: '' },
      '改为弧线，保留缓慢推近，不修改起点': { intent: 'revise', reply: '' },
      '改为右手始终握伞': { intent: 'revise', reply: '' },
      '侧面角色参考验收': { intent: 'revise', reply: '' },
    }
    assert.ok(results[feedbackText], feedbackText)
    if (['明确一下冲突值', linkRevisionNote].includes(feedbackText) && process.env.CANVAS_ASSISTANT_CONFLICT_RETRY_ONLY) {
      await new Promise(resolve => replyGates.set(feedbackText, resolve))
    }
    const content = JSON.stringify(results[feedbackText])
    const choices = stream ? [{ index: 0, delta: { role: 'assistant', content }, finish_reason: 'stop' }]
      : [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content } }]
    response.writeHead(200, { 'Content-Type': stream ? 'text/event-stream' : 'application/json' })
    const body = JSON.stringify({ id: 'confirmation-question', object: 'chat.completion', created: 1, model, choices })
    response.end(stream ? 'data: ' + body + '\n\ndata: [DONE]\n\n' : body)
    return
  }
  if (messages.some(message => message.role === 'system' && message.content.includes('独立的画布审批复核员'))) {
    assert.equal(tools, undefined)
    if (singleCard === 'automatic') approvalReviews.push(JSON.parse(messages.at(-1).content))
    response.writeHead(200, { 'Content-Type': 'application/json' })
    response.end(JSON.stringify({
      id: 'approval-review', object: 'chat.completion', created: 1, model,
      choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant',
        content: reviewFailure ? reviewResult : singleCard === 'automatic' ? '{"decision":"approve","reason":"原话与本组差异一致"}'
          : '{"decision":"approve","reason":"删除请求明确指向当前卡片"}' } }],
    }))
    return
  }
  const evidence = messages.flatMap(message => Array.isArray(message.content) ? message.content : [])
    .find(part => part.type === 'video_url' || part.type === 'image_url')
  const isReview = messages.some(message => Array.isArray(message.content)
    && message.content.some(part => part.text?.includes('请用成片审看技能')))
  if (evidence && isReview) {
    reviewInputs.push(evidence)
    const content = evidence.type === 'video_url'
      ? '连续画面 0–2 秒为红色，没有音轨，无法判断声画同步。'
      : '仅收到红色静帧，无法判断动作连续性。'
    const choices = stream ? [{ index: 0, delta: { role: 'assistant', content }, finish_reason: 'stop' }]
      : [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content } }]
    response.writeHead(200, { 'Content-Type': stream ? 'text/event-stream' : 'application/json' })
    const body = JSON.stringify({ id: 'review', object: 'chat.completion', created: 1, model, choices })
    response.end(stream ? 'data: ' + body + '\n\ndata: [DONE]\n\n' : body)
    return
  }
  const turns = messages.filter(message => message.role === 'user').map(message => message.content)
  const streamingChat = stream && (process.env.CANVAS_ASSISTANT_LOCATION_ONLY || messages.some(message => message.role === 'system' && message.content?.includes('你是 Jellyfish 的画布助手')))
  const replyJson = content => {
    if (!streamingChat) {
      response.writeHead(200, { 'Content-Type': 'application/json' })
      response.end(JSON.stringify(content))
      return
    }
    const { message, ...choice } = content.choices[0]
    response.writeHead(200, { 'Content-Type': 'text/event-stream' })
    response.end('data: ' + JSON.stringify({ ...content, choices: [{ ...choice, delta: message }] }) + '\n\ndata: [DONE]\n\n')
  }
  if (freeTrial && evidence && model === 'browser-assistant-model') {
    replyJson({ id: 'trial', model, choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: '已查看蓝色图片' } }] })
    return
  }
  if (process.env.CANVAS_ASSISTANT_LOCATION_ONLY) {
    const { locationReply } = await import('./canvasAssistantLocation.mjs')
    const content = locationReply(messages, turns.at(-1))
    if (content) {
      replyJson({ id: 'location', object: 'chat.completion', created: 1, model,
        choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content } }] })
      return
    }
  }
  const combined = turns.at(-1) === journey || turns.at(-1) === layoutRecovery
  const reading = typeof turns.at(-1) === 'string' ? turns.at(-1).split('\n\n用户请求：\n').at(-1) : undefined
  if (reading === '准备预算续接' || reading === '继续上一轮未完成的设计（只做预演）') {
    continuationRequests++
    const successor = reading !== '准备预算续接'
    const readId = successor ? 'continuation-read' : 'budget-source-read'
    const needsRead = tools?.some(tool => tool.function.name === 'read_canvas') &&
      !messages.some(message => message.tool_call_id === readId)
    let message
    if (needsRead) {
      message = { role: 'assistant', tool_calls: [{ index: 0, id: readId, type: 'function',
        function: { name: 'read_canvas', arguments: '{}' } }] }
    } else if (successor) {
      assert.ok(messages.some(({ content }) => typeof content === 'string' && content.includes('已有的缓慢推镜设计。')))
      assert.ok(messages.some(({ content }) => typeof content === 'string' && content.includes('续接可保留的改动')))
      message = { role: 'assistant', content: '已在新轮次接续设计。' }
    } else if (!messages.some(item => item.tool_call_id === 'continuation-preview')) {
      message = { role: 'assistant', tool_calls: [{ index: 0, id: 'continuation-preview', type: 'function',
        function: { name: 'preview_canvas_changes', arguments: JSON.stringify({ groups: [
          { title: '可保留的构图记录', changes: [{
            kind: 'add_card', reference: 'budget-note', card: { kind: 'add_text_card', text: '续接可保留的改动' },
          }] },
          { title: '未完成的调整', changes: [{ kind: 'edit_field', change: {
            card_id: 'missing', target: { kind: 'card_text' }, text: '不可应用的改动',
          } }] },
        ] }) } }] }
    } else {
      if (process.env.CANVAS_ASSISTANT_CONTINUATION_ONLY) {
        await advanceClock(80)
      }
      message = { role: 'assistant', content: '已有的缓慢推镜设计。', tool_calls: [{
        index: 0, id: 'budget-consent', type: 'function', function: { name: 'ask_canvas_question',
          arguments: JSON.stringify({ question: '要继续完成这份设计吗？', continue_for: 300 }) },
      }] }
    }
    replyJson({ id: 'budget-consent-reply', object: 'chat.completion.chunk', created: 1, model,
      choices: [{ index: 0, finish_reason: message.tool_calls ? 'tool_calls' : 'stop', message }] })
    return
  }
  if (refreshOnly && reading?.startsWith('中断回归')) {
    const reason = reading.slice(4)
    assert.ok(stream)
    if (dispatchOnly) {
      if (reason === 'sent') {
        response.writeHead(200, { 'Content-Type': 'text/event-stream' })
        response.flushHeaders()
      }
      if (refreshRequests.length === 1) await new Promise(resolve => replyGates.set(reading, resolve))
      if (reason === 'late' || refreshRequests.length === 2) {
        response.writeHead(200, { 'Content-Type': 'text/event-stream' })
        const result = { id: 'late', model, usage: { prompt_tokens: 31, completion_tokens: 7 },
          choices: [{ index: 0, delta: { content: '迟回的完整说明' }, finish_reason: 'stop' }] }
        return response.end('data: ' + JSON.stringify(result) + '\n\ndata: [DONE]\n\ndata: [DONE]\n\n')
      }
      return response.destroy()
    }
    response.writeHead(200, { 'Content-Type': 'text/event-stream' })
    const chunk = (delta, finish_reason = null) => response.write('data: ' + JSON.stringify({
      ...(stopOnly && { usage: { prompt_tokens: 31 } }),
      id: 'partial', model, choices: [{ index: 0, delta, finish_reason }],
    }) + '\n\n')
    chunk({ role: 'assistant', content: '尚未写完第' + refreshRequests.length + '段。' })
    if (reason === 'tool') {
      chunk({ tool_calls: [{ index: 0, id: 'unfinished', type: 'function',
        function: { name: 'preview_canvas_changes', arguments: '{"groups":[' } }] })
    }
    await new Promise(resolve => replyGates.set(reading, resolve))
    if (reason === 'disconnect' || reason === 'tool') return response.destroy()
    if (reason === 'stop') {
      chunk({ content: '迟到正文', tool_calls: [{ index: 0, id: 'late', type: 'function',
        function: { name: 'read_canvas', arguments: '{}' } }] }, 'tool_calls')
    } else chunk({}, reason)
    response.end('data: [DONE]\n\n')
    return
  }
  const streamedRegression = reading?.startsWith('流式回归')
  const lostReplyReceipt = /^(?:草稿)?完成回执丢失(?:自由|分镜)?$/.test(reading ?? '')
  if (streamedRegression || lostReplyReceipt) {
    const readId = 'stream-context'
    if (tools?.some(tool => tool.function.name === 'read_canvas')) {
      const result = messages.find(message => message.role === 'tool' && message.tool_call_id === readId)
      if (!result) {
        if (reading === '流式回归自由' || reading === '流式回归分镜') {
          await new Promise(resolve => replyGates.set(reading + '-read', resolve))
        }
        replyJson({
          id: readId, object: 'chat.completion.chunk', created: 1, model,
          choices: [{ index: 0, finish_reason: 'tool_calls', message: { role: 'assistant',
            ...(refreshOnly && { content: '先看画布。   ' }), tool_calls: [{
            index: 0, id: readId, type: 'function', function: { name: 'read_canvas', arguments: '{}' },
          }] } }],
        })
        return
      }
      assert.ok(Array.isArray(JSON.parse(result.content).cards), 'streamed reply receives the canvas read result')
    }
  }
  if (lostReplyReceipt) {
    replyJson({
      id: 'receipt-reply', object: 'chat.completion', created: 1, model,
      choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: '答复 ' + reading } }],
    })
    return
  }
  if (streamedRegression) {
    assert.ok(stream)
    const delivery = reading.endsWith('预演交付')
    const budget = reading.endsWith('预算提案')
    const proposal = delivery || reading.endsWith('提案')
    const previewId = 'stream-preview'
    if (proposal && messages.some(message => message.role === 'tool' && message.tool_call_id === previewId)) {
      if (budget) {
        assert.ok(messages.some(message => message.role === 'system' && message.content.includes('上限 5 秒')))
        await new Promise(resolve => response.once('close', resolve))
        return
      }
      if (delivery && reading.includes('部分')) {
        const receipts = messages.filter(message => message.role === 'tool' &&
          [previewId, 'preview-repeat', 'preview-exhausted'].includes(message.tool_call_id))
        const last = JSON.parse(receipts.at(-1).content).preview_attempts[0]
        assert.equal(last.remaining, receipts.length === 1 ? 2 : 0)
        if (receipts.length < 3) {
          replyJson({
            id: 'preview-retry', object: 'chat.completion.chunk', created: 1, model,
            choices: [{ index: 0, finish_reason: 'tool_calls', message: { role: 'assistant', tool_calls: [{
              index: 0, id: receipts.length === 1 ? 'preview-repeat' : 'preview-exhausted', type: 'function',
              function: { name: 'preview_canvas_changes', arguments: JSON.stringify({ groups: [{
                title: '目标不存在', changes: [{ kind: 'edit_field', change: {
                  card_id: 'missing', target: { kind: 'card_text' }, text: '不能写入',
                } }],
              }] }) },
            }] } }],
          })
          return
        }
        assert.equal(last.reason, 'unchanged')
      }
      replyJson({
        id: 'preview-reply', object: 'chat.completion.chunk', created: 1, model,
        choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: '校验完成' } }],
      })
      return
    }
    response.writeHead(200, { 'Content-Type': 'text/event-stream' })
    const chunk = (delta, finish_reason = null) => response.write('data: ' + JSON.stringify({ id: 'live-reply', model, choices: [{
      index: 0, delta, finish_reason,
    }] }) + '\n\n')
    if (proposal) {
      assert.ok(tools.some(tool => tool.function.name === 'preview_canvas_changes'))
      chunk({ role: 'assistant', ...(delivery || budget ? { content: designDelivery } : {}), tool_calls: [{
        index: 0, id: previewId, type: 'function', function: { name: 'preview_canvas_changes', arguments: '{"groups":[' },
      }] })
    } else {
      if (refreshOnly) await new Promise(resolve => replyGates.set('after-tool', resolve))
      chunk({ role: 'assistant', content: '## 已到达的首段\n\n' })
    }
    await new Promise(resolve => replyGates.set(reading, resolve))
    if (refreshOnly) {
      chunk({ content: '雨停了。' })
      await new Promise(resolve => replyGates.set('finish', resolve))
    }
    if (proposal) {
      const groups = [{
        title: '镜头', changes: [{ kind: 'add_card', reference: 'shot', card: { kind: 'add_text_card', text: '定稿镜头' } }],
      }]
      if (delivery) {
        const invalid = { title: '目标不存在', changes: [{ kind: 'edit_field', change: {
          card_id: 'missing', target: { kind: 'card_text' }, text: '不能写入',
        } }] }
        if (reading.includes('全部')) groups.splice(0, 1, invalid)
        else groups.push(invalid)
      }
      chunk({ tool_calls: [{ index: 0, function: { arguments: JSON.stringify(groups).slice(1) + '}' } }] }, 'tool_calls')
    } else {
      chunk({ content: refreshOnly ? '\n\n' + '小雨'.repeat(11000) + '\n\n' + layoutMarkdown : layoutMarkdown }, 'stop')
    }
    response.end('data: [DONE]\n\n')
    return
  }
  if (stream && !combined && !streamingChat) {
    assert.equal(turns.at(-1), '准备两版短片旁白')
    response.writeHead(200, { 'Content-Type': 'text/event-stream' })
    response.end('data: ' + JSON.stringify({ choices: [{
      index: 0, delta: { role: 'assistant', content: '旁白生成完成' }, finish_reason: null,
    }] }) + '\n\ndata: [DONE]\n\n')
    return
  }
  if (model === 'browser-tool-model' || combined) {
    const names = tools.map(tool => tool.function.name)
    if (process.env.CANVAS_ASSISTANT_DIALOGUE_ONLY) dialogueTools.push(names)
    assert.ok(names.includes('read_canvas'))
    assert.ok(names.includes('load_canvas_skill'))
    assert.ok(!names.includes('write_file'))
    const result = messages.find(message => message.role === 'tool' && message.tool_call_id === 'context')
    const draft = result && JSON.parse(result.content)
    const draftText = Array.isArray(turns.at(-1)) ? turns.at(-1)[0]?.text : turns.at(-1)
    if (groupsOnly && draftText?.includes('重新拟定名称但不要修改正文')) {
      response.writeHead(400, { 'Content-Type': 'application/json' })
      response.end(JSON.stringify({ error: { message: '受控修订失败', type: 'invalid_request_error' } }))
      return
    }
    const requestDraftCard = draftText?.startsWith('新增潮水文本卡')
    const requestEdit = [unchangedRequest, batchRequest, durationRequest, namedEdit, '改成极慢推近', '把所有视频卡的推近放慢',
      '把这张卡的正文改为缓慢推近', '把这张卡的推近放慢', '把整张画布中这张卡的推近放慢', '把当前选中卡片的推近放慢'].includes(draftText)
    const reference = Array.isArray(turns.at(-1)) && turns.at(-1).find(block => block.text?.startsWith('参考素材 1 '))
    const layoutRequest = draftText === automaticMove || typeof turns.at(-1) === 'string' && turns.at(-1).startsWith('把布局卡')
    const useSkill = ['只从摄影角度看', '/shot-staging 只从摄影角度看'].includes(turns.at(-1))
    const loaded = messages.some(message => message.role === 'tool' && message.tool_call_id === 'load_canvas_skill')
    const proposed = messages.some(message => message.role === 'tool' && message.tool_call_id === 'proposal')
    const proposedLayout = messages.some(message => message.role === 'tool' && message.tool_call_id === 'layout')
    const editChange = change => ({ kind: 'edit_field', change })
    const preview = groups => ({ name: 'preview_canvas_changes', arguments: JSON.stringify({ groups }) })
    let answer = { role: 'assistant', content: requestEdit ? '已给出修改建议' : useSkill ? '建议保持景别，再选择机位。' : '找到原先的草稿' }
    if (recoverHistory && draftText === '请追问雨势') {
      answer = { role: 'assistant', tool_calls: [{ id: 'rain', type: 'function', function: {
        name: 'ask_canvas_question', arguments: JSON.stringify({ question: '需要大雨吗？', options: ['需要', '不要'] }),
      } }] }
    } else if (stopVariants) {
      answer = { role: 'assistant', content: draftText === variants ? '按当前配置提交。' : '请重新授权。' }
    } else if (process.env.CANVAS_ASSISTANT_REPAIR_ONLY && [submitText, variants, question].includes(draftText)) {
      if (draftText === question) await new Promise(resolve => replyGates.set(question, resolve))
      answer = { role: 'assistant', content: '按当前配置提交。' }
    } else if (result && process.env.CANVAS_ASSISTANT_PREPARE_ONLY) {
      observed.push(draft)
      const review = draft.cards.find(card => card.id === 'check')
      const requirement = (requirement_id, text, sources) => editChange({ card_id: review.id, text,
        target: { kind: 'acceptance_requirement', requirement_id, sources } })
      const revising = draftText === '改为右手始终握伞'
      const hand = requirement('hand', revising ? '右手始终握伞' : '右手握伞', [review.check_candidates[0].source])
      const groups = [{ title: '动作', changes: [hand] }]
      if (!revising) groups.unshift({ title: '构图', changes: [requirement('general', '保持构图')] })
      answer = proposed ? { role: 'assistant', content: '请核对验收要求' }
        : { role: 'assistant', tool_calls: [{ id: 'proposal', type: 'function', function: preview(groups) }] }
    } else if (result && process.env.CANVAS_ASSISTANT_CHECK_ONLY) {
      assert.ok(names.includes('request_canvas_check'))
      answer = messages.some(item => item.tool_call_id === 'once') ? { role: 'assistant', content: '收到' }
        : { role: 'assistant', tool_calls: [{ id: 'once', type: 'function', function: {
          name: 'request_canvas_check', arguments: JSON.stringify({ card_id: 'check', target_card_id: 'target', focus: '换手',
            check_model_id: 'browser-assistant-model' }),
        } }] }
    } else if (result && draftText === '再加一个重复的场次') {
      answer = proposed ? { role: 'assistant', content: '无法重复划分' }
        : { role: 'assistant', tool_calls: [{ id: 'proposal', type: 'function', function: {
          name: 'preview_canvas_structure', arguments: JSON.stringify({
            change: { kind: 'chapter_scene', title: '重复', excerpt: '雨点打在玻璃上。' },
          }),
        } }] }
    } else if (result && draftText === '扩大初雨场次并追加人物镜头') {
      const current = draft.cards.find(c => c.text === '天亮了。')
      if (!proposed) answer = { role: 'assistant', tool_calls: [{ id: 'proposal', type: 'function', function: {
        name: 'preview_canvas_structure', arguments: JSON.stringify({
          change: { kind: 'chapter_scene', title: '初雨', card_id: current.id, excerpt: '天亮了。雨点打在玻璃上。',
            shots: [{ description: '阿青望向窗外', participants: ['qing'] }] },
        }),
      } }] }
    } else if (result && draftText === '追加初雨场次和一个空镜') {
      if (!proposed) answer = { role: 'assistant', tool_calls: [{ id: 'proposal', type: 'function', function: {
        name: 'preview_canvas_structure', arguments: JSON.stringify({
          change: { kind: 'chapter_scene', title: '初雨', excerpt: '天亮了。', shots: [{ description: '远景看天边微光' }] },
        }),
      } }] }
    } else if (draftText === '分析窗边特写，修改追逐的标题' && result) {
      const choice = messages.find(item => item.tool_call_id === 'target-choice')
      answer = choice ? { role: 'assistant', content: '原追逐卡已移除，未处理。' } : { role: 'assistant', tool_calls: [{
        id: 'target-choice', type: 'function', function: { name: 'ask_canvas_question', arguments: JSON.stringify({
          question: '修改哪张追逐卡？', candidates: draft.cards.filter(item => item.id.startsWith('race-')).map(item => ({
            card_id: item.id, summary: item.prompt.segments[0].text,
          })),
        }) },
      }] }
    } else if (readCoverageOnly && draftText?.startsWith('检查所有视频卡')) {
      const detail = messages.find(item => item.tool_call_id === 'detail')
      const summary = draftText.endsWith('摘要')
      const query = { card_type: 'model.video', card_ids: ['target', 'other'] }
      const call = (id, fn) => ({ role: 'assistant', tool_calls: [{ id, type: 'function', function: fn }] })
      const read = options => ({ name: 'read_canvas', arguments: JSON.stringify({ ...query, ...options }) })
      if (!result) answer = call('context', read({ view: 'summary' }))
      else if (!summary && !detail) answer = call('detail', read({ view: 'detail', limit: 1 }))
      else if (!proposed) {
        const seen = detail && JSON.parse(detail.content).cards[0].id
        const unread = draft.cards.find(item => item.id !== seen)
        answer = call('proposal', preview([{ title: '调整推近', changes: [editChange({
          card_id: unread.id, target: { kind: 'video_prompt_segment', segment_id: 'text' }, text: '缓慢推近',
        })] }]))
      } else answer = { role: 'assistant', content: summary ? '摘要检查结束' : '分页检查结束' }
    } else if (draftText === '请确认要优化的镜头') {
      const choice = messages.find(item => item.tool_call_id === 'target-choice')
      answer = choice ? { role: 'assistant', content: '已收到目标选择' } : { role: 'assistant', tool_calls: [{
        id: 'target-choice', type: 'function', function: { name: 'ask_canvas_question', arguments: JSON.stringify({
          question: '要修改哪个镜头？', candidates: [{ card_id: 'target', summary: '第一版' }, { card_id: 'other', summary: '第二版' }],
        }) },
      }] }
    } else if (draftText?.includes(multipleToolRequest)) {
      const received = messages.filter(message => message.role === 'tool').map(message => message.tool_call_id)
      const read = id => ({ id, type: 'function', function: { name: 'read_canvas', arguments: '{}' } })
      if (!received.includes('context')) {
        answer = { role: 'assistant', tool_calls: [read('context'), read(parallelToolId)] }
      } else if (!received.includes('sequential-read')) {
        await new Promise(resolve => replyGates.set('parallel-finished', resolve))
        answer = { role: 'assistant', tool_calls: [read('sequential-read')] }
      } else {
        await new Promise(resolve => replyGates.set('sequential-finished', resolve))
      }
    } else if (stopCompletion && result && draftText === freshRequest) {
      answer = { role: 'assistant', content: '建议冷蓝色调。' }
    } else if (!result) {
      answer = { role: 'assistant', tool_calls: [{
        id: 'context', type: 'function', function: { name: 'read_canvas', arguments: '{}' },
      }] }
    } else if (dialogue.has(draftText)) {
      assert.deepEqual(draft.cards.map(card => card.id), ['target'])
      const content = draftText === '这张卡的正文是什么？'
        ? '当前正文是' + draft.cards[0].prompt.segments[0].text + '。'
        : dialogue.get(draftText)
      answer = { role: 'assistant', content }
    } else if (videoCompletion) {
      answer = { role: 'assistant', content: '分镜方案：雨巷缓慢推近 8 秒。' }
      if (stopCompletion && draftText === delegateRequest) {
        answer = { role: 'assistant', tool_calls: [{ id: 'dispatch', type: 'function', function: {
          name: 'delegate_canvas_tasks', arguments: JSON.stringify({ tasks: [
            { id: 'design', role: 'storyboard-design', task: '设计雨巷构图' },
          ] }),
        } }] }
      }
      if ((draftText === '按此方案继续' || (failedCompletion || stopCompletion) && draftText === '请按方案创建视频卡') && !proposed) {
        answer = { role: 'assistant', tool_calls: [{ id: 'proposal', type: 'function', function: preview([
          { title: '独立参考', changes: [{ kind: 'add_card', reference: 'street',
            card: { kind: 'add_text_card', text: '雨巷参考' } }] },
        ]) }] }
      }
      if (stopCompletion && [delegateRequest, '请按方案创建视频卡'].includes(draftText)) {
        const tool = answer.tool_calls[0].function.name
        assert.ok(names.includes(tool), tool)
        await new Promise(resolve => replyGates.set(tool, resolve))
      }
    } else if (draftText?.includes('侧面角色参考验收')) {
      const groups = [{ title: '侧面角色', changes: [
        { kind: 'add_card', reference: 'hero', card: { kind: 'add_catalog_card', card_type: 'reference.character' } },
        editChange({ card_id: 'hero', target: { kind: 'reference_name' }, text: '孙悟空｜侧面角色参考' }),
      ] }]
      answer = proposed ? { role: 'assistant', content: '侧面修改等待核对' }
        : { role: 'assistant', tool_calls: [{ id: 'proposal', type: 'function', function: preview(groups) }] }
    } else if (draftText?.includes('独立字段组审批验收')) {
      const changes = [{ title: '正文独立组', changes: [
        editChange({ card_id: 'shared-field-review', target: { kind: 'card_text' }, text: draftText.includes('再次') ? '再次批准的正文' : '批次批准的正文' }),
      ] }, { title: '名称独立组', changes: [
        editChange({ card_id: 'shared-field-review', target: { kind: 'card_display_title' }, text: '批次拒绝的卡名' }),
      ] }]
      answer = proposed ? { role: 'assistant', content: '同一卡上的两个独立组等待核对' }
        : { role: 'assistant', tool_calls: [{ id: 'proposal', type: 'function', function: preview(changes) }] }
    } else if (draftText?.includes('关联卡审批验收')) {
      const groups = [{ title: '孙悟空｜定妆图位（待补）', changes: [
        { kind: 'add_card', reference: 'hero', card: { kind: 'add_catalog_card', card_type: 'reference.character' } },
        editChange({ card_id: 'hero', target: { kind: 'reference_name' }, text: '孙悟空｜角色参考' }),
        { kind: 'add_card', reference: 'image', card: { kind: 'add_catalog_card', card_type: 'content.image' } },
        { kind: 'connect_cards', source_card: 'image', source_port: 'image', target_card: 'hero', target_port: 'image_source' },
      ] }, { title: '独立笔记', changes: [
        { kind: 'add_card', reference: 'note', card: { kind: 'add_text_card', text: '独立笔记已写入' } },
      ] }]
      if (draftText.includes('本卡修订')) {
        groups[0].changes.unshift(groups[0].changes.splice(2, 1)[0])
        groups.push({ title: '暂缓笔记', changes: [
          { kind: 'add_card', reference: 'unused', card: { kind: 'add_text_card', text: '这张笔记应被拒绝' } },
        ] })
      }
      answer = proposed ? { role: 'assistant', content: '关联卡片和连线等待核对' }
        : { role: 'assistant', tool_calls: [{ id: 'proposal', type: 'function', function: preview(groups) }] }
    } else if (draftText?.includes('独立待审批验收')) {
      const groups = [{ title: '独立待审批', changes: [
        editChange({ card_id: 'conflict-1', target: { kind: 'card_text' }, text: '独立建议' }),
      ] }]
      answer = proposed ? { role: 'assistant', content: '独立建议等待核对' }
        : { role: 'assistant', tool_calls: [{ id: 'proposal', type: 'function', function: preview(groups) }] }
    } else if (draftText?.includes('把第三组连到修订模型卡')) {
      const groups = [{ title: '修订第三组的连线', changes: [
        { kind: 'connect_cards', source_card: 'conflict-3', source_port: 'text', target_card: 'revised-model', target_port: 'text' },
      ] }]
      answer = proposed ? { role: 'assistant', content: '修订连线等待核对' }
        : { role: 'assistant', tool_calls: [{ id: 'proposal', type: 'function', function: preview(groups) }] }
    } else if (draftText?.includes(linkRevisionNote)) {
      const groups = [{ title: '调整参考连线', changes: [
        { kind: 'connect_cards', source_card: 'linked-reference', source_port: 'text', target_card: 'linked-model', target_port: 'text' },
      ] }]
      answer = proposed ? { role: 'assistant', content: '修订连线等待核对' }
        : { role: 'assistant', tool_calls: [{ id: 'proposal', type: 'function', function: preview(groups) }] }
    } else if (draftText?.includes('哪张保留了原值')) {
      const receipts = messages.filter(item => item.role === 'assistant').map(item => item.content).join('\n')
      assert.match(receipts, /"outcome": "kept_current"[^\n]+"id": "conflict-2"/)
      assert.match(receipts, /"outcome": "applied"[^\n]+"id": "conflict-4"/)
      answer = { role: 'assistant', content: '构图 2 保留了手动修改。' }
    } else if (draftText?.includes(conflictRequest)) {
      const groups = [1, 2, 3, 4].map(index => ({ title: '构图 ' + index, changes: [
        editChange({ card_id: 'conflict-' + index, target: { kind: 'card_text' }, text: '建议构图 ' + index }),
      ] }))
      if (process.env.CANVAS_ASSISTANT_CONFLICT_ONLY) {
        groups[3].changes = [
          { kind: 'remove', card_id: 'conflict-4', target: { kind: 'delete_card' } },
          editChange({ card_id: 'linked-reference', target: { kind: 'card_text' }, text: '同组参考更新' }),
          { kind: 'connect_cards', source_card: 'linked-reference', source_port: 'text', target_card: 'linked-model', target_port: 'text' },
        ]
        groups.splice(2, 0, { title: '独立改名', changes: [
          editChange({ card_id: 'conflict-2', target: { kind: 'card_display_title' }, text: '建议卡名 2' }),
        ] })
      }
      if (process.env.CANVAS_ASSISTANT_CONFLICT_RETRY_ONLY) {
        const link = source_card => ({ kind: 'connect_cards', source_card, source_port: 'text', target_card: 'linked-model', target_port: 'text' })
        groups[2].changes.push(link('conflict-3'))
        groups[3].changes.unshift(link('conflict-4'))
      }
      answer = proposed ? { role: 'assistant', content: '请核对四张构图卡' } : {
        role: 'assistant', tool_calls: [{ id: 'proposal', type: 'function',
          function: preview(groups),
        }],
      }
    } else if (draftText?.includes('逐卡审批验收')) {
      if (freeTrial && draftText.includes('再拟六张')) {
        slowReplyArrived()
        await slowReplyAllowed
      }
      const reference = draftText.includes('由另一会话') ? 'concurrent-review-shot-' : 'review-shot-'
      const groups = Array.from({ length: 6 }, (_, index) => ({
        title: '镜头 ' + (index + 1),
        changes: [{ kind: 'add_card', reference: reference + index,
          card: { kind: 'add_text_card', text: '逐卡写入 ' + (index + 1) } }],
      }))
      answer = proposed ? { role: 'assistant', content: '六张卡待核对' }
        : { role: 'assistant', tool_calls: [{ id: 'proposal', type: 'function', function: preview(groups) }] }
    } else if (draftText?.includes('审批总览验收')) {
      const note = (card_id, text) => editChange({ card_id, target: { kind: 'card_text' }, text })
      const disconnect = { kind: 'remove', card_id: 'approval-target',
        target: { kind: 'disconnect_cards', edge_id: 'approval-edge' } }
      const groups = draftText.includes('仅断线') ? [{ title: '断开参考', changes: [disconnect] }] : [
        { title: '修改一张卡上的两个字段', suggestion: '先校对时长，再更新镜头正文。', changes: [
          editChange({ card_id: 'approval-target', target: { kind: 'video_duration' }, text: '3' }),
          editChange({ card_id: 'approval-target', target: { kind: 'video_prompt_segment', segment_id: 'text' },
            text: '镜头定稿' }),
        ] },
        { title: '改同名卡', changes: [note('approval-first', '参考一更新'), note('approval-second', '参考二更新')] },
        { title: '删除旧卡', changes: [{ kind: 'remove', card_id: 'approval-old', target: { kind: 'delete_card' } }] },
        { title: '断开参考', changes: [disconnect] },
      ]
      if (draftText.includes('修订为远景')) groups[0].changes[1].change.text = '远景定稿'
      answer = proposed ? { role: 'assistant', content: '审批总览验收提案已就绪' }
        : { role: 'assistant', tool_calls: [{ id: 'proposal', type: 'function', function: preview(groups) }] }
    } else if (draftText?.includes(parameterRequest)) {
      parameterRequests++
      const received = new Map(messages.filter(message => message.role === 'tool')
        .map(message => [message.tool_call_id, message.content]))
      if (partialPreview) {
        await advanceClock(expireAnswer && received.has('parameter-answer') ? 261 : 20)
        previewReports = messages.filter(item => item.role === 'tool' && item.name === 'preview_canvas_changes')
          .flatMap(item => JSON.parse(item.content).preview_attempts)
        assert.ok(received.has('context'))
      }
      const duration = value => ({ title: '镜头时长', changes: [editChange({
        card_id: 'parameter-shot', target: { kind: 'video_duration' }, text: value,
      })] })
      let call
      let content
      if (linkedCorrection) {
        if (received.has('linked-preview')) content = '保留构图说明'
        else call = ['linked-preview', preview([{ ...duration('3'), title: '另行重试' }])]
      } else if (!received.has('parameter-preview')) {
        call = ['parameter-preview', preview([duration('2.5'), {
          title: '构图说明', changes: [editChange({
            card_id: 'parameter-notes', target: { kind: 'card_text' }, text: '确认右侧构图',
          })],
        }])]
        content = parameterDesign
      } else if (!received.has('parameter-repeat')) {
        call = [received.has('parameter-answer') ? 'parameter-repeat' : 'parameter-answer', { name: 'ask_canvas_question', arguments: JSON.stringify({
          question: parameterQuestion, options: parameterChoices,
        }) }]
      } else if (retryAnswer && !received.has('retry-3')) {
        const index = [...received.keys()].filter(id => id.startsWith('retry-')).length
        const attempts = repeatAnswer ? ['2.5', '4.5', '5'] : ['3.5', '4.5', '5']
        call = ['retry-' + (index + 1), preview([{ ...duration(attempts[index]), title: '再试' + index }])]
      } else if (lastCorrection && !received.has('retry-1')) {
        call = ['retry-1', preview([{ ...duration('3.5'), title: '另试时长' }])]
      } else if (!retryAnswer && received.get('parameter-answer') === parameterChoices[0] && !received.has('parameter-update')) {
        call = ['parameter-update', preview([duration(lastCorrection ? '3.0' : '3')])]
      } else {
        content = matrix ? layoutMarkdown : received.get('parameter-answer')
      }
      answer = call ? { role: 'assistant', content, tool_calls: [{ id: call[0], type: 'function', function: call[1] }] }
        : { role: 'assistant', content }
    } else if (turns.at(-1) === consecutiveQuestions) {
      const next = ['mood', 'viewpoint'].find(id => !messages.some(message => message.tool_call_id === id))
      answer = next ? { role: 'assistant', tool_calls: [{
        id: next, type: 'function', function: { name: 'ask_canvas_question', arguments: JSON.stringify(next === 'mood'
          ? { question: '先确认情绪', options: ['紧张', '放松'] }
          : { question: replayedQuestion, options: ['正面', '侧面'] }) },
      }] } : { role: 'assistant', content: replayedReply }
    } else if (turns.at(-1) === '/plan 先确认这一段的情绪') {
      const choice = messages.find(message => message.role === 'tool' && message.tool_call_id === 'creative-choice')
      answer = choice ? { role: 'assistant', content: '这一段采用：' + choice.content } :
        { role: 'assistant', tool_calls: [{
          id: 'creative-choice', type: 'function', function: { name: 'ask_canvas_question',
            arguments: JSON.stringify({ question: '这一段要用哪种情绪？', options: ['紧张逼近', '保持疏离'] }) },
        }] }
    } else if (useSkill && !loaded) {
      answer = { role: 'assistant', tool_calls: [{
        id: 'load_canvas_skill', type: 'function', function: { name: 'load_canvas_skill',
          arguments: JSON.stringify({ skill_id: 'shot-staging' }) },
      }] }
    } else if (layoutRequest && !proposedLayout) {
      assert.ok(names.includes('preview_canvas_layout'))
      const card_ids = draftText === automaticMove ? ['target'] : ['layout-left', 'layout-right']
      const positions = Object.fromEntries(card_ids.map(id => [id, {
        x: draft.layout_positions[id].x + 70, y: draft.layout_positions[id].y,
      }]))
      answer = { role: 'assistant', tool_calls: [{
        id: 'layout', type: 'function', function: { name: 'preview_canvas_layout',
          arguments: JSON.stringify({ card_ids, group_name: turns.at(-1).includes('分组') ? '片头' : undefined,
            placement: turns.at(-1).includes('整理') ? { kind: 'arrange' } : { kind: 'move', positions } }) },
      }] }
    } else if (combined && !proposed) {
      const card_id = draft.target_card_ids[0]
      answer = { role: 'assistant', tool_calls: [{ id: 'proposal', type: 'function', function: preview([{ title: '推近速度', changes: [editChange({
        card_id, target: { kind: 'video_prompt_segment', segment_id: 'text' }, text: '缓慢推近',
      })] }]) }] }
    } else if (combined && !proposedLayout && draft.layout_positions?.target) {
      const basis = draft.layout_positions.target
      answer = { role: 'assistant', tool_calls: [{
        id: 'layout', type: 'function', function: { name: 'preview_canvas_layout',
          arguments: JSON.stringify({ card_ids: ['target'], placement: {
            kind: 'move', positions: { target: { x: basis.x + 70, y: basis.y } },
          } }) },
      }] }
    } else if (draftText?.includes('改为弧线，保留缓慢推近，不修改起点') && !proposed) {
      answer = { role: 'assistant', tool_calls: [{
        id: 'proposal', type: 'function', function: preview([
          { title: '推进轨迹', changes: [editChange({
            card_id: 'target', target: { kind: 'video_prompt_segment', segment_id: 'text' }, text: '缓慢推近',
          }), editChange({
            card_id: 'target', target: { kind: 'video_prompt_segment', segment_id: 'path' }, text: '弧线',
          })] },
        ]),
      }] }
    } else if (process.env.CANVAS_ASSISTANT_REPAIR_ONLY && !proposed) {
      assert.equal(draft.cards.find(card => card.id === 'target').check_issue.finding.message, '左手持伞需复核')
      answer = { role: 'assistant', tool_calls: [{ id: 'proposal', type: 'function', function: preview([
        { title: '调整持伞手', changes: [editChange({ card_id: 'target',
          target: { kind: 'model_prompt_segment', segment_id: 'body' }, text: '右手持伞' })] },
      ]) }] }
    } else if (draftText === '只改第一段的快速推近' && !proposed) {
      answer = { role: 'assistant', tool_calls: [{ id: 'proposal', type: 'function', function: preview([
        { title: '局部改稿', changes: [editChange({ card_id: 'target',
          target: { kind: 'model_prompt_segment', segment_id: 'text', match_text: '快速推近' }, text: '缓慢推近' })] },
      ]) }] }
    } else if (draftText === '改成极慢推近' && draft && !proposed) {
      const groups = slowPush({ cards: draft.cards.filter(card => card.id === 'target') })
      groups[0].changes[0].change.text = '极慢推近'
      answer = { role: 'assistant', tool_calls: [{ id: 'proposal', type: 'function', function: preview(groups) }] }
    } else if (draftText === batchRequest && draft) {
      const groups = singleCard !== 'failed' ? [...slowPush(draft), {
        title: '节奏备注', changes: [{ kind: 'add_card', reference: 'note', card: { kind: 'add_text_card', text: '先停顿' } }],
      }] : []
      groups.push({ title: '镜头连线', changes: [
        { kind: 'add_card', reference: 'script', card: { kind: 'add_text_card', text: '窗前' } },
        { kind: 'add_card', reference: 'shot', card: { kind: 'add_model_card', modality: 'text', prompt: '近景' } },
        { kind: 'connect_cards', source_card: 'script', source_port: singleCard === 'approval' ? 'text' : 'image', target_card: 'shot', target_port: 'text' },
      ] })
      answer = proposed ? { role: 'assistant', content: '请核对镜头设计。' }
        : { role: 'assistant', content: designDelivery, tool_calls: [{ id: 'proposal', type: 'function', function: preview(groups) }] }
    } else if (['attempts', 'cycle'].includes(singleCard) && draft) {
      const index = messages.filter(message => message.role === 'tool' && message.name === 'preview_canvas_changes').length
      const text = ['2.5', '3.5', singleCard === 'cycle' ? '2.50' : '4.5', '5'][index]
      if (text) {
        const groups = [{ title: '另试节奏 ' + index, changes: [editChange({
          card_id: draft.cards[0].id, target: { kind: 'video_duration' }, text,
        })] }]
        if (!index) groups.unshift(...slowPush(draft))
        answer = { role: 'assistant', tool_calls: [{ id: 'attempt-' + index, type: 'function', function: preview(groups) }] }
      }
    } else if (requestEdit && !proposed) {
      if (readCoverageOnly) await new Promise(resolve => replyGates.set('draft-read', resolve))
      const card = draft.cards.find(item => item.id === (proposalOnly ? 'target' : draft.target_card_ids[0]))
      const target = { kind: 'video_prompt_segment', segment_id: 'text' }
      const edit = { card_id: card.id, target, text: '缓慢推近' }
      const operation = draftText === durationRequest ? preview([
        { title: '缺少时长', changes: [editChange({ card_id: card.id, target: { kind: 'video_duration' } })] },
        { title: '整秒镜头', changes: [editChange({ card_id: card.id, target: { kind: 'video_duration' }, text: '3.0' })] },
        { title: '半拍镜头', changes: [{ kind: 'add_card', reference: 'half',
          card: { kind: 'add_model_card', modality: 'video', seconds: 2.5 } }] },
      ]) : singleCard ? preview(slowPush(draft)) : readCoverageOnly ? preview(['target', 'other'].map(card_id => ({
        title: card_id + '推近速度', changes: [editChange({ ...edit, card_id,
          target: { ...target, segment_id: draft.cards.find(item => item.id === card_id).prompt.segments[0].id },
        })],
      }))) : preview(card.prompt?.segments?.some(segment => segment.id === 'path') ? [
        { title: '推进轨迹', changes: [editChange(edit), editChange({ card_id: card.id,
          target: { kind: 'video_prompt_segment', segment_id: 'path' }, text: '直线' })] },
        { title: '起点', changes: [editChange({ card_id: card.id,
          target: { kind: 'video_prompt_segment', segment_id: 'start' }, text: '走廊入口' })] },
      ] : [{ title: '推近速度', changes: [editChange(edit)] }])
      answer = { role: 'assistant', tool_calls: [{ id: 'proposal', type: 'function', function: operation }] }
    } else if (draftText === unchangedRequest) {
      answer = { role: 'assistant', content: '已检查推近速度。' }
    } else if (draftText === namedEdit) {
      answer = { role: 'assistant', content: '只预演窗边特写，未写入。' }
    } else if (requestDraftCard && !proposed) {
      answer = { role: 'assistant', tool_calls: [{ id: 'proposal', type: 'function', function: preview([
        { title: '新建文本', changes: [{ kind: 'add_card', reference: 'tide', card: { kind: 'add_text_card', text: '潮水涌入' } }] },
      ]) }] }
    } else if (reference && !proposed) {
      const file = JSON.parse(reference.text.slice('参考素材 1 '.length))
      answer = { role: 'assistant', tool_calls: [{ id: 'proposal', type: 'function', function: {
        name: 'preview_canvas_structure', arguments: JSON.stringify({
          change: { kind: 'adopt_first_frame', card_id: draft.target_card_ids[0], file_id: file.file_id },
        }),
      } }] }
    } else if (!requestEdit && !reference && !layoutRequest) {
      observed.push(draft)
    }
    if (stream) {
      const delta = { ...answer, ...(answer.tool_calls ? { tool_calls: answer.tool_calls.map((call, index) => ({
        ...call, index,
      })) } : {}) }
      response.writeHead(200, { 'Content-Type': 'text/event-stream' })
      response.end('data: ' + JSON.stringify({ id: 'edit-reply', model, choices: [{
        index: 0, delta, finish_reason: answer.tool_calls ? 'tool_calls' : 'stop',
      }] }) + '\n\ndata: [DONE]\n\n')
      return
    }
    response.writeHead(200, { 'Content-Type': 'application/json' })
    response.end(JSON.stringify({
      id: 'test-reply', object: 'chat.completion', created: 1, model,
      choices: [{ index: 0, finish_reason: answer.tool_calls ? 'tool_calls' : 'stop', message: answer }],
    }))
    return
  }
  assert.equal(model, 'browser-assistant-model')
  assert.equal(tools, undefined)
  const plainContext = typeof turns.at(-1) === 'string' && turns.at(-1).match(/本轮画布参考数据：\n(.+)\n\n用户请求：\n分析原卡片$/)
  if (plainContext) {
    observed.push(JSON.parse(plainContext[1]))
    replyJson({
      id: 'plain-context', object: 'chat.completion', created: 1, model,
      choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: '文字模型找到了当前草稿' } }],
    })
    return
  }
  const writeRequest = turns.at(-1)
  const actualText = typeof writeRequest === 'string' ? writeRequest.split('\n\n用户请求：\n').at(-1) : writeRequest
  if (singleCard && actualText === '把这张卡的推近放慢') {
    const read = JSON.parse(writeRequest.match(/本轮画布参考数据：\n(.+)\n\n用户请求：/)[1])
    const content = JSON.stringify({ reply: '已给出修改建议', groups: slowPush(read) })
    replyJson({ id: 'slow-push', object: 'chat.completion', created: 1, model,
      choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content } }] })
    return
  }
  if (typeof writeRequest === 'string' && /用户请求：\n(?:写入画布|按此方案继续)$/.test(writeRequest)) {
    const content = JSON.stringify({ reply: '请审批镜头卡', groups: [{ title: '镜头方案', changes: [{
      kind: 'add_card', reference: 'shot-01', card: { kind: 'add_text_card', text: '镜头 01 用慢速推近。' },
    }] }] })
    replyJson({
      id: 'write-plan', object: 'chat.completion', created: 1, model,
      choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content } }],
    })
    return
  }
  turns[turns.length - 1] = actualText
  if (!turns.some(value => typeof value === 'string' && value.startsWith('分镜准备中'))) prompts.push(turns)
  if (turns.at(-1) === '分镜准备中') {
    noteSceneSource()
    await sceneSourceReleased
  }
  if (turns.at(-1) === '需要补充的一轮') {
    noteSteerSource()
    await steerSourceReleased
  }
  if (turns.at(-1).includes('先别生成，先给简洁方案')) {
    replyJson({
      id: 'current-turn-steer', object: 'chat.completion', created: 1, model,
      choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: '已采纳补充，先给简洁方案' } }],
    })
    return
  }
  if (turns.at(-1) === '自由二') {
    slowReplyArrived()
    await slowReplyAllowed
  }
  replyJson({
    id: 'test-reply', object: 'chat.completion', created: 1, model,
    choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: '答复 ' + turns.at(-1) } }],
  })
})
await new Promise((resolve, reject) => provider.once('error', reject).listen(0, '127.0.0.1', resolve))
const python = process.env.CANVAS_BROWSER_PYTHON
const approvalGate = join(output, 's02e6-approval-gate')
const backend = spawn(python || 'uv', [...(python ? [] : ['run', '--no-sync', 'python']), '-m', 'tests.generation_canvas_browser_server'], {
  cwd: join(root, '../backend'),
  env: { ...process.env, ...(raceConflicts && { CANVAS_BROWSER_APPROVAL_GATE: approvalGate }), CANVAS_BROWSER_DATABASE: join(output, 'browser.sqlite'), CANVAS_BROWSER_PORT: String(apiPort),
    CANVAS_BROWSER_ASSISTANT_PROVIDER: 'http://127.0.0.1:' + provider.address().port,
    CANVAS_BROWSER_MEDIA_STORAGE: join(output, 'media'), CANVAS_BROWSER_ASSISTANT_REVIEW: '1',
 },
  stdio: ['ignore', 'pipe', 'pipe'],
})
captureBackend(backend, output)
let server, browser, worker
function startWorker() {
  const mysqlCheck = (freeTrial || reconnect || stopVariants || process.env.CANVAS_ASSISTANT_CHECK_ONLY) && process.env.CANVAS_ASSISTANT_MYSQL_URL
  const entry = mysqlCheck
    ? ['tests.canvas_text_check_worker'] : ['tests.worker_process', '--sqlite-root', output]
  worker = spawn(python || 'uv', [...(python ? [] : ['run', '--no-sync', 'python']), '-m', ...entry], {
    cwd: join(root, '../backend'),
    env: { ...process.env, ...(!mysqlCheck && { DATABASE_URL: 'sqlite+aiosqlite:///' + join(output, 'browser.sqlite') }),
      CANVAS_BROWSER_DATABASE: join(output, 'browser.sqlite'), CANVAS_BROWSER_MEDIA_STORAGE: join(output, 'media'),
      S3_PUBLIC_BASE_URL: api, S3_BUCKET_NAME: '', S3_ENDPOINT_URL: '', S3_ORPHAN_CLEANUP_SCOPE: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  captureBackend(worker, output)
}
const cleanup = browserCleanup(() => ({ browser, server, backend }))
try {
  let ready = false
  for (let attempt = 0; attempt < (freeTrial || reconnect || stopVariants || stopCompletion ? 720 : 80); attempt++) {
    if (backend.exitCode !== null) throw new Error('isolated backend exited')
    try { if ((await fetch(canvasApi)).ok) { ready = true; break } } catch { /* Startup. */ }
    await delay(250)
  }
  assert.ok(ready)
  const creation = await fetch(canvasApi, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: '自由对话' }),
  })
  assert.ok(creation.ok)
  const free = (await creation.json()).data
  const scene = await createStoryboardCanvas(canvasApi, '分镜对话')
  server = await createViteServer({
    root, cacheDir: join(output, 'vite-cache'),
    server: { host: '127.0.0.1', port: webPort, strictPort: true, open: false, proxy: { '/api': api } },
  })
  await server.listen()
  browser = await chromium.launch({ headless: true, channel: process.env.PLAYWRIGHT_CHANNEL })
  if (freeTrial || process.env.CANVAS_ASSISTANT_CONTINUATION_ONLY || reconnect || stopVariants || proposalOnly || refreshOnly || groupsOnly || process.env.CANVAS_ASSISTANT_AUTHORIZATION_ONLY ||
    process.env.CANVAS_ASSISTANT_PARAMETER_ONLY || process.env.CANVAS_ASSISTANT_LOCATION_ONLY) {
    // 在独立页面预热 Vite，实测页面仍执行原 8 秒限制。
    const warmup = await browser.newPage()
    await warmup.goto('http://127.0.0.1:' + webPort + '/canvases')
    await warmup.close()
  }
  async function prepareRepairCanvas() {
    const url = canvasApi + '/' + free.id
    const request = async (path, body, method = body ? 'POST' : 'GET', headers = {}) => {
      const response = await fetch(url + path, { method, headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) })
      assert.ok(response.ok, await response.clone().text())
      return (await response.json()).data
    }
    await request('', { request_id: 'seed', expected_revision: free.revision, document: { ...free.document, cards: [
      { id: 'target', type: 'model.text', model_id: 'browser-assistant-model',
        prompt: { segments: [{ id: 'body', kind: 'text', text: '左手持伞' }] } },
      { id: 'check', type: 'review.check', check_model_id: 'browser-assistant-model',
        acceptance_requirements: [{ id: 'button', content: '保留铜扣' }, { id: 'hand', content: '右手持伞' }] },
    ], edges: [{ id: 'observe', source_card: 'target', source_port: 'check_basis', target_card: 'check', target_port: 'check_basis' }],
    input_order: { check: { check_basis: ['observe'] } } } }, 'PUT')
    await request('/assistant/model', { model_id: 'browser-tool-model' }, 'PATCH')
    startWorker()
    return request
  }
  const context = await browser.newContext({ viewport: { width: 1440, height: 960 } })
  const page = await context.newPage()
  page.on('pageerror', error => console.error('Canvas browser page error:', error))
  page.setDefaultTimeout(8000)
  await page.addInitScript(() => { window.__ENV = { BACKEND_URL: window.location.origin } })
  const base = 'http://127.0.0.1:' + webPort
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin: base })
  const panel = page.getByRole('complementary', { name: '画布助手' })
  const open = async () => {
    await page.getByRole('button', { name: '打开画布助手', exact: true }).click()
    await panel.getByRole('textbox', { name: '给画布助手发消息' }).waitFor()
  }
  await page.goto(base + '/canvases/' + free.id)
  await open()
  await panel.getByRole('combobox', { name: '助手模型' }).click()
  await page.locator('.ant-select-item-option').getByText(
    'browser-assistant-model · 可读画布文字 · 可读图片与视频静帧', { exact: true },
  ).waitFor()
  await panel.getByRole('combobox', { name: '助手模型' }).press('Escape')
  await panel.getByRole('button', { name: '关闭画布助手' }).click()
  await panel.waitFor({ state: 'hidden' })

  // 逐卡确认只展示摘要，完整字段差异通过公开会话快照核对。
  const pendingEdits = async canvas => {
    const query = canvas.project_id ? '?project_id=' + canvas.project_id : ''
    const history = await readCanvasChat(canvas.id, query)
    const groups = history.turns.findLast(turn => turn.proposal?.groups?.some(group => group.state === 'pending'))?.proposal.groups
    assert.ok(groups?.length, 'expected a pending proposal')
    return groups.filter(group => group.state === 'pending').flatMap(group => group.edits)
  }
  const approvalTitle = '修改建议'
  const conflictTitle = '处理写入冲突'
  const activeDecision = name => panel.locator('.canvas-assistant-decision-slot').getByRole('region', { name, exact: true })
  const decisionEntry = (name, source = panel) => source.getByRole('button', { name, exact: true })
    .and(page.locator('button[aria-expanded]')).last()
  const openDecision = async () => {
    const decision = activeDecision(approvalTitle)
    await decision.getByText('当前问题', { exact: true }).waitFor()
    await decision.getByText('模型建议', { exact: true }).waitFor()
    await decision.getByText('影响范围', { exact: true }).waitFor()
    assert.equal(await decisionEntry(approvalTitle).count(), 0)
    return decision
  }
  const decideProposal = proposal => proposal.getByRole('button', { name: '同意', exact: true }).click()
  const confirmationRow = async (decision, wraps = false) => {
    const positions = []
    for (const name of ['同意', '拒绝', '输入其他意见']) {
      const button = decision.getByRole('button', { name, exact: true })
      await button.waitFor()
      assert.equal(await button.evaluate(element => getComputedStyle(element).fontSize), '13px')
      positions.push(await button.boundingBox())
    }
    const surface = await decision.boundingBox()
    const expectedHeight = page.viewportSize().width <= 600 ? 36 : 32
    assert.ok(positions.every(box => Math.abs(box.height - expectedHeight) < 1
      && box.x >= surface.x && box.x + box.width <= surface.x + surface.width + 1),
      'confirmation buttons fit inside the card: ' + JSON.stringify(positions))
    const [approve, reject, feedback] = positions
    assert.ok(approve.width < feedback.width && reject.width < feedback.width, 'button widths follow their labels')
    assert.ok(Math.abs(approve.y - reject.y) < 2 && reject.x >= approve.x + approve.width)
    if (wraps) assert.ok(feedback.y >= reject.y + reject.height, 'feedback wraps below the first two buttons')
    else assert.ok(Math.abs(approve.y - feedback.y) < 2 && feedback.x >= reject.x + reject.width,
      'feedback sits beside the first two buttons')
    return { positions, surface }
  }
  const verifyDecisionPalettes = async (decision, evidence, widthAfter) => {
    let darkBackground
    for (const [theme, background] of [['经典深色', 'rgb(27, 27, 27)'], ['雾蓝微渐变', 'rgb(255, 255, 255)'], ['雾蓝纯色', 'rgb(255, 255, 255)']]) {
      await page.setViewportSize({ width: 1440, height: 960 })
      await page.getByRole('button', { name: '画布配色', exact: true }).click()
      const palette = page.getByRole('menuitemradio', { name: theme, exact: true })
      await palette.click()
      await palette.waitFor({ state: 'hidden' })
      assert.equal(await panel.evaluate(element => getComputedStyle(element).backgroundColor), background)
      for (const width of [1440, 390]) {
        await page.setViewportSize({ width, height: 960 })
        await confirmationRow(decision)
        const surface = await decision.evaluate(element => {
          const style = getComputedStyle(element)
          const rect = element.getBoundingClientRect()
          const buttons = Array.from(element.querySelectorAll('button'))
            .filter(button => !button.closest('details:not([open])') && button.checkVisibility())
            .map(button => button.getBoundingClientRect())
          const actionsFit = buttons.every((button, index) => button.left >= rect.left && button.right <= rect.right &&
            buttons.slice(0, index).every(other => button.right <= other.left || button.left >= other.right ||
              button.bottom <= other.top || button.top >= other.bottom))
          const diffRows = Array.from(element.querySelectorAll('.canvas-assistant-conflict-values dt')).filter(label => label.checkVisibility())
          const rowsAlign = diffRows.every(label => {
            const term = label.getBoundingClientRect()
            const value = label.nextElementSibling.getBoundingClientRect()
            return Math.abs(term.top - value.top) < 2 && value.left >= term.right && value.width > term.width
          })
          const headings = [...element.querySelectorAll('.canvas-assistant-confirmation-content > strong')]
          const textHierarchy = headings.length === 3 && headings.every(heading => {
            const headingStyle = getComputedStyle(heading)
            const body = heading.nextElementSibling
            const bodyStyle = getComputedStyle(body)
            const headingBox = heading.getBoundingClientRect()
            const innerGap = body.getBoundingClientRect().top - headingBox.bottom
            const previous = heading.previousElementSibling
            return headingStyle.fontSize === '12px' && bodyStyle.fontSize === '12px'
              && headingStyle.lineHeight === '18px' && bodyStyle.lineHeight === '18px'
              && Number(headingStyle.fontWeight) > Number(bodyStyle.fontWeight)
              && innerGap >= 4 && (!previous || headingBox.top - previous.getBoundingClientRect().bottom >= innerGap + 4)
          })
          const color = style.backgroundColor === 'rgba(0, 0, 0, 0)'
            ? getComputedStyle(element.parentElement).backgroundColor : style.backgroundColor
          return { color, readable: style.color !== color, actionsFit, rowsAlign, textHierarchy,
            fits: rect.left >= -1 && rect.right <= innerWidth + 1 && element.scrollWidth <= element.clientWidth + 1 }
        })
        assert.ok(surface.readable && surface.fits && surface.actionsFit && surface.rowsAlign && surface.textHierarchy,
          theme + ' at ' + width + 'px: ' + JSON.stringify(surface))
        if (theme === '经典深色') darkBackground = surface.color
        else assert.notEqual(surface.color, darkBackground)
        await decision.screenshot({ path: join(output, evidence + '-' + theme + '-' + width + '.png') })
      }
    }
    await page.setViewportSize({ width: widthAfter, height: 960 })
  }
  const ask = async text => {
    await panel.getByRole('textbox', { name: '给画布助手发消息' }).fill(text)
    await panel.getByRole('button', { name: '发送消息' }).click()
    await panel.getByText('答复 ' + text, { exact: true }).waitFor()
  }
  const openConsecutiveQuestions = async name => {
    const createdForReplay = await fetch(canvasApi, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name }),
    })
    assert.ok(createdForReplay.ok, await createdForReplay.clone().text())
    const replayCanvas = (await createdForReplay.json()).data.id
    const selectReplayModel = await fetch(canvasApi + '/' + replayCanvas + '/assistant/model', {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model_id: 'browser-tool-model' }),
    })
    assert.ok(selectReplayModel.ok, await selectReplayModel.clone().text())
    await page.goto(base + '/canvases/' + replayCanvas)
    await open()
    await panel.getByRole('textbox', { name: '给画布助手发消息' }).fill(consecutiveQuestions)
    await panel.getByRole('button', { name: '发送消息' }).click()
    await panel.getByRole('form', { name: '创作问题' }).getByText('先确认情绪').waitFor()
    return replayCanvas
  }
  const verifyAnsweredQuestionReplay = async () => {
    const replayCanvas = await openConsecutiveQuestions('连续追问回放')
    const firstQuestion = await readCanvasChat(replayCanvas)
    assert.deepEqual(firstQuestion.pending_progress.tool_calls.filter(call => call.name === 'ask_canvas_question').map(call => call.state), ['paused'])
    const pausedBudget = firstQuestion.pending_progress.execution_budget
    assert.equal(pausedBudget.limit_seconds, 300)
    assert.equal(pausedBudget.running, false)
    assert.equal(await panel.getByText('等待模型响应', {exact: true}).count(), 0)
    await page.reload()
    await open()
    await panel.getByRole('form', { name: '创作问题' }).getByText('先确认情绪').waitFor()
    assert.deepEqual((await readCanvasChat(replayCanvas)).pending_progress.execution_budget, pausedBudget)

    const sessionPath = '/api/v1/studio/chat/sessions/canvas/' + replayCanvas
    const answerPath = sessionPath + '/turns/' + firstQuestion.pending_request.request_id + '/answer'
    let finished = false
    await page.route('**' + sessionPath + '/events?*', async route => {
      if (!finished) return route.abort()
      const url = new URL(route.request().url())
      url.searchParams.set('follow', 'false')
      await route.fulfill({ response: await route.fetch({ url: url.toString() }) })
    })
    // Start from a snapshot paused at the first question, with no open event streams.
    await page.reload()
    await open()
    await panel.getByRole('form', { name: '创作问题' }).getByText('先确认情绪').waitFor()
    await page.evaluate(questionText => {
      window.replayedQuestionWasShown = false
      new MutationObserver(() => {
        const form = document.querySelector('form[aria-label="创作问题"]')
        if (form?.textContent.includes(questionText)) window.replayedQuestionWasShown = true
      }).observe(document.body, { childList: true, subtree: true, characterData: true })
    }, replayedQuestion)
    const waitForSnapshot = async ready => {
      for (let retry = 0; retry < 100; retry++) {
        const response = await fetch(api + sessionPath + '/snapshot')
        if (response.status !== 503) {
          assert.ok(response.ok, await response.clone().text())
          const snapshot = (await response.json()).data.history
          if (ready(snapshot)) return snapshot
        }
        await delay(30)
      }
      throw new Error('Canvas replay snapshot did not reach the expected state')
    }
    await page.route('**' + answerPath, async route => {
      const first = await route.fetch()
      assert.equal(first.status(), 202)
      const next = await waitForSnapshot(snapshot =>
        snapshot.pending_question && snapshot.pending_question.id !== firstQuestion.pending_question.id)
      assert.equal(next.pending_question.text, replayedQuestion)
      assert.equal(next.pending_progress.execution_budget.running, false)
      assert.ok(next.pending_progress.execution_budget.remaining_seconds <= pausedBudget.remaining_seconds)
      const second = await fetch(api + answerPath, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question_id: next.pending_question.id, answer: '侧面' }),
      })
      assert.equal(second.status, 202, await second.text())
      await waitForSnapshot(snapshot => snapshot.turns.some(turn => turn.reply === replayedReply))
      const repeated = await route.fetch()
      assert.equal(repeated.status(), 202)
      assert.deepEqual(await repeated.json(), await first.json())
      finished = true
      await route.fulfill({ response: repeated })
    })
    await panel.getByRole('form', { name: '创作问题' }).getByRole('button', { name: '紧张', exact: true }).click()
    await panel.getByText(replayedReply, { exact: true }).waitFor()
    await panel.getByRole('button', {name: '调用详情', exact: true}).click()
    for (const id of ['mood', 'viewpoint']) {
      await panel.locator('.wb-chat-tool-calls li').filter({has: page.getByText(id, {exact: true})}).getByText('已完成', {exact: true}).waitFor()
    }

    assert.equal(await panel.getByRole('form', { name: '创作问题' }).count(), 0)
    assert.equal(await page.evaluate(() => window.replayedQuestionWasShown), false)
  }
  const verifyStopWhileCheckingQuestion = async () => {
    const canvasId = await openConsecutiveQuestions('停止挂起的追问核验')
    const snapshotPath = '**/chat/sessions/canvas/' + canvasId + '/snapshot*'
    const sessionPath = '/api/v1/studio/chat/sessions/canvas/' + canvasId
    let notifyPending, releaseSnapshots
    const questionReadPending = new Promise(resolve => { notifyPending = resolve })
    const blocked = new Promise(resolve => { releaseSnapshots = resolve })
    let pendingSnapshots = 0
    const holdSnapshot = async route => {
      if (++pendingSnapshots === 1) notifyPending()
      await blocked
      await route.continue().catch(() => {})
    }
    await page.route(snapshotPath, holdSnapshot)
    try {
      await panel.getByRole('form', { name: '创作问题' }).getByRole('button', { name: '紧张', exact: true }).click()
      await Promise.race([
        questionReadPending, delay(5000).then(() => { throw new Error('Question check did not reach the snapshot') }),
      ])
      const stopping = page.waitForResponse(response =>
        response.request().method() === 'POST' && new URL(response.url()).pathname.endsWith('/stop/snapshot'))
      await panel.getByRole('button', { name: '停止回复', exact: true }).click()
      assert.equal((await stopping).status(), 200)
      await panel.getByText('助手已停止', { exact: true }).waitFor()
      await panel.getByRole('button', {name: '调用详情', exact: true}).click()
      await panel.locator('.wb-chat-tool-calls').getByText('结果未确认', {exact: true}).waitFor()


      const composer = panel.getByRole('textbox', { name: '给画布助手发消息' })
      await composer.fill('停止后继续聊天', { timeout: 2000 })
      const next = page.waitForResponse(response =>
        response.request().method() === 'POST' && new URL(response.url()).pathname === sessionPath + '/turns')
      await panel.getByRole('button', { name: '发送消息', exact: true }).click()
      assert.equal((await next).status(), 202)
      await panel.getByText('找到原先的草稿', { exact: true }).waitFor()
    } finally {
      releaseSnapshots()
      await page.unroute(snapshotPath, holdSnapshot)
    }
  }
  const verifyDetachedCanvasReply = async () => {
    const response = await fetch(canvasApi, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: '断线后保留画布草稿' }),
    })
    assert.equal(response.status, 200)
    const canvasId = (await response.json()).data.id
    const sessionPath = '/api/v1/studio/chat/sessions/canvas/' + canvasId
    await page.route('**' + sessionPath + '/events?*', route => route.abort())
    await page.goto(base + '/canvases/' + canvasId)
    await open()
    const composer = panel.getByRole('textbox', { name: '给画布助手发消息' })
    const text = '流式回归关闭重开'
    await composer.fill(text)
    const accepted = page.waitForResponse(reply => new URL(reply.url()).pathname === sessionPath + '/turns')
    await panel.getByRole('button', { name: '发送消息' }).click()
    assert.equal((await accepted).status(), 202)
    await panel.getByRole('button', { name: '停止回复', exact: true }).waitFor()
    await composer.fill('断线期间写的下一条')
    await panel.locator('input[aria-label="上传对话参考素材"]').setInputFiles(clipPath)
    const attachment = panel.getByRole('button', {name:'移除 known-silent-clip', exact:true})
    await attachment.waitFor()
    assert.equal(await panel.getByRole('button', { name: '发送消息' }).count(), 0)
    for (let attempt = 0; attempt < 50 && !replyGates.has(text); attempt++) await delay(30)
    assert.ok(replyGates.has(text))
    await panel.getByRole('button', { name: '关闭画布助手' }).click()
    await panel.waitFor({state:'hidden'})
    replyGates.get(text)()
    let finished
    for (let attempt = 0; attempt < 80 && !finished; attempt++) {
      const snapshot = await readCanvasChat(canvasId)
      finished = snapshot.turns.find(turn => turn.text === text)
      if (!finished) await delay(30)
    }
    assert.ok(finished && !finished.stopped)
    await page.unroute('**' + sessionPath + '/events?*')
    await open()
    await panel.getByRole('cell', { name: '中景' }).waitFor()
    assert.equal(await composer.inputValue(), '断线期间写的下一条')
    await attachment.waitFor()
    assert.equal(await panel.getByRole('button', { name: '发送消息' }).isEnabled(), true)
  }
  if (dispatchOnly) {
    const { verifyDispatch } = await import('./canvasAssistantDispatch.mjs')
    await verifyDispatch({ page, panel, open, free, canvasApi, readCanvasChat, replyGates, refreshRequests })
  } else if (stopOnly) {
    const { verifyCanvasStop } = await import('./canvasAssistantStop.mjs')
    await verifyCanvasStop({ page, panel, open, free, canvasApi, canvasChatApi, readCanvasChat, replyGates, refreshRequests })
  } else if (refreshOnly) {
    const { verifyCanvasRefresh } = await import('./canvasAssistantRefresh.mjs')
    await verifyCanvasRefresh({ page, panel, open, free, canvasApi, canvasChatApi, readCanvasChat, replyGates, refreshRequests })
  } else if (process.env.CANVAS_ASSISTANT_AUTHORIZATION_ONLY) {
    const { verifyAuthorization } = await import('./canvasAssistantAuthorization.mjs')
    await verifyAuthorization({ page, panel, open, base, canvasApi, canvasChatApi, free, scene,
      readCanvasChat, startWorker, videoRequests, admissions })
  } else if (process.env.CANVAS_ASSISTANT_LOCATION_ONLY) {
    const { verifyCanvasLocation } = await import('./canvasAssistantLocation.mjs')
    await verifyCanvasLocation({ page, panel, open, base, api, canvasApi, canvasChatApi, free, scene,
      readCanvasChat, locationRequests, slowReplyStarted, acceptSlowReply, consecutiveQuestions })
  } else if (process.env.CANVAS_ASSISTANT_PREPARE_ONLY) {
    const url = canvasApi + '/' + free.id
    const headers = { 'Content-Type': 'application/json' }
    const saved = await fetch(url, { method: 'PUT', headers, body: JSON.stringify({
      request_id: 'prepare', expected_revision: free.revision, document: { ...free.document,
        cards: [{ id: 'brief', type: 'content.text', text: '人物右手持伞' },
          { id: 'check', type: 'review.check', acceptance_requirements: [{ id: 'keep', content: '保持光线' }] },
          { id: 'outside', type: 'content.text', text: '无关背景配色' }],
        display_titles: { 'card:brief': '雨夜' },
        edges: [{ id: 'observe', source_card: 'brief', source_port: 'check_basis', target_card: 'check', target_port: 'check_basis' }],
        input_order: { check: { check_basis: ['observe'] } },
      },
    }) })
    assert.ok(saved.ok, await saved.clone().text())
    const model = await fetch(url + '/assistant/model', { method: 'PATCH', headers,
      body: JSON.stringify({ model_id: 'browser-tool-model' }) })
    assert.ok(model.ok, await model.clone().text())
    await page.reload()
    const selectedCheck = page.locator('[data-card-id="check"]')
    await selectedCheck.press('Enter')
    await page.keyboard.press('Escape')
    assert.equal(await selectedCheck.getAttribute('data-selected'), 'true')
    await open()
    await panel.getByText('browser-tool-model', { exact: true }).waitFor()
    const proposal = activeDecision(approvalTitle)
    const prepare = async () => {
      await panel.getByRole('textbox', { name: '给画布助手发消息' }).fill('仅根据当前选中验收卡及关联雨夜文字，整理构图和持伞动作的验收要求，不执行')
      await panel.getByRole('button', { name: '发送消息' }).click()
      await proposal.getByText(/适用于全部关联目标.*雨夜.*brief/).filter({ visible: true }).waitFor({ timeout: 10000 })
      await proposal.getByText(/已指定材料.*雨夜.*brief.*输出 1/).filter({ visible: true }).waitFor()
    }
    const receipt = panel.getByRole('status', { name: '画布执行结果' }).last()
    await prepare()
    await proposal.getByRole('button', { name: '拒绝', exact: true }).click()
    await receipt.getByText('已拒绝 1 张', { exact: true }).waitFor()
    const read = async () => (await (await fetch(url)).json()).data
    assert.equal((await read()).revision, (await saved.json()).data.revision)
    await prepare()
    await proposal.getByRole('checkbox', { name: '采用构图' }).uncheck()
    const hand = proposal.getByRole('checkbox', { name: '采用动作' })
    await hand.uncheck()
    assert.equal(await proposal.getByRole('button', { name: '同意', exact: true }).isEnabled(), false)
    await hand.check()
    await proposal.getByRole('button', { name: '输入其他意见' }).click()
    await proposal.getByRole('textbox', { name: '其他意见' }).fill('改为右手始终握伞')
    await proposal.getByRole('button', { name: '确认', exact: true }).click()
    await proposal.getByText(/右手始终握伞.*已指定材料/).filter({ visible: true }).waitFor()
    assert.ok(observed.length)
    for (const draft of observed) {
      assert.deepEqual(draft.target_card_ids, ['check'])
      assert.deepEqual(draft.cards.map(card => card.id).sort(), ['brief', 'check'])
    }
    const applied = page.waitForResponse(response => response.request().method() === 'POST' && response.url().includes('/proposals/'))
    await proposal.getByRole('button', { name: '同意', exact: true }).click()
    const response = await applied
    assert.ok(response.ok(), await response.text())
    await receipt.getByText(/^已写入 1 张/).waitFor()
    const adopted = (await read()).document.cards.find(card => card.id === 'check').acceptance_requirements
    assert.deepEqual(adopted.map(item => item.id), ['keep', 'hand'])
    await prepare()
    const late = (await readCanvasChat(free.id)).turns.findLast(turn => turn.proposal)
    const general = late.proposal.groups.find(group => group.title === '构图')
    const latest = await read()
    const changed = await fetch(url, { method: 'PUT', headers, body: JSON.stringify({
      request_id: 'later-edit', expected_revision: latest.revision,
      document: { ...latest.document, cards: latest.document.cards.map(card =>
        card.id === 'brief' ? { ...card, text: '人物已经收伞' } : card.id === 'check'
          ? { ...card, acceptance_requirements: [...card.acceptance_requirements, { id: 'general', content: '人工保留远景' }] }
          : card) },
    }) })
    assert.ok(changed.ok, await changed.clone().text())
    const stale = await fetch(canvasChatApi + '/' + free.id + '/proposals/' + late.request_id, {
      method: 'POST', headers, body: JSON.stringify({ action: 'approve', decision_id: 'late-general',
        group_ids: [general.id], expected_revision: latest.revision }),
    })
    assert.ok(stale.ok, await stale.clone().text())
    assert.ok((await stale.json()).data.conflicts.some(conflict => conflict.group_id === general.id))
    await page.reload()
    const document = (await read()).document
    assert.deepEqual(document.edges.map(edge => [edge.source_card, edge.target_card]), [['brief', 'check']])
    const items = document.cards.find(card => card.id === 'check').acceptance_requirements
    assert.deepEqual(items.map(item => item.id), ['keep', 'hand', 'general'])
    assert.equal(items[2].content, '人工保留远景')
    assert.equal(items[0].content, '保持光线')
    assert.equal(items[1].document.segments[0].source.card_id, 'brief')
    assert.deepEqual((await (await fetch(url + '/runtime')).json()).data.runs, [])
    assert.deepEqual((await (await fetch(url + '/checks/check/reports')).json()).data, [])
    await openCanvasCard(page, 'check')
    await page.getByRole('tab', { name: '验收要求' }).click()
    const explicit = page.getByRole('textbox', { name: '要求内容 2' })
    assert.match(await explicit.textContent(), /右手始终握伞/)
    assert.equal(await explicit.isEditable(), true)
    await explicit.fill('仅核对右手握伞')
    await page.getByRole('button', { name: '移除要求 1', exact: true }).click()
    await closeCanvasDetails(page)
    await page.getByRole('button', { name: '保存画布', exact: true }).click()
    await page.getByLabel('画布保存状态').getByText('已保存', { exact: true }).waitFor()
    const edited = (await read()).document.cards.find(card => card.id === 'check').acceptance_requirements
    assert.deepEqual(edited.map(item => item.id), ['hand', 'general'])
    assert.equal(edited[0].content, '仅核对右手握伞')
    assert.deepEqual((await (await fetch(url + '/checks/check/reports')).json()).data, [])
    assert.equal(videoRequests.length, 0)
    assert.equal(reviewCalls.length, 0)
    console.log('Assistant requirements edited', free.id, proposalRequests.length)
  } else if (process.env.CANVAS_ASSISTANT_CHECK_ONLY) {
    const url = canvasApi + '/' + free.id
    const headers = { 'Content-Type': 'application/json' }
    const saved = await fetch(url, { method: 'PUT', headers, body: JSON.stringify({
      request_id: 'focus', expected_revision: free.revision, document: { ...free.document, cards: [{
        id: 'target', type: 'model.text', model_id: 'browser-assistant-model',
        prompt: { segments: [{ id: 'body', kind: 'text', text: '左手持伞' }] },
      }, { id: 'check', type: 'review.check', check_model_id: 'browser-assistant-model', acceptance_requirements: [{ id: 'permanent', content: '保持构图' }] }],
      edges: [{ id: 'observe', source_card: 'target', source_port: 'check_basis', target_card: 'check', target_port: 'check_basis' }],
      input_order: { check: { check_basis: ['observe'] } } },
    }) })
    assert.ok(saved.ok, await saved.clone().text())
    const model = await fetch(url + '/assistant/model', { method: 'PATCH', headers,
      body: JSON.stringify({ model_id: 'browser-tool-model' }) })
    assert.ok(model.ok, await model.clone().text())
    await page.reload()
    await open()
    await panel.getByRole('textbox', { name: '给画布助手发消息' }).fill('只验收这次输入有没有换手')
    await panel.getByRole('button', { name: '发送消息' }).click()
    const question = panel.getByRole('form', { name: '创作问题' })
    await question.getByText(/本次专项.*target.*换手.*browser-assistant-model.*预计调用 1 次/).waitFor()
    const observer = await browser.newContext()
    const reports = async () => (await (await observer.request.get(url + '/checks/check/reports')).json()).data
    assert.deepEqual(await reports(), [])
    assert.equal(reviewCalls.length, 0)
    await question.getByRole('button', { name: '确认验收' }).click()
    await panel.getByText(/已提交单次验收/).waitFor()
    await panel.getByRole('button', { name: '关闭画布助手' }).click()
    const [queued] = await reports()
    assert.equal(queued.executions[0].status, 'queued')
    console.log(queued.id)
    startWorker()
    for (let n = 0; n < 450 && !(await reports())[0].results.length; n++) await delay(100)
    const completed = await reports()
    assert.deepEqual(completed.map(report => report.id), [queued.id])
    assert.equal(completed[0].results.length, 1)
    await observer.close()
    assert.deepEqual(reviewCalls.map(call => call.requirements.map(item => item.text)), [['换手']])
    await page.reload()
    await open()
    await panel.getByText(new RegExp(queued.id)).waitFor()
    await panel.getByRole('button', { name: '关闭画布助手' }).click()
    await openCanvasCard(page, 'check')
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('tab', { name: '检查记录' }).click()
    await dialog.getByText('左手持伞需复核', { exact: true }).waitFor()
    const next = (await (await fetch(url + '/checks/check')).json()).data
    assert.deepEqual(next.items.filter(item => item.standard).map(item => item.requirement), ['保持构图'])
  } else if (process.env.CANVAS_ASSISTANT_CHAPTER_ONLY) {
    startWorker()
    const chapters = api + '/api/v1/studio/chapters'
    const submit = async (url, body, method = 'POST') => {
      const response = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      assert.ok(response.ok, await response.clone().text())
      return (await response.json()).data
    }
    const raw = '天亮了。雨点打在玻璃上。'
    await submit(chapters, { id: 'spring', project_id: 'canvas-project', index: 5, title: '春天', raw_text: raw })
    const created = await submit(chapters + '/spring/canvases?project_id=canvas-project&request_id=' + crypto.randomUUID())
    const inspect = async () => (await (await fetch(storyboardCanvasApi(canvasApi, created.id))).json()).data.document
    await submit(storyboardCanvasApi(canvasApi, created.id, '/assistant/model'), { model_id: 'browser-tool-model' }, 'PATCH')
    const enter = async () => {
      await page.goto(base + '/projects/canvas-project?tab=chapters&canvases=spring')
      await page.getByText(created.document.name, { exact: true }).first().click()
      await page.waitForURL('**/canvases/' + created.id)
      await open()
    }
    await enter()
    const send = async text => {
      await panel.getByRole('textbox', { name: '给画布助手发消息' }).fill(text)
      await panel.getByRole('button', { name: '发送消息' }).click()
    }
    await send('追加初雨场次和一个空镜')
    const review = activeDecision(approvalTitle)
    await review.getByText(/远景看天边微光/).first().waitFor()
    assert.equal((await inspect()).cards.length, 1)
    await enter()
    await review.getByRole('button', { name: '同意', exact: true }).click()
    await panel.getByRole('status', { name: '画布执行结果' }).last().waitFor()
    const adopted = await inspect()
    assert.deepEqual(adopted.fixed_source, created.document.fixed_source)
    const [scene] = adopted.storyboard.scenes
    assert.deepEqual([scene.title, scene.start, scene.end], ['初雨', 0, 4])
    assert.deepEqual(scene.shot_ids, [adopted.storyboard.shots[0].shot_id])
    assert.equal(adopted.cards.find(c => c.id === scene.card_id).text, '天亮了。')
    assert.equal(adopted.cards.find(c => c.id === adopted.fixed_source.card_id).text, raw)
    const saved = (await (await fetch(storyboardCanvasApi(canvasApi, created.id))).json()).data
    saved.document.cards.push({ id: 'qing', type: 'content.character', name: '阿青', object_id: 'hero', text: '站在窗边' })
    await submit(storyboardCanvasApi(canvasApi, created.id),
      { expected_revision: saved.revision, request_id: crypto.randomUUID(), document: saved.document }, 'PUT')
    await enter()
    assert.deepEqual((await inspect()).storyboard, adopted.storyboard)
    await send('扩大初雨场次并追加人物镜头')
    await review.getByText(/阿青望向窗外/).first().waitFor()
    await review.getByText('核对受影响的镜头').click()
    await review.getByText(/初雨 · 镜头 01/).first().waitFor()
    assert.deepEqual((await inspect()).storyboard, adopted.storyboard)
    await review.getByRole('button', { name: '同意', exact: true }).click()
    await panel.getByRole('status', { name: '画布执行结果' }).filter({ hasText: '调整场次 · 初雨' }).last().waitFor()
    await enter()
    const updated = await inspect()
    assert.equal(updated.storyboard.scenes.length, 1)
    assert.equal(updated.storyboard.scenes[0].end, raw.length)
    assert.equal(updated.storyboard.scenes[0].card_id, scene.card_id)
    assert.deepEqual(updated.storyboard.shots[0], adopted.storyboard.shots[0])
    assert.equal(updated.storyboard.shots.length, 2)
    const [first, second] = updated.storyboard.shots
    assert.deepEqual(updated.storyboard.scenes[0].shot_ids, [first.shot_id, second.shot_id])
    assert.deepEqual(second.object_ids, ['hero'])
    assert.equal(updated.cards.find(card => card.id === second.card_id).input_bindings[0].source.card_id, 'qing')
    assert.deepEqual(updated.fixed_source, adopted.fixed_source)
    await send('再加一个重复的场次')
    await panel.getByText('无法重复划分', { exact: true }).waitFor()
    assert.equal(await review.count(), 0)
    assert.deepEqual((await inspect()).storyboard, updated.storyboard)
    console.log('Chapter assistant approval and recovery passed')
  } else if (stopVariants) {
    const request = await prepareRepairCanvas()
    holdGeneration = 2
    const { verifyStopVariants } = await import('./canvasAssistantStopVariants.mjs')
    await verifyStopVariants({
      page, panel, open, variants, request, repairGenerations,
      recovery: recoverHistory && { api, session: canvasChatApi + '/' + free.id, received: refreshRequests },
      history: () => readCanvasChat(free.id),
      release: () => { replyGates.get(variants)(); replyGates.delete(variants) },
      restart: async () => {
        const exited = once(worker, 'close')
        worker.kill()
        await exited
        startWorker()
      },
    })
  } else if (multiReport) {
    const request = await prepareRepairCanvas()
    const checks = '/checks/check'
    const seed = await request('')
    const doc = seed.document
    doc.cards.push({ ...doc.cards[0], id: 'other',
      prompt: { segments: [{ id: 'other', kind: 'text', text: '前段右手' }] } })
    doc.edges.push({ ...doc.edges[0], id: 'other', source_card: 'other' })
    doc.input_order.check.check_basis.push('other')
    doc.cards[1].acceptance_requirements[1].document = { segments: [
      ...['other', 'target'].map(id => ({ id, kind: 'reference',
        source: { canvas_id: free.id, card_id: id, port_id: 'text', position: 0 } })),
      { id: 'hand', kind: 'text', text: '右手持伞' },
    ] }
    await request('', { request_id: 'pair', expected_revision: seed.revision, document: doc }, 'PUT')
    for (const card_id of ['target', 'other']) {
      const plan = await request('/precheck', { card_id })
      const run = await request('/runs', { request_id: card_id, preview_token: plan.preview_token })
      for (let i = 0; i < 150; i++) {
        if ((await request(checks + '/products')).some(product => product.run_id === run.run_id)) break
        await delay(100)
      }
    }
    const entries = await request(checks + '/batch?stage=post')
    const selected = [entries.find(row => row.materials?.length), entries.find(row => row.product?.source.card_id === 'other')]
    await request(checks + '/batch/runs', { request_id: 'both', stage: 'post', keys: selected.map(row => row.key), expected_calls: 2 })
    const reports = () => request(checks + '/reports')
    for (let i = 0; i < 200 && (await reports()).filter(row => row.results.length).length < 2; i++) await delay(100)
    const original = await reports()
    assert.equal(original.length, 2)
    const saved = await request('')
    saved.document.cards.find(row => row.id === 'target').prompt.segments[0].text = '已改为双手'
    await request('', { request_id: 'manual', expected_revision: saved.revision, document: saved.document }, 'PUT')
    const before = await request('')
    const products = async () => (await request(checks + '/products')).map(row => row.run_id).sort()
    const initialRuns = await products()
    const proposeHand = async () => {
      await openCanvasCard(page, 'check')
      await page.getByRole('tab', { name: '检查记录' }).click()
      const issues = page.getByRole('region', { name: '检查报告' }).getByRole('article')
      await page.getByRole('combobox', { name: '选择检查报告' }).click()
      await page.locator('.ant-select-dropdown:visible').getByText(/生成后.*产物/).click()
      await issues.filter({ hasText: '铜扣缺失' }).waitFor()
      await page.getByRole('combobox', { name: '选择检查报告' }).click()
      await page.locator('.ant-select-dropdown:visible').getByText(/多材料验收/).click()
      const hand = issues.filter({ hasText: '左手持伞需复核' })
      await hand.getByRole('button', { name: '请助手修改 · other' }).waitFor()
      await hand.getByRole('button', { name: '请助手修改 · target' }).click()
      await activeDecision(approvalTitle).getByRole('button', { name: '同意', exact: true }).waitFor()
    }
    await page.reload()
    assert.equal(proposalRequests.length, 0)
    await proposeHand()
    const received = JSON.stringify(proposalRequests)
    assert.match(received, /核对换手时机/)
    assert.ok(received.includes(original.find(row => row.materials?.length).id))
    assert.ok(!received.includes(original.find(row => row.product).id))
    assert.match(received, /已改为双手/)
    assert.match(received, /original_prompts.{0,250}左手持伞/)
    assert.doesNotMatch(received, /铜扣/)
    assert.deepEqual((await request('')).document, before.document)
    assert.deepEqual(await reports(), original)
    assert.equal(reviewCalls.length, 2)
    assert.deepEqual(repairGenerations, ['左手持伞', '前段右手'])
    const calls = proposalRequests.length
    const joint = original.find(row => row.materials?.length)
    const invalid = async (canvas, card_ids, generation = 0) => {
      const calls = proposalRequests.length
      const response = await page.request.post(canvasChatApi + '/' + canvas.id + '/turns', {
        headers: { 'X-Conversation-Generation': String(generation) }, data: {
          request_id: crypto.randomUUID(), text: '请核对换手问题',
          context: { scope: 'selection', draft: canvas.document, revision: canvas.revision, card_ids,
            check_issue: { report_id: joint.id, item_id: joint.results[0].item_id } },
      } })
      assert.match(await response.text(), /CHECK_ISSUE_UNAVAILABLE/)
      assert.equal(proposalRequests.length, calls)
    }
    const second = (await (await page.request.post(canvasApi, { data: { name: '另一画布' } })).json()).data
    const copy = await page.request.put(canvasApi + '/' + second.id, { data: {
      request_id: 'same-card', expected_revision: second.revision,
      document: { ...second.document, cards: before.document.cards.filter(row => row.id === 'target') },
    } })
    assert.ok(copy.ok(), await copy.text())
    await invalid((await (await page.request.get(canvasApi + '/' + second.id)).json()).data, ['target'])
    await activeDecision(approvalTitle).getByRole('button', { name: '拒绝', exact: true }).click()
    await activeDecision(approvalTitle).waitFor({ state: 'hidden' })
    assert.deepEqual((await request('')).document, before.document)
    assert.deepEqual(await reports(), original)
    assert.equal(reviewCalls.length, 2)
    assert.equal(repairGenerations.length, 2)
    await panel.getByRole('button', { name: '关闭画布助手' }).click()
    await panel.waitFor({ state: 'hidden' })
    await proposeHand()
    const proposals = async () => (await readCanvasChat(free.id)).turns.filter(turn => turn.proposal)
    for (let i = 0; i < 80 && (await proposals()).length < 2; i++) await delay(100)
    const turns = await proposals()
    assert.deepEqual(turns.map(turn => turn.proposal.state), ['rejected', 'pending'])
    const latest = structuredClone(before.document)
    const body = doc => doc.cards.find(card => card.id === 'target').prompt.segments[0]
    body(latest).text = '另一入口改成左手握柄'
    const reader = await browser.newContext()
    const url = canvasApi + '/' + free.id
    const edit = await reader.request.put(url, { data: {
      request_id: 'manual-after-preview', expected_revision: before.revision, document: latest,
    } })
    assert.ok(edit.ok(), await edit.text())
    const approve = activeDecision(approvalTitle).getByRole('button', { name: '同意', exact: true })
    const conflict = activeDecision('写入冲突')
    await approve.or(conflict).first().waitFor()
    if (!await conflict.isVisible()) await approve.click()
    await conflict.locator('summary').filter({ hasText: '查看差异' }).click()
    for (const value of ['已改为双手', body(latest).text, '右手持伞']) {
      await conflict.getByText(value, { exact: true }).first().waitFor()
    }
    assert.deepEqual((await request('')).document, latest)
    await conflict.getByRole('button', { name: '同意', exact: true }).click()
    const revised = activeDecision(approvalTitle)
    await revised.locator('summary').filter({ hasText: '待审版本' }).click()
    for (const value of [body(latest).text, '右手持伞']) {
      await revised.getByText(value, { exact: true }).filter({ visible: true }).first().waitFor()
    }
    const afterPreview = proposalRequests.length
    await approve.click()
    await panel.getByRole('status', { name: '画布执行结果' }).last().filter({ hasText: '已写入 1 张' }).waitFor()
    const applied = structuredClone(latest)
    body(applied).text = '右手持伞'
    const verify = async expected => {
      const read = async () => (await (await reader.request.get(url)).json()).data.document.cards
      for (let i = 0; i < 60 && body({ cards: await read() }).text !== body(expected).text; i++) await delay(100)
      assert.deepEqual(await read(), expected.cards)
    }
    await verify(applied)
    await panel.getByRole('button', { name: '关闭画布助手' }).click()
    await page.getByRole('button', { name: '撤销操作', exact: true }).click()
    await verify(latest)
    await page.getByRole('button', { name: '重做操作', exact: true }).click()
    await verify(applied)
    const reopened = await reader.newPage()
    await reopened.addInitScript(() => { window.__ENV = { BACKEND_URL: window.location.origin } })
    await reopened.goto(base + '/canvases/' + free.id)
    const editor = await openCanvasCard(reopened, 'target')
    const prompt = editor.getByRole('textbox', { name: '模型正文', exact: true })
    await prompt.waitFor()
    assert.equal(await prompt.innerText(), '右手持伞')
    await verify(applied)
    await reader.close()
    assert.equal(proposalRequests.length, afterPreview)
    assert.deepEqual(await products(), initialRuns)
    assert.deepEqual(await reports(), original)
    assert.equal(reviewCalls.length, 2)
    assert.equal(repairGenerations.length, 2)
    await open()
    await panel.getByRole('button', { name: '重置对话', exact: true }).click()
    const reset = page.waitForResponse(reply => new URL(reply.url()).pathname.endsWith('/reset'))
    await page.getByRole('dialog').getByRole('button', { name: '永久清除对话', exact: true }).click()
    assert.ok((await reset).ok())
    await invalid(await request(''), ['other', 'target'], 1)
    console.log({ canvas: free.id, second: second.id, reports: original.map(row => row.id), assistant: proposalRequests.length })
  } else if (process.env.CANVAS_ASSISTANT_REPAIR_ONLY) {
    const request = await prepareRepairCanvas()
    const checks = '/checks/check'
    const generate = async id => {
      const plan = await request('/precheck', { card_id: 'target' })
      const run = await request('/runs', { request_id: id, preview_token: plan.preview_token })
      for (let i = 0; i < 120; i++) {
        const row = (await request(checks + '/products')).find(row => row.run_id === run.run_id)
        if (row) return row
        await delay(100)
      }
      throw Error('未生成指定版本')
    }
    const direct = await generate('original')
    await page.reload()
    await page.locator('[data-card-id="target"]').click()
    await open()
    await panel.getByRole('textbox', { name: '给画布助手发消息' }).fill(submitText)
    await panel.getByRole('button', { name: '发送消息' }).click()
    for (let i = 0; i < 120 && !replyGates.has(submitText); i++) await delay(100)
    assert.ok(replyGates.has(submitText))
    await panel.getByRole('button', { name: '关闭画布助手' }).click()
    const version = async () => {
      const turns = (await readCanvasChat(free.id)).turns.filter(turn => turn.text === submitText)
      assert.equal(turns.length, 1)
      return turns[0].generation.versions[0]
    }
    const admission = await version()
    const runs = (await request('/runtime')).runs
    assert.equal(runs.length, 2)
    const task = id => runs.find(run => run.id === id).nodes[0].task_id
    assert.ok(['queued', 'running'].includes(admission.state))
    assert.notEqual(task(direct.run_id), task(admission.run_id))
    for (const [id, source] of [[direct.run_id, 'user'], [admission.run_id, 'assistant']]) {
      const result = await (await fetch(api + '/api/v1/film/tasks/' + task(id) + '/result')).json()
      assert.equal(result.data.operation_source, source)
    }
    assert.deepEqual((await request(checks + '/products')).map(row => row.run_id), [direct.run_id])
    assert.equal(reviewCalls.length, 0)
    if (reconnect) {
      await open()
      await panel.getByRole('textbox', { name: '给画布助手发消息' }).fill(question)
      await panel.getByRole('button', { name: '发送消息' }).click()
      for (let i = 0; i < 100 && !replyGates.has(question); i++) await delay(100)
      assert.ok(replyGates.has(question))
      const stopped = page.waitForResponse(res => new URL(res.url()).pathname.endsWith('/stop/snapshot'))
      await panel.getByRole('button', { name: '停止回复', exact: true }).click()
      assert.ok((await stopped).ok())
      replyGates.get(question)()
      const active = await (await fetch(api + '/api/v1/film/tasks/' + task(admission.run_id) + '/result')).json()
      assert.equal(active.data.status, 'running')
      const count = providerCalls
      await page.goto(base + '/canvases')
      await page.goto(base + '/canvases/' + free.id)
      await open()
      await panel.getByText(question, { exact: true }).waitFor()
      const latest = (await readCanvasChat(free.id)).turns.at(-1)
      assert.ok(latest.stopped && !latest.reply && latest.text === question)
      assert.equal(providerCalls, count)
      console.log(latest.request_id, active.data.status, count)
    }
    const atRelease = providerCalls
    replyGates.get(submitText)()
    await page.reload()
    await open()
    await panel.getByText('已授权生成版本数 1 · 已生成', { exact: true }).waitFor()
    const completed = await version()
    assert.equal(completed.request_id, admission.request_id)
    assert.equal(completed.run_id, admission.run_id)
    assert.equal(completed.state, 'succeeded')
    const first = (await request(checks + '/products')).find(row => row.run_id === admission.run_id)
    assert.ok(first)
    assert.equal(reviewCalls.length, 0)
    console.log({ direct: direct.run_id, assistant: first.run_id, task: task(first.run_id) })
    if (reconnect) {
      assert.equal(providerCalls, atRelease)
      assert.equal((await request('/runtime')).runs.length, 2)
      assert.deepEqual(repairGenerations, ['左手持伞', '左手持伞'])
    }
    const path = checks + '/products/' + first.run_id + '/' + first.node_id + '/0'
    await page.reload()
    const editor = await openCanvasCard(page, 'check')
    await editor.getByRole('tab', { name: '产物验收' }).click()
    const products = page.getByRole('region', { name: '产物验收', exact: true })
    await products.locator('summary').filter({ hasText: '原生成修订' }).click()
    await products.getByText(new RegExp(first.run_id)).waitFor()
    await products.getByText('左手持伞', { exact: true }).first().waitFor()
    for (const text of ['保留铜扣', '右手持伞']) await products.locator('summary').filter({ hasText: text }).waitFor()
    await editor.locator('footer').getByText(/产物 1 份.*预计调用 1 次/).waitFor()
    assert.equal(reviewCalls.length, 0)
    const checked = page.waitForResponse(res => new URL(res.url()).pathname.endsWith(path + '/runs'))
    await editor.getByRole('button', { name: '检查所选产物', exact: true }).click()
    const report = (await (await checked).json()).data
    const history = page.getByRole('region', { name: '检查报告' })
    const reopen = async () => {
      await page.reload()
      await openCanvasCard(page, 'check')
      await page.getByRole('tab', { name: '检查记录' }).click()
    }
    await reopen()
    const issues = history.getByRole('article')
    await issues.filter({ hasText: '铜扣缺失' }).waitFor()
    const before = await request('')
    const [baseline] = await request(checks + '/reports')
    await issues.filter({ hasText: '左手持伞需复核' }).getByRole('button', { name: '请助手修改 · target' }).click()
    const proposal = activeDecision(approvalTitle)
    const approve = proposal.getByRole('button', { name: '同意', exact: true })
    await approve.waitFor()
    assert.deepEqual((await request('')).document, before.document)
    if (reconnect) {
      const count = providerCalls
      await page.reload()
      await open()
      await approve.waitFor()
      assert.deepEqual((await request('')).document, before.document)
      assert.equal(providerCalls, count)
    }
    await approve.click()
    await panel.getByRole('status', { name: '画布执行结果' }).last().waitFor()
    const received = JSON.stringify(proposalRequests)
    assert.match(received, /核对换手时机/)
    assert.doesNotMatch(received, /铜扣/)
    const reader = await browser.newContext()
    try {
      const read = async path => (await (await reader.request.get(canvasApi + '/' + free.id + path)).json()).data
      const after = await read('')
      const expected = structuredClone(before.document.cards)
      expected.find(card => card.id === 'target').prompt.segments[0].text = '右手持伞'
      assert.deepEqual(after.document.cards, expected)
      const reports = await read(checks + '/reports')
      assert.equal(reports.length, 1)
      assert.deepEqual(reports[0].results, baseline.results)
      assert.deepEqual(reports[0], baseline)
    } finally {
      await reader.close()
    }
    assert.deepEqual(repairGenerations, ['左手持伞', '左手持伞'])
    assert.equal(reviewCalls.length, 1)
    assert.deepEqual((await request(checks + '/products')).map(row => row.run_id), [first.run_id])
    assert.deepEqual((await request('/runtime')).runs.map(run => run.nodes[0].task_id),
      runs.map(run => run.nodes[0].task_id))
    const second = await generate('repaired')
    await reopen()
    assert.equal(await history.getByRole('button', { name: '选择新产物' }).count(), 0)
    const nextPath = checks + '/products/' + second.run_id + '/' + second.node_id + '/0'
    const nextPlan = await request(nextPath)
    assert.equal(reviewCalls.length, 1)
    const review = await request(nextPath + '/runs', { request_id: 'second', expected_revision: nextPlan.revision,
      basis_hash: nextPlan.basis.basis_hash, expected_calls: 1 })
    await reopen()
    await history.locator('blockquote').filter({ hasText: '右手持伞' }).first().waitFor()
    const [latest, original] = await request(checks + '/reports')
    assert.equal(original.id, report.id)
    assert.equal(latest.id, review.id)
    assert.ok(!latest.repair_id && !original.repairs?.length)
    assert.deepEqual(repairGenerations, ['左手持伞', '左手持伞', '右手持伞'])
    assert.deepEqual(reviewCalls.map(call => call.output_text), ['左手持伞', '右手持伞'])
    const send = async text => {
      await panel.getByRole('textbox', { name: '给画布助手发消息' }).fill(text)
      await panel.getByRole('button', { name: '发送消息' }).click()
      for (let i = 0; i < 120 && !replyGates.has(text); i++) await delay(100)
      assert.ok(replyGates.has(text), text)
    }
    const release = key => {
      replyGates.get(key)()
      replyGates.delete(key)
    }
    for (const action of ['停止回复', '停止后续执行', '取消生成', '撤回另一轮授权']) {
      await page.reload()
      await page.locator('[data-card-id="target"]').click()
      await open()
      const initial = repairGenerations.length
      holdGeneration = initial + 2
      await send(variants)
      const latest = async () => (await readCanvasChat(free.id)).turns.filter(turn => turn.text === variants).at(-1)
      const admitted = await latest()
      const [delivered, pending] = admitted.generation.versions
      assert.equal(delivered.state, 'succeeded')
      if (action === '停止回复') await send(question)
      const withdraw = action === '撤回另一轮授权'
      // Keep the new authorization queued while the independent second delivery is in flight.
      if (withdraw) worker.kill('SIGSTOP')
      try {
        if (withdraw) {
          await panel.getByRole('textbox', { name: '给画布助手发消息' }).fill(submitText)
          await panel.getByRole('button', { name: '发送消息' }).click()
          await panel.getByText('已授权生成版本数 1 · 已排队，等待提交', { exact: true }).waitFor()
        }
        const response = page.waitForResponse(res => res.request().method() === 'POST' &&
          res.url().includes(action === '取消生成' ? '/runs/' + pending.run_id + '/cancel' : '/stop'))
        await panel.getByRole('button', { name: withdraw ? '停止助手' : action, exact: true }).last().click()
        assert.ok((await response).ok())
      } finally {
        if (withdraw) worker.kill('SIGCONT')
      }
      if (action === '停止回复') release(question)
      release(variants)
      const expected = action === '停止后续执行' ? ['succeeded', 'succeeded']
        : ['succeeded', action === '取消生成' ? 'cancelled' : 'succeeded', 'succeeded']
      const states = async () => (await latest()).generation.versions.map(version => version.state)
      for (let i = 0; i < 120 && String(await states()) !== String(expected); i++) await delay(100)
      await page.reload()
      await open()
      const result = await latest()
      assert.equal(result.request_id, admitted.request_id)
      assert.deepEqual(result.generation.versions.slice(0, 2).map(v => v.run_id), [delivered.run_id, pending.run_id])
      assert.deepEqual(await states(), expected)
      assert.deepEqual(repairGenerations.slice(initial), expected.map(() => '右手持伞'))
      const reloaded = (await request('/runtime')).runs
      for (const version of result.generation.versions) {
        const node = reloaded.find(run => run.id === version.run_id).nodes[0]
        assert.equal(node.status, version.state)
        if (node.status === 'succeeded') assert.equal(node.text, '右手持伞')
      }
      if (action === '停止回复') {
        const stopped = (await readCanvasChat(free.id)).turns.at(-1)
        assert.ok(stopped.stopped && !stopped.reply && stopped.text === question)
      }
      if (withdraw) {
        const withdrawn = (await readCanvasChat(free.id)).turns.at(-1)
        assert.equal(withdrawn.text, submitText)
        assert.equal(withdrawn.generation.state, 'stopped')
        assert.deepEqual(withdrawn.generation.versions, [])
      }
      if (action === '停止后续执行') assert.equal(result.generation.state, 'stopped')
      if (action === '取消生成') {
        const second = panel.getByRole('status', { name: '生成回执' }).last()
        await second.getByText(/本地已停止.*远端取消未确认.*可能产生费用/).waitFor({ timeout: 5000 })
        assert.doesNotMatch(await second.innerText(), /版本 2 · 已取消/)
        // 取消的第二版没有供验收使用的产物，不能借用第一版或第三版。
        const cancelled = reloaded.find(run => run.id === pending.run_id).nodes[0]
        const preview = await fetch(canvasApi + '/' + free.id + checks + '/products/' + pending.run_id + '/' + cancelled.id + '/0')
        assert.equal(preview.status, 422)
        assert.match(await preview.text(), /OUTPUT_NOT_AVAILABLE/)
        assert.deepEqual((await request(checks + '/products')).map(row => row.run_id), [result.generation.versions[2].run_id])
        assert.equal(reviewCalls.length, 2)
        console.log('取消第二版，验收受阻', cancelled.task_id)
      }
      console.log(action, result.request_id, expected)
    }
  } else if (process.env.CANVAS_ASSISTANT_RESET_ONLY) {
    for (const [canvas, width] of [[free, 1440], [scene, 390]]) {
      const session = canvasChatApi + '/' + canvas.id
      const submitted = await fetch(session + '/turns', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ request_id: 'before-reset', text: '重置前的原始讨论' }),
      })
      assert.equal(submitted.status, 202, await submitted.text())
      const path = base + (canvas.project_id ? storyboardCanvasPath(canvas) : '/canvases/' + canvas.id)
      await page.setViewportSize({ width, height: 960 })
      await page.goto(path)
      await open()
      await panel.getByText('答复 重置前的原始讨论', { exact: true }).waitFor()
      const other = await browser.newPage({ viewport: { width, height: 960 } })
      try {
        await other.addInitScript(() => { window.__ENV = { BACKEND_URL: window.location.origin } })
        await other.goto(path)
        await other.getByRole('button', { name: '打开画布助手', exact: true }).click()
        const otherPanel = other.getByRole('complementary', { name: '画布助手' })
        await otherPanel.getByText('答复 重置前的原始讨论', { exact: true }).waitFor()
        const composer = panel.getByRole('textbox', { name: '给画布助手发消息' })
        const otherComposer = otherPanel.getByRole('textbox', { name: '给画布助手发消息' })
        await composer.fill('本窗口尚未发送')
        await otherComposer.fill('另一窗口尚未发送')
        await otherPanel.locator('input[aria-label="上传对话参考素材"]').setInputFiles(clipPath)
        const attachment = otherPanel.getByRole('button', { name: '移除 known-silent-clip', exact: true })
        await attachment.waitFor()

        const resetAction = panel.getByRole('button', { name: '重置对话', exact: true })
        const confirmation = page.getByRole('dialog', { name: `永久清除对话「${canvas.document.name}」`, exact: true })
        if (width === 1440) {
          const resetRequest = '**/chat/sessions/canvas/' + canvas.id + '/reset'
          const snapshotRequest = '**/chat/sessions/canvas/' + canvas.id + '/snapshot*'
          await page.route(resetRequest, route => route.fulfill({ status: 409, json: { message: 'CHAT_CONVERSATION_CHANGED' } }))
          await page.route(snapshotRequest, route => route.fulfill({ status: 503, json: { message: 'Temporarily unavailable' } }))
          try {
            await resetAction.press('Enter')
            await confirmation.getByRole('button', { name: '永久清除对话', exact: true }).click()
            await confirmation.getByRole('alert').getByText('暂时无法确认对话是否已重置，请重新读取对话。').waitFor()
            await confirmation.press('Escape')
            await confirmation.waitFor({ state: 'hidden' })
          } finally {
            await page.unroute(resetRequest)
            await page.unroute(snapshotRequest)
          }
        }
        const confirm = confirmation.getByRole('button', { name: '永久清除对话', exact: true })
        for (const [theme, key, background, scheme] of [
          ['经典深色', 'dark', 'rgb(27, 27, 27)', 'dark'],
          ['雾蓝微渐变', 'mist', 'rgb(255, 255, 255)', 'light'],
          ['雾蓝纯色', 'light', 'rgb(255, 255, 255)', 'light'],
        ]) {
          await page.setViewportSize({ width: 1440, height: 960 })
          await page.getByRole('button', { name: '画布配色', exact: true }).click()
          await page.getByRole('menuitemradio', { name: theme, exact: true }).click()
          await page.setViewportSize({ width, height: 960 })
          assert.equal(await panel.evaluate(element => getComputedStyle(element).backgroundColor), background)
          await resetAction.press('Enter')
          await page.waitForFunction(() => {
            const dialog = document.querySelector('.wb-modal [role="dialog"]')
            if (!dialog?.contains(document.activeElement)) return false
            for (let element = dialog; element; element = element.parentElement) {
              if (Number(getComputedStyle(element).opacity) < 0.99 || element.getAnimations().length) return false
            }
            return true
          })
          const dialogAppearance = await confirmation.evaluate(element => ({
            scheme: getComputedStyle(element).colorScheme,
            fits: element.getBoundingClientRect().width <= innerWidth,
            focusInside: element.contains(document.activeElement),
          }))
          assert.deepEqual(dialogAppearance, { scheme, fits: true, focusInside: true })
          await confirmation.getByRole('button', { name: '取消', exact: true }).focus()
          await page.keyboard.press('Tab')
          assert.equal(await confirm.evaluate(element => element === document.activeElement), true)
          await page.screenshot({ path: join(output, `assistant-reset-confirmation-${key}-${width}.png`) })
          await page.keyboard.press('Escape')
          await confirmation.waitFor({ state: 'hidden' })
          await page.waitForFunction(() => document.activeElement?.textContent?.trim() === '重置对话')
          assert.equal(await composer.inputValue(), '本窗口尚未发送')
        }
        await resetAction.click()

        if (width === 390) await other.context().setOffline(true)
        await confirm.click()
        await confirmation.waitFor({ state: 'hidden' })
        await panel.getByText('答复 重置前的原始讨论', { exact: true }).waitFor({ state: 'hidden' })
        if (width === 390) await other.context().setOffline(false)
        await otherPanel.getByText('答复 重置前的原始讨论', { exact: true }).waitFor({ state: 'hidden', timeout: 15000 })
        await attachment.waitFor({ state: 'hidden' })
        assert.equal(await composer.inputValue(), '')
        assert.equal(await otherComposer.inputValue(), '')

        await composer.fill('重置后第一条')
        const accepted = page.waitForResponse(reply => reply.url().endsWith('/turns') && reply.request().method() === 'POST')
        await panel.getByRole('button', { name: '发送消息', exact: true }).click()
        const receipt = await accepted
        assert.equal(receipt.status(), 202, await receipt.text())
        assert.equal(await receipt.request().headerValue('X-Conversation-Generation'), '1')
        await panel.getByText('答复 重置后第一条', { exact: true }).waitFor()
        assert.equal(await panel.evaluate(node => node.scrollWidth <= node.clientWidth), true)
        await page.screenshot({ path: join(output, 'assistant-reset-' + width + '.png') })
      } finally {
        await other.close()
      }
    }
  } else if (process.env.CANVAS_ASSISTANT_COMPACTION_ONLY) {
    for (const [canvas, width] of [[free, 1440], [scene, 390]]) {
      const session = canvasChatApi + '/' + canvas.id
      const texts = ['压缩前的约束', '最近讨论一', '最近讨论二', '最近讨论三']
      for (const [index, text] of texts.entries()) {
        const submitted = await fetch(session + '/turns', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ request_id: 'compact-turn-' + index, text }),
        })
        assert.equal(submitted.status, 202, await submitted.text())
        let finished
        for (let attempt = 0; attempt < 100 && !finished; attempt++) {
          finished = (await readCanvasChat(canvas.id)).turns.find(turn => turn.text === text)
          if (!finished) await delay(50)
        }
        assert.equal(finished?.reply, '答复 ' + text)
      }
      await page.setViewportSize({ width, height: 960 })
      await page.goto(base + (canvas.project_id ? storyboardCanvasPath(canvas) : '/canvases/' + canvas.id))
      await open()
      const composer = panel.getByRole('textbox', { name: '给画布助手发消息' })
      await composer.fill('尚未发送的下一轮')
      const compact = panel.getByRole('button', { name: '压缩对话', exact: true })
      await compact.press('Enter')
      await panel.getByRole('status').getByText('对话已压缩', { exact: true }).waitFor()
      assert.equal(await compact.evaluate(element => element === document.activeElement), true)
      assert.equal(await composer.inputValue(), '尚未发送的下一轮')
      await panel.getByText('答复 压缩前的约束', { exact: true }).waitFor()
      await panel.getByText('答复 最近讨论三', { exact: true }).waitFor()
      assert.equal(await panel.evaluate(node => node.scrollWidth <= node.clientWidth), true)
      await page.screenshot({ path: join(output, 'assistant-compaction-' + width + '.png') })
    }
  } else if (process.env.CANVAS_ASSISTANT_PARALLEL_TOOLS_ONLY) {
    const canvas = free
    const session = '/api/v1/studio/chat/sessions/canvas/' + canvas.id
    const model = await fetch(canvasApi + '/' + canvas.id + '/assistant/model', {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model_id: 'browser-tool-model' }),
    })
    assert.ok(model.ok, await model.clone().text())
    await page.goto(base + '/canvases/' + canvas.id)
    await open()
    const draft = { ...canvas.document, cards: [{ id: 'tool-note', type: 'content.text', text: '并行调用验证' }] }
    const body = { request_id: 'multiple-tools', text: multipleToolRequest, stream_reply: true,
      context: { draft, revision: canvas.revision, scope: 'selection', card_ids: ['tool-note'] } }
    const submit = () => fetch(api + session + '/turns', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    })
    assert.equal((await submit()).status, 202)
    const waiting = panel.getByRole('button', { name: '正在生成回复', exact: true })
    const waitGate = async name => {
      for (let attempt = 0; attempt < 80 && !replyGates.has(name); attempt++) await delay(50)
      assert.ok(replyGates.has(name), name)
    }
    await waitGate('parallel-finished')
    const firstSnapshot = await readCanvasChat(canvas.id)
    const active = firstSnapshot.pending_progress
    assert.deepEqual(new Set(active.tool_calls.map(call => call.id)), new Set(['context', parallelToolId]))
    assert.ok(active.tool_calls.every(call => call.state === 'completed' && call.duration_ms >= 0))
    await waiting.click()
    await waiting.focus()
    await panel.getByText(parallelToolId, { exact: true }).waitFor()
    replyGates.get('parallel-finished')()
    await waitGate('sequential-finished')
    await panel.getByText('sequential-read', { exact: true }).waitFor()
    assert.equal(await waiting.getAttribute('aria-expanded'), 'true')
    assert.equal(await waiting.evaluate(node => document.activeElement === node), true)

    // Reopen an active turn using its snapshot, then retry the same request.
    await page.reload()
    await open()
    await waiting.click()
    await panel.getByText('sequential-read', { exact: true }).waitFor()
    assert.equal((await submit()).status, 202)
    const recovered = (await readCanvasChat(canvas.id)).pending_progress.tool_calls
    assert.deepEqual(recovered.map(call => call.id), [...active.tool_calls.map(call => call.id), 'sequential-read'])
    const replay = async () => {
      const stream = await fetch(api + session + '/events?follow=false&after=' + firstSnapshot.cursor)
      assert.ok(stream.ok, await stream.clone().text())
      return (await stream.text()).split('\n').filter(line => line.startsWith('data: '))
        .map(line => JSON.parse(line.slice(6))).filter(event => event.category === 'tool')
    }
    const replayed = await replay()
    assert.deepEqual(replayed.map(event => [event.type, event.payload.tool_call_id]),
      [['tool.started', 'sequential-read'], ['tool.completed', 'sequential-read']])
    assert.deepEqual(await replay(), replayed)
    assert.equal(replayed.at(-1).payload.duration_ms, recovered.at(-1).duration_ms)
    replyGates.get('sequential-finished')()
    const toggle = panel.getByRole('button', { name: '调用详情' })
    await toggle.waitFor()
    assert.equal(await toggle.getAttribute('aria-expanded'), 'true')
    await page.setViewportSize({ width: 375, height: 800 })
    const details = panel.locator('[id=' + JSON.stringify(await toggle.getAttribute('aria-controls')) + ']')
    assert.deepEqual(await details.locator('code').allTextContents(), recovered.map(call => call.id))
    assert.ok(await details.evaluate(element => element.scrollWidth <= element.clientWidth + 1))
    assert.equal(await details.getByText(parallelToolId, { exact: true }).evaluate(node => getComputedStyle(node).userSelect), 'text')
    const saved = (await readCanvasChat(canvas.id)).turns.find(turn => turn.request_id === body.request_id)
    assert.deepEqual(saved.tool_calls, recovered)
    console.log('Verified consecutive and parallel calls, active recovery, and open historical details.')
  } else if (process.env.CANVAS_ASSISTANT_CONTINUATION_ONLY) {
    for (const [canvas, continueWork] of [[free, true], [scene, false]]) {
      const modelUrl = canvas.project_id ? storyboardCanvasApi(canvasApi, canvas.id, '/assistant/model', canvas.project_id)
        : canvasApi + '/' + canvas.id + '/assistant/model'
      const model = await fetch(modelUrl, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model_id: 'browser-tool-model' }),
      })
      assert.ok(model.ok, await model.clone().text())
      await page.goto(base + (canvas.project_id ? storyboardCanvasPath(canvas) : '/canvases/' + canvas.id))
      await open()
      await panel.getByRole('textbox', { name: '给画布助手发消息' }).fill('准备预算续接')
      await panel.getByRole('button', { name: '发送消息' }).click()
      const question = panel.getByRole('form', { name: '创作问题' })
      await question.getByText('要继续完成这份设计吗？').waitFor()
      await question.getByText('仅发起人可批准本次设计追加 80 秒活跃时间').waitFor()
      await question.getByText('新轮次最多 300 秒，只做预演。操作累计上限 1800 秒').waitFor()
      await panel.getByText('已有的缓慢推镜设计。', { exact: true }).waitFor()
      const query = canvas.project_id ? '?project_id=' + canvas.project_id : ''
      const inspect = () => readCanvasChat(canvas.id, query)
      const document = async () => (await (await fetch(canvasApi + '/' + canvas.id + query)).json()).data.document
      const before = await document()
      const paused = await inspect()
      assert.deepEqual(paused.pending_progress.execution_budget,
        { limit_seconds: 300, used_seconds: 80, remaining_seconds: 220, running: false })
      const sent = continuationRequests
      await advanceClock(600)
      await page.reload()
      await open()
      await panel.getByRole('region', { name: '修改预演' }).getByText('续接可保留的改动', { exact: true }).waitFor()
      const restored = await inspect()
      assert.deepEqual(restored.pending_progress.execution_budget, paused.pending_progress.execution_budget)
      assert.deepEqual(restored.pending_question, paused.pending_question)
      assert.equal(continuationRequests, sent)
      const peer = await browser.newPage()
      await peer.addInitScript(() => { window.__ENV = { BACKEND_URL: window.location.origin } })
      await peer.goto(page.url())
      await peer.getByRole('button', { name: '打开画布助手', exact: true }).click()
      const decision = { name: continueWork ? '开启新轮次继续' : '暂缓', exact: true }
      const peerQuestion = peer.getByRole('form', { name: '创作问题' })
      await peerQuestion.getByText('本轮已用 80 秒，剩余 220 秒').waitFor()
      await peerQuestion.getByText('未结 0 次').waitFor()
      await peerQuestion.getByText('实际费用未知').waitFor()
      // Release both independently generated answers only once both windows submit.
      const answers = []
      const submit = async (window, form) => {
        await window.route('**/answer', route => {
          answers.push(route)
          if (answers.length === 2) return Promise.all(answers.map(answer => answer.continue()))
        }, { times: 1 })
        const response = window.waitForResponse(item => item.url().endsWith('/answer'))
        await form.getByRole('button', decision).click()
        return response
      }
      const [receipt, duplicate] = await Promise.all([submit(page, question), submit(peer, peerQuestion)])
      assert.equal(receipt.status(), 202)
      assert.equal(duplicate.status(), 202)
      const admitted = (await receipt.json()).data
      assert.deepEqual((await duplicate.json()).data, admitted)
      await peer.close()
      const oldId = new URL(receipt.url()).pathname.split('/').at(-2)
      assert.equal(admitted.turn_id !== oldId, continueWork)
      await question.waitFor({ state: 'hidden' })
      await panel.getByText('已有的缓慢推镜设计。', { exact: true }).waitFor()
      const finished = panel.locator('[data-assistant-turn="' + admitted.turn_id + '"]')
      if (continueWork) {
        await finished.getByText('已在新轮次接续设计。', { exact: true }).waitFor()
        await finished.getByText('待修正的画布操作', { exact: true }).waitFor()
      } else assert.equal(await panel.getByText('继续上一轮未完成的设计（只做预演）', { exact: true }).count(), 0)
      await finished.getByRole('region', { name: '修改预演' }).getByText('续接可保留的改动', { exact: true }).waitFor()
      const originalAnswer = receipt.request()
      const replay = await fetch(originalAnswer.url(), {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: originalAnswer.postData(),
      })
      assert.equal(replay.status, 202)
      assert.deepEqual((await replay.json()).data, admitted)
      const source = (await inspect()).turns.find(turn => turn.request_id === oldId)
      assert.equal(source.question_answers.at(-1).question_id, paused.pending_question.id)
      assert.equal(source.question_answers.at(-1).continuation, continueWork ? 'continue' : 'defer')
      assert.equal(continuationRequests, sent + (continueWork ? 2 : 0))
      const stream = await fetch(canvasChatApi + '/' + canvas.id + '/events?follow=false&after=0' + query.replace('?', '&'))
      const events = (await stream.text()).split('\n').filter(line => line.startsWith('data: '))
        .map(line => JSON.parse(line.slice(6)))
      assert.deepEqual(events.filter(event => event.type === 'question.asked').map(event => event.detail.question.id),
        [paused.pending_question.id])
      assert.deepEqual(await document(), before)
      console.log(canvas.id, oldId, admitted.turn_id, sent, continuationRequests)
      assert.equal(await decisionEntry(approvalTitle).count(), 0)
    }
    console.log('Verified explicit budget continuation and deferral across both canvas kinds.')
  } else if (videoCompletion) {
    for (const canvas of [free, scene]) {
      const query = canvas.project_id ? '?project_id=' + canvas.project_id : ''
      const read = async () => (await (await fetch(canvasApi + '/' + canvas.id + query)).json()).data.document
      const before = await read()
      await page.goto(base + (canvas.project_id ? storyboardCanvasPath(canvas) : '/canvases/' + canvas.id))
      await open()
      await panel.getByRole('combobox', { name: '助手模型' }).click()
      await page.locator('.ant-select-item-option').getByText('browser-tool-model · 可读画布与提出修改', { exact: true }).click()
      await panel.getByText('browser-tool-model', { exact: true }).waitFor()
      const prompts = ['/plan 只给雨巷分镜方案', canvas.project_id ? '按此方案继续' : '请按方案创建视频卡']
      if (stopCompletion && !canvas.project_id) prompts.push(delegateRequest)
      if (stopCompletion) prompts.push(freshRequest)
      const stoppedIds = []
      for (const text of prompts) {
        proposalRequests.length = 0
        await panel.getByRole('textbox', { name: '给画布助手发消息' }).fill(text)
        const receipt = page.waitForResponse(reply =>
          new URL(reply.url()).pathname.endsWith('/turns') && reply.request().method() === 'POST')
        await panel.getByRole('button', { name: '发送消息' }).click()
        const accepted = await receipt
        assert.equal(accepted.status(), 202)
        const planning = text.startsWith('/plan')
        if (text === freshRequest) {
          await panel.getByText('建议冷蓝色调。').waitFor()
          const history = await readCanvasChat(canvas.id, query)
          const fresh = history.turns.at(-1)
          assert.equal(fresh.request_id, (await accepted.json()).data.turn_id)
          assert.equal(fresh.reply, '建议冷蓝色调。')
          assert.deepEqual(fresh.tool_calls.map(call => call.name), ['read_canvas'])
          assert.deepEqual(history.turns.filter(turn => turn.stopped).map(turn => turn.request_id), stoppedIds)
          assert.equal(proposalRequests.length, 2)
          assert.equal(videoRequests.length, 0)
          assert.deepEqual(await read(), before)
          console.log('fresh', fresh.request_id, proposalRequests.length)
          continue
        }
        if (stopCompletion && !planning) {
          const gate = canvas.project_id ? 'writer' : text === delegateRequest ? 'delegate_canvas_tasks' : 'preview_canvas_changes'
          for (let i = 0; i < 80 && !replyGates.has(gate); i++) await delay(50)
          assert.ok(replyGates.has(gate), gate)
          const pending = await readCanvasChat(canvas.id, query)
          const admittedId = (await accepted.json()).data.turn_id
          if (gate === 'writer') assert.match(pending.pending_progress.reply, /雨巷缓慢推近/)
          const stopping = page.waitForResponse(response => new URL(response.url()).pathname.endsWith('/stop/snapshot'))
          await panel.getByRole('button', { name: '停止回复', exact: true }).click()
          const snapshot = (await (await stopping).json()).data
          replyGates.get(gate)()
          await page.reload()
          const history = await readCanvasChat(canvas.id, query)
          assert.equal(history.cursor, snapshot.cursor)
          const stopped = history.turns.at(-1)
          assert.equal(stopped.request_id, admittedId)
          stoppedIds.push(stopped.request_id)
          assert.equal(stopped.stopped, true)
          assert.deepEqual(stopped.tool_calls?.map(call => call.name), pending.pending_progress.tool_calls.map(call => call.name))
          assert.ok(!stopped.proposal)
          await open()
          assert.doesNotMatch(JSON.stringify(history.turns.at(-1)), /沿街缓慢推近/)
          assert.equal(proposalRequests.length, canvas.project_id ? 4 : 2)
          assert.equal(videoRequests.length, 0)
          assert.deepEqual(await read(), before)
          console.log(gate, history.turns.at(-1).request_id, proposalRequests.length, history.cursor)
          continue
        }
        await panel.getByText(planning ? '分镜方案：雨巷缓慢推近' : failedCompletion ? '缩小范围' : '已补充视频卡').last().waitFor()
        const turn = (await readCanvasChat(canvas.id, query)).turns.at(-1)
        assert.equal(turn.request_id, (await accepted.json()).data.turn_id)
        const replay = await fetch(accepted.url(), {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: accepted.request().postData(),
        })
        assert.equal(replay.status, 202)
        assert.deepEqual((await replay.json()).data, (await accepted.json()).data)
        console.log(turn.request_id, text, proposalRequests.length, turn.proposal?.groups.map(group => group.title))
        assert.equal(turn.text, text)
        assert.equal(proposalRequests.length, planning ? 2 : canvas.project_id || failedCompletion ? 4 : 3)
        assert.ok(proposalRequests[1].some(item => item.tool_call_id === 'context'))
        if (planning) assert.ok(!turn.proposal)
        else {
          assert.match(proposalRequests.at(-1).at(-1).content, /逐卡核对.*本轮读卡依据/s)
          assert.match(turn.reply, /分镜方案：雨巷缓慢推近/)
          if (failedCompletion) {
            assert.match(turn.reply, /尚未写入画布/)
            assert.doesNotMatch(turn.reply, /已补充视频卡/)
            assert.match(JSON.stringify(turn.proposal), /雨巷参考/)
            assert.equal(turn.proposal.groups.length, 1)
            assert.match(turn.reply, canvas.project_id ? /补全未返回内容/ : /补全参数/)
          } else {
            assert.match(JSON.stringify(turn.proposal), /沿街缓慢推近/)
            assert.equal(turn.proposal.groups.length, canvas.project_id ? 2 : 1)
          }
          assert.ok(turn.proposal.groups.every(group => group.state === 'pending'))
          if (canvas.project_id) assert.match(JSON.stringify(turn.proposal), /雨巷参考/)
        }
        assert.deepEqual(await read(), before)
        assert.equal(videoRequests.length, 0)
      }
    }
  } else if (process.env.CANVAS_ASSISTANT_LOCAL_ONLY) {
    const url = canvasApi + '/' + free.id
    const read = async () => (await (await fetch(url)).json()).data
    const write = (path, method, body) => fetch(url + path, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    const saved = await read()
    const document = { ...saved.document, cards: [
      { id: 'shot', type: 'direction.shot', name: '雨夜', productions: ['target', 'other'].map(model_card_id => ({ model_card_id, role: 'segment' })) },
      ...['target', 'other'].map(id => ({ id, type: 'model.video', prompt: { segments: [{ id: 'text', kind: 'text', text: '雨中快速推近。' }] } })),
    ] }
    const seed = await write('', 'PUT', { request_id: 'local', expected_revision: saved.revision, document })
    assert.ok(seed.ok, await seed.clone().text())
    assert.ok((await write('/assistant/model', 'PATCH', { model_id: 'browser-tool-model' })).ok)
    await page.goto(base + '/canvases/' + free.id)
    await page.locator('[data-card-id="target"]').waitFor()
    await open()
    const composer = panel.getByRole('textbox', { name: '给画布助手发消息' })
    await composer.fill('只改第一段的快速推近')
    await composer.press('Enter')
    const review = activeDecision(approvalTitle)
    await review.getByText('雨夜 · 第 1 / 2 段', { exact: true }).first().waitFor()
    await review.getByText('实际提交预览', { exact: true }).first().click()
    await review.getByText('雨中缓慢推近。', { exact: true }).first().waitFor()
    assert.equal((await read()).document.cards[1].prompt.segments[0].text, '雨中快速推近。')
    await review.getByRole('button', { name: '同意', exact: true }).click()
    await panel.getByRole('status', { name: '画布执行结果' }).last().waitFor()
    await page.reload()
    await page.locator('[data-card-id="target"]').waitFor()
    assert.deepEqual((await read()).document.cards.slice(1).map(card => card.prompt.segments[0].text), ['雨中缓慢推近。', '雨中快速推近。'])
    console.log('PASS scoped prompt review and reopen')
  } else if (groupsOnly) {
    const url = canvasApi + '/' + free.id
    const session = canvasChatApi + '/' + free.id
    const observer = await browser.newContext()
    const read = async () => (await (await observer.request.get(url)).json()).data
    const history = async () => (await (await observer.request.get(session + '/snapshot')).json()).data.history.turns
    const initial = await read()
    const seeded = await page.request.put(url, { data: { expected_revision: initial.revision, request_id: 'linked-fixture',
      document: { ...initial.document, display_titles: { 'card:shared-field-review': '原有卡名' },
        cards: ['layout-left', 'layout-right', 'shared-field-review'].map(id => ({ id, type: 'content.text', text: '原稿' })) } } })
    assert.ok(seeded.ok(), await seeded.text())
    assert.ok((await page.request.patch(url + '/assistant/model', { data: { model_id: 'browser-tool-model' } })).ok())
    await page.reload()
    await open()
    const send = async text => {
      await panel.getByRole('textbox', { name: '给画布助手发消息' }).fill(text)
      await panel.getByRole('button', { name: '发送消息' }).click()
    }
    const before = await read()
    const request = '关联卡审批验收 本卡修订：新建孙悟空角色参考和图片卡，连线，再独立加两张笔记。'
    await send(request)
    const review = activeDecision(approvalTitle)
    await review.getByText('第 1 / 3 张', { exact: true }).waitFor()
    await review.locator('summary').filter({ hasText: '查看差异' }).click()
    assert.equal(await review.getByText('新建卡片', { exact: true }).count(), 2)
    const details = await review.innerText()
    await review.screenshot({ path: join(output, 'linked-desktop.png') })
    assert.match(details, /原值[\s\S]*拟议值[\s\S]*孙悟空｜角色参考/)
    assert.match(details, /建立候选连线[\s\S]*image → .*image_source/)
    assert.match(details, /关联操作需整组决定/)
    const preview = (await history()).find(turn => turn.text === request)
    const [linked] = preview.proposal.groups
    const edge = linked.edits.find(edit => edit.target.kind === 'connect_cards').target
    const split = await page.request.post(session + '/proposals/' + preview.request_id, { data: {
      action: 'approve', expected_revision: before.revision, decision_id: 'one-end', group_ids: [edge.source_card],
    } })
    assert.equal(split.status(), 422)
    assert.match(await split.text(), /改动组/)
    const reviewOneEnd = await page.request.post(session + '/proposals/' + preview.request_id, { data: {
      action: 'approve', expected_revision: before.revision, decision_id: 'review-source', group_ids: [linked.id],
      review_card_id: edge.source_card,
    } })
    assert.ok(reviewOneEnd.ok(), await reviewOneEnd.text())
    const partial = (await history()).find(turn => turn.request_id === preview.request_id)
    assert.deepEqual(partial.proposal.groups[0].reviewed_cards, [edge.source_card])
    assert.equal(partial.proposal.groups[0].state, 'pending')
    assert.ok(!partial.approval_audit?.length)
    const decide = name => review.getByRole('button', { name, exact: true }).click()
    await decide('同意')
    await review.getByText('第 2 / 3 张', { exact: true }).waitFor()
    await decide('同意')
    await review.getByText('第 3 / 3 张', { exact: true }).waitFor()
    assert.deepEqual((await read()).document, before.document)
    assert.equal((await read()).revision, before.revision)
    await decide('拒绝')
    const result = panel.getByRole('status', { name: '画布执行结果' }).last()
    await result.getByText(/已拒绝 1 张/).first().waitFor()
    await page.reload()
    await open()
    const turns = await history()
    console.log('linked groups', preview.request_id, before.revision)
    assert.deepEqual(turns.find(t => t.confirmation_submission).confirmation_outcomes.map(row => row.status),
      ['applied', 'applied', 'rejected'])
    await result.locator('summary').click()
    assert.match(await result.innerText(), /独立笔记[\s\S]*暂缓笔记/)
    const saved = await read()
    assert.equal(saved.revision, before.revision + 2)
    assert.equal(saved.document.cards.length, 6)
    assert.ok(saved.document.cards.some(card => card.text === '独立笔记已写入'))
    assert.deepEqual(saved.document.edges.map(e => [e.source_card, e.target_card]), [[edge.source_card, edge.target_card]])
    assert.match(await result.innerText(), /已批准 2 组[\s\S]*已写入 3 张/)
    const seed = await read()
    const left = () => page.locator('[data-card-id="layout-left"]').evaluate(el => Number.parseFloat(el.style.left))
    const x = await left()
    await send('把布局卡分组并向右移，位置增加 70，对象是 layout-left 与 layout-right')
    const layout = panel.getByRole('region', { name: '布局建议' }).last()
    await layout.getByText('分组 片头').waitFor()
    assert.equal(await layout.locator('li').filter({ hasText: /layout-.*→/ }).count(), 2)
    assert.deepEqual((await read()).document, seed.document)
    await layout.getByRole('button', { name: '确认布局' }).click()
    await layout.getByText('布局已执行').waitFor()
    const arranged = await read()
    assert.deepEqual(arranged.document.groups[0].card_ids, ['layout-left', 'layout-right'])
    assert.deepEqual(arranged.document.edges, seed.document.edges)
    assert.equal(await left(), x + 70)
    await send('独立字段组审批验收：分别修改 shared-field-review 的正文和名称')
    await review.getByText('共 2 组改动', { exact: false }).waitFor()
    await page.setViewportSize({ width: 390, height: 960 })
    await review.getByRole('checkbox', { name: '采用名称独立组' }).uncheck()
    await review.screenshot({ path: join(output, 'independent-narrow.png') })
    const submit = page.waitForResponse(response => new URL(response.url()).pathname.startsWith(new URL(session).pathname + '/proposals/') && response.request().method() === 'POST')
    await decide('同意')
    const response = await submit
    assert.equal(response.status(), 200)
    assert.deepEqual(response.request().postDataJSON().confirmation_choices.map(item => item.action), ['approve', 'reject'])
    await result.locator(':scope > p').filter({ hasText: /^已写入 1 张 · 已拒绝 1 张$/ }).waitFor()
    const edited = await read()
    assert.equal(edited.document.cards.find(card => card.id === 'shared-field-review').text, '批次批准的正文')
    assert.equal(edited.document.display_titles['card:shared-field-review'], '原有卡名')
    assert.equal(edited.revision, arranged.revision + 1)
    assert.equal(videoRequests.length, 0)
    assert.equal(proposalRequests.length, 9)
    await send('再次独立字段组审批验收：分别修改 shared-field-review 的正文和名称')
    await review.getByText('共 2 组改动', { exact: false }).waitFor()
    const source = (await history()).at(-1)
    const [body, title] = source.proposal.groups
    const submitted = await page.request.post(session + '/proposals/' + source.request_id, { data: {
      action: 'approve', expected_revision: edited.revision, decision_id: 'mixed-result',
      group_ids: [body.id, title.id], confirmation_text: '同意正文，重新拟定名称',
      confirmation_choices: [{ group_id: body.id, action: 'approve' }, { group_id: title.id,
        action: 'revise', card_id: 'shared-field-review', feedback: '重新拟定名称但不要修改正文' }],
    } })
    assert.ok(submitted.ok(), await submitted.text())
    await page.reload()
    await open()
    const mixed = panel.getByRole('status', { name: '画布执行结果' }).filter({ hasText: '1 张执行失败' })
    await mixed.waitFor()
    assert.match(await mixed.innerText(), /已批准 1 组[\s\S]*已写入 1 张/)
    const final = await read()
    const batch = (await history()).find(t => t.confirmation_outcomes?.some(row => row.source_id === source.request_id))
    assert.deepEqual(batch.confirmation_outcomes.map(row => row.status), ['applied', 'failed'])
    assert.equal(final.revision, edited.revision + 1)
    assert.equal(final.document.cards.find(card => card.id === 'shared-field-review').text, '再次批准的正文')
    assert.deepEqual(final.document.display_titles, edited.document.display_titles)
    assert.equal(videoRequests.length, 0)
    console.log('Verified linked and independent groups', saved.revision, edited.revision, source.request_id, final.revision)
    await observer.close()
  } else if (process.env.CANVAS_ASSISTANT_CARD_REVISION_ONLY || process.env.CANVAS_ASSISTANT_TEXT_APPROVAL_ONLY) {
    const textApproval = !!process.env.CANVAS_ASSISTANT_TEXT_APPROVAL_ONLY
    for (const canvas of [free, scene]) {
      const modelUrl = canvas.project_id ? storyboardCanvasApi(canvasApi, canvas.id, '/assistant/model', canvas.project_id)
        : canvasApi + '/' + canvas.id + '/assistant/model'
      const model = await fetch(modelUrl, { method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model_id: 'browser-tool-model' }) })
      assert.ok(model.ok, await model.clone().text())
      await page.goto(base + (canvas.project_id ? storyboardCanvasPath(canvas) : '/canvases/' + canvas.id))
      await open()
      const query = canvas.project_id ? '?project_id=' + canvas.project_id : ''
      const composer = panel.getByRole('textbox', { name: '给画布助手发消息' })
      const send = async text => { await composer.fill(text); await composer.press('Enter') }
      const request = '关联卡审批验收 本卡修订'
      await send(request)
      const review = activeDecision(approvalTitle)
      const button = name => review.getByRole('button', { name, exact: true })
      await review.getByText('第 1 / 3 张', { exact: true }).waitFor()
      await review.getByText(/本卡及 1 张关联卡/).waitFor()
      const inspect = async () => await readCanvasChat(canvas.id, query)
      if (textApproval) {
        await send('同意全部')
        await panel.getByText('请在当前确认卡中选择，完成核对后统一提交。', { exact: true }).waitFor()
        assert.equal((await inspect()).turns.filter(turn => turn.confirmation_submission).length, 0)
        await send('确认')
      } else {
        await button('输入其他意见').click()
        await review.getByRole('textbox', { name: '其他意见' }).fill('侧面角色参考验收')
        await button('确认').click()
      }
      await review.getByText('第 2 / 3 张', { exact: true }).waitFor()
      assert.equal((await inspect()).turns.filter(turn => turn.confirmation_submission).length, 0)
      await button('同意').click()
      await review.getByText('第 3 / 3 张', { exact: true }).waitFor()
      await button('拒绝').click()
      const result = panel.getByRole('status', { name: '画布执行结果' }).last()
      await result.locator(':scope > p').filter({ hasText: /已拒绝 1 张/ }).waitFor()
      let message
      for (let attempt = 0; attempt < 30; attempt++) {
        message = (await inspect()).turns.find(turn => turn.confirmation_submission)
        if (message?.confirmation_outcomes?.length) break
        await delay(150)
      }
      assert.ok(message?.confirmation_outcomes?.length, JSON.stringify(message))
      assert.deepEqual(message.confirmation_outcomes.map(item => item.status), textApproval
        ? ['applied', 'applied', 'rejected'] : ['pending_confirmation', 'applied', 'rejected'])
      if (!textApproval) {
        await review.getByText('第 1 / 1 张', { exact: true }).waitFor()
        await review.getByText('孙悟空｜侧面角色参考', { exact: false }).first().waitFor()
        await button('同意').click()
        await panel.getByRole('status', { name: '画布执行结果' }).last().getByText('已写入 2 张', { exact: true }).waitFor()
      }
    }
    console.log('Verified a single decision per linked group, scoped text approval and revision on both canvases.')
  } else if (raceConflicts || process.env.CANVAS_ASSISTANT_CONFLICT_ONLY || process.env.CANVAS_ASSISTANT_CONFLICT_RETRY_ONLY) {
    const retryConflicts = !!process.env.CANVAS_ASSISTANT_CONFLICT_RETRY_ONLY
    for (const canvas of [free, scene]) {
      if (raceConflicts) proposalRequests.length = 0
      const canvasUrl = suffix => canvas.project_id ? storyboardCanvasApi(canvasApi, canvas.id, suffix, canvas.project_id)
        : canvasApi + '/' + canvas.id + suffix
      const writeJson = (url, method, body) => fetch(url, {
        method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      })
      const model = await writeJson(canvasUrl('/assistant/model'), 'PATCH', { model_id: 'browser-tool-model' })
      assert.ok(model.ok, await model.clone().text())
      const draft = { ...canvas.document, cards: [...canvas.document.cards, ...[1, 2, 3, 4].map(index => ({
        id: 'conflict-' + index, type: 'content.text', text: '原始构图 ' + index,
      })), { id: 'linked-reference', type: 'content.text', text: '关联参考' },
      { id: 'linked-model', type: 'model.text' }],
      display_titles: { ...canvas.document.display_titles,
        'card:conflict-2': '构图卡 2', 'card:conflict-3': '构图卡 3', 'card:conflict-4': '构图卡 4',
        'card:linked-reference': '关联参考卡', 'card:linked-model': '关联模型卡',
      }, edges: retryConflicts ? canvas.document.edges : [...canvas.document.edges, {
        id: 'edge-from-removed-card', source_card: 'conflict-4', source_port: 'text', target_card: 'linked-model', target_port: 'text',
      }], input_order: retryConflicts ? canvas.document.input_order : {
        ...canvas.document.input_order, 'linked-model': { text: ['edge-from-removed-card'] },
      } }
      const saved = await writeJson(canvasUrl(''), 'PUT', {
        request_id: 'conflict-seed', expected_revision: canvas.revision, document: draft,
      })
      assert.ok(saved.ok, await saved.clone().text())
      const { revision } = (await saved.json()).data
      await page.goto(base + (canvas.project_id ? storyboardCanvasPath(canvas) : '/canvases/' + canvas.id))
      // reopen 由另一会话发起审批，待整批回执到达后再打开，避免提前固定首个冲突的处理范围。
      if (process.env.CANVAS_ASSISTANT_CONFLICT_ONLY !== 'reopen') await open()
      const projectQuery = canvas.project_id ? '?project_id=' + canvas.project_id : ''
      const session = canvasChatApi + '/' + canvas.id
      const response = await writeJson(session + '/turns' + projectQuery, 'POST', {
        request_id: 'four-conflicts', text: conflictRequest, stream_reply: true,
        context: { draft, revision, scope: 'canvas' },
      })
      assert.equal(response.status, 202, await response.clone().text())
      let original
      let history
      for (let attempt = 0; attempt < 40 && !original; attempt++) {
        history = await readCanvasChat(canvas.id, projectQuery)
        original = history.turns.find(turn => turn.request_id === 'four-conflicts')?.proposal
        if (!original) await delay(250)
      }
      assert.ok(original, JSON.stringify(history.turns.at(-1)))
      if (raceConflicts) {
        const observer = await browser.newContext()
        assert.equal(original.groups.length, 4)
        const reread = async () => (await (await observer.request.get(canvasUrl(''))).json()).data
        const audit = async () => (await (await observer.request.get(session + '/snapshot' + projectQuery)).json()).data.history.turns
        const text = result => result.document.cards.find(item => item.id === 'conflict-4').text
        await writeFile(approvalGate, '')
        const pending = writeJson(session + '/proposals/four-conflicts' + projectQuery, 'POST', {
          action: 'approve', expected_revision: revision, decision_id: 'race-approve',
          group_ids: original.groups.map(group => group.id),
        })
        let signed
        for (let attempt = 0; attempt < 40 && !signed; attempt++) {
          signed = (await audit()).find(turn => turn.request_id === 'four-conflicts').approval_audit?.find(entry =>
            entry.outcome === 'approved' && entry.group_ids.includes(original.groups.at(-1).id))
        }
        assert.ok(signed, 'Expected a signed decision before the final write')
        const edit = await writeJson(canvasUrl(''), 'PUT', {
          request_id: 'manual-after-approval', expected_revision: revision,
          document: { ...draft, display_titles: { ...draft.display_titles, 'card:conflict-3': '批准后改名' },
            cards: draft.cards.map(item => {
              if (item.id === 'conflict-4') return { ...item, text: '批准后手改' }
              if (item.id === 'linked-reference') return { ...item, text: '无关改动' }
              if (['conflict-1', 'conflict-2'].includes(item.id)) return { ...item, text: '建议构图 ' + item.id.at(-1) }
              return item
            }) },
        })
        await rm(approvalGate)
        assert.ok(edit.ok, await edit.clone().text())
        const manual = (await edit.json()).data.revision
        const receipt = await pending
        assert.ok(receipt.ok, await receipt.clone().text())
        assert.deepEqual((await receipt.json()).data.conflicts.map(item => item.card_id), ['conflict-4'])
        const calls = proposalRequests.length
        await page.reload()
        await open()
        const conflict = activeDecision('写入冲突')
        await conflict.locator('summary').filter({ hasText: '查看差异' }).click()
        for (const value of ['原始构图 4', '批准后手改', '建议构图 4']) await conflict.getByText(value, { exact: true }).waitFor()
        await conflict.getByRole('button', { name: '同意', exact: true }).click()
        const approval = activeDecision(approvalTitle)
        await approval.waitFor()
        await page.reload()
        await open()
        const before = await reread()
        assert.equal(before.revision, manual + 1)
        assert.equal(before.document.cards.find(item => item.id === 'conflict-3').text, '建议构图 3')
        assert.equal(before.document.display_titles['card:conflict-3'], '批准后改名')
        assert.equal(text(before), '批准后手改')
        const versions = await audit()
        const updated = versions.find(turn => turn.conflict_retry)
        assert.equal(updated.proposal.state, 'pending')
        assert.equal(updated.proposal.groups[0].edits[0].before, '批准后手改')
        const version = approval.locator('summary').filter({ hasText: '待审版本' })
        assert.equal(await version.getAttribute('title'), updated.request_id)
        await version.click()
        for (const value of ['批准后手改', '建议构图 4']) await approval.getByText(value, { exact: true }).first().waitFor()
        assert.ok(versions.find(turn => turn.request_id === 'four-conflicts').approval_audit.some(entry =>
          entry.outcome === 'conflict' && entry.decision_id === signed.decision_id))
        await approval.getByRole('button', { name: '同意', exact: true }).click()
        await panel.getByRole('status', { name: '画布执行结果' }).last().locator(':scope > p').filter({ hasText: /已写入 1 张/ }).waitFor()
        const after = await reread()
        assert.equal(after.revision, manual + 2)
        assert.equal(after.document.cards.find(item => item.id === 'linked-reference').text, '无关改动')
        assert.equal(text(after), '建议构图 4')
        const applied = (await audit()).find(turn => turn.request_id === updated.request_id).approval_audit.find(entry => entry.outcome === 'applied')
        assert.ok(applied && applied.decision_id !== signed.decision_id)
        assert.equal(calls, 3)
        assert.equal(proposalRequests.length, calls)
        console.log(canvas.id, signed.decision_id, updated.request_id, applied.decision_id, calls, revision, manual, after.revision)
        await observer.close()
        continue
      }
      assert.equal(original.groups.length, retryConflicts ? 4 : 5)
      const manualLink = { id: 'manual-link', source_card: 'conflict-1', source_port: 'text', target_card: 'linked-model', target_port: 'text' }
      const modified = await writeJson(canvasUrl(''), 'PUT', {
        request_id: 'conflict-edit', expected_revision: revision,
        document: { ...draft, edges: retryConflicts ? [...draft.edges, manualLink] : draft.edges.filter(edge => edge.id !== 'edge-from-removed-card'),
          input_order: retryConflicts ? { ...canvas.document.input_order, 'linked-model': { text: [manualLink.id] } } : canvas.document.input_order,
          display_titles: retryConflicts ? draft.display_titles : {
          ...draft.display_titles, 'card:conflict-2': '手动卡名 2',
        }, cards: draft.cards.filter(card => retryConflicts || card.id !== 'conflict-4').map(card =>
          (['conflict-2', 'conflict-3', 'conflict-4'].includes(card.id))
            ? { ...card, text: '手动构图 ' + card.id.at(-1) } : card) },
      })
      assert.ok(modified.ok, await modified.clone().text())
      const decision = await writeJson(session + '/proposals/four-conflicts' + projectQuery, 'POST', {
        action: 'approve', expected_revision: revision, decision_id: 'conflict-approve',
        group_ids: original.groups.map(group => group.id),
      })
      assert.ok(decision.ok, await decision.clone().text())
      const conflicts = (await decision.json()).data.conflicts
      const initialConflicts = new Set(conflicts.map(conflict => conflict.group_id)).size
      assert.equal(initialConflicts, retryConflicts ? 3 : 4)
      if (retryConflicts) {
        assert.ok(conflicts.some(conflict => conflict.group_id === original.groups[3].id && conflict.card_id === 'linked-model'))
        assert.ok(!original.groups[3].review_cards.includes('linked-model'))
      }
      const conflicted = (await (await fetch(canvasUrl(''))).json()).data
      const fresh = await writeJson(canvasUrl(''), 'PUT', {
        request_id: 'conflict-edit-again', expected_revision: conflicted.revision,
        document: { ...conflicted.document, cards: conflicted.document.cards.map(card => card.id === 'conflict-2'
          ? { ...card, text: '再次编辑构图 2' } : card) },
      })
      assert.ok(fresh.ok, await fresh.clone().text())
      await page.reload()
      await open()
      const card = activeDecision('写入冲突')
      const button = name => card.getByRole('button', { name, exact: true })
      const progress = number => card.getByText(`第 ${number} / 3 张`, { exact: true }).waitFor()
      const snapshot = () => readCanvasChat(canvas.id, projectQuery)
      await progress(1)
      assert.equal(await decisionEntry('处理写入冲突').count(), 0)
      for (const label of ['当前问题', '模型建议', '影响范围']) await card.getByText(label, { exact: true }).waitFor()
      const details = card.locator('summary').filter({ hasText: '查看差异' })
      assert.equal(await details.count(), 1)
      await details.click()
      for (const value of ['原始构图 2', '手动构图 2', '再次编辑构图 2', '建议构图 2']) await card.getByText(value, { exact: true }).waitFor()
      await details.click()
      if (!retryConflicts) {
        await verifyDecisionPalettes(card, canvas.project_id ? 'storyboard-conflicts' : 'free-conflicts', 390)
      }
      await button('拒绝').click()
      await progress(2)
      assert.equal((await snapshot()).turns.filter(turn => turn.confirmation_submission).length, 0)
      await button(retryConflicts ? '同意' : '拒绝').click()
      await progress(3)
      await card.getByText('作出决定后将提交本轮 3 张卡。', { exact: true }).waitFor()
      assert.equal((await snapshot()).turns.filter(turn => turn.confirmation_submission).length, 0)
      const requests = []
      const batchUrl = '**/chat/sessions/canvas/*/proposals/four-conflicts*'
      const loseResponse = !retryConflicts && !!canvas.project_id
      const failBeforeAdmission = !retryConflicts && !canvas.project_id
      const observeBatch = async route => {
        requests.push(route.request().postDataJSON())
        if (failBeforeAdmission && requests.length === 1) {
          return route.fulfill({ status: 500, json: { code: 500, message: 'Internal server error' } })
        }
        if (loseResponse && requests.length === 1) assert.equal((await route.fetch()).status(), 200)
        if (loseResponse && requests.length === 1) return route.abort('failed')
        return route.continue()
      }
      await page.route(batchUrl, observeBatch)
      if (retryConflicts) {
        await card.getByRole('heading', { name: '关联模型卡' }).waitFor()
        await page.setViewportSize({ width: 390, height: 960 })
        await confirmationRow(card)
        const other = button('输入其他意见')
        await other.press('Enter')
        const note = card.getByRole('textbox', { name: '其他意见' })
        await note.and(page.locator(':focus')).waitFor()
        await note.fill('明确一下冲突值')
        const confirmWidth = (await button('确认').boundingBox()).width
        await button('确认').click()
        await card.locator('form[aria-busy="true"]').waitFor()
        assert.ok(await button('确认').isDisabled())
        assert.equal((await button('确认').boundingBox()).width, confirmWidth)
        await progress(3)
        assert.equal(requests.length, 0)
        for (let attempt = 0; attempt < 60 && !replyGates.has('明确一下冲突值'); attempt++) await delay(50)
        assert.ok(replyGates.has('明确一下冲突值'))
        replyGates.get('明确一下冲突值')()
        replyGates.delete('明确一下冲突值')
        await panel.getByText('这张构图卡的冲突值已逐项核对。', { exact: true }).waitFor()
        await other.and(page.locator(':focus')).waitFor()
        await progress(3)
        assert.equal(requests.length, 0)
        assert.equal((await snapshot()).turns.filter(turn => turn.confirmation_submission).length, 0)
        await button('输入其他意见').click()
        await card.getByRole('textbox', { name: '其他意见' }).fill('构图要不要调整一下？')
        await button('确认').click()
        await panel.getByText('你希望了解冲突值，还是希望调整构图？', { exact: true }).waitFor()
        await progress(3)
        assert.equal(requests.length, 0)
        await button('输入其他意见').click()
        await card.getByRole('textbox', { name: '其他意见' }).fill(linkRevisionNote)
        assert.equal(requests.length, 0)
        await button('确认').click()
        for (let attempt = 0; attempt < 60 && !replyGates.has(linkRevisionNote); attempt++) await delay(50)
        assert.ok(replyGates.has(linkRevisionNote))
        if (canvas.project_id) await page.reload()
        else await panel.getByRole('button', { name: '关闭画布助手' }).click()
        replyGates.get(linkRevisionNote)()
        replyGates.delete(linkRevisionNote)
        let savedFeedback
        for (let attempt = 0; attempt < 60 && !savedFeedback; attempt++) {
          savedFeedback = (await snapshot()).turns.find(turn => turn.text === linkRevisionNote && turn.confirmation_feedback_intent === 'revise')
          if (!savedFeedback) await delay(50)
        }
        assert.ok(savedFeedback)
        assert.equal(requests.length, 0)
        await open()
      } else {
        await card.getByText(/本卡及 .* 张关联卡/).waitFor()
        await button('拒绝').click()
      }
      if (loseResponse || failBeforeAdmission) {
        const retry = panel.getByRole('button', { name: '重试本轮确认', exact: true })
        const resume = panel.getByRole('button', { name: '继续本轮确认', exact: true })
        await panel.getByText('未能完成审批，请核对画布状态后重试。', { exact: true }).waitFor()
        await panel.getByRole('button', { name: '暂不处理', exact: true }).click()
        await retry.waitFor({ state: 'hidden' })
        await panel.getByRole('textbox', { name: '给画布助手发消息' }).and(page.locator(':focus')).waitFor()
        assert.equal((await snapshot()).turns.filter(turn => turn.confirmation_submission).length, loseResponse ? 1 : 0)
        await page.reload()
        await open()
        await resume.waitFor()
        assert.equal(await retry.count(), 0)
        assert.equal(requests.length, 1)
        await resume.click()
        await retry.and(page.locator(':focus')).waitFor()
        assert.equal(requests.length, 1)
        await retry.click()
      }
      const submitBubble = panel.getByRole('status', { name: '画布执行结果' }).last()
      await submitBubble.locator(':scope > p').filter({ hasText: /保留画布当前值/ }).waitFor()
      await panel.getByRole('button', { name: '重试本轮确认', exact: true }).waitFor({ state: 'hidden' })
      await page.unroute(batchUrl, observeBatch)
      assert.equal(requests[0].conflict_choices.length, initialConflicts)
      if (failBeforeAdmission) assert.deepEqual(requests, [requests[0], requests[0]])
      else assert.equal(requests.length, 1)
      const firstResult = (await snapshot()).turns.filter(turn => turn.confirmation_submission)
      assert.equal(firstResult.length, 1)
      assert.equal(firstResult[0].confirmation_outcomes.length, initialConflicts)
      if (retryConflicts) {
        assert.equal(requests[0].conflict_choices.find(choice => choice.action === 'revise').card_id, 'linked-model')
        assert.equal(firstResult[0].conflict_preview_versions.length, 2)
        assert.equal((await snapshot()).turns.filter(turn => turn.confirmation_feedback_intent === 'revise').length, 1)
        const approval = activeDecision(approvalTitle)
        await approval.getByText('第 1 / 2 张', { exact: true }).waitFor()
        await approval.getByRole('button', { name: '拒绝', exact: true }).click()
        await approval.getByText('第 2 / 2 张', { exact: true }).waitFor()
        await approval.getByRole('button', { name: '同意', exact: true }).click()
        await panel.getByRole('status', { name: '画布执行结果' }).last().locator(':scope > p').filter({ hasText: /已写入 1 张/ }).waitFor()
      }
      const final = (await snapshot()).turns
      const originalTurn = final.find(turn => turn.request_id === 'four-conflicts')
      const abandoned = originalTurn.approval_audit.filter(entry => entry.abandoned)
      assert.equal(abandoned.length, retryConflicts ? 2 : initialConflicts)
      await card.waitFor({ state: 'hidden' })
      const updated = (await (await fetch(canvasUrl(''))).json()).data.document
      if (retryConflicts) {
        assert.equal(updated.cards.find(card => card.id === 'conflict-4').text, '建议构图 4')
        assert.ok(updated.edges.some(edge => edge.source_card === 'linked-reference' && edge.target_card === 'linked-model'))
      }
      assert.equal(updated.cards.find(card => card.id === 'conflict-2').text, '再次编辑构图 2')
    }
    console.log('Verified conflict review on both canvases.')
  } else if (process.env.CANVAS_ASSISTANT_CARD_REVIEW_ONLY) {
    for (const canvas of [free, scene]) {
      const path = base + (canvas.project_id ? storyboardCanvasPath(canvas) : '/canvases/' + canvas.id)
      const canvasUrl = canvas.project_id ? storyboardCanvasApi(canvasApi, canvas.id) : canvasApi + '/' + canvas.id
      let checkFiles
      if (freeTrial) {
        startWorker()
        await open()
        const fileUrl = api + '/api/v1/studio/files/'
        const upload = async (name, base64) => {
          const bytes = Buffer.from(base64, 'base64')
          const data = new FormData()
          data.append('file', new Blob([bytes], { type: 'image/png' }), name + '.png')
          const result = await fetch(fileUrl + 'upload', { method: 'POST', body: data })
          assert.ok(result.ok)
          const { id } = (await result.json()).data
          await panel.getByRole('button', { name: '添加素材或引用' }).click()
          await page.getByRole('menuitem', { name: '选择参考素材' }).click()
          await page.getByRole('dialog', { name: '选择对话参考素材' }).getByRole('button', { name, exact: true }).click()
          const remove = panel.getByRole('button', { name: '移除 ' + name, exact: true })
          await remove.waitFor()
          return { bytes, id, remove }
        }
        const red = await upload('红色', 'iVBORw0KGgoAAAANSUhEUgAAAAwAAAAMCAIAAADZF8uwAAAAF0lEQVR4nGP8z0AYMBGhhmFUEQOdgwAAz+ABFyTybdUAAAAASUVORK5CYII=')
        const blue = await upload('蓝色', 'iVBORw0KGgoAAAANSUhEUgAAAAwAAAAMCAIAAADZF8uwAAAAF0lEQVR4nGNkYPjPQAgwEVQxqmgAggAAzeIBF5UyoZcAAAAASUVORK5CYII=')
        checkFiles = async () => {
          for (const file of [red, blue]) assert.deepEqual(await (await page.request.get(fileUrl + file.id + '/download')).body(), file.bytes)
        }
        await red.remove.click()
        await red.remove.waitFor({ state: 'hidden' })
        await checkFiles()
        assert.deepEqual((await readCanvasChat(canvas.id)).turns, [])
        assert.equal(proposalRequests.length, 0)
        await panel.getByRole('textbox', { name: '给画布助手发消息' }).fill('只看剩下的素材')
        await panel.getByRole('button', { name: '发送消息' }).click()
        await panel.getByText('已查看蓝色图片', { exact: true }).waitFor()
        const [picture] = (await readCanvasChat(canvas.id)).turns
        assert.deepEqual(picture.attachments.map(a => a.file_id), [blue.id])
        assert.equal(proposalRequests.length, 1)
        const images = proposalRequests[0].flatMap(m => m.content).filter(b => b.type === 'image_url')
        assert.deepEqual(images.map(i => i.image_url.url), ['data:image/png;base64,' + blue.bytes.toString('base64')])
        console.log(canvas.id, red.id, blue.id, picture.request_id)
      }
      const modelUrl = canvas.project_id ? storyboardCanvasApi(canvasApi, canvas.id, '/assistant/model', canvas.project_id)
        : canvasApi + '/' + canvas.id + '/assistant/model'
      const model = await fetch(modelUrl, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model_id: 'browser-tool-model' }),
      })
      assert.ok(model.ok, await model.clone().text())
      await page.goto(path)
      await open()
      const request = '逐卡审批验收'
      await panel.getByRole('textbox', { name: '给画布助手发消息' }).fill(request)
      await panel.getByRole('button', { name: '发送消息' }).click()
      const proposal = activeDecision(approvalTitle)
      await proposal.getByText('第 1 / 6 张', { exact: true }).waitFor({ timeout: 5000 })
      assert.equal(await decisionEntry(approvalTitle, panel.getByRole('article').filter({ hasText: request }).last()).count(), 0)
      if (freeTrial) {
        const edits = await pendingEdits(canvas)
        assert.deepEqual(edits.map(e => [e.before, e.after]), Array.from({ length: 6 }, (_, i) => ['', '逐卡写入 ' + (i + 1)]))
        assert.equal(new Set(edits.map(e => e.card_id)).size, 6)
      }
      const decide = async step => {
        await proposal.getByText(`第 ${step} / 6 张`, { exact: true }).waitFor()
        await proposal.getByText('当前问题', { exact: true }).waitFor()
        await proposal.getByText('模型建议', { exact: true }).waitFor()
        assert.equal(await proposal.locator('[data-approval-review-heading]').evaluate(
          element => element === document.activeElement), true)
        assert.equal(await proposal.getByRole('button', { name: '上一张卡' }).count(), 0)
        await proposal.getByRole('button', { name: '同意', exact: true }).click()
      }
      await decide(1)
      await decide(2)
      await proposal.getByText('第 3 / 6 张', { exact: true }).waitFor()
      if (!canvas.project_id) {
        await page.setViewportSize({ width: 185, height: 960 })
        await confirmationRow(proposal, true)
      }
      await page.setViewportSize({ width: 375, height: 960 })
      const { positions: row, surface } = await confirmationRow(proposal)
      const other = proposal.getByRole('button', { name: '输入其他意见', exact: true })
      await other.press('Enter')
      const note = proposal.getByRole('textbox', { name: '其他意见' })
      await note.and(page.locator(':focus')).waitFor()
      const input = await note.boundingBox()
      const inputSurface = await proposal.boundingBox()
      assert.ok(Math.abs((input.y - inputSurface.y) - (row[0].y - surface.y)) < 2 && input.x <= row[0].x + 1
        && input.x + input.width >= row[2].x + row[2].width - 1)
      assert.equal(await other.count(), 0)
      await note.fill('刷新后保留的构图意见')
      await page.reload()
      await open()
      await proposal.getByText('第 3 / 6 张', { exact: true }).waitFor({ timeout: 3500 })
      assert.equal(await proposal.getByRole('textbox', { name: '其他意见' }).inputValue(), '刷新后保留的构图意见')
      await proposal.getByRole('button', { name: '取消', exact: true }).click()
      await other.and(page.locator(':focus')).waitFor()
      const query = canvas.project_id ? '?project_id=' + canvas.project_id : ''
      const inspect = async () => (await readCanvasChat(canvas.id, query)).turns.find(item => item.text === request)
      let turn = await inspect()
      assert.deepEqual(turn.proposal.groups.map(group => group.state), Array(6).fill('pending'))
      await proposal.getByRole('button', { name: '同意', exact: true }).click()
      await decide(4)
      await decide(5)
      await proposal.getByText('作出决定后将提交本轮 6 张卡。', { exact: true }).waitFor()
      const readCards = async () => (await (await fetch(canvasUrl)).json()).data.document.cards
        .map(card => card.text).filter(value => value?.startsWith('逐卡写入 ')).sort()
      assert.deepEqual(await readCards(), [])
      turn = await inspect()
      assert.deepEqual(turn.proposal.groups.map(group => group.state), Array(6).fill('pending'))
      const decisionUrl = '**/chat/sessions/canvas/' + canvas.id + '/proposals/' + turn.request_id + '*'
      const seen = []
      const loseResponse = !!canvas.project_id
      await page.route(decisionUrl, async route => {
        seen.push(route.request().postDataJSON())
        if (loseResponse && seen.length === 1) {
          const applied = await route.fetch()
          assert.ok(applied.ok(), await applied.text())
          return route.abort('failed')
        }
        return route.continue()
      })
      if (!canvas.project_id) {
        // 模拟旧版在最后一次勾选落盘后、请求离开浏览器前中断。
        await page.evaluate(({ canvasId, sourceId }) => {
          const suffix = 'jellyfish:assistant-card-review:' + canvasId + ':' + sourceId + ':forward:confirmation-draft'
          const key = Object.keys(localStorage).find(name => name.endsWith(suffix))
          const { value } = JSON.parse(localStorage.getItem(key))
          value.draft.summary = true
          value.draft.submissionId = crypto.randomUUID()
          localStorage.setItem(suffix, JSON.stringify(value))
          localStorage.removeItem(key)
        }, { canvasId: canvas.id, sourceId: turn.request_id })
        await page.reload()
        await open()
        await proposal.getByText('第 6 / 6 张', { exact: true }).waitFor()
        assert.equal(seen.length, 0)
        assert.deepEqual(await readCards(), [])
      }
      await verifyDecisionPalettes(proposal, 'forward-confirmation-' + (canvas.project_id ? 'storyboard' : 'free'), 390)
      await proposal.getByRole('button', { name: '同意', exact: true }).click()
      if (loseResponse) {
        await panel.getByRole('button', { name: '重试本轮确认', exact: true }).waitFor()
        await page.reload()
        await open()
        await panel.getByRole('button', { name: '重试本轮确认', exact: true }).click()
        await panel.getByRole('button', { name: '重试本轮确认', exact: true }).waitFor({ state: 'hidden' })
      }
      await panel.getByText('已写入 6 张', { exact: true }).waitFor()
      await page.unroute(decisionUrl)
      assert.equal(seen.length, 1, '已提交批次只查回执')
      assert.equal(seen[0].confirmation_choices.length, 6)
      assert.deepEqual(await readCards(), Array.from({ length: 6 }, (_, index) => '逐卡写入 ' + (index + 1)))
      const messages = (await readCanvasChat(canvas.id, query)).turns.filter(item => item.confirmation_submission)
      assert.equal(messages.length, 1)
      assert.match(messages[0].text, /镜头 1：批准/)
      assert.match(messages[0].text, /镜头 6：批准/)
      turn = await inspect()
      if (freeTrial) {
        const saved = (await (await fetch(canvasUrl)).json()).data
        assert.ok(!saved.project_id && !saved.chapter_id)
        assert.deepEqual(turn.proposal.groups.map(g => g.state), Array(6).fill('applied'))
        for (const group of turn.proposal.groups) {
          const [edit] = group.edits
          assert.equal(saved.document.cards.find(card => card.id === edit.card_id).text, edit.after)
        }
        const next = '逐卡审批验收：再拟六张'
        await panel.getByRole('textbox', { name: '给画布助手发消息' }).fill(next)
        await panel.getByRole('button', { name: '发送消息' }).click()
        await Promise.race([slowReplyStarted, delay(8000).then(() => { throw Error('未收到后续预演请求') })])
        const count = proposalRequests.length
        const stopped = page.waitForResponse(r => new URL(r.url()).pathname.endsWith('/stop/snapshot'))
        await panel.getByRole('button', { name: '停止回复', exact: true }).click()
        assert.ok((await stopped).ok())
        acceptSlowReply()
        await panel.getByText('助手已停止', { exact: true }).waitFor()
        await page.goto(base + '/canvases')
        await page.goto(path)
        await open()
        await panel.getByText('助手已停止', { exact: true }).waitFor()
        const history = (await readCanvasChat(canvas.id)).turns
        const last = history.at(-1)
        assert.ok(last.stopped && !last.proposal && last.text === next)
        assert.deepEqual(history.find(t => t.request_id === turn.request_id).proposal, turn.proposal)
        assert.deepEqual((await (await fetch(canvasUrl)).json()).data, saved)
        await checkFiles()
        assert.equal(proposalRequests.length, count)
        assert.equal(count, 6)
        assert.deepEqual((await readCanvasChat(scene.id, '?project_id=' + scene.project_id)).turns, [])
        console.log('逐卡批准和停止', turn.request_id, last.request_id, saved.revision, count)
        break
      }
      const cardId = turn.proposal.groups[0].edits[0].card_id
      await page.locator(`[data-card-id="${cardId}"]`).waitFor()
      await panel.getByRole('button', { name: '关闭画布助手' }).click()
      await page.getByRole('button', { name: '撤销操作', exact: true }).click()
      for (let attempt = 0; attempt < 20 && (await readCards()).length; attempt++) await delay(150)
      assert.deepEqual(await readCards(), [])
      await open()
      await panel.getByText('6 张曾写入，后已撤销', { exact: true }).waitFor()
      if (!canvas.project_id) {
        const newRequest = '逐卡审批验收：首末两张由另一会话处理'
        await panel.getByRole('textbox', { name: '给画布助手发消息' }).fill(newRequest)
        await panel.getByRole('button', { name: '发送消息' }).click()
        for (let step = 1; step <= 5; step += 1) await decide(step)
        const original = (await readCanvasChat(canvas.id)).turns.find(item => item.text === newRequest)
        const live = (await (await fetch(canvasUrl)).json()).data
        const externallyResolved = [original.proposal.groups[0].id, original.proposal.groups.at(-1).id]
        const proposalUrl = canvasChatApi + '/' + canvas.id + '/proposals/' + original.request_id
        const external = await fetch(proposalUrl, {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
            action: 'reject', decision_id: 'external-cards', expected_revision: live.revision,
            group_ids: externallyResolved,
          }),
        })
        assert.ok(external.ok, await external.clone().text())
        await page.reload()
        await open()
        await proposal.getByText('待确认范围已变化，请重新核对最后一张卡。', { exact: true }).waitFor()
        await proposal.getByText('作出决定后将提交本轮 4 张卡。', { exact: true }).waitFor()
        assert.deepEqual(await readCards(), [])
        const submitted = page.waitForRequest(request => request.method() === 'POST'
          && new URL(request.url()).pathname === new URL(proposalUrl).pathname)
        await proposal.getByRole('button', { name: '拒绝', exact: true }).click()
        const actual = (await submitted).postDataJSON().confirmation_choices.map(choice => choice.group_id)
        assert.deepEqual(actual, original.proposal.groups.slice(1, -1).map(group => group.id))
        await panel.getByRole('status', { name: '画布执行结果' }).last().locator(':scope > p')
          .filter({ hasText: /已写入 3 张/ }).waitFor()
        assert.equal((await readCards()).length, 3)
      }
    }
    if (!freeTrial) console.log('Verified ordinary approval confirmation batches on both canvas kinds.')
  } else if (process.env.CANVAS_ASSISTANT_APPROVAL_OVERVIEW_ONLY) {
    for (const canvas of [free, scene]) {
      const path = base + (canvas.project_id ? storyboardCanvasPath(canvas) : '/canvases/' + canvas.id)
      const canvasUrl = canvas.project_id ? storyboardCanvasApi(canvasApi, canvas.id) : canvasApi + '/' + canvas.id
      const modelUrl = canvas.project_id ? storyboardCanvasApi(canvasApi, canvas.id, '/assistant/model', canvas.project_id)
        : canvasApi + '/' + canvas.id + '/assistant/model'
      const headers = { 'Content-Type': 'application/json' }
      const model = await fetch(modelUrl, {
        method: 'PATCH', headers, body: JSON.stringify({ model_id: 'browser-tool-model' }),
      })
      assert.ok(model.ok, await model.clone().text())
      const video = { id: 'approval-target', type: 'model.video', config: { seconds: 8 },
        prompt: { segments: [{ id: 'text', kind: 'text', text: '镜头初稿' }] } }
      const draft = { ...canvas.document, cards: [...canvas.document.cards, video, { id: 'approval-archive', type: 'model.text' },
        ...['first', 'second', 'old'].map(name => ({ id: 'approval-' + name, type: 'content.text', text: '参考 ' + name })),
      ], edges: [...canvas.document.edges, { id: 'approval-edge', source_card: 'approval-first', source_port: 'text',
        target_card: 'approval-target', target_port: 'text' },
      { id: 'approval-old-edge', source_card: 'approval-old', source_port: 'text', target_card: 'approval-archive', target_port: 'text' }],
      input_order: { ...canvas.document.input_order, 'approval-target': { text: ['approval-edge'] },
        'approval-archive': { text: ['approval-old-edge'] } },
      display_titles: { ...canvas.document.display_titles, 'card:approval-target': '孙悟空｜镜头设计',
        'card:approval-first': '孙悟空｜镜头参考', 'card:approval-second': '孙悟空｜镜头参考',
        'card:approval-old': '过期初稿', 'card:approval-archive': '归档模型' } }
      const saved = await fetch(canvasUrl, { method: 'PUT', headers,
        body: JSON.stringify({ request_id: 'approval-summary-seed', expected_revision: canvas.revision, document: draft }) })
      assert.ok(saved.ok, await saved.clone().text())
      await page.setViewportSize({ width: 375, height: 880 })
      await page.goto(path)
      await open()
      const composer = panel.getByRole('textbox', { name: '给画布助手发消息' })
      const proposal = activeDecision(approvalTitle)
      const submit = async text => {
        await composer.fill(text)
        await panel.getByRole('button', { name: '发送消息' }).click()
        await proposal.getByText(/第 1 \/ [1-9] 张/).waitFor()
      }
      const decision = name => proposal.getByRole('button', { name, exact: true }).click()
      await submit('审批总览验收：仅断线')
      await proposal.getByText(/包含断开连线/).waitFor()
      await proposal.getByText(/本卡及 1 张关联卡/).waitFor()
      await decision('拒绝')
      await panel.getByRole('status', { name: '画布执行结果' }).last().getByText('已拒绝 1 张', { exact: true }).waitFor()
      assert.ok((await (await fetch(canvasUrl)).json()).data.document.edges.some(edge => edge.id === 'approval-edge'))

      await submit('审批总览验收：完整修改')
      await proposal.getByText('第 1 / 3 张', { exact: true }).waitFor()
      await proposal.getByText('先校对时长，再更新镜头正文。', { exact: true }).waitFor()
      await proposal.getByText(/包含断开连线/).waitFor()
      assert.equal(await proposal.getByText(/包含删除卡片/).count(), 0)
      assert.ok(await proposal.evaluate(element => element.scrollWidth <= element.clientWidth))
      const textSize = await proposal.getByRole('button', { name: '同意', exact: true }).evaluate(element => getComputedStyle(element).fontSize)
      assert.equal(textSize, '13px')
      assert.equal(await proposal.getByText(/查看差异|镜头定稿/).count(), 0)
      await decision('输入其他意见')
      await proposal.getByRole('textbox', { name: '其他意见' }).fill('这次会影响哪些卡')
      const feedbackActions = proposal.getByRole('button').filter({ hasText: /^(取消|确认)$/ })
      assert.deepEqual(await feedbackActions.allTextContents(), ['取消', '确认'])
      assert.deepEqual(await feedbackActions.evaluateAll(buttons => buttons.map(button => [
        getComputedStyle(button).fontSize, button.getBoundingClientRect().height, button.dataset.variant,
      ])), [['13px', 36, 'quiet'], ['13px', 36, 'secondary']])
      await decision('确认')
      await panel.getByText('这次只涉及界面所示的关联卡。', { exact: true }).waitFor()
      await proposal.getByText('第 1 / 3 张', { exact: true }).waitFor()
      await decision('同意')
      await proposal.getByText('第 2 / 3 张', { exact: true }).waitFor()
      await decision('同意')
      await proposal.getByText('第 3 / 3 张', { exact: true }).waitFor()
      await proposal.getByText(/包含删除卡片/).waitFor()
      await proposal.getByText(/本卡及 1 张关联卡/).waitFor()
      await decision('同意')
      await panel.getByRole('status', { name: '画布执行结果' }).last().getByText('已写入 4 张', { exact: true }).waitFor()
      const applied = (await (await fetch(canvasUrl)).json()).data.document
      assert.equal(applied.cards.find(card => card.id === 'approval-target').config.seconds, 3)
      assert.equal(applied.cards.find(card => card.id === 'approval-target').prompt.segments[0].text, '镜头定稿')
      assert.equal(applied.cards.find(card => card.id === 'approval-first').text, '参考一更新')
      assert.equal(applied.edges.some(edge => edge.id === 'approval-edge'), false)
      assert.equal(applied.edges.some(edge => edge.id === 'approval-old-edge'), false)
      assert.equal(applied.cards.some(card => card.id === 'approval-old'), false)
    }
    console.log('Verified per-card suggestions, typography, destructive scope and atomic multi-group choices on both canvases.')
  } else if (process.env.CANVAS_ASSISTANT_PARAMETER_ONLY) {
    const stale = process.env.CANVAS_ASSISTANT_STALE_ONLY
    const cases = matrix || stale ? [] : [[free, parameterChoices[0]], [scene, '先暂缓时长，仅保留构图说明']]
    const takeOverCanvas = async path => {
      const editor = await page.context().newPage()
      if (handoff) await editor.setViewportSize(recoveryView)
      await editor.addInitScript(() => { window.__ENV = { BACKEND_URL: window.location.origin } })
      await editor.goto(path)
      await editor.getByRole('button', { name: '取得编辑权' }).click()
      await page.getByRole('button', { name: '取得编辑权' }).waitFor()
      return editor
    }
    const recoverWrite = parameterMode === 'partial-recover'
    const handoff = recoverWrite && process.argv.includes('--handoff')
    const compact = handoff && process.argv.includes('--narrow')
    const recoveryView = compact ? { width: 390, height: 844 } : { width: 1440, height: 900 }
    if (expireAnswer || retryAnswer || lastCorrection || recoverWrite) cases.pop()
    const answers = partialPreview ? [] : stale ? ['时长', '模型', '引用', '其他卡'] : ['保留并结束', '无法确认', '拒答', '否', '放弃可选项']
    const layouts = matrix && await import('./canvasAssistantMatrix.mjs')
    for (const item of matrix ? layouts.layoutCases() : answers) {
      const name = matrix ? item.key : item
      const created = await fetch(canvasApi, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name }),
      })
      assert.ok(created.ok)
      cases.push([{ ...(await created.json()).data, name }, stale || matrix ? parameterChoices[0] : item, matrix && item])
      if (historyMatrix) break
    }
    for (const [canvas, choice, view] of cases) {
      const path = base + (canvas.project_id ? storyboardCanvasPath(canvas) : '/canvases/' + canvas.id)
      const canvasUrl = canvas.project_id ? storyboardCanvasApi(canvasApi, canvas.id) : canvasApi + '/' + canvas.id
      const modelUrl = canvas.project_id ? storyboardCanvasApi(canvasApi, canvas.id, '/assistant/model', canvas.project_id)
        : canvasApi + '/' + canvas.id + '/assistant/model'
      const model = await fetch(modelUrl, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model_id: 'browser-tool-model' }),
      })
      assert.ok(model.ok, await model.clone().text())
      const draft = { ...canvas.document, cards: [...canvas.document.cards,
        { id: 'parameter-shot', type: 'model.video', config: { seconds: 8 } },
        { id: 'parameter-notes', type: 'content.text', text: '构图初稿' },
      ] }
      if (historyMatrix) draft.display_titles = {
        'card:parameter-shot': 'Duration', 'card:parameter-notes': 'Composition',
      }
      if (stale) {
        draft.cards.push({ id: 'other', type: 'content.text', text: '无关' })
        draft.input_order = { 'parameter-shot': { text: ['reference'] } }
        draft.edges.push({ id: 'reference', source_card: 'parameter-notes', source_port: 'text',
          target_card: 'parameter-shot', target_port: 'text' })
      }
      const saved = await fetch(canvasUrl, { method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ request_id: 'parameter-seed', expected_revision: canvas.revision, document: draft }) })
      assert.ok(saved.ok, await saved.clone().text())
      const { revision } = (await saved.json()).data
      const session = '/api/v1/studio/chat/sessions/canvas/' + canvas.id
      const response = await fetch(api + session + '/turns', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ request_id: 'parameter-choice', text: parameterRequest, stream_reply: true,
          context: { draft, revision, scope: 'selection', card_ids: ['parameter-shot', 'parameter-notes'] } }),
      })
      assert.equal(response.status, 202, await response.clone().text())
      const { turn_id: turnId } = (await response.json()).data
      if (view) {
        await layouts.checkLayout({ page, view, path, choice, canvasUrl, replyGates, canvas, readCanvasChat,
          requests: () => parameterRequests })
        if (historyMatrix) await layouts.checkHistory(page, path, () => matrixRequests)
        continue
      }
      if (handoff) await page.setViewportSize(recoveryView)
      await page.goto(path)
      await open()
      const question = panel.getByRole('form', { name: '创作问题' })
      await question.getByText(parameterQuestion).waitFor()
      const design = panel.getByText(parameterDesign, { exact: true })
      const independentPreview = panel.getByRole('region', { name: '修改预演' }).getByText('确认右侧构图', { exact: true })
      await design.waitFor()
      await independentPreview.waitFor()
      const waiting = await readCanvasChat(canvas.id)
      const sent = parameterRequests
      if (lastCorrection || handoff) {
        const editor = await takeOverCanvas(path)
        if (compact) await panel.getByRole('button', { name: '关闭画布助手' }).click()
        await page.getByRole('button', { name: '取得编辑权' }).click()
        await editor.getByRole('button', { name: '取得编辑权' }).waitFor()
        await editor.close()
        if (compact) await open()
        if (handoff) console.log('handoff', canvas.id, recoveryView)
      }
      assert.equal(waiting.pending_request.request_id, 'parameter-choice')
      assert.equal(waiting.pending_progress.streaming, false)
      assert.deepEqual(waiting.pending_question.options, parameterChoices)
      assert.deepEqual(waiting.pending_progress.tool_calls.filter(call => call.state === 'paused').map(call => call.id), ['parameter-answer'])
      assert.deepEqual(waiting.pending_question.preview.proposal.groups.map(group => group.title), ['构图说明'])
      if (partialPreview) {
        assert.equal(waiting.pending_progress.execution_budget.used_seconds, 40)
        await advanceClock(600)
      }
      assert.equal(await panel.getByRole('button', { name: '送审', exact: true }).count(), 0)
      await page.reload()
      await open()
      await design.waitFor()
      await independentPreview.waitFor()
      const restored = await readCanvasChat(canvas.id)
      const budget = waiting.pending_progress.execution_budget
      assert.equal(budget.running, false)
      assert.equal(budget.remaining_seconds + budget.used_seconds, 300)
      assert.deepEqual(restored.pending_progress.execution_budget, budget)
      assert.deepEqual(restored.pending_question, waiting.pending_question)
      assert.equal(parameterRequests, sent)
      assert.equal((await (await fetch(canvasUrl)).json()).data.revision, revision)
      if (parameterMode === 'defer') {
        const composer = panel.getByRole('textbox', { name: '给画布助手发消息' })
        await composer.fill('直接改成 5 秒')
        await composer.press('Enter')
        assert.equal(await composer.inputValue(), '直接改成 5 秒')
        await composer.fill('继续')
        await composer.press('Enter')
        assert.equal(await composer.inputValue(), '')
        await question.getByRole('button', { name: '暂缓这一项', exact: true }).click()
        await question.waitFor({ state: 'hidden', timeout: 5000 })
        const deferred = await readCanvasChat(canvas.id)
        assert.deepEqual(deferred.pending_question, waiting.pending_question)
        assert.equal(parameterRequests, sent)
        if (canvas.name === '模型') {
          await panel.getByRole('button', { name: '继续回答', exact: true }).click({ timeout: 5000 })
        } else {
          await composer.fill('继续')
          await composer.press('Enter')
        }
        await question.getByText(parameterQuestion).waitFor({ timeout: 5000 })
        assert.deepEqual((await readCanvasChat(canvas.id)).pending_question, waiting.pending_question)
        assert.equal(parameterRequests, sent)
      }
      if (stale) {
        const shot = draft.cards.find(card => card.id === 'parameter-shot')
        if (canvas.name === '时长') shot.config.seconds = 6
        if (canvas.name === '模型') shot.model_id = 'original-video-generator'
        if (canvas.name === '引用') Object.assign(draft, { edges: [], input_order: {} })
        if (canvas.name === '其他卡') draft.cards.at(-1).text = '另存'
        const update = await fetch(canvasUrl, { method: 'PUT', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ request_id: 'other-window', expected_revision: revision, document: draft }) })
        assert.ok(update.ok, await update.clone().text())
        const updated = (await (await fetch(canvasUrl)).json()).data
        await question.getByRole('button', { name: choice }).click()
        await question.waitFor({ state: 'hidden' })
        await activeDecision(approvalTitle).waitFor()
        const history = await readCanvasChat(canvas.id)
        const turn = history.turns.at(-1)
        console.log(canvas.name, waiting.pending_question.id, sent, parameterRequests, turn?.reply)
        assert.equal(parameterRequests, canvas.name === '其他卡' ? sent + 3 : sent)
        assert.ok(!history.pending_request)
        if (canvas.name === '其他卡') assert.ok(turn.proposal)
        else {
          assert.deepEqual(turn.proposal.groups.map(group => group.title), ['构图说明'])
          assert.match(turn.reply, /原答复未采用/)
        }
        const answer = value => fetch(api + session + '/turns/parameter-choice/answer', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ question_id: waiting.pending_question.id, answer: value }),
        })
        assert.equal((await answer(choice)).status, 202)
        assert.equal((await answer('暂缓')).status, 409)
        const stream = await fetch(api + session + '/events?follow=false&after=0')
        const events = (await stream.text()).split('\n').filter(line => line.startsWith('data: '))
          .map(line => JSON.parse(line.slice(6)))
        assert.deepEqual(events.filter(event => event.type === 'question.asked').map(event => event.detail.question.id),
          [waiting.pending_question.id])
        assert.equal(events.filter(event => event.type === 'turn.completed').length, 1)
        assert.deepEqual((await readCanvasChat(canvas.id)).turns.at(-1).question_answers,
          [{ question_id: waiting.pending_question.id, answer: choice }])
        assert.deepEqual((await (await fetch(canvasUrl)).json()).data.document, updated.document)
        assert.equal(parameterRequests, canvas.name === '其他卡' ? sent + 3 : sent)
        if (parameterMode === 'defer' && canvas.name === '其他卡') {
          // Load the other window's revision as the undo baseline before applying this proposal.
          await page.reload()
          await open()
          const review = activeDecision(approvalTitle)
          await review.getByRole('button', { name: '同意', exact: true }).click()
          await review.getByText('第 2 / 2 张', { exact: true }).waitFor()
          await review.getByRole('button', { name: '拒绝', exact: true }).click()
          await panel.getByRole('status', { name: '画布执行结果' }).getByText(/已拒绝 1 张/).first().waitFor()
          await panel.getByRole('button', { name: '关闭画布助手' }).click()
          const readCards = async () => (await (await fetch(canvasUrl)).json()).data.document.cards
          const applied = await readCards()
          assert.equal(applied.find(card => card.id === 'parameter-notes').text, '构图初稿')
          assert.equal(applied.find(card => card.id === 'parameter-shot').config.seconds, 3)
          for (const [action, expected] of [['撤销操作', updated.document.cards], ['重做操作', applied]]) {
            await page.getByRole('button', { name: action, exact: true }).click()
            for (let i = 0; i < 40; i++) {
              const cards = await readCards()
              if (cards.find(card => card.id === 'parameter-shot').config.seconds ===
                expected.find(card => card.id === 'parameter-shot').config.seconds) break
              await delay(150)
            }
            assert.deepEqual(await readCards(), expected)
          }
          await page.reload()
          await open()
          const records = (await readCanvasChat(canvas.id)).turns
          assert.deepEqual(records.find(row => row.confirmation_submission).confirmation_outcomes.map(row => row.status),
            ['applied', 'rejected'])
          assert.equal(parameterRequests, sent + 3)
        }
        continue
      }
      const storyboard = Boolean(canvas.project_id)
      await page.getByRole('button', { name: '画布配色', exact: true }).click()
      await page.getByRole('menuitemradio', { name: storyboard ? '经典深色' : '雾蓝纯色', exact: true }).click()
      await page.setViewportSize(handoff ? recoveryView : { width: storyboard ? 375 : 1440, height: 880 })
      const choices = question.locator('.wb-chat-choice')
      const [first, second] = await choices.evaluateAll(rows => rows.map(row => {
        const { x, y, width, height } = row.getBoundingClientRect()
        return { x, y, width, height, overflow: row.scrollWidth > row.clientWidth,
          background: getComputedStyle(row).backgroundColor }
      }))
      assert.ok(first.width === second.width && first.x === second.x && second.y >= first.y + first.height)
      assert.ok(first.height >= 44 && !first.overflow && !second.overflow)
      if (storyboard) assert.ok(first.height > second.height, 'long answer wraps on the narrow canvas')
      const questionSurface = question.getByRole('region', { name: parameterQuestion })
      assert.equal(await questionSurface.evaluate(element => getComputedStyle(element).backgroundColor),
        storyboard ? 'rgb(27, 27, 27)' : 'rgb(255, 255, 255)')
      assert.equal(first.background, 'rgba(0, 0, 0, 0)')
      await choices.first().hover()
      assert.notEqual(await choices.first().evaluate(element => getComputedStyle(element).backgroundColor), first.background)
      const submit = question.getByRole('button', { name: '提交回答' })
      assert.ok(await submit.isDisabled())
      await question.evaluate(el => el.scrollIntoView({ block: 'center' }))
      await question.screenshot({ path: join(output, storyboard ? 'question-narrow-dark.png' : 'question-desktop-light.png') })
      let repeatedAnswer = false
      if (recoverWrite) {
        // 同一问题并发答复，页面仍只收到一份受理回执。
        await page.route('**' + session + '/turns/' + turnId + '/answer', async route => {
          const [first, duplicate] = await Promise.all([route.fetch(), route.fetch()])
          assert.equal(first.status(), 202)
          assert.equal(duplicate.status(), 202)
          assert.deepEqual(await first.json(), await duplicate.json())
          repeatedAnswer = true
          await route.fulfill({ response: first })
        }, { times: 1 })
      }
      if (!parameterChoices.includes(choice)) {
        const custom = question.getByRole('textbox', { name: '自定义回答' })
        await custom.fill(choice)
        assert.ok(await submit.isEnabled())
        await custom.press('Enter')
      } else {
        const option = question.getByRole('button', { name: choice })
        await option.focus()
        await option.press('Enter')
      }
      await question.waitFor({ state: 'hidden' })
      const proposal = activeDecision(approvalTitle)
      const written = !expireAnswer && !retryAnswer && choice === parameterChoices[0] ? 2 : 1
      const ending = choice === '保留并结束'
      if (ending) {
        await panel.getByRole('button', { name: '送审', exact: true }).waitFor()
        await page.reload()
        await open()
        await independentPreview.waitFor()
        assert.equal(parameterRequests, sent)
        assert.equal(await question.count(), 0)
      } else {
        await proposal.getByText(`第 1 / ${written} 张`, { exact: true }).waitFor()
      }
      const history = await readCanvasChat(canvas.id)
      const turn = history.turns.at(-1)
      assert.equal(turn.request_id, turnId)
      assert.equal(turn.question_answers.at(-1).answer, choice)
      assert.equal(turn.question_answers.at(-1).question_id, waiting.pending_question.id)
      assert.equal((await (await fetch(canvasUrl)).json()).data.revision, revision)
      const stream = await fetch(api + session + '/events?follow=false&after=0')
      const events = (await stream.text()).split('\n').filter(line => line.startsWith('data: '))
        .map(line => JSON.parse(line.slice(6)))
      const previews = events.filter(event => event.type === 'tool.completed' && event.payload.tool === 'preview_canvas_changes')
      assert.deepEqual(previews.map(event => event.payload.tool_call_id),
        retryAnswer ? ['parameter-preview', 'retry-1', 'retry-2', 'retry-3']
          : lastCorrection ? ['parameter-preview', 'retry-1', 'parameter-update']
            : written === 2 ? ['parameter-preview', 'parameter-update'] : ['parameter-preview'])
      const asked = events.filter(event => event.type === 'question.asked')
      assert.deepEqual(asked.map(event => event.detail.question.id), [waiting.pending_question.id])
      console.log(choice, canvas.id, turnId, waiting.pending_question.id, budget.remaining_seconds, sent, parameterRequests)
      await design.waitFor()
      if (ending) {
        assert.deepEqual(turn.preview, waiting.pending_question.preview)
        assert.ok(turn.proposal_issues.length)
        assert.ok(!history.pending_request && !turn.proposal)
        continue
      }
      if (partialPreview) {
        const used = expireAnswer ? 300 : retryAnswer ? 140 : lastCorrection ? 120 : written === 2 ? 100 : 80
        assert.deepEqual(turn.progress.execution_budget,
          { limit_seconds: 300, used_seconds: used, remaining_seconds: 300 - used, running: false })
        assert.equal(turn.operation.settled_requests, expireAnswer ? 4 : retryAnswer ? 8 : lastCorrection ? 7 : written + 4)
        assert.equal(turn.operation.reserved_requests, 0)
        assert.equal(turn.error_code, expireAnswer ? 'ASSISTANT_MODEL_TIMEOUT' : undefined)
        assert.ok(turn.proposal.groups.every(group => group.state === 'pending'))
        if (retryAnswer) {
          assert.deepEqual(previewReports.map(item => [item.used, item.remaining]),
            repeatAnswer ? [[1, 2], [2, 0], [2, 0], [2, 0]] : [[1, 2], [2, 1], [3, 0], [3, 0]])
          assert.equal(new Set(previewReports.map(item => item.scope)).size, 1)
          assert.equal(previewReports.at(-1).reason, repeatAnswer ? 'unchanged' : 'limit_reached')
        }
        console.log(parameterMode, turn.operation.id, used)
        assert.ok(!turn.generation && !turn.approval_audit?.length)
      }
      const beforeApproval = parameterRequests
      const preserved = turn.proposal.groups.find(group => group.title === '构图说明')
      assert.deepEqual(preserved.edits, waiting.pending_question.preview.proposal.groups[0].edits)
      assert.equal(turn.proposal.groups.length, written)
      if (expireAnswer || retryAnswer || lastCorrection) {
        const observer = await browser.newContext()
        try {
          const snapshot = await observer.request.get(api + session + '/snapshot')
          const observed = (await snapshot.json()).data.history.turns.find(item => item.request_id === turnId)
          assert.deepEqual(observed.proposal, turn.proposal)
          assert.deepEqual(observed.approval_audit ?? [], [])
          const current = (await (await observer.request.get(canvasUrl)).json()).data
          assert.equal(current.document.cards.find(card => card.id === 'parameter-shot').config.seconds, 8)
          assert.equal(current.document.cards.find(card => card.id === 'parameter-notes').text, '构图初稿')
        } finally {
          await observer.close()
        }
        if (parameterMode === 'partial-retry') {
          const editor = await takeOverCanvas(path)
          const scope = previewReports[0].scope
          linkedCorrection = true
          const retry = await editor.evaluate(async ({ session, parameterRequest, turnId, draft, revision }) => {
            const response = await fetch(session + '/turns', {
              method: 'POST', headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ request_id: 'linked-choice', text: parameterRequest, stream_reply: true,
                retry: { mode: 'linked', source_request_id: turnId },
                context: { draft, revision, scope: 'selection', card_ids: ['parameter-shot', 'parameter-notes'] } }),
            })
            return { status: response.status, text: await response.text() }
          }, { session, parameterRequest, turnId, draft, revision })
          assert.equal(retry.status, 202, retry.text)
          await editor.close()
          let successor
          for (let i = 0; i < 80 && !successor; i++) {
            successor = (await readCanvasChat(canvas.id)).turns.find(item => item.request_id === 'linked-choice')
            if (!successor) await delay(100)
          }
          assert.equal(successor?.operation.id, turn.operation.id)
          assert.deepEqual(previewReports.map(item => [item.scope, item.used, item.remaining, item.reason]),
            [[scope, 3, 0, 'limit_reached']])
          assert.equal((await (await fetch(canvasUrl)).json()).data.revision, revision)
        }
        if (!lastCorrection) continue
        assert.deepEqual(turn.proposal_issues ?? [], [])
        assert.deepEqual(turn.proposal.groups.flatMap(group => group.edits.map(edit => edit.after)).sort(), ['3', '确认右侧构图'])
      }
      await proposal.getByText('当前问题', { exact: true }).waitFor()
      assert.ok(await proposal.evaluate(el => el.scrollWidth <= el.clientWidth))
      const write = proposal.getByRole('button', { name: '同意', exact: true })
      await proposal.screenshot({ path: join(output, storyboard ? 'approval-narrow-dark.png' : 'approval-desktop-light.png') })
      if (written === 2) {
        await write.click()
        await proposal.getByText('第 2 / 2 张', { exact: true }).waitFor()
      }
      if (recoverWrite) {
        const lost = page.waitForEvent('requestfailed', request => request.url().includes('/proposals/'))
        await page.route('**/proposals/**', async route => {
          const response = await route.fetch()
          assert.ok(response.ok(), await response.text())
          await route.abort('connectionclosed')
        }, { times: 1 })
        await write.click()
        await lost
        await page.reload()
        await open()
      } else {
        const decision = page.waitForResponse(response => response.request().method() === 'POST' &&
          new URL(response.url()).pathname.includes('/proposals/'))
        await write.click()
        const approvalResponse = await decision
        assert.ok(approvalResponse.ok(), await approvalResponse.text())
      }
      const savedCanvas = (await (await fetch(canvasUrl)).json()).data
      assert.equal(savedCanvas.document.cards.find(card => card.id === 'parameter-notes').text, '确认右侧构图')
      assert.equal(savedCanvas.document.cards.find(card => card.id === 'parameter-shot').config.seconds,
        choice === parameterChoices[0] ? 3 : 8)

      const result = panel.getByRole('status', { name: '画布执行结果' })
      const receipt = result.getByText('已写入 ' + written + ' 张', { exact: true })
      await receipt.waitFor()
      await proposal.waitFor({ state: 'hidden' })
      await page.reload()
      await open()
      await receipt.waitFor()
      assert.equal(await result.count(), 1)
      const reopened = (await readCanvasChat(canvas.id)).turns.find(item => item.request_id === turnId)
      assert.ok(reopened)
      if (recoverWrite) {
        assert.ok(repeatedAnswer)
        assert.equal(parameterRequests, sent + 3)
        assert.equal(turn.question_answers.length, 1)
        assert.equal(savedCanvas.revision, revision + written)
        assert.equal((await (await fetch(canvasUrl)).json()).data.revision, savedCanvas.revision)
        assert.deepEqual(reopened.operation, turn.operation)
      }
      assert.deepEqual(reopened.question_answers, turn.question_answers)
      assert.deepEqual(reopened.proposal.groups.map(group => group.state), Array(written).fill('applied'))
      assert.deepEqual((await (await fetch(canvasUrl)).json()).data.document, savedCanvas.document)
      assert.equal(parameterRequests, beforeApproval)
      await result.getByText('查看详情', { exact: true }).click()
      await result.getByText(/构图说明 · 已写入/).waitFor()
    }
    if (partialPreview) console.log(parameterMode, 'passed')
    else if (matrix) console.log('Canvas assistant matrix passed.')
    else console.log(stale ? 'Verified stale parameter answers and independent canvas changes.'
      : 'Verified parameter choice and deferral across both canvas kinds.')
  } else if (process.env.CANVAS_ASSISTANT_DESIGN_ONLY) {
    for (const [canvas, outcome] of [[free, '全部'], [scene, '部分']]) {
      await page.goto(base + (canvas.project_id ? storyboardCanvasPath(canvas) : '/canvases/' + canvas.id))
      await open()
      const text = '流式回归' + outcome + '预演交付'
      await panel.getByRole('textbox', { name: '给画布助手发消息' }).fill(text)
      await panel.getByRole('button', { name: '发送消息' }).click()
      const design = panel.getByText(designDelivery, { exact: true })
      try {
        await design.waitFor()
        assert.ok(replyGates.has(text), 'design is visible while preview arguments are still streaming')
        assert.equal(await decisionEntry(approvalTitle).count(), 0)
      } finally {
        replyGates.get(text)?.()
      }
      await panel.getByText('待修正的画布操作', { exact: true }).waitFor()
      await page.reload()
      await open()
      await design.waitFor()
      await panel.getByText('待修正的画布操作', { exact: true }).waitFor()
      if (outcome === '部分') {
        await openDecision()
        assert.ok((await pendingEdits(canvas)).some(edit => edit.after === '定稿镜头'))
        await panel.getByText(/此问题的预演额度已用完/).waitFor()
      } else assert.equal(await activeDecision(approvalTitle).count(), 0)
    }
    console.log('Verified design retention and partial approval on both canvas kinds.')
  } else if (process.env.CANVAS_ASSISTANT_BUDGET_ONLY) {
    for (const canvas of [free, scene]) {
      await page.goto(base + (canvas.project_id ? storyboardCanvasPath(canvas) : '/canvases/' + canvas.id))
      await open()
      const text = '流式回归' + canvas.id + '预算提案'
      await panel.getByRole('textbox', { name: '给画布助手发消息' }).fill(text)
      await panel.getByRole('button', { name: '发送消息' }).click()
      const design = panel.getByText(designDelivery, { exact: false })
      try {
        await design.waitFor()
        assert.ok(replyGates.has(text))
      } finally {
        replyGates.get(text)?.()
      }
      await delay(1200)
      await page.reload()
      await open()
      await design.waitFor()
      await panel.getByRole('button', { name: '停止回复' }).waitFor()
      await panel.getByText(/助手处理超时/).waitFor()
      await openDecision()
      assert.ok((await pendingEdits(canvas)).some(edit => edit.after === '定稿镜头'))
      await design.waitFor()
    }
    console.log('Verified detached long replies and retained design and preview when the budget expires.')
  } else if (process.env.CANVAS_ASSISTANT_TOOL_DETAILS_ONLY) {
    for (const canvas of [free, scene]) {
      const path = base + (canvas.project_id ? storyboardCanvasPath(canvas) : '/canvases/' + canvas.id)
      const session = '/api/v1/studio/chat/sessions/canvas/' + canvas.id
      const modelUrl = canvas.project_id ? storyboardCanvasApi(canvasApi, canvas.id, '/assistant/model', canvas.project_id)
        : canvasApi + '/' + canvas.id + '/assistant/model'
      const model = await fetch(modelUrl, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model_id: 'browser-tool-model' }),
      })
      assert.ok(model.ok, await model.clone().text())
      const draft = { ...canvas.document, cards: [...canvas.document.cards,
        { id: 'tool-note', type: 'content.text', text: '调用详情验证' }],
        display_titles: { ...canvas.document.display_titles, 'card:tool-note': '读取时的自定义卡名' } }
      const canvasUrl = canvas.project_id ? storyboardCanvasApi(canvasApi, canvas.id) : canvasApi + '/' + canvas.id
      const save = async (request_id, expected_revision, document) => {
        const saved = await fetch(canvasUrl, { method: 'PUT', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ request_id, expected_revision, document }) })
        assert.ok(saved.ok, await saved.clone().text())
        return (await saved.json()).data.revision
      }
      const revision = await save('read-card-title-seed', canvas.revision, draft)
      const response = await fetch(api + session + '/turns', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ request_id: 'tool-details', text: '分析当前选中的卡片', stream_reply: true,
          context: { draft, revision, scope: 'selection', card_ids: ['tool-note'] } }),
      })
      assert.equal(response.status, 202, await response.clone().text())
      await page.goto(path)
      await open()
      const toggle = panel.getByRole('button', { name: '调用详情' })
      await toggle.waitFor()
      assert.equal(await toggle.getAttribute('aria-expanded'), 'false')
      await toggle.focus()
      await page.keyboard.press('Enter')
      await panel.getByText('read_canvas', { exact: true }).waitFor()
      const details = panel.locator('[id=' + JSON.stringify(await toggle.getAttribute('aria-controls')) + ']')
      assert.equal(await details.getByText('context', { exact: true }).count(), 1)
      assert.match(await details.textContent(), /已完成.*[0-9.]+ 秒/)
      assert.equal(await details.getByText('参数', { exact: true }).count(), 0)
      await details.getByText('已读取卡片', { exact: true }).waitFor()
      await details.getByText('读取时的自定义卡名', { exact: true }).waitFor()
      const copy = panel.locator('[data-assistant-turn="tool-details"]').getByRole('button', { name: '复制正文' }).last()
      assert.ok((await copy.boundingBox()).x < (await toggle.boundingBox()).x)
      const renamed = await save('read-card-title-renamed', revision,
        { ...draft, display_titles: { ...draft.display_titles, 'card:tool-note': '修改后的名称' } })
      await save('read-card-title-deleted', renamed, canvas.document)
      await page.reload()
      await open()
      await page.setViewportSize({ width: 375, height: 800 })
      await toggle.click()
      const recoveredDetails = panel.locator('[id=' + JSON.stringify(await toggle.getAttribute('aria-controls')) + ']')
      await recoveredDetails.getByText('read_canvas', { exact: true }).waitFor()
      await recoveredDetails.getByText('读取时的自定义卡名', { exact: true }).waitFor()
      assert.ok(await recoveredDetails.evaluate(el => el.scrollWidth <= el.clientWidth + 1))
      await page.setViewportSize({ width: 1440, height: 960 })
      const skillResponse = await fetch(api + session + '/turns', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ request_id: 'skill-details', text: '/shot-staging 只从摄影角度看', stream_reply: true,
          context: { draft, revision: canvas.revision, scope: 'selection', card_ids: ['tool-note'] } }),
      })
      assert.equal(skillResponse.status, 202, await skillResponse.clone().text())
      const skillTurn = panel.locator('[data-assistant-turn="skill-details"]')
      const skillDetails = skillTurn.getByRole('button', { name: '调用详情' })
      await skillDetails.click()
      await skillTurn.getByText('本轮使用的技能', { exact: true }).waitFor()
      assert.equal(await skillTurn.getByText('镜头与场面调度', { exact: true }).count(), 1)
      await skillTurn.getByText(/加载耗时/).waitFor()
      await page.reload()
      await open()
      await skillDetails.click()
      await skillTurn.getByText(/加载耗时/).waitFor()
      assert.equal(await skillTurn.getByText('镜头与场面调度', { exact: true }).count(), 1)
    }
    console.log('Verified persistent tool details in free and storyboard canvases.')
  } else if (process.env.CANVAS_ASSISTANT_REPLAY_ONLY || process.env.CANVAS_ASSISTANT_PAUSE_ONLY) {
    await verifyAnsweredQuestionReplay()
    await verifyStopWhileCheckingQuestion()
    if (!process.env.CANVAS_ASSISTANT_PAUSE_ONLY) await verifyDetachedCanvasReply()
  } else if (process.env.CANVAS_ASSISTANT_STREAM_ONLY) {
    const sendLive = async text => {
      await panel.getByRole('textbox', { name: '给画布助手发消息' }).fill(text)
      await panel.getByRole('button', { name: '发送消息' }).click()
      for (let i = 0; i < 80 && !replyGates.has(text); i++) await delay(50)
      assert.ok(replyGates.has(text))
    }
    const lostReceipt = async route => {
      if (route.request().method() !== 'POST') return route.continue()
      const receipt = await route.fetch()
      assert.ok(receipt.ok())
      await route.abort()
    }
    async function followTurn(receipt, signal) {
      const url = api + '/api/v1/studio/chat/sessions/canvas/' + receipt.session_id + '/events?after=' + receipt.cursor
      const response = await fetch(url, {signal})
      assert.ok(response.headers.get('content-type').startsWith('text/event-stream'))
      const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
      let buffer = ''
      return async type => {
        for (;;) {
          const separator = buffer.indexOf('\n\n')
          if (separator !== -1) {
            const frame = buffer.slice(0, separator)
            buffer = buffer.slice(separator + 2)
            const data = frame.split('\n').find(line => line.startsWith('data: '))
            if (!data) continue
            const event = JSON.parse(data.slice(6))
            if (event.turn_id === receipt.turn_id && event.type === type) return event
            continue
          }
          const {value, done} = await reader.read()
          assert.ok(!done, 'SSE closed while waiting for ' + type)
          buffer += value
        }
      }
    }
    const first = panel.getByRole('heading', { name: '已到达的首段' })
    for (const [path, name] of [[base + '/canvases/' + free.id, '自由'], [base + storyboardCanvasPath(scene), '分镜']]) {
      await page.goto(path)
      await open()
      await panel.getByText(name + '画布助手', { exact: true }).waitFor()
      const approvalMode = panel.getByRole('combobox', { name: '审批模式' })
      await approvalMode.click()
      const automatic = page.getByRole('option', { name: '自动审批明确请求', exact: true })
      await automatic.waitFor()
      assert.ok(await automatic.isEnabled())
      await approvalMode.press('Escape')
      await automatic.waitFor({ state: 'hidden' })
      const text = '流式回归' + name
      const waiting = panel.getByText('等待模型响应', { exact: true })
      const requestUrl = /\/chat\/sessions\/canvas\/[^/]+\/turns(?:\?|$)/
      let observedWaiting = false
      const holdFirstReply = async route => {
        if (route.request().method() === 'POST') {
          await waiting.waitFor()
          observedWaiting = true
          await page.emulateMedia({ reducedMotion: 'reduce' })
          assert.equal(await panel.evaluate(el => getComputedStyle(el).animationDuration), '0s')
        }
        await route.continue()
      }
      await page.route(requestUrl, holdFirstReply)
      const accepted = page.waitForResponse(response => requestUrl.test(response.url()) &&
        response.request().method() === 'POST' && response.status() === 202)
      const sending = sendLive(text)
      const phaseToggle = panel.getByRole('button', { name: '等待模型响应', exact: true })
      await phaseToggle.click()
      const phase = panel.locator('.canvas-assistant-phase-steps > li').first()
      await phase.waitFor()
      const titleBounds = await phaseToggle.boundingBox()
      const phaseBounds = await phase.boundingBox()
      assert.ok(Math.abs(phaseBounds.x - titleBounds.x) <= 1, 'expanded phase text aligns with the status title')
      await phaseToggle.click()
      for (let i = 0; i < 80 && !replyGates.has(text + '-read'); i++) await delay(50)
      assert.ok(replyGates.has(text + '-read'))
      replyGates.get(text + '-read')()
      await sending
      const receipt = (await (await accepted).json()).data
      assert.deepEqual(Object.keys(receipt).sort(), ['cursor', 'session_id', 'turn_id'])
      const stream = new AbortController()
      const next = await followTurn(receipt, AbortSignal.any([stream.signal, AbortSignal.timeout(20000)]))
      await next('turn.accepted')
      const read = await next('tool.completed')
      assert.equal(read.payload.tool, 'read_canvas')
      assert.match((await next('message.updated')).payload.text, /已到达的首段/)
      await first.waitFor()
      assert.equal(await panel.getByText('已接收本轮上下文', { exact: true }).count(), 0)
      await waiting.waitFor({ state: 'hidden' })
      await page.unroute(requestUrl, holdFirstReply)
      assert.ok(observedWaiting, 'Think is visible while waiting for the first chunk')
      assert.equal(await panel.getByRole('table').count(), 0)
      await page.route('**/chat/sessions/canvas/*/events?*', route => route.abort())
      await page.reload()
      await open()
      await first.waitFor()
      replyGates.get(text)()
      assert.match((await next('turn.completed')).payload.text, /中景/)
      stream.abort()
      await delay(550)
      assert.equal(await panel.getByRole('table').count(), 0)
      await page.unroute('**/chat/sessions/canvas/*/events?*')
      await panel.getByRole('cell', { name: '中景' }).waitFor()
      await page.reload()
      await open()
      await panel.getByRole('cell', { name: '中景' }).waitFor()
      await panel.getByRole('definition').filter({ hasText: '淡出' }).waitFor()
      for (const [theme, background] of [['经典深色', 'rgb(27, 27, 27)'], ['雾蓝微渐变', 'rgb(255, 255, 255)'], ['雾蓝纯色', 'rgb(255, 255, 255)']]) {
        await page.getByRole('button', { name: '画布配色', exact: true }).click()
        await page.getByRole('menuitemradio', { name: theme, exact: true }).click()
        assert.equal(await panel.evaluate(el => getComputedStyle(el).backgroundColor), background)
      }
      const copies = panel.getByRole('button', { name: '复制正文', exact: true })
      await copies.last().click()
      assert.equal(await page.evaluate(() => navigator.clipboard.readText()), '## 已到达的首段\n\n' + layoutMarkdown)
      await copies.first().click()
      assert.equal(await page.evaluate(() => navigator.clipboard.readText()), text)
      const input = panel.getByRole('textbox', { name: '给画布助手发消息' })
      await input.fill('/')
      await page.getByRole('menuitemcheckbox').first().waitFor()
      await input.press('Escape')
      assert.ok(await panel.isVisible())
      await input.fill('')
      await input.fill('/')
      await page.getByRole('menuitemcheckbox').first().waitFor()
      const secondSuggestion = await page.getByRole('menuitemcheckbox').nth(1).innerText()
      await input.press('ArrowDown')
      await input.press('Enter')
      await page.getByRole('menuitemcheckbox').first().waitFor({ state: 'hidden' })
      assert.equal(await input.inputValue(), secondSuggestion.trim(), 'choosing a suggestion fills the draft')
      await input.press('End')
      await input.press('Space')
      await input.press('Shift+Enter')
      assert.equal(await input.inputValue(), secondSuggestion.trim() + ' \n')
      await input.fill('')
      for (const width of [1440, 1024, 375]) {
        await page.setViewportSize({ width, height: 768 })
        const box = await panel.boundingBox()
        if (width >= 801) {
          const graph = await page.locator('.generation-graph').boundingBox()
          assert.ok(Math.abs(graph.x + graph.width + 8 - box.x) <= 1, 'canvas and drawer have separate working areas')
        }
        assert.ok(Math.abs(box.x + box.width - width + (width === 375 ? 4 : 8)) <= 1, 'drawer leaves room around its corners')
        assert.ok(Math.abs(box.width - (width === 375 ? 367 : Math.max(420, Math.min(560, width * 0.38)))) <= 1)
        const overflow = await panel.evaluate(drawer => [drawer, ...drawer.querySelectorAll(
          '.canvas-assistant-history, .canvas-assistant-turn, .canvas-assistant-markdown, table, pre, td, .canvas-assistant-composer',
        )].filter(node => node.scrollWidth > node.clientWidth + 1).map(node => node.className || node.tagName))
        assert.deepEqual(overflow, [], 'long links, table cells and code fit at ' + width)
        if (name === '自由') await page.screenshot({ path: join(output, 'assistant-drawer-' + width + '.png') })
      }
      await page.setViewportSize({ width: 1440, height: 960 })
      await input.press('Escape')
      await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === '打开画布助手')
      await open()
      const assistantUrl = /\/chat\/sessions\/canvas\/[^/]+\/turns(?:\?|$)/
      await page.route(assistantUrl, lostReceipt)
      await ask('完成回执丢失' + name)
      await page.waitForFunction(() => document.querySelector('[aria-label="审批模式"]')?.getAttribute('aria-disabled') !== 'true')
      const sendError = panel.getByText('未收到助手回复，请检查助手模型后重试', { exact: true })
      assert.equal(await sendError.count(), 0, 'a confirmed reply must not show a send error')
      assert.equal(await panel.getByRole('textbox', { name: '给画布助手发消息' }).inputValue(), '')
      await page.unroute(assistantUrl, lostReceipt)
      const unavailable = async route => route.request().method() === 'POST'
        ? route.fulfill({ status: 422 })
        : route.continue()
      await page.route(assistantUrl, unavailable)
      await input.fill('请求未完成')
      await panel.getByRole('button', { name: '发送消息' }).click()
      await sendError.waitFor()
      assert.equal(await input.inputValue(), '请求未完成')
      await input.fill('')
      await page.unroute(assistantUrl, unavailable)
      await panel.getByRole('button', { name: '添加素材或引用' }).click()
      await page.getByRole('menuitem', { name: '引用卡片' }).click()
      await panel.getByRole('combobox', { name: '选择引用' }).waitFor()
    }
    await sendLive('流式回归提案')
    await panel.getByText('正在生成画布提案', { exact: true }).waitFor()
    assert.equal(await panel.getByText(/"groups"/).count(), 0)
    assert.equal(await decisionEntry(approvalTitle).count(), 0)
    replyGates.get('流式回归提案')()
    await openDecision()
    assert.ok((await pendingEdits(scene)).some(edit => edit.after === '定稿镜头'))
    await page.goto(base + '/canvases')
    await page.getByRole('button', { name: /新建画布/ }).click()
    await page.getByText('尚未创建', { exact: true }).waitFor()
    await open()
    const draftApproval = panel.getByRole('combobox', { name: '审批模式' })
    await draftApproval.click()
    const afterSaving = page.getByRole('option', { name: '自动审批明确请求（保存画布后可用）', exact: true })
    await afterSaving.waitFor()
    assert.ok(await afterSaving.isDisabled())
    await draftApproval.press('Escape')
    await afterSaving.waitFor({ state: 'hidden' })
    const draftUrl = /\/chat\/sessions\/canvas\/[^/]+\/turns(?:\?|$)/
    await page.route(draftUrl, lostReceipt)
    await ask('草稿完成回执丢失')
    await page.getByText('已保存', { exact: true }).waitFor()
    await panel.getByRole('button', { name: '发送消息' }).waitFor()
    assert.equal(await panel.getByText('未收到助手回复，请检查助手模型后重试', { exact: true }).count(), 0)
    await page.unroute(draftUrl, lostReceipt)
    await sendLive('流式回归草稿')
    await first.waitFor()
    await page.reload()
    await open()
    await first.waitFor()
    await panel.getByRole('button', { name: '停止回复', exact: true }).click()
    await panel.getByText('助手已停止', { exact: true }).waitFor()
    replyGates.get('流式回归草稿')()
    await page.reload()
    await open()
    await first.waitFor()
    assert.equal(await panel.getByRole('table').count(), 0)
    console.log('双画布与草稿真实流式、刷新续接、停止和审批隔离通过。')
  } else canvasJourney: {
  await page.goto(base + '/canvases/' + free.id)
  await open()
  assert.equal(await panel.getByRole('combobox', { name: '提问范围' }).count(), 0)
  assert.deepEqual(prompts, [])
  await panel.getByRole('button', { name: '帮我构思一张起始画面' }).click()
  assert.equal(await panel.getByRole('textbox', { name: '给画布助手发消息' }).inputValue(), '帮我构思一张起始画面')
  assert.deepEqual(prompts, [], 'a starter fills the draft without sending')
  await ask('自由一')
  await panel.getByRole('button', { name: '关闭画布助手' }).click()
  await panel.waitFor({ state: 'hidden' })
  await page.goto(base + storyboardCanvasPath(scene))
  await open()
  assert.equal(await panel.getByRole('combobox', { name: '提问范围' }).count(), 0)
  await ask('分镜一')
  const sceneComposer = panel.getByRole('textbox', { name: '给画布助手发消息' })
  const sceneSend = panel.getByRole('button', { name: '发送消息' })
  await sceneComposer.fill('分镜准备中')
  await sceneSend.click()
  await Promise.race([sceneSourceStarted, delay(8000).then(() => { throw Error('分镜轮次未进入供应商') })])
  assert.equal(await sceneComposer.isDisabled(), true)
  assert.equal(await panel.getByRole('button', { name: '排到下一轮' }).count(), 0)
  releaseSceneSource()
  await panel.getByText('答复 分镜准备中', { exact: true }).waitFor()
  await panel.getByRole('button', { name: '发送消息' }).waitFor()
  assert.equal(await sceneComposer.isEnabled(), true)
  await page.goto(base + '/canvases/' + free.id)
  await open()
  await panel.getByText('答复 自由一', { exact: true }).waitFor()
  assert.equal(await panel.getByText('答复 分镜一', { exact: true }).count(), 0)
  const askWhileEditing = ask('自由二')
  await Promise.race([slowReplyStarted, askWhileEditing])
  await panel.getByText('等待模型响应', { exact: true }).waitFor()
  assert.equal(await panel.getByText('已接收本轮上下文', { exact: true }).count(), 0)
  const busyComposer = panel.getByRole('textbox', { name: '给画布助手发消息' })
  assert.equal(await busyComposer.isDisabled(), true)
  assert.equal(await panel.getByRole('button', { name: '排到下一轮' }).count(), 0)
  const rename = await fetch(canvasApi + '/' + free.id + '/name', {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: '回复期间仍可保存', expected_revision: free.revision }),
    signal: AbortSignal.timeout(2500),
  })
  assert.ok(rename.ok, await rename.clone().text())
  acceptSlowReply()
  await askWhileEditing
  await busyComposer.and(page.locator(':enabled')).waitFor()
  assert.deepEqual(prompts, [['自由一'], ['分镜一'], ['自由一', '自由二']])
  await page.screenshot({ path: join(output, 'assistant-desktop.png') })
  for (const [theme, expected] of [
    ['经典深色', 'rgb(27, 27, 27)'], ['雾蓝纯色', 'rgb(255, 255, 255)'], ['雾蓝微渐变', 'rgb(255, 255, 255)'],
  ]) {
    await page.getByRole('button', { name: '画布配色', exact: true }).click()
    await page.getByRole('menuitemradio', { name: theme, exact: true }).click()
    assert.equal(await panel.evaluate(element => getComputedStyle(element).backgroundColor), expected)
  }
  await page.mouse.move(120, 240)
  await page.setViewportSize({ width: 375, height: 720 })
  const narrow = await panel.boundingBox()
  assert.ok(narrow && narrow.x >= 0 && narrow.x + narrow.width <= 375, 'assistant fits the narrow viewport')
  await page.screenshot({ path: join(output, 'assistant-narrow.png') })
  await page.evaluate(() => {
    Object.defineProperty(visualViewport, 'height', { configurable: true, value: 380 })
    visualViewport.dispatchEvent(new Event('resize'))
  })
  const sendWithKeyboard = await panel.getByRole('button', { name: '发送消息' }).boundingBox()
  assert.ok(sendWithKeyboard && sendWithKeyboard.y + sendWithKeyboard.height <= 380, 'send remains above the keyboard')
  await page.evaluate(() => {
    Reflect.deleteProperty(visualViewport, 'height')
    visualViewport.dispatchEvent(new Event('resize'))
  })
  await page.setViewportSize({ width: 1440, height: 960 })

  const scopeUrl = canvas => canvas.project_id ? storyboardCanvasApi(canvasApi, canvas.id) : canvasApi + '/' + canvas.id
  const seedScope = async canvas => {
    const url = scopeUrl(canvas)
    const saved = (await (await fetch(url)).json()).data
    const card = (id, text, generated = false) => ({
      id, type: 'model.video', model_id: 'original-video-generator',
      prompt: { segments: [{ id: 'text', kind: 'text', text }] }, config: { ratio: '16:9' },
      ...(generated ? { generated_prompt: { version: 1, edit_confirmed: true } } : {}),
    })
    const document = { ...saved.document, cards: [...(saved.document.cards || []),
      singleCard === 'automatic' ? { id: 'target', type: 'content.text', text: '快速推近' }
        : card('target', singleCard && singleCard !== 'saved' ? '快速推近' : '已保存正文', true), card('other', '另一个同名模型卡')] }
    if (singleCard === 'saved') {
      document.display_titles = { ...document.display_titles, 'card:target': '窗边特写', 'card:other': '窗边特写' }
    }
    if (singleCard === 'unchanged') {
      document.cards.find(item => item.id === 'target').prompt.segments[0].text = '缓慢推近'
      document.display_titles = { ...document.display_titles, 'card:target': '窗边特写' }
    }
    if (singleCard === 'duration') {
      const target = document.cards.find(item => item.id === 'target')
      delete target.model_id
      target.config.seconds = 8
    }
    if (intentOnly) {
      document.cards.push(card('race-a', '巷口追逐'), card('race-b', '街尾追逐'))
      document.display_titles = { ...document.display_titles,
        'card:target': '窗边特写', 'card:other': '另一张卡', 'card:race-a': '追逐', 'card:race-b': '追逐' }
    }
    if (canvas.project_id && singleCard !== 'automatic') {
      document.cards.find(item => item.id === 'target').prompt.segments.push(
        { id: 'path', kind: 'text', text: '沿走廊' }, { id: 'start', kind: 'text', text: '从窗边开始' })
    }
    const seeded = await fetch(url, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ request_id: 'scope-fixture', expected_revision: saved.revision, document }),
    })
    assert.ok(seeded.ok, await seeded.clone().text())
  }
  const savedScope = singleCard === 'saved'
  if (savedScope) {
    await seedScope(free)
    await seedScope(scene)
  }
  for (const canvas of [free, scene]) {
    if (!savedScope) await seedScope(canvas)
    const url = scopeUrl(canvas)
    const peerUrl = scopeUrl(canvas === free ? scene : free)
    const observer = savedScope ? await browser.newContext() : null
    const observe = async address => {
      const response = await observer.request.get(address)
      assert.ok(response.ok())
      const { revision, document } = (await response.json()).data
      return { revision, document }
    }
    const peer = observer && await observe(peerUrl)
    if (observer) assert.equal(peer.document.display_titles?.['card:target'], '窗边特写')
    const originalReadDocument = readCoverageOnly ? (await (await fetch(url)).json()).data.document : null
    await page.goto(base + (canvas.project_id ? storyboardCanvasPath(canvas) : '/canvases/' + canvas.id))
    await page.locator('[data-card-id="target"]').click()
    if (singleCard) {
      const before = (await (await fetch(url)).json()).data
      await open()
      if (batchOnly || ['layout', 'native', 'saved', 'automatic', 'duration', 'attempts', 'cycle', 'unchanged'].includes(singleCard)) {
        await panel.getByRole('combobox', { name: '助手模型' }).click()
        await page.locator('.ant-select-item-option').getByText('browser-tool-model · 可读画布与提出修改', { exact: true }).click()
        await panel.getByText('browser-tool-model', { exact: true }).waitFor()
      }
      if (singleCard === 'automatic') {
        approvalReviews.length = 0
        if (reviewFailure) reviewResult = canvas.project_id
          ? '{"decision":"manual","reason":"拒绝自动通过，需确认幅度"}'
          : '{"decision":"manual","decision":"approve","reason":"需要核对"}'
        await panel.getByRole('combobox', { name: '审批模式' }).click()
        await page.locator('.ant-select-item-option').getByText('自动审批明确请求', { exact: true }).click()
        await panel.locator('.ant-select-content').filter({ hasText: '自动审批' }).waitFor()
      }
      if (savedScope && process.env.CANVAS_ASSISTANT_DIALOGUE_ONLY) {
        for (const [text, reply] of dialogue) {
          dialogueTools.length = 0
          proposalRequests.length = 0
          await panel.getByRole('textbox', { name: '给画布助手发消息' }).fill(text)
          await panel.getByRole('button', { name: '发送消息' }).click()
          await panel.getByText(reply, { exact: true }).waitFor()
          assert.equal(proposalRequests.length, 2)
          assert.equal(dialogueTools.length, 2)
          assert.deepEqual(dialogueTools.flat().filter(name => /preview_|submit_|request_canvas_check|delegate_canvas_tasks/.test(name)), [])
          const turn = (await readCanvasChat(canvas.id)).turns.find(item => item.text === text)
          assert.equal(turn.reply, reply)
          const system = proposalRequests[0].find(item => item.role === 'system').content
          if (text === '这张卡的正文是什么？') {
            assert.deepEqual(turn.skills, [])
            assert.match(system, /简单查询直接回答/)
          }
          if (text === '全部完成') {
            assert.match(system, /已展示.*范围/)
            assert.match(system, /对话推理.*独立模型任务.*媒体制作/)
          }
          if (text.startsWith('先列计划')) {
            assert.ok(turn.skills.some(skill => skill.id === 'script-planning'))
            assert.match(system, /复用.*缺口.*工作量.*终点/)
          }
          assert.ok(!turn.proposal && !turn.generation && !turn.subtasks?.length)
          assert.deepEqual(await observe(url), { revision: before.revision, document: before.document })
          const runtime = new URL(url)
          runtime.pathname += '/runtime'
          assert.deepEqual((await (await fetch(runtime)).json()).data.runs, [])
          assert.equal(videoRequests.length, 0)
          assert.deepEqual((await (await observer.request.get(api + '/api/v1/film/tasks')).json()).data.items, [])
          console.log(canvas.id, turn.request_id, text, turn.skills.map(item => item.id))
        }
      }
      proposalRequests.length = 0
      const admission = page.waitForResponse(response =>
        response.request().method() === 'POST' && response.url().includes('/' + canvas.id + '/turns'))
      await panel.getByRole('textbox', { name: '给画布助手发消息' }).fill(singleCard === 'layout' ? layoutRecovery : singleCard === 'unchanged' ? unchangedRequest : batchOnly ? batchRequest : singleCard === 'duration' ? durationRequest : singleCard === 'automatic' ? '把这张卡的正文改为缓慢推近' : '把这张卡的推近放慢')
      await panel.getByRole('button', { name: '发送消息' }).click()
      if (singleCard === 'layout') {
        const { verifyLayoutRecovery } = await import('./canvasAssistantLayout.mjs')
        await verifyLayoutRecovery({ page, panel, open, admission, canvas, url, canvasChatApi, readCanvasChat, proposalRequests })
        assert.equal(videoRequests.length, 0)
        continue
      }
      if (singleCard === 'automatic') {
        const response = await admission
        assert.equal(response.status(), 202)
        const { turn_id } = (await response.json()).data
        const outcome = panel.getByRole('status', { name: '画布执行结果' }).last()
        await outcome.getByText(reviewFailure ? /^等待人工审批$/ : /已写入 1/).waitFor({ timeout: 30000 })
        assert.equal(approvalReviews.length, 1)
        const [review] = approvalReviews
        assert.equal(review.evidence.authority, 'canvas_edit')
        assert.deepEqual(review.evidence.targets, ['target'])
        assert.equal(review.user_request, '把这张卡的正文改为缓慢推近')
        assert.deepEqual(review.previous_decisions, [])
        assert.equal(review.version, turn_id)
        assert.equal(review.group_id, '1')
        assert.deepEqual(review.evidence.diff.differences, [{
          path: ['cards', 'target', 'text'],
          before: { exists: true, value: '快速推近' }, after: { exists: true, value: '缓慢推近' },
        }])
        const reader = await page.context().browser().newContext()
        try {
          const snapshot = canvasChatApi + '/' + canvas.id + '/snapshot'
          if (reviewFailure) {
            const pending = (await (await reader.request.get(snapshot)).json()).data.history.turns.find(turn => turn.request_id === turn_id)
            assert.equal(pending.proposal.groups[0].state, 'pending')
            assert.equal(pending.approval_audit.length, 1)
            const [audit] = pending.approval_audit
            assert.equal(audit.outcome, 'manual_required')
            assert.equal(audit.review.status, canvas.project_id ? 'manual_required' : 'unavailable')
            assert.equal(audit.review.reason, canvas.project_id ? '拒绝自动通过，需确认幅度' : '独立复核不可用，需人工审批')
            assert.deepEqual((await (await reader.request.get(url)).json()).data.document, before.document)
            const card = activeDecision(approvalTitle)
            await card.locator('summary').filter({ hasText: '查看差异' }).click()
            for (const text of ['快速推近', '缓慢推近']) assert.ok((await card.innerText()).includes(text))
            await card.getByRole('button', { name: '同意', exact: true }).click()
            await outcome.getByText('已写入 1 张', { exact: true }).waitFor()
          }
          const history = (await (await reader.request.get(snapshot)).json()).data.history
          const saved = history.turns.find(turn => turn.request_id === turn_id)
          assert.equal(saved.proposal.groups[0].state, 'applied')
          assert.equal(saved.approval_audit.at(-1).executor, 'canvas-edit-worker')
          assert.deepEqual(saved.approval_audit.map(item => [item.mode, item.outcome, item.group_ids]),
            reviewFailure ? [['automatic', 'manual_required', ['1']], ['manual', 'applied', ['1']]]
              : [['automatic', 'applied', ['1']]])
          const current = (await (await reader.request.get(url)).json()).data
          assert.equal(current.document.cards.find(card => card.id === 'target').text, '缓慢推近')
          assert.deepEqual(current.document.cards.filter(card => card.id !== 'target'),
            before.document.cards.filter(card => card.id !== 'target'))
          assert.equal(proposalRequests.length, 4)
          assert.equal(videoRequests.length, 0)
          console.log('automatic', canvas.id, turn_id)
          if (!reviewFailure) {
            const card = page.locator('[data-card-id="target"]')
            const left = () => card.evaluate(el => Number.parseFloat(el.style.left))
            const initialX = await left()
            await card.click()
            await panel.getByRole('textbox', { name: '给画布助手发消息' }).fill(automaticMove)
            await panel.getByRole('button', { name: '发送消息' }).click()
            await panel.getByRole('region', { name: '布局建议' }).last().getByText('布局已执行').waitFor({ timeout: 30000 })
            assert.equal(await left(), initialX + 70)
            const turns = (await (await reader.request.get(snapshot)).json()).data.history.turns
            const moved = turns.find(item => item.text === automaticMove)
            assert.equal(moved.layout.state, 'applied')
            assert.equal(moved.approval_audit[0].mode, 'automatic')
            assert.equal(moved.approval_audit[0].executor, 'canvas-editor')
            assert.equal(moved.approval_audit[0].outcome, 'applied')
            assert.equal(approvalReviews.at(-1).evidence.authority, 'canvas_layout')
            assert.equal(approvalReviews.at(-1).user_request, automaticMove)
            console.log('automatic layout', canvas.id, moved.request_id)
          }
        } finally {
          await reader.close()
        }
        continue
      }
      if (singleCard === 'unchanged') {
        const response = await admission
        assert.equal(response.status(), 202)
        const { turn_id } = (await response.json()).data
        await panel.getByText(/窗边特写.*无需修改/).waitFor()
        const turn = (await readCanvasChat(canvas.id)).turns.find(item => item.request_id === turn_id)
        assert.match(turn.reply, /窗边特写.*无需修改/)
        assert.ok(!turn.proposal && !turn.generation && !turn.proposal_issues?.length)
        assert.deepEqual(proposalRequests.map(messages => messages.filter(item => item.role === 'tool').map(item => item.name)),
          [[], ['read_canvas'], ['read_canvas', 'preview_canvas_changes']])
        const [read, checked] = proposalRequests[2].filter(item => item.role === 'tool').map(item => JSON.parse(item.content))
        assert.equal(read.cards[0].prompt.segments[0].text, '缓慢推近')
        assert.deepEqual(checked.reused_cards, ['target'])
        assert.deepEqual(checked.issues, [])
        assert.equal(videoRequests.length, 0)
        const after = (await (await fetch(url)).json()).data
        assert.deepEqual(after.document, before.document)
        assert.equal(after.revision, before.revision)
        console.log('unchanged', canvas.id, turn_id)
        continue
      }
      const { verifyPendingProposal, verifyBatch, verifyApproval } = await import('./canvasAssistantProposal.mjs')
      const verify = singleCard === 'approval' ? verifyApproval : batchOnly ? verifyBatch : verifyPendingProposal
      const receipt = await verify({ page, panel, open, admission, canvas, url, canvasChatApi, readCanvasChat, designDelivery,
        beforeApproval: async () => {
          assert.deepEqual(await observe(url), { revision: before.revision, document: before.document })
          assert.deepEqual(await observe(peerUrl), peer)
        },
        requests: proposalRequests, decision: activeDecision(approvalTitle), entry: decisionEntry(approvalTitle), singleCard, durationRequest })
      const after = (await (await fetch(url)).json()).data
      assert.equal(videoRequests.length, 0)
      if (singleCard === 'saved') {
        assert.equal(receipt.canvas_id, canvas.id)
        assert.equal(receipt.revision, before.revision + 1)
        assert.equal(after.revision, receipt.revision)
        assert.deepEqual(await observe(url), { revision: receipt.revision, document: after.document })
        assert.deepEqual(await observe(peerUrl), peer)
        await observer.close()
        assert.equal(after.document.cards.find(card => card.id === 'target').prompt.segments[0].text, '缓慢推近')
        assert.deepEqual(after.document.cards.filter(card => card.id !== 'target'),
          before.document.cards.filter(card => card.id !== 'target'))
      }
      if (['approval', 'saved'].includes(singleCard)) {
        assert.ok(after.revision > before.revision)
        continue
      }
      assert.equal(after.revision, before.revision)
      assert.deepEqual(after.document, before.document)
      continue
    }
    await page.getByRole('button', { name: '编辑提示词', exact: true }).click()
    const draft = page.getByRole('textbox', { name: '模型正文', exact: true })
    await draft.fill('只在本地编辑器看到')
    assert.equal(await draft.textContent(), '只在本地编辑器看到')
    await open()
    assert.equal(await draft.textContent(), '只在本地编辑器看到')
    await panel.getByRole('textbox', { name: '给画布助手发消息' }).fill('分析原卡片')
    await panel.getByRole('button', { name: '发送消息' }).click()
    await panel.getByText('文字模型找到了当前草稿', { exact: true }).waitFor()
    assert.deepEqual(observed.at(-1).target_card_ids, ['target'])
    assert.deepEqual(observed.at(-1).cards.map(card => card.id), ['target'])
    assert.equal(observed.at(-1).cards[0].prompt.segments[0].text, '只在本地编辑器看到')
    await page.getByRole('button', { name: '取消编辑', exact: true }).click()
    await panel.getByRole('button', { name: '关闭画布助手' }).click()
    await page.locator('[data-card-id="other"]').click()
    await open()
    await panel.getByRole('combobox', { name: '助手模型' }).click()
    await page.locator('.ant-select-item-option').getByText('browser-tool-model · 可读画布与提出修改', { exact: true }).click()
    await panel.getByText('browser-tool-model', { exact: true }).waitFor()
    await panel.getByRole('textbox', { name: '给画布助手发消息' }).fill('分析当前选中的卡片')
    await panel.getByRole('button', { name: '发送消息' }).click()
    await panel.getByText('找到原先的草稿').waitFor()
    const selectionTurn = panel.getByRole('article').filter({ hasText: '分析当前选中的卡片' })
    const callDetails = selectionTurn.getByRole('button', { name: '调用详情', exact: true })
    await callDetails.click()
    await selectionTurn.getByText('read_canvas', { exact: true }).waitFor()
    await callDetails.click()
    assert.deepEqual(observed.at(-1).target_card_ids, ['other'])
    if (readCoverageOnly) {
      for (const mode of ['摘要', '分页']) {
        proposalRequests.length = 0
        const text = '检查所有视频卡并修改推近，' + mode
        await panel.getByRole('textbox', { name: '给画布助手发消息' }).fill(text)
        await panel.getByRole('button', { name: '发送消息' }).click()
        await panel.getByText(mode + '检查结束').waitFor()
        const turn = (await readCanvasChat(canvas.id)).turns.at(-1)
        assert.equal(turn.text, text)
        const receipts = proposalRequests.at(-1).filter(item => item.role === 'tool')
        const summary = JSON.parse(receipts[0].content)
        assert.deepEqual(summary.cards.map(item => item.id).sort(), ['other', 'target'])
        assert.ok(summary.cards.every(item => !item.prompt))
        assert.equal(turn.proposal, null)
        if (mode === '分页') {
          const detail = JSON.parse(receipts[1].content)
          assert.equal(detail.next_offset, 1)
          assert.deepEqual(turn.context.observed_card_ids, [detail.cards[0].id])
          assert.match(turn.reply, /1\/2 张相关卡片/)
        } else assert.match(turn.reply, /尚未生成可审批的修改/)
        const events = await fetch(canvasChatApi + '/' + canvas.id + '/events?follow=false')
        const completed = (await events.text()).split('\n').filter(line => line.startsWith('data: '))
          .map(line => JSON.parse(line.slice(6))).find(item => item.turn_id === turn.request_id && item.type === 'turn.completed')
        assert.equal(completed.detail.reply, turn.reply)
        console.log(canvas.id, turn.request_id, mode, receipts.map(item => item.name))
      }
      await page.reload()
      await open()
      const savedDocument = originalReadDocument
      const getDocument = async () => (await (await fetch(url)).json()).data.document
      assert.deepEqual(await getDocument(), savedDocument)
      await panel.getByRole('button', { name: '关闭画布助手' }).click()
      await page.locator('[data-card-id="target"]').click()
      await page.getByRole('button', { name: '编辑提示词', exact: true }).click()
      await draft.fill('第一次本地推近')
      await open()
      proposalRequests.length = 0
      await panel.getByRole('textbox', { name: '给画布助手发消息' }).fill('把所有视频卡的推近放慢')
      await panel.getByRole('button', { name: '发送消息' }).click()
      for (let i = 0; i < 80 && !replyGates.has('draft-read'); i++) await delay(100)
      const read = JSON.parse(proposalRequests.at(-1).find(item => item.tool_call_id === 'context').content)
      assert.equal(read.cards[0].prompt.segments[0].text, '第一次本地推近')
      await draft.fill('后来手改的推近')
      replyGates.get('draft-read')()
      replyGates.delete('draft-read')
      await panel.getByText('已给出修改建议', { exact: true }).last().waitFor()
      const latest = (await readCanvasChat(canvas.id)).turns.at(-1)
      console.log(canvas.id, latest.request_id, latest.proposal?.before, latest.proposal_issues)
      assert.equal(await draft.textContent(), '后来手改的推近')
      assert.deepEqual(await getDocument(), savedDocument)
      assert.match(latest.proposal_issues[0].message, /保存或重新读取/)
      assert.equal(latest.proposal_issues[0].group, 1)
      assert.deepEqual(latest.proposal.groups.map(group => group.review_cards), [['other']])
      assert.equal(latest.proposal.before, '另一个同名模型卡')
      await panel.getByText(/改动目标或来源已变化/).first().waitFor()
      const agree = activeDecision(approvalTitle).getByRole('button', { name: '同意', exact: true })
      await agree.waitFor()
      assert.equal(await agree.isEnabled(), false)
      await page.getByRole('button', { name: '保存修改', exact: true }).click()
      const applied = page.waitForResponse(response => response.request().method() === 'POST' && response.url().includes('/proposals/'))
      await agree.click()
      const response = await applied
      assert.ok(response.ok(), await response.text())
      const actual = await getDocument()
      assert.equal(actual.cards.find(card => card.id === 'other').prompt.segments[0].text, '缓慢推近')
      assert.equal(actual.cards.find(card => card.id === 'target').prompt.segments[0].text, '后来手改的推近')
      await page.reload()
      await open()
      assert.deepEqual(await getDocument(), actual)
      continue
    }
    if (intentOnly) {
      const { verifyIntent } = await import('./canvasAssistantProposal.mjs')
      await verifyIntent({ page, panel, open, canvas, url, canvasChatApi, readCanvasChat, requests: proposalRequests,
        decision: activeDecision(approvalTitle), entry: decisionEntry(approvalTitle), namedEdit })
      assert.equal(videoRequests.length, 0)
      continue
    }
    if (process.env.CANVAS_ASSISTANT_TARGET_ONLY) {
      await panel.getByRole('textbox', { name: '给画布助手发消息' }).fill('请确认要优化的镜头')
      await panel.getByRole('button', { name: '发送消息' }).click()
      const chooser = panel.getByRole('form', { name: '创作问题' })
      await chooser.getByRole('button', { name: '都不是，补充描述' }).click()
      const custom = chooser.getByRole('textbox', { name: '自定义回答' })
      assert.ok(await custom.evaluate(el => el === document.activeElement))
      if (canvas.project_id) {
        await custom.fill('我指的是远景版本')
        await custom.press('Enter')
      } else {
        await chooser.getByRole('button', { name: /第一版/ }).click()
      }
      await chooser.waitFor({ state: 'hidden' })
    } else {
      await panel.getByRole('textbox', { name: '给画布助手发消息' }).fill('只从摄影角度看')
      await panel.getByRole('button', { name: '发送消息' }).click()
      await panel.getByText('建议保持景别，再选择机位。', { exact: true }).waitFor()
      const skillTurn = panel.getByRole('article').filter({ hasText: '建议保持景别，再选择机位。' }).last()
      await skillTurn.getByRole('button', { name: '调用详情', exact: true }).click()
      await skillTurn.getByText('本轮使用的技能', { exact: true }).waitFor()
      await skillTurn.getByText('镜头与场面调度', { exact: true }).waitFor()
      await skillTurn.getByText(/加载耗时/).waitFor()
      await page.locator('[data-card-id="other"]').click()
      const assistantDraft = panel.getByRole('textbox', { name: '给画布助手发消息' })
      await assistantDraft.fill('继续检查这张卡')
      const blank = await page.evaluate(() => {
        const surface = document.querySelector('.generation-surface')
        for (let y = 200; y < 800; y += 90) {
          for (let x = 160; x < 900; x += 80) {
            const target = document.elementFromPoint(x, y)
            if (surface.contains(target) && !target.closest('[data-card-id], .generation-group, button, input, select, textarea, .canvas-edge-hit')) {
              return { x, y }
            }
          }
        }
      })
      assert.ok(blank, 'the assistant leaves blank canvas reachable')
      await page.mouse.click(blank.x, blank.y)
      assert.ok(await panel.getByRole('button', { name: '发送消息' }).isEnabled())
      assert.equal(await assistantDraft.inputValue(), '继续检查这张卡')
      await assistantDraft.fill('')
      const after = (await (await fetch(url)).json()).data
      assert.equal(after.document.cards.find(item => item.id === 'target').prompt.segments[0].text, '已保存正文')
      assert.equal(after.document.cards.find(item => item.id === 'target').model_id, 'original-video-generator')
    }
    await page.reload()
    await open()
    await panel.getByText('browser-tool-model', { exact: true }).waitFor()
    await panel.getByRole('button', { name: '关闭画布助手' }).click()
    const target = 'target'
    await page.getByRole('button', { name: '适应全部', exact: true }).click()
    await page.locator('[data-card-id="' + target + '"]').click()
    await page.locator('[data-card-id="' + target + '"]').focus()
    await page.keyboard.press('Control+c')
    const copied = await page.waitForFunction(async id => {
      const value = await navigator.clipboard.readText()
      return value.startsWith('jellyfish:cards:1:') && value.includes(id) ? value : false
    }, target)
    await open()
    const writer = panel.getByRole('textbox', { name: '给画布助手发消息' })
    await writer.evaluate((input, value) => {
      const clipboardData = new DataTransfer()
      clipboardData.setData('text/plain', value)
      input.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData }))
    }, await copied.jsonValue())
    await panel.getByLabel('引用卡片', { exact: true }).first().getByRole('button').waitFor()
    if (proposalOnly) {
      assert.equal(await page.locator('[data-card-id="target"]').getAttribute('data-selected'), 'true')
      proposalRequests.length = 0
    }
    const admission = proposalOnly && page.waitForResponse(response =>
      response.request().method() === 'POST' && response.url().includes('/' + canvas.id + '/turns'))
    await writer.fill('把这张卡的推近放慢')
    await panel.getByRole('button', { name: '发送消息' }).click()
    if (process.env.CANVAS_ASSISTANT_TARGET_ONLY) {
      await panel.getByText('已给出修改建议', { exact: true }).last().waitFor()
      const snapshot = await readCanvasChat(canvas.id)
      const latest = snapshot.turns.findLast(turn => turn.text === '把这张卡的推近放慢')
      assert.equal(latest.proposal.card_id, target)
      assert.equal(latest.proposal.after, '缓慢推近')
      continue
    }
    if (proposalOnly) {
      const { verifyPendingProposal } = await import('./canvasAssistantProposal.mjs')
      await verifyPendingProposal({
        page, panel, open, admission, canvas, url, canvasChatApi, readCanvasChat, requests: proposalRequests,
        decision: activeDecision(approvalTitle), entry: decisionEntry(approvalTitle),
      })
      continue
    }
    const proposal = await openDecision()
    const original = '已保存正文'
    const edits = await pendingEdits(canvas)
    assert.ok(edits.some(edit => edit.card_id === target && edit.before === original && edit.after === '缓慢推近'))
    const markedCard = page.locator('[data-card-id="' + target + '"]')
    const originalSelection = await markedCard.getAttribute('data-selected')
    await panel.getByRole('button', { name: '查看影响范围', exact: true }).last().click()
    assert.equal(await markedCard.getAttribute('data-assistant-highlight'), 'true')
    assert.equal(await markedCard.getAttribute('data-selected'), originalSelection)
    await panel.getByRole('button', { name: '隐藏影响范围', exact: true }).click()
    assert.notEqual(await markedCard.getAttribute('data-assistant-highlight'), 'true')
    await panel.getByRole('button', { name: '查看影响范围', exact: true }).last().click()
    await panel.getByRole('button', { name: '关闭画布助手' }).click()
    assert.equal(await markedCard.getAttribute('data-assistant-highlight'), 'true')
    await open()
    await openDecision()
    assert.deepEqual(await pendingEdits(canvas), edits)
    const storedText = async () => {
      const current = (await (await fetch(url)).json()).data
      const edited = current.document.cards.find(item => item.id === target)
      return edited.prompt.segments[0].text
    }
    assert.equal(await storedText(), original)
    const confirmation = panel.getByRole('textbox', { name: '给画布助手发消息' })
    await confirmation.fill('/plan 先确认这一段的情绪')
    await panel.getByRole('button', { name: '发送消息' }).click()
    const question = panel.getByRole('form', { name: '创作问题' })
    await question.getByText('这一段要用哪种情绪？').waitFor()
    await panel.getByRole('button', { name: '关闭画布助手' }).click()
    await open()
    await question.getByRole('button', { name: '紧张逼近' }).click()
    await panel.getByText('这一段采用：紧张逼近', { exact: true }).waitFor()
    assert.equal(await storedText(), original, 'answering a creative question cannot approve the earlier proposal')

    if (canvas.project_id) {
      await proposal.getByText(/推进轨迹.*共 2 组改动/).waitFor()
      assert.deepEqual(edits.map(edit => edit.after), ['缓慢推近', '直线', '走廊入口'])
      await confirmation.fill('同意全部')
      await confirmation.press('Enter')
      await panel.getByText('请在当前确认卡中选择，完成核对后统一提交。', { exact: true }).waitFor()
      assert.equal(await storedText(), original)
      // 当前 UI 按卡确认，用公开分组决定拒绝起点，再重开核对仍待审的轨迹。
      const query = '?project_id=' + canvas.project_id
      const source = (await readCanvasChat(canvas.id, query)).turns.findLast(turn => turn.proposal)
      const start = source.proposal.groups.find(group => group.title === '起点')
      await panel.getByRole('button', { name: '关闭画布助手' }).click()
      const rejected = await fetch(canvasChatApi + '/' + canvas.id + '/proposals/' + source.request_id + query, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'reject', decision_id: 'reject-start', group_ids: [start.id],
          expected_revision: (await (await fetch(url)).json()).data.revision }),
      })
      assert.ok(rejected.ok, await rejected.clone().text())
      await open()
      await proposal.getByText('推进轨迹', { exact: true }).waitFor()
      assert.deepEqual((await pendingEdits(canvas)).map(edit => edit.after), ['缓慢推近', '直线'])
      await proposal.getByRole('button', { name: '输入其他意见' }).click()
      await proposal.getByRole('textbox', { name: '其他意见' }).fill('改为弧线，保留缓慢推近，不修改起点')
      await proposal.getByRole('button', { name: '确认', exact: true }).click()
      await proposal.getByText('推进轨迹', { exact: true }).waitFor()
      await panel.getByRole('status', { name: '画布执行结果' }).last().getByText('1 张需要重新确认', { exact: true }).waitFor()
      const revision = await pendingEdits(canvas)
      assert.deepEqual(revision.map(edit => edit.after), ['缓慢推近', '弧线'])
    }
    const approvalRequests = []
    const trackApproval = request => {
      if (request.method() === 'POST' && new URL(request.url()).pathname.includes('/proposals/')) {
        approvalRequests.push(request.url())
      }
    }
    page.on('request', trackApproval)
    await confirmation.fill('确认')
    await confirmation.press('End')
    await confirmation.press('Shift+Enter')
    assert.equal(await confirmation.inputValue(), '确认\n')
    await confirmation.fill('确认')
    await confirmation.dispatchEvent('keydown', { key: 'Enter', keyCode: 229, isComposing: true })
    await delay(200)
    assert.equal(approvalRequests.length, 0)
    assert.equal(await storedText(), original)
    await confirmation.press('Enter')
    await panel.getByRole('status', { name: '画布执行结果' }).last().getByText(/^已写入 [1-9]/).waitFor()
    assert.equal(approvalRequests.length, 1)
    page.off('request', trackApproval)
    assert.equal(await storedText(), '缓慢推近')
    const storedSegment = async id => (await (await fetch(url)).json()).data.document.cards
      .find(item => item.id === target).prompt.segments.find(segment => segment.id === id).text
    if (canvas.project_id) {
      await page.setViewportSize({ width: 375, height: 460 })
      await page.getByRole('dialog', { name: '视频生成卡' }).getByRole('button', { name: '关闭详情' }).click()
      const conversationLog = panel.getByRole('log')
      await conversationLog.evaluate(log => { log.scrollTop = log.scrollHeight })
      await conversationLog.hover()
      await page.mouse.wheel(0, -1200)
      await panel.getByRole('button', { name: '返回最新进展', exact: true }).click()
      await page.waitForFunction(() => {
        const log = document.querySelector('.canvas-assistant-history')
        return log.scrollHeight - log.scrollTop - log.clientHeight < 40
      })
      await page.setViewportSize({ width: 1440, height: 960 })
      await confirmation.focus()
      await page.keyboard.press('Tab')
      await page.keyboard.press('Shift+Tab')
      assert.equal(await confirmation.evaluate(input => {
        const composer = input.closest('form')
        const focus = getComputedStyle(composer).getPropertyValue('--wb-focus').trim()
        const color = document.createElement('span')
        color.style.color = focus
        composer.append(color)
        const expected = getComputedStyle(color).color
        color.remove()
        return getComputedStyle(composer).borderTopColor === expected
      }), true)
      assert.equal(await storedSegment('path'), '弧线')
      assert.equal(await storedSegment('start'), '从窗边开始')
    }
    await page.screenshot({ path: join(output, canvas.project_id ? 'assistant-scene-edit.png' : 'assistant-free-edit.png') })
    await panel.getByRole('button', { name: '关闭画布助手' }).click()
    await page.getByRole('button', { name: '撤销操作', exact: true }).click()
    for (let attempt = 0; attempt < 40 && await storedText() !== original; attempt++) await delay(150)
    assert.equal(await storedText(), original, 'one undo restores the saved field')
    if (canvas.project_id) {
      assert.equal(await storedSegment('path'), '沿走廊')
      assert.equal((await (await fetch(url)).json()).data.document.cards.find(card => card.id === 'other').prompt.segments[0].text, '另一个同名模型卡')
    } else {
      await open()
      const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAwAAAAMCAIAAADZF8uwAAAAF0lEQVR4nGP8z0AYMBGhhmFUEQOdgwAAz+ABFyTybdUAAAAASUVORK5CYII=', 'base64')
      await panel.getByRole('button', { name: '添加素材或引用', exact: true }).click()
      const chooser = page.waitForEvent('filechooser')
      await page.getByRole('menuitem', { name: '上传素材' }).click()
      await (await chooser).setFiles({ name: '首帧红船.png', mimeType: 'image/png', buffer: png })
      await panel.getByRole('button', { name: '移除 首帧红船', exact: true }).waitFor()
      await panel.getByRole('textbox', { name: '给画布助手发消息' }).fill('把这张图用作首帧')
      await panel.getByRole('button', { name: '发送消息' }).click()
      const structure = await openDecision()
      const [reference] = await pendingEdits(canvas)
      assert.equal(reference.target.file_name, '首帧红船')
      assert.equal(reference.target.kind, 'adopt_first_frame')
      await structure.getByText('建卡、连线并采用首帧', { exact: true }).waitFor()
      await page.screenshot({ path: join(output, 'assistant-first-frame-preview.png') })
      await decideProposal(structure)
      await panel.getByRole('status', { name: '画布执行结果' }).last().getByText(/^已写入 [1-9]/).waitFor()
      const inspectGraph = async () => (await (await fetch(url)).json()).data.document
      const adopted = await inspectGraph()
      assert.equal(adopted.cards.filter(card => card.type === 'content.image').length, 1)
      assert.equal(adopted.edges.filter(edge => edge.target_card === target && edge.target_port === 'first_frame').length, 1)
      assert.equal(adopted.cards.find(card => card.id === target).input_bindings.filter(binding => binding.input_port === 'first_frame').length, 1)
      await panel.getByRole('button', { name: '关闭画布助手' }).click()
      await page.getByRole('button', { name: '撤销操作', exact: true }).click()
      for (let attempt = 0; attempt < 40 && (await inspectGraph()).edges.length; attempt++) await delay(150)
      const undone = await inspectGraph()
      assert.equal(undone.cards.filter(card => card.type === 'content.image').length, 0)
      assert.equal(undone.edges.length, 0)
      assert.equal(undone.cards.find(card => card.id === target).input_bindings.length, 0)
    }
    if (!canvas.project_id) {
      await open()
      const setMode = async name => {
        await panel.getByRole('combobox', { name: '审批模式' }).click()
        await page.locator('.ant-select-item-option').getByText(name, { exact: true }).click()
        await panel.locator('.ant-select-content').filter({ hasText: name === '自动审批明确请求' ? '自动审批' : name }).waitFor()
      }
      await setMode('自动审批明确请求')
      await panel.getByRole('textbox', { name: '给画布助手发消息' }).fill('把整张画布中这张卡的推近放慢')
      await panel.getByRole('button', { name: '发送消息' }).click()
      // 模糊指代不能替两张同名卡作决定。先拒绝，再明确指定当前选区。
      const manual = await openDecision()
      assert.equal(await storedText(), original)
      await manual.getByRole('button', { name: '拒绝', exact: true }).click()
      const lastResult = panel.getByRole('status', { name: '画布执行结果' }).last()
      await lastResult.getByText('已拒绝 1 张', { exact: true }).waitFor()
      assert.equal(await storedText(), original)
      await markedCard.click()
      await writer.fill('把当前选中卡片的推近放慢')
      await panel.getByRole('button', { name: '发送消息' }).click()
      const adoption = await openDecision()
      assert.equal(await storedText(), original)
      await adoption.getByRole('button', { name: '同意', exact: true }).click()
      await lastResult.getByText(/^已写入 1 张/).waitFor()
      await lastResult.getByText('查看详情', { exact: true }).click()
      await lastResult.getByText('人工审批 · 已写入画布', { exact: true }).waitFor()
      assert.equal(await storedText(), '缓慢推近')
      await panel.getByRole('button', { name: '关闭画布助手' }).click()
      await page.getByRole('button', { name: '撤销操作', exact: true }).click()
      for (let attempt = 0; attempt < 40 && await storedText() !== original; attempt++) await delay(150)
      assert.equal(await storedText(), original)
      await page.reload()
      await open()
      await lastResult.getByText('查看详情', { exact: true }).click()
      await lastResult.getByText('人工审批 · 已写入画布', { exact: true }).waitFor()
      await panel.getByText('自动审批', { exact: true }).waitFor()
      await setMode('手动审批')
    } else {
      await open()
      await panel.getByText('手动审批', { exact: true }).waitFor()
    }
  }
  if (proposalOnly || process.env.CANVAS_ASSISTANT_TARGET_ONLY) break canvasJourney
  assert.equal(observed.length, 7)
  const layoutCanvas = (await (await fetch(canvasApi, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: '布局回执' }),
  })).json()).data
  const layoutUrl = canvasApi + '/' + layoutCanvas.id
  const layoutSeed = await fetch(layoutUrl, {
    method: 'PUT', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ request_id: 'layout-fixture', expected_revision: layoutCanvas.revision,
      document: { ...layoutCanvas.document, cards: [
        { id: 'layout-left', type: 'content.text' }, { id: 'layout-right', type: 'content.text' },
      ] } }),
  })
  assert.ok(layoutSeed.ok, await layoutSeed.clone().text())
  const selectLayoutModel = await fetch(layoutUrl + '/assistant/model', {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model_id: 'browser-tool-model' }),
  })
  assert.ok(selectLayoutModel.ok, await selectLayoutModel.clone().text())
  const layoutPath = base + '/canvases/' + layoutCanvas.id
  await page.goto(layoutPath)
  const leftCard = page.locator('[data-card-id="layout-left"]')
  await leftCard.waitFor()
  const left = async () => Number.parseFloat(await leftCard.evaluate(el => el.style.left))
  const beforeLayout = await left()
  assert.ok(Number.isFinite(beforeLayout))
  await open()
  const requestLayout = async text => {
    await panel.getByRole('textbox', { name: '给画布助手发消息' }).fill(text + '，对象是 layout-left 与 layout-right')
    await panel.getByRole('button', { name: '发送消息' }).click()
    const proposal = panel.getByRole('region', { name: '布局建议' }).last()
    await proposal.getByRole('button', { name: '确认布局' }).waitFor()
    return proposal
  }
  const groupLayout = await requestLayout('把布局卡分组并向右移')
  const readLayoutGroups = async () => (await (await fetch(layoutUrl)).json()).data.document.groups
  let groupSaveArrived
  let allowGroupSave
  const groupSaveStarted = new Promise(resolve => { groupSaveArrived = resolve })
  const groupSaveAllowed = new Promise(resolve => { allowGroupSave = resolve })
  const groupSaveRoute = async route => {
    if (route.request().method() !== 'PUT' || !route.request().postDataJSON()?.document?.groups?.length) {
      await route.continue()
      return
    }
    groupSaveArrived()
    await groupSaveAllowed
    await route.continue()
  }
  const isLayoutDocument = url => url.pathname.endsWith('/generation-canvases/' + layoutCanvas.id)
  await page.route(isLayoutDocument, groupSaveRoute)
  await groupLayout.getByRole('button', { name: '确认布局' }).click()
  try {
    await Promise.race([groupSaveStarted, delay(8000).then(() => { throw new Error('layout group save not observed') })])
    assert.equal(await left(), beforeLayout)
    assert.deepEqual(await readLayoutGroups(), [])
  } finally {
    allowGroupSave()
  }
  await groupLayout.getByText('布局已执行', { exact: true }).waitFor()
  await page.unroute(isLayoutDocument, groupSaveRoute)
  assert.equal(await left(), beforeLayout + 70)
  assert.deepEqual((await readLayoutGroups())[0].card_ids, ['layout-left', 'layout-right'])
  await panel.getByRole('button', { name: '关闭画布助手' }).click()
  await page.getByRole('button', { name: '撤销操作', exact: true }).click()
  assert.equal(await left(), beforeLayout)
  for (let attempt = 0; attempt < 40 && (await readLayoutGroups()).length; attempt++) await delay(150)
  assert.equal((await readLayoutGroups()).length, 0)
  await open()
  const delayed = await requestLayout('把布局卡再向右移')
  await page.route('**/chat/sessions/canvas/*/layout/**', async route => {
    const committed = await route.fetch()
    assert.equal((await committed.json()).data.state, 'waiting')
    await route.abort()
  }, { times: 1 })
  await delayed.getByRole('button', { name: '确认布局' }).click()
  await delayed.getByText('布局决定提交失败', { exact: true }).waitFor()
  assert.equal(await left(), beforeLayout)
  await page.reload()
  await open()
  await panel.getByRole('region', { name: '布局建议' }).last().getByText('布局已执行', { exact: true }).waitFor()
  assert.equal(await left(), beforeLayout + 70)
  await page.reload()
  await leftCard.waitFor()
  assert.equal(await left(), beforeLayout + 70)
  await open()
  const stale = await requestLayout('把布局卡最后向右移')
  await panel.getByRole('button', { name: '关闭画布助手' }).click()
  await leftCard.focus()
  await page.keyboard.press('ArrowRight')
  const handMoved = await left()
  assert.notEqual(handMoved, beforeLayout + 70)
  await open()
  await stale.getByRole('button', { name: '确认布局' }).click()
  await stale.getByText('布局未执行，请核对当前卡片和位置', { exact: true }).waitFor()
  assert.equal(await left(), handMoved)
  const arranged = await requestLayout('把布局卡整理整齐')
  let droppedReceipt = false
  await page.route('**/chat/sessions/canvas/*/layout/**', async route => {
    if (!droppedReceipt && route.request().postDataJSON()?.action === 'applied') {
      const committed = await route.fetch()
      assert.equal((await committed.json()).data.state, 'applied')
      droppedReceipt = true
      await route.abort()
    } else await route.continue()
  })
  await arranged.getByRole('button', { name: '确认布局' }).click()
  await arranged.getByText('布局已执行', { exact: true }).waitFor()
  assert.equal(droppedReceipt, true)
  assert.notEqual(await left(), handMoved)
  await page.unroute('**/chat/sessions/canvas/*/layout/**')
  const freeUrl = canvasApi + '/' + free.id
  const current = (await (await fetch(freeUrl)).json()).data
  const withVoiceover = {
    ...current.document,
    cards: [...current.document.cards, {
      id: 'voiceover', type: 'model.text', model_id: 'browser-assistant-model',
      prompt: { segments: [{ id: 'text', kind: 'text', text: '准备两版短片旁白' }] },
    }],
  }
  const voiceoverSave = await fetch(freeUrl, {
    method: 'PUT', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ request_id: 'add-voiceover', expected_revision: current.revision, document: withVoiceover }),
  })
  assert.ok(voiceoverSave.ok, await voiceoverSave.clone().text())
  await page.goto(base + '/canvases/' + free.id)
  await page.locator('[data-card-id="voiceover"]').click()
  await open()
  await panel.getByRole('textbox', { name: '给画布助手发消息' }).fill('生成两版')
  await panel.getByRole('button', { name: '发送消息' }).click()
  await panel.getByText('已授权生成版本数 2 · 已排队，等待提交', { exact: true }).waitFor()
  startWorker()
  await panel.getByText('已授权生成版本数 2 · 已生成', { exact: true }).waitFor({ timeout: 15_000 })
  assert.equal(await panel.getByRole('button', { name: '查看运行', exact: true }).count(), 2)
  await page.screenshot({ path: join(output, 'assistant-generation.png') })
  await panel.getByRole('button', { name: '查看运行', exact: true }).last().click()
  await page.getByRole('region', { name: '画布运行历史' }).locator('div[data-history-run]')
    .getByText('旁白生成完成', { exact: true }).waitFor()
  await page.goto(base + '/canvases/' + free.id)
  await page.locator('[data-card-id="voiceover"]').click()
  await open()
  await panel.getByRole('textbox', { name: '给画布助手发消息' }).fill('生成一版，完成后看看动作是否连贯')
  await panel.getByRole('button', { name: '发送消息' }).click()
  await panel.getByText('等待生成结果以审看').waitFor()
  await panel.getByRole('button', { name: '关闭画布助手' }).click()
  await open()
  await panel.getByText(/暂无可执行的产物验收计划，请先为 voiceover 准备验收卡和要求/).waitFor({ timeout: 15_000 })
  assert.equal(reviewInputs.length, 0)
  await panel.getByRole('button', { name: '查看审看的运行', exact: true }).click()
  await page.getByRole('region', { name: '画布运行历史' }).locator('div[data-history-run]')
    .getByText('旁白生成完成', { exact: true }).waitFor()

  for (const canvas of [free, scene]) {
    const url = canvas.project_id ? storyboardCanvasApi(canvasApi, canvas.id) : canvasApi + '/' + canvas.id
    const extra = canvas.project_id ? '?project_id=' + canvas.project_id : ''
    const read = async (resource = '') => (await (await fetch(url.split('?')[0] + resource + extra)).json()).data
    const before = await read()
    const mirror = before.document.cards.find(card => card.id === 'other')
    const target = before.document.cards.find(card => card.id === 'target')
    target.config.seconds = 4
    before.document.groups.push({ id: 'ticket-17-shot-three', name: '镜头三', card_ids: ['target'] },
      { id: 'ticket-17-shot-four', name: '镜头四', card_ids: ['other'] })
    const seeded = await fetch(url, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ request_id: 'ticket-17-seed-video', expected_revision: before.revision,
        document: before.document }),
    })
    assert.ok(seeded.ok, await seeded.clone().text())
    const originalRuns = (await read('/runtime')).runs
    const requestCount = videoRequests.length
    await page.goto(base + (canvas.project_id ? storyboardCanvasPath(canvas) : '/canvases/' + canvas.id))
    await page.getByRole('button', { name: '适应全部', exact: true }).click()
    await page.locator('[data-card-id="target"]').click()
    await open()
    await panel.getByRole('combobox', { name: '助手模型' }).click()
    await page.locator('.ant-select-item-option').getByText('qwen3.8-omni-flash', { exact: false }).click()
    await panel.getByRole('textbox', { name: '给画布助手发消息' }).fill(journey)
    await panel.getByRole('button', { name: '发送消息' }).click()
    const proposal = await openDecision()
    const [edit] = await pendingEdits(canvas)
    assert.equal(edit.after, '缓慢推近')
    await panel.getByText('已授权生成版本数 1 · 批准修改后生成', { exact: true }).waitFor()
    assert.equal((await read('/runtime')).runs.length, originalRuns.length, 'no admission before approval')
    assert.equal(edit.before, target.prompt.segments[0].text)
    await proposal.getByText('推近速度', { exact: true }).waitFor()
    const actions = panel.getByRole('region', { name: '本轮执行摘要' }).last()
    await panel.getByRole('region', { name: '布局建议' }).last().getByRole('button', { name: '确认布局' }).click()
    await actions.getByText('布局已执行', { exact: true }).waitFor()
    assert.equal((await read('/runtime')).runs.length, originalRuns.length)
    await decideProposal(proposal)
    await panel.getByRole('status', { name: '画布执行结果' }).last().getByText(/^已写入 [1-9]/).waitFor()
    await panel.getByText(/暂无可执行的产物验收计划，请先为 target 准备验收卡和要求/).waitFor({ timeout: 30_000 })
    const after = (await read()).document
    const afterTarget = after.cards.find(card => card.id === 'target')
    assert.deepEqual(after.cards.find(card => card.id === 'other'), mirror)
    assert.equal(afterTarget.prompt.segments[0].text, '缓慢推近')
    assert.ok(after.cards.every(card => !card.type.startsWith('direction.')))
    const [turn] = (await readCanvasChat(canvas.id, extra)).turns.filter(turn => turn.text === journey)
    const added = (await read('/runtime')).runs.filter(run => !originalRuns.some(original => original.id === run.id))
    assert.equal(added.length, 1)
    assert.equal(videoRequests.length - requestCount, 1)
    assert.match(videoRequests.at(-1).prompt, /缓慢推近/)
    assert.equal(added[0].nodes[0].card_id, 'target')
    await panel.getByRole('button', { name: '关闭画布助手' }).click()
    await open()
    await actions.getByText('布局已执行', { exact: true }).waitFor()
    await actions.getByText('已生成', { exact: true }).waitFor()
    assert.equal(turn.generation.versions[0].run_id, added[0].id)
    assert.equal(turn.generation.review.results[0].run_id, added[0].id)
    // 缺少验收卡时不会自动发送成片。明确指定本轮文件进行另一轮对话审看。
    assert.deepEqual(turn.generation.review.results[0].evidence, [])
    assert.equal(reviewInputs.length, requestCount)
    const fileId = added[0].nodes[0].outputs[0].file_id
    assert.ok(fileId)
    const requestId = crypto.randomUUID()
    const receipt = await fetch(canvasChatApi + '/' + canvas.id + '/turns' + extra, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ request_id: requestId, text: '请用成片审看技能检查这份视频的运镜和音轨',
        stream_reply: true, attachment_file_ids: [fileId] }),
    })
    assert.equal(receipt.status, 202, await receipt.clone().text())
    await panel.getByText('连续画面 0–2 秒为红色，没有音轨，无法判断声画同步。', { exact: true }).last().waitFor()
    const reviewed = (await readCanvasChat(canvas.id, extra)).turns.find(item => item.request_id === requestId)
    const [observation] = reviewed.attachments
    assert.equal(observation.file_id, fileId)
    assert.equal(reviewInputs.length, requestCount + 1)
    assert.equal(observation.observation, 'video_sequence')
    assert.equal(observation.start_ms, 0)
    assert.equal(observation.end_ms, 2000)
    assert.equal(observation.audio_start_ms ?? null, null)
    assert.match(reviewInputs.at(-1).video_url.url, /^data:video\/mp4;base64,/)
    await page.screenshot({ path: join(output, canvas.project_id ? 'assistant-journey-scene.png' : 'assistant-journey-free.png') })
  }
  const totalCanvases = async () => (await (await fetch(canvasApi)).json()).data.pagination.total
  const beforeDrafts = await totalCanvases()
  const newDraft = async () => {
    await page.goto(base + '/canvases')
    await page.getByRole('button', { name: /新建画布/ }).click()
    await page.getByText('尚未创建', { exact: true }).waitFor()
    return new URL(page.url()).pathname.split('/').at(-1)
  }
  const conversationDraft = await newDraft()
  await open()
  await ask('草稿里先聊')
  await page.reload()
  await open()
  await panel.getByText('答复 草稿里先聊', { exact: true }).waitFor()
  await page.getByText('已保存', { exact: true }).waitFor()
  assert.equal(await totalCanvases(), beforeDrafts + 1)
  assert.equal((await readCanvasChat(conversationDraft)).turns.length, 1)

  const cardDraft = await newDraft()
  await open()
  assert.equal(await panel.getByText('答复 草稿里先聊', { exact: true }).count(), 0)
  await panel.getByRole('combobox', { name: '助手模型' }).click()
  await page.locator('.ant-select-item-option').getByText('browser-tool-model · 可读画布与提出修改', { exact: true }).click()
  await panel.getByRole('textbox', { name: '给画布助手发消息' }).fill('新增潮水文本卡')
  await panel.getByRole('button', { name: '发送消息' }).click()
  const draftProposal = await openDecision()
  assert.equal((await pendingEdits({ id: cardDraft }))[0].after, '潮水涌入')
  assert.equal(await totalCanvases(), beforeDrafts + 2)
  await draftProposal.getByText('新建文本', { exact: true }).waitFor()
  await decideProposal(draftProposal)
  await panel.getByRole('status', { name: '画布执行结果' }).last().getByText(/^已写入 [1-9]/).waitFor()
  const storedDraft = (await (await fetch(canvasApi + '/' + cardDraft)).json()).data
  assert.equal(storedDraft.document.cards.filter(card => card.text === '潮水涌入').length, 1)
  assert.equal(await totalCanvases(), beforeDrafts + 2)
  const writeCanvas = (await (await fetch(canvasApi, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: '从对话写入' }),
  })).json()).data
  const writePath = canvasApi + '/' + writeCanvas.id
  await page.goto(base + '/canvases/' + writeCanvas.id)
  await open()
  await ask('先讨论镜头方案')
  const writeComposer = panel.getByRole('textbox', { name: '给画布助手发消息' })
  const sendWrite = async () => {
    await writeComposer.fill('写入画布')
    await writeComposer.press('Enter')
  }
  await writeComposer.fill('按此方案继续')
  await writeComposer.press('Enter')
  const writeProposal = await openDecision()
  await writeProposal.getByText('镜头方案', { exact: true }).waitFor()
  assert.equal((await pendingEdits(writeCanvas))[0].after, '镜头 01 用慢速推近。')
  assert.equal((await (await fetch(writePath)).json()).data.revision, writeCanvas.revision)
  await sendWrite()
  await panel.getByText('请在当前确认卡中选择，完成核对后统一提交。', { exact: true }).waitFor()
  assert.equal((await (await fetch(writePath)).json()).data.revision, writeCanvas.revision)
  await decideProposal(writeProposal)
  await panel.getByRole('status', { name: '画布执行结果' }).last().getByText(/^已写入 [1-9]/).waitFor()
  const savedPlan = (await (await fetch(writePath)).json()).data
  assert.equal(savedPlan.document.cards.filter(card => card.text === '镜头 01 用慢速推近。').length, 1)
  const existingId = savedPlan.document.cards[0].id
  const saveGroup = (document, revision, request_id) => fetch(writePath, {
    method: 'PUT', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ request_id, expected_revision: revision, document }),
  })
  const group = { id: 'copied-group', name: '正式编组', card_ids: [existingId] }
  const withGroup = await saveGroup({ ...savedPlan.document, groups: [group] }, savedPlan.revision, 'group-copy')
  assert.ok(withGroup.ok, await withGroup.clone().text())
  await page.reload()
  const groupTitle = page.getByRole('button', { name: '选择编组 正式编组' })
  await groupTitle.press('Enter')
  assert.equal(await groupTitle.getAttribute('aria-pressed'), 'true')
  await groupTitle.press('Control+c')
  const copiedGroup = await page.waitForFunction(async () => {
    const text = await navigator.clipboard.readText()
    return text.includes('"id":"copied-group"') ? text : false
  })
  const beforeMemberChange = (await (await fetch(writePath)).json()).data
  const changedGroup = await saveGroup({ ...beforeMemberChange.document,
    cards: [...beforeMemberChange.document.cards, { id: 'added-group-member', type: 'content.text' }],
    groups: [{ ...group, card_ids: [existingId, 'added-group-member'] }],
  }, beforeMemberChange.revision, 'add-group-member')
  assert.ok(changedGroup.ok, await changedGroup.clone().text())
  await page.reload()
  await open()
  await writeComposer.evaluate((input, value) => {
    const clipboardData = new DataTransfer()
    clipboardData.setData('text/plain', value)
    input.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData }))
  }, await copiedGroup.jsonValue())
  await panel.getByText('正式编组 · 1', { exact: true }).click()
  await panel.getByRole('button', { name: '更新编组引用' }).click()
  await panel.getByText('正式编组 · 2', { exact: true }).waitFor()
  await panel.getByText('added-group-member', { exact: true }).waitFor()


  const exactCanvas = (await (await fetch(canvasApi, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: '只读预演送审' }),
  })).json()).data
  const exactPath = canvasApi + '/' + exactCanvas.id
  const exactModel = await fetch(exactPath + '/assistant/model', {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model_id: 'browser-tool-model' }),
  })
  assert.ok(exactModel.ok, await exactModel.clone().text())
  await page.goto(base + '/canvases/' + exactCanvas.id)
  await open()
  await panel.getByRole('textbox', { name: '给画布助手发消息' }).fill('新增潮水文本卡，只给方案，先不要写入画布')
  await panel.getByRole('button', { name: '发送消息' }).click()
  const readOnly = panel.getByRole('region', { name: '修改预演' })
  await readOnly.getByText('潮水涌入', { exact: true }).waitFor()
  assert.equal(await readOnly.getByRole('checkbox').count(), 0)
  assert.equal(await decisionEntry(approvalTitle).count(), 0)
  const original = (await readCanvasChat(exactCanvas.id)).turns.at(-1)
  assert.ok(original.preview?.id)
  await panel.getByRole('button', { name: '送审', exact: true }).click()
  await panel.getByText('此预演已送审', { exact: true }).waitFor()
  const staged = (await readCanvasChat(exactCanvas.id)).turns.at(-1)
  assert.equal(staged.submitted_preview_id, original.preview.id)
  assert.deepEqual(staged.proposal, original.preview.proposal)
  assert.equal((await (await fetch(exactPath)).json()).data.revision, exactCanvas.revision)
  const exactProposal = await openDecision()
  assert.equal((await pendingEdits(exactCanvas))[0].after, '潮水涌入')
  await exactProposal.getByText('新建文本', { exact: true }).waitFor()
  await decideProposal(exactProposal)
  await panel.getByRole('status', { name: '画布执行结果' }).last().getByText(/^已写入 [1-9]/).waitFor()
  assert.equal((await (await fetch(exactPath)).json()).data.document.cards.filter(card => card.text === '潮水涌入').length, 1)

  await verifyAnsweredQuestionReplay()
  await verifyStopWhileCheckingQuestion()
  await verifyDetachedCanvasReply()
  console.log('Assistant conversation persisted independently on both real canvas entries and skipped answered questions on replay.')
  }
} finally {
  for (const release of replyGates.values()) release()
  acceptSlowReply()
  releaseSteerSource()
  releaseSceneSource()
  if (worker?.pid && worker.exitCode === null && worker.signalCode === null) {
    const exited = once(worker, 'close')
    worker.kill()
    await exited
  }
  await cleanup()
  provider.close()
}
