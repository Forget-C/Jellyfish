import assert from 'node:assert/strict'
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
const canvasApi = api + '/api/v1/studio/generation-canvases'
const readCanvasChat = async (id, query = '') => (
  await (await fetch(api + '/api/v1/studio/chat/sessions/canvas/' + id + '/snapshot' + query)).json()
).data.history
const journey = '把镜头三的推近放慢并整理目标卡片布局，生成一版，再审看'
const conflictRequest = '请修改四张测试构图卡的正文'
const abandonConflicts = process.env.CANVAS_ASSISTANT_CONFLICT_ABANDON_ONLY
const approvalGate = abandonConflicts ? join(output, 'hold-approval') : undefined
const parameterRequest = '确认 2.5 秒设计时长并更新构图说明'
const parameterDesign = '用 2.5 秒留出半拍，再切到近景。'
const parameterQuestion = '保留 2.5 秒的设计值，还是将参数改为 3 秒？'
const parameterChoices = ['将镜头时长参数改为 3 秒，并在视频卡的设计正文中保留原先 2.5 秒的节奏说明，方便后续剪辑时对照', '暂缓这一项']
const consecutiveQuestions = '/plan 依次确认情绪和视角'
const replayedQuestion = '这一段要用哪种视角？'
const replayedReply = '已确认情绪和视角'
const clipPath = join(output, 'known-silent-clip.mp4')
execFileSync('ffmpeg', ['-y', '-hide_banner', '-loglevel', 'error', '-f', 'lavfi',
  '-i', 'color=red:size=64x64:rate=24:duration=2', '-an', '-c:v', 'libx264', '-bf', '0',
  '-pix_fmt', 'yuv420p', clipPath])
const clip = await readFile(clipPath)
const videoRequests = []
const reviewInputs = []
const prompts = []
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
  const chunks = []
  for await (const chunk of request) chunks.push(chunk)
  const pathname = new URL(request.url, 'http://localhost').pathname
  if (/\/videos\/fixture-\d+\/content$/.test(pathname)) {
    response.writeHead(200, { 'Content-Type': 'video/mp4' })
    response.end(clip)
    return
  }
  if (pathname.endsWith('/videos') && request.method === 'POST') {
    videoRequests.push(JSON.parse(Buffer.concat(chunks).toString()))
    response.writeHead(200, { 'Content-Type': 'application/json' })
    response.end(JSON.stringify({ id: 'fixture-' + videoRequests.length }))
    return
  }
  if (pathname.includes('/videos/fixture-')) {
    response.writeHead(200, { 'Content-Type': 'application/json' })
    response.end(JSON.stringify({ status: 'succeeded' }))
    return
  }
  const { model, messages, tools, stream } = JSON.parse(Buffer.concat(chunks).toString())
  if (messages.some(message => message.role === 'system' && message.content.includes('独立的画布审批复核员'))) {
    assert.equal(tools, undefined)
    response.writeHead(200, { 'Content-Type': 'application/json' })
    response.end(JSON.stringify({
      id: 'approval-review', object: 'chat.completion', created: 1, model,
      choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant',
        content: '{"decision":"approve","reason":"删除请求明确指向当前卡片"}' } }],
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
  const streamingChat = stream && messages.some(message => message.role === 'system' && message.content?.includes('你是 Jellyfish 的画布助手'))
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
  const combined = turns.at(-1) === journey
  const reading = typeof turns.at(-1) === 'string' ? turns.at(-1).split('\n\n用户请求：\n').at(-1) : undefined
  if (reading === '准备预算续接' || reading === '继续上一轮未完成的设计（只做预演）') {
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
      message = { role: 'assistant', content: '已有的缓慢推镜设计。', tool_calls: [{
        index: 0, id: 'budget-consent', type: 'function', function: { name: 'ask_canvas_question',
          arguments: JSON.stringify({ question: '要继续完成这份设计吗？', continue_for: 300 }) },
      }] }
    }
    replyJson({ id: 'budget-consent-reply', object: 'chat.completion.chunk', created: 1, model,
      choices: [{ index: 0, finish_reason: message.tool_calls ? 'tool_calls' : 'stop', message }] })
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
          choices: [{ index: 0, finish_reason: 'tool_calls', message: { role: 'assistant', tool_calls: [{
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
      chunk({ role: 'assistant', content: '## 已到达的首段\n\n' })
    }
    await new Promise(resolve => replyGates.set(reading, resolve))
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
      chunk({ content: layoutMarkdown }, 'stop')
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
    assert.ok(names.includes('read_canvas'))
    assert.ok(names.includes('load_canvas_skill'))
    assert.ok(!names.includes('write_file'))
    const result = messages.find(message => message.role === 'tool' && message.tool_call_id === 'context')
    const draft = result && JSON.parse(result.content)
    const draftText = Array.isArray(turns.at(-1)) ? turns.at(-1)[0]?.text : turns.at(-1)
    const requestDraftCard = draftText?.startsWith('新增潮水文本卡')
    const requestEdit = turns.at(-1) === '把这张卡的推近放慢'
    const requestLocalMovement = turns.at(-1) === '只把 target 的推近放慢'
    const reference = Array.isArray(turns.at(-1)) && turns.at(-1).find(block => block.text?.startsWith('参考素材 1 '))
    const layoutRequest = typeof turns.at(-1) === 'string' && turns.at(-1).startsWith('把布局卡')
    const useSkill = ['只从摄影角度看', '/shot-staging 只从摄影角度看'].includes(turns.at(-1))
    const loaded = messages.some(message => message.role === 'tool' && message.tool_call_id === 'load_canvas_skill')
    const proposed = messages.some(message => message.role === 'tool' && message.tool_call_id === 'proposal')
    const proposedLayout = messages.some(message => message.role === 'tool' && message.tool_call_id === 'layout')
    const editChange = change => ({ kind: 'edit_field', change })
    const preview = groups => ({ name: 'preview_canvas_changes', arguments: JSON.stringify({ groups }) })
    let answer = { role: 'assistant', content: requestEdit ? '已给出修改建议' : useSkill ? '建议保持景别，再选择机位。' : '找到原先的草稿' }
    if (draftText?.includes(multipleToolRequest)) {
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
    } else if (!result) {
      answer = { role: 'assistant', tool_calls: [{
        id: 'context', type: 'function', function: { name: 'read_canvas', arguments: '{}' },
      }] }
    } else if (draftText?.includes('侧面角色参考验收')) {
      const groups = [{ title: '侧面角色', changes: [
        { kind: 'add_card', reference: 'hero', card: { kind: 'add_catalog_card', card_type: 'reference.character' } },
        editChange({ card_id: 'hero', target: { kind: 'reference_name' }, text: '孙悟空｜侧面角色参考' }),
      ] }]
      answer = proposed ? { role: 'assistant', content: '侧面修改等待核对' }
        : { role: 'assistant', tool_calls: [{ id: 'proposal', type: 'function', function: preview(groups) }] }
    } else if (draftText?.includes('独立字段组审批验收')) {
      const changes = [{ title: '正文独立组', changes: [
        editChange({ card_id: 'shared-field-review', target: { kind: 'card_text' }, text: '批次批准的正文' }),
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
    } else if (draftText?.includes('将冲突构图改成侧面')) {
      const card = draftText.includes('错误范围') ? 'conflict-1' : 'conflict-4'
      answer = proposed ? { role: 'assistant', content: '侧面构图等待核对' } : {
        role: 'assistant', tool_calls: [{ id: 'proposal', type: 'function', function: preview([{
          title: '侧面构图', changes: [editChange({ card_id: card, target: { kind: 'card_text' }, text: '侧面构图 4' })],
        }]) }],
      }
    } else if (draftText?.includes('哪张保留了原值')) {
      const receipts = messages.filter(item => item.role === 'assistant').map(item => item.content).join('\n')
      assert.match(receipts, /"outcome": "kept_current"[^\n]+"id": "conflict-2"/)
      assert.match(receipts, /"outcome": "applied"[^\n]+"id": "conflict-4"/)
      answer = { role: 'assistant', content: '构图 2 保留了手动修改。' }
    } else if (draftText?.includes(conflictRequest)) {
      const groups = [1, 2, 3, 4].map(index => ({ title: '构图 ' + index, changes: [
        editChange({ card_id: 'conflict-' + index, target: { kind: 'card_text' }, text: '建议构图 ' + index }),
      ] }))
      if (process.env.CANVAS_ASSISTANT_CONFLICT_ONLY || abandonConflicts) {
        groups[3].changes = [
          { kind: 'remove', card_id: 'conflict-4', target: { kind: 'delete_card' } },
          editChange({ card_id: 'linked-reference', target: { kind: 'card_text' }, text: '同组参考更新' }),
          { kind: 'connect_cards', source_card: 'linked-reference', source_port: 'text', target_card: 'linked-model', target_port: 'text' },
        ]
        groups.splice(2, 0, { title: '独立改名', changes: [
          editChange({ card_id: 'conflict-2', target: { kind: 'card_display_title' }, text: '建议卡名 2' }),
        ] })
      }
      if (abandonConflicts) groups[3].changes.push({ kind: 'connect_cards', source_card: 'conflict-3', source_port: 'text',
        target_card: 'linked-model', target_port: 'text' })
      answer = proposed ? { role: 'assistant', content: '请核对四张构图卡' } : {
        role: 'assistant', tool_calls: [{ id: 'proposal', type: 'function',
          function: preview(groups),
        }],
      }
    } else if (draftText?.includes('逐卡审批验收')) {
      const groups = Array.from({ length: 6 }, (_, index) => ({
        title: '镜头 ' + (index + 1),
        changes: [{ kind: 'add_card', reference: 'review-shot-' + index,
          card: { kind: 'add_text_card', text: '逐卡写入 ' + (index + 1) } }],
      }))
      answer = proposed ? { role: 'assistant', content: '六张卡待核对' }
        : { role: 'assistant', tool_calls: [{ id: 'proposal', type: 'function', function: preview(groups) }] }
    } else if (draftText?.includes('审批总览验收')) {
      const note = (card_id, text) => editChange({ card_id, target: { kind: 'card_text' }, text })
      const disconnect = { kind: 'remove', card_id: 'approval-target',
        target: { kind: 'disconnect_cards', edge_id: 'approval-edge' } }
      const groups = draftText.includes('仅断线') ? [{ title: '断开参考', changes: [disconnect] }] : [
        { title: '修改一张卡上的两个字段', changes: [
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
      const received = new Map(messages.filter(message => message.role === 'tool')
        .map(message => [message.tool_call_id, message.content]))
      const duration = value => ({ title: '镜头时长', changes: [editChange({
        card_id: 'parameter-shot', target: { kind: 'video_duration' }, text: value,
      })] })
      let call
      let content
      if (!received.has('parameter-preview')) {
        call = ['parameter-preview', preview([duration('2.5'), {
          title: '构图说明', changes: [editChange({
            card_id: 'parameter-notes', target: { kind: 'card_text' }, text: '确认右侧构图',
          })],
        }])]
        content = parameterDesign
      } else if (!received.has('parameter-answer')) {
        call = ['parameter-answer', { name: 'ask_canvas_question', arguments: JSON.stringify({
          question: parameterQuestion, options: parameterChoices,
        }) }]
      } else if (received.get('parameter-answer') === parameterChoices[0] && !received.has('parameter-update')) {
        call = ['parameter-update', preview([duration('3')])]
      } else {
        content = received.get('parameter-answer')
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
      const card_ids = ['layout-left', 'layout-right']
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
      const adopted = draft.cards.some(card => card.type === 'direction.movement')
      answer = { role: 'assistant', tool_calls: [{ id: 'proposal', type: 'function', function: adopted ? {
        name: 'preview_canvas_structure', arguments: JSON.stringify({
          change: { kind: 'adjust_shot_movement', card_id, field: 'movement_speed', text: '缓慢推近' },
        }),
      } : preview([{ title: '推近速度', changes: [editChange({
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
    } else if (turns.at(-1) === '改为弧线，其他修改保留' && !proposed) {
      answer = { role: 'assistant', tool_calls: [{
        id: 'proposal', type: 'function', function: preview([
          { title: '只修订路径', changes: [editChange({
            card_id: draft.target_card_ids[0], target: { kind: 'movement_field', field: 'movement_path' }, text: '弧线',
          })] },
        ]),
      }] }
    } else if (requestEdit && !proposed) {
      const card = draft.cards.find(item => item.id === draft.target_card_ids[0])
      const target = card.type === 'direction.movement'
        ? { kind: 'movement_field', field: 'movement_speed' }
        : { kind: 'video_prompt_segment', segment_id: 'text' }
      const edit = { card_id: card.id, target, text: '缓慢推近' }
      const operation = preview(card.type === 'direction.movement' ? [
        { title: '推进轨迹', changes: [editChange(edit), editChange({ card_id: card.id,
          target: { kind: 'movement_field', field: 'movement_path' }, text: '直线' })] },
        { title: '起点', changes: [editChange({ card_id: card.id,
          target: { kind: 'movement_field', field: 'movement_start' }, text: '走廊入口' })] },
      ] : [{ title: '推近速度', changes: [editChange(edit)] }])
      answer = { role: 'assistant', tool_calls: [{ id: 'proposal', type: 'function', function: operation }] }
    } else if (requestDraftCard && !proposed) {
      answer = { role: 'assistant', tool_calls: [{ id: 'proposal', type: 'function', function: preview([
        { title: '新建文本', changes: [{ kind: 'add_card', reference: 'tide', card: { kind: 'add_text_card', text: '潮水涌入' } }] },
      ]) }] }
    } else if (requestLocalMovement && !proposed) {
      answer = { role: 'assistant', tool_calls: [{ id: 'proposal', type: 'function', function: {
        name: 'preview_canvas_structure', arguments: JSON.stringify({
          change: { kind: 'adjust_shot_movement', card_id: draft.target_card_ids[0], field: 'movement_speed', text: '缓慢推近' },
        }),
      } }] }
    } else if (reference && !proposed) {
      const file = JSON.parse(reference.text.slice('参考素材 1 '.length))
      answer = { role: 'assistant', tool_calls: [{ id: 'proposal', type: 'function', function: {
        name: 'preview_canvas_structure', arguments: JSON.stringify({
          change: { kind: 'adopt_first_frame', card_id: draft.target_card_ids[0], file_id: file.file_id },
        }),
      } }] }
    } else if (!requestEdit && !requestLocalMovement && !reference && !layoutRequest) {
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
const backend = spawn(python || 'uv', [...(python ? [] : ['run', '--no-sync', 'python']), '-m', 'tests.generation_canvas_browser_server'], {
  cwd: join(root, '../backend'),
  env: { ...process.env, CANVAS_BROWSER_DATABASE: join(output, 'browser.sqlite'), CANVAS_BROWSER_PORT: String(apiPort),
    CANVAS_BROWSER_ASSISTANT_PROVIDER: 'http://127.0.0.1:' + provider.address().port,
    CANVAS_BROWSER_MEDIA_STORAGE: join(output, 'media'), CANVAS_BROWSER_ASSISTANT_REVIEW: '1',
    ...(approvalGate ? { CANVAS_BROWSER_APPROVAL_GATE: approvalGate } : {}) },
  stdio: ['ignore', 'pipe', 'pipe'],
})
captureBackend(backend, output)
let server, browser, worker
const cleanup = browserCleanup(() => ({ browser, server, backend }))
try {
  let ready = false
  for (let attempt = 0; attempt < 80; attempt++) {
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
  const page = await browser.newPage({ viewport: { width: 1440, height: 960 } })
  page.setDefaultTimeout(8000)
  await page.addInitScript(() => { window.__ENV = { BACKEND_URL: window.location.origin } })
  const base = 'http://127.0.0.1:' + webPort
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin: base })
  const panel = page.getByRole('complementary', { name: '画布助手' })
  const open = async () => {
    await page.getByRole('button', { name: '打开画布助手', exact: true }).click()
    await panel.getByRole('textbox', { name: '给画布助手发消息' }).waitFor()
  }
  const showProposalDetails = async proposal => {
    const summary = proposal.getByText('查看修改明细', { exact: true })
    await summary.waitFor()
    if (!await summary.evaluate(element => element.parentElement.open)) await summary.click()
  }
  const approvalTitle = '修改建议'
  const conflictTitle = '处理写入冲突'
  const activeDecision = name => panel.locator('.canvas-assistant-decision-slot').getByRole('region', { name, exact: true })
  const decisionEntry = (name, source = panel) => source.getByRole('button', { name, exact: true })
    .and(page.locator('button[aria-expanded]')).last()
  const openDecision = async (name = approvalTitle, source = panel) => {
    const entry = decisionEntry(name, source)
    await entry.waitFor()
    if (await entry.getAttribute('aria-expanded') !== 'true') await entry.click()
    const decision = activeDecision(name)
    await decision.waitFor()
    return decision
  }
  const confirmationSummary = panel.getByRole('group', { name: '本轮确认选择' })
  const submitConfirmation = () => confirmationSummary.getByRole('button', { name: '提交本轮确认', exact: true }).click()
  const decideProposal = async (proposal, name = '同意全部') => {
    await proposal.getByRole('button', { name, exact: true }).click()
    await submitConfirmation()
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
        const surface = await decision.evaluate(element => {
          const style = getComputedStyle(element)
          const rect = element.getBoundingClientRect()
          const buttons = Array.from(element.querySelectorAll('button'))
            .filter(button => !button.closest('details:not([open])') && button.checkVisibility())
            .map(button => button.getBoundingClientRect())
          const actionsFit = buttons.every((button, index) => button.left >= rect.left && button.right <= rect.right &&
            buttons.slice(0, index).every(other => button.right <= other.left || button.left >= other.right ||
              button.bottom <= other.top || button.top >= other.bottom))
          const diffRows = Array.from(element.querySelectorAll('.canvas-assistant-conflict-values dt'))
          const rowsAlign = diffRows.every(label => {
            const term = label.getBoundingClientRect()
            const value = label.nextElementSibling.getBoundingClientRect()
            return Math.abs(term.top - value.top) < 2 && value.left >= term.right && value.width > term.width
          })
          const color = style.backgroundColor === 'rgba(0, 0, 0, 0)'
            ? getComputedStyle(element.parentElement).backgroundColor : style.backgroundColor
          return { color, readable: style.color !== color, actionsFit, rowsAlign,
            fits: rect.left >= -1 && rect.right <= innerWidth + 1 && element.scrollWidth <= element.clientWidth + 1 }
        })
        assert.ok(surface.readable && surface.fits && surface.actionsFit && surface.rowsAlign, theme + ' at ' + width + 'px: ' + JSON.stringify(surface))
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
  if (process.env.CANVAS_ASSISTANT_PARALLEL_TOOLS_ONLY) {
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
      await panel.getByText('已有的缓慢推镜设计。', { exact: true }).waitFor()
      await page.reload()
      await open()
      await panel.getByRole('region', { name: '修改预演' }).getByText('续接可保留的改动', { exact: true }).waitFor()
      const button = question.getByRole('button', { name: continueWork ? '开启新轮次继续' : '暂缓', exact: true })
      const receipt = page.waitForResponse(response => response.url().endsWith('/answer') && response.status() === 202)
      await button.click()
      const admitted = (await (await receipt).json()).data
      const oldId = new URL((await receipt).url()).pathname.split('/').at(-2)
      assert.equal(admitted.turn_id !== oldId, continueWork)
      await question.waitFor({ state: 'hidden' })
      await panel.getByText('已有的缓慢推镜设计。', { exact: true }).waitFor()
      const finished = panel.locator('[data-assistant-turn="' + admitted.turn_id + '"]')
      if (continueWork) {
        await finished.getByText('已在新轮次接续设计。', { exact: true }).waitFor()
        await finished.getByText('待修正的画布操作', { exact: true }).waitFor()
      } else assert.equal(await panel.getByText('继续上一轮未完成的设计（只做预演）', { exact: true }).count(), 0)
      await finished.getByRole('region', { name: '修改预演' }).getByText('续接可保留的改动', { exact: true }).waitFor()
      assert.equal(await decisionEntry(approvalTitle).count(), 0)
    }
    console.log('Verified explicit budget continuation and deferral across both canvas kinds.')
  } else if (process.env.CANVAS_ASSISTANT_CARD_REVISION_ONLY || process.env.CANVAS_ASSISTANT_TEXT_APPROVAL_ONLY) {
    const textApproval = !!process.env.CANVAS_ASSISTANT_TEXT_APPROVAL_ONLY
    const sendApprovalText = async text => {
      await panel.getByRole('textbox', {name: '给画布助手发消息'}).fill(text)
      await panel.getByRole('button', {name: '发送消息'}).click()
    }
    for (const canvas of [free, scene]) {
      const path = base + (canvas.project_id ? storyboardCanvasPath(canvas) : '/canvases/' + canvas.id)
      const canvasUrl = canvas.project_id ? storyboardCanvasApi(canvasApi, canvas.id) : canvasApi + '/' + canvas.id
      const modelUrl = canvas.project_id ? storyboardCanvasApi(canvasApi, canvas.id, '/assistant/model', canvas.project_id)
        : canvasApi + '/' + canvas.id + '/assistant/model'
      assert.ok((await fetch(modelUrl, {method: 'PATCH', headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({model_id: 'browser-tool-model'})})).ok)
      const query = canvas.project_id ? '?project_id=' + canvas.project_id : ''
      const initial = '关联卡审批验收 本卡修订'
      const feedback = textApproval ? '确认，但换成侧面图（侧面角色参考验收）' : '侧面角色参考验收'
      const requestArticle = text => panel.getByRole('article').filter({hasText: text}).last()
      const review = () => activeDecision(approvalTitle)
      await page.goto(path)
      await open()
      await panel.getByRole('textbox', {name: '给画布助手发消息'}).fill(initial)
      await panel.getByRole('button', {name: '发送消息'}).click()
      if (textApproval) {
        await sendApprovalText('确认')
        await panel.getByText('请使用建议卡上的批准按钮，或回复「全部确认」。', {exact: true}).waitFor()
        const untouched = (await readCanvasChat(canvas.id, query)).turns.find(turn => turn.text === initial)
        assert.ok(untouched.proposal.groups.every(group => group.state === 'pending' && !group.reviewed_cards?.length))
      }
      await openDecision(approvalTitle, requestArticle(initial))
      const enterReview = review().getByRole('button', {name: '逐卡审批'})
      await enterReview.press('Enter')
      assert.equal(await review().locator('h4:focus').count(), 1)
      await review().getByRole('button', {name: '返回总览'}).press('Enter')
      assert.ok(await enterReview.evaluate(element => element === document.activeElement))
      await enterReview.press('Enter')
      if (textApproval) await sendApprovalText('确认')
      else await review().getByRole('button', {name: '批准本卡'}).click()
      await review().getByText('第 2 / 4 张', {exact: true}).waitFor()
      if (textApproval) {
        await review().getByRole('button', {name: '修订本卡'}).click()
        await review().getByRole('textbox', {name: '本卡修订意见'}).fill('本卡草稿暂存')
        await sendApprovalText('确认')
        await panel.getByText('请先完成当前修订或审批操作。', {exact: true}).waitFor()
        assert.equal(await review().getByRole('textbox', {name: '本卡修订意见'}).inputValue(), '本卡草稿暂存')
        await review().getByRole('button', {name: '取消修订'}).click()
        await sendApprovalText(feedback)
      } else {
        const reviseButton = review().getByRole('button', {name: '修订本卡'})
        await reviseButton.press('Enter')
        const input = review().getByRole('textbox', {name: '本卡修订意见'})
        assert.ok(await input.evaluate(element => element === document.activeElement))
        await review().getByRole('button', {name: '取消修订'}).press('Enter')
        assert.ok(await reviseButton.evaluate(element => element === document.activeElement))
        await reviseButton.press('Enter')
        await input.fill(feedback)
        await review().getByRole('button', {name: '提交修订意见'}).click()
      }
      await review().getByText('第 3 / 4 张', {exact: true}).waitFor()
      await review().getByRole('button', {name: '批准本卡'}).click()
      await review().getByText('第 4 / 4 张', {exact: true}).waitFor()
      await review().getByRole('button', {name: '拒绝本卡'}).click()
      const summary = panel.getByRole('group', {name: '本轮确认选择'})
      await summary.getByText('独立笔记：批准', {exact: true}).waitFor()
      await summary.getByText('暂缓笔记：拒绝', {exact: true}).waitFor()
      await summary.getByText('孙悟空｜定妆图位（待补）：修订 · ' + feedback, {exact: true}).waitFor()
      const pending = (await readCanvasChat(canvas.id, query)).turns.find(turn => turn.text === initial)
      assert.ok(pending.proposal.groups.every(group => group.state === 'pending' && !group.reviewed_cards?.length))
      await summary.getByRole('button', {name: '提交本轮确认'}).click()
      const next = await openDecision(approvalTitle, requestArticle('侧面修改等待核对'))
      await showProposalDetails(next)
      await next.getByText('孙悟空｜侧面角色参考', {exact: false}).first().waitFor()
      const history = (await readCanvasChat(canvas.id, query)).turns
      const old = history.find(turn => turn.text === initial)
      const revised = history.find(turn => turn.revises === old.request_id)
      assert.deepEqual(old.proposal.groups.map(group => group.state), ['superseded', 'applied', 'rejected'])
      assert.equal(revised.proposal.groups.length, 1)
      assert.deepEqual(revised.proposal.groups[0].edits.map(edit => edit.card_id),
        old.proposal.groups[0].edits.map(edit => edit.card_id))
      assert.equal(history.filter(turn => turn.confirmation_submission).length, 1)
      const before = (await (await fetch(canvasUrl)).json()).data
      assert.ok(before.document.cards.some(card => card.text === '独立笔记已写入'))
      assert.ok(!before.document.cards.some(card => card.text === '这张笔记应被拒绝'))
      const stale = await fetch(api + '/api/v1/studio/chat/sessions/canvas/' + canvas.id
        + '/proposals/' + old.request_id + query, {
        method: 'POST', headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({action: 'approve', decision_id: 'stale-text-approval',
          expected_revision: before.revision, group_ids: [old.proposal.groups[0].id]}),
      })
      assert.equal(stale.status, 409)
      if (textApproval) await sendApprovalText('同意全部')
      else await decideProposal(next)
      const result = panel.getByRole('status', {name: '画布执行结果'})
      await result.getByText(/已写入 3 张/).waitFor()
      assert.equal(await result.count(), 1)
      const actual = (await (await fetch(canvasUrl)).json()).data.document
      assert.ok(actual.cards.some(card => card.name === '孙悟空｜侧面角色参考'))
      assert.ok(actual.edges.some(edge => edge.target_card === revised.revises_card_id))
      if (textApproval) {
        for (const request of ['关联卡审批验收 待审批 A', '关联卡审批验收 待审批 B']) {
          await sendApprovalText(request)
          await decisionEntry(approvalTitle, requestArticle(request)).waitFor()
        }
        await sendApprovalText('确认')
        await panel.getByText('有多份待审批建议，请先勾选要确认的建议，或使用该建议的确认按钮。', {exact: true}).waitFor()
        const pendingHistory = (await readCanvasChat(canvas.id, query)).turns.filter(turn => turn.text?.startsWith('关联卡审批验收 待审批'))
        assert.equal(pendingHistory.length, 2)
        assert.ok(pendingHistory.every(turn => turn.proposal.groups.every(group => group.state === 'pending')))
      }
    }
    console.log(textApproval ? 'Verified visible text approval scope across both canvases.'
      : 'Verified per-card revision, preserved review and connection across both canvases.')
  } else if (process.env.CANVAS_ASSISTANT_DEPENDENT_CARD_REVIEW_ONLY) {
    for (const [index, canvas] of [free, scene].entries()) {
      const path = base + (canvas.project_id ? storyboardCanvasPath(canvas) : '/canvases/' + canvas.id)
      const canvasUrl = canvas.project_id ? storyboardCanvasApi(canvasApi, canvas.id) : canvasApi + '/' + canvas.id
      const modelUrl = canvas.project_id ? storyboardCanvasApi(canvasApi, canvas.id, '/assistant/model', canvas.project_id)
        : canvasApi + '/' + canvas.id + '/assistant/model'
      const updatedModel = await fetch(modelUrl, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model_id: 'browser-tool-model' }),
      })
      assert.ok(updatedModel.ok, await updatedModel.clone().text())
      const query = canvas.project_id ? '?project_id=' + canvas.project_id : ''
      const readDocument = async () => (await (await fetch(canvasUrl)).json()).data.document
      const before = await readDocument()
      await page.goto(path)
      await open()
      const request = '关联卡审批验收'
      await panel.getByRole('textbox', { name: '给画布助手发消息' }).fill(request)
      await panel.getByRole('button', { name: '发送消息' }).click()
      const proposal = await openDecision(approvalTitle, panel.getByRole('article').filter({ hasText: request }).last())
      const button = name => proposal.getByRole('button', { name, exact: true })
      const snapshot = async () => (await readCanvasChat(canvas.id, query)).turns.find(turn => turn.text === request)
      await showProposalDetails(proposal)
      const linkedGroup = proposal.getByRole('checkbox', { name: '孙悟空｜定妆图位（待补）', exact: true })
      await linkedGroup.check()
      await button('拒绝所选').click()
      await confirmationSummary.getByText(/整组影响范围.*孙悟空｜角色参考.*图片内容卡 → 孙悟空｜角色参考/).waitFor()
      assert.equal((await snapshot()).approval_audit, null)
      await page.reload()
      await open()
      await confirmationSummary.getByText(/整组影响范围.*孙悟空｜角色参考/).waitFor()
      await confirmationSummary.getByRole('button', { name: '返回修改' }).click()
      await showProposalDetails(proposal)
      assert.ok(await linkedGroup.isChecked())
      await linkedGroup.uncheck()
      await button('逐卡审批').click()
      await proposal.getByText('第 1 / 3 张', { exact: true }).waitFor()
      await proposal.getByText('关联卡片共用整组选择，统一提交后处理。', { exact: true }).waitFor()
      await button('批准本卡').click()
      await proposal.getByText('第 2 / 3 张', { exact: true }).waitFor()
      await proposal.getByText('已选批准', { exact: true }).waitFor()
      assert.deepEqual(await readDocument(), before)
      assert.equal((await snapshot()).approval_audit, null)
      await button('拒绝本卡').click()
      const impact = proposal.getByRole('group', { name: '拒绝影响' })
      await impact.getByText('孙悟空｜角色参考', { exact: false }).last().waitFor()
      await impact.getByText('图片内容卡 → 孙悟空｜角色参考', { exact: false }).waitFor()
      if (index === 0) {
        await button('取消').click()
        await button('继续核对').click()
      } else await button('确认拒绝').click()
      await proposal.getByText('第 3 / 3 张', { exact: true }).waitFor()
      await button('批准本卡').click()
      const summary = panel.getByRole('group', {name: '本轮确认选择'})
      await summary.getByText(index === 0 ? '孙悟空｜定妆图位（待补）：批准' : '孙悟空｜定妆图位（待补）：拒绝',
        { exact: true }).waitFor()
      assert.deepEqual(await readDocument(), before)
      let turn = await snapshot()
      assert.ok(turn.proposal.groups.every(group => group.state === 'pending' && !group.reviewed_cards?.length))
      await summary.getByRole('button', {name: '提交本轮确认'}).click()
      await panel.getByRole('status', {name: '画布执行结果'}).getByText(
        index === 0 ? '已写入 3 张' : '已写入 1 张 · 已拒绝 2 张', {exact: true}).waitFor()
      const afterGroup = await readDocument()
      assert.equal(afterGroup.cards.length, before.cards.length + (index === 0 ? 3 : 1))
      assert.equal(afterGroup.edges.length, before.edges.length + (index === 0 ? 1 : 0))
      turn = await snapshot()
      assert.deepEqual(turn.proposal.groups.map(group => group.state), [index === 0 ? 'applied' : 'rejected', 'applied'])
      assert.ok(afterGroup.cards.some(card => card.text === '独立笔记已写入'))
      const previous = (await (await fetch(canvasUrl)).json()).data
      const seeded = await fetch(canvasUrl, {method: 'PUT', headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({request_id: 'mixed-same-card-seed', expected_revision: previous.revision,
          document: {...previous.document, cards: [...previous.document.cards,
            {id: 'shared-field-review', type: 'content.text', text: '原正文'}]}})})
      assert.ok(seeded.ok, await seeded.text())
      await page.reload()
      await open()
      const sameCard = '独立字段组审批验收，请修改正文和卡名'
      await panel.getByRole('textbox', {name: '给画布助手发消息'}).fill(sameCard)
      await panel.getByRole('button', {name: '发送消息'}).click()
      const fields = await openDecision(approvalTitle, panel.getByRole('article').filter({hasText: sameCard}).last())
      await fields.getByRole('button', {name: '逐卡审批'}).click()
      await fields.getByText('第 1 / 1 张', {exact: true}).waitFor()
      const bodyReview = fields.getByRole('group', {name: '正文独立组'})
      const titleReview = fields.getByRole('group', {name: '名称独立组'})
      await bodyReview.getByRole('button', {name: '修订本卡'}).click()
      await fields.getByRole('textbox', {name: '本卡修订意见'}).fill('保留相同组的修订说明')
      await fields.getByRole('button', {name: '提交修订意见'}).click()
      assert.equal(await fields.getByText('第 1 / 1 张', {exact: true}).count(), 1)
      await titleReview.getByRole('button', {name: '拒绝本卡'}).click()
      await summary.getByText('正文独立组：修订 · 保留相同组的修订说明', {exact: true}).waitFor()
      async function changeText(requestId, value) {
        const current = (await (await fetch(canvasUrl)).json()).data
        const response = await fetch(canvasUrl, {method: 'PUT', headers: {'Content-Type': 'application/json'},
          body: JSON.stringify({request_id: requestId, expected_revision: current.revision,
            document: {...current.document, cards: current.document.cards.map(card =>
              card.id === 'shared-field-review' ? {...card, text: value} : card)}})})
        assert.ok(response.ok, await response.text())
      }
      await changeText('mixed-same-card-external-edit', '画布已经改过的正文')
      await page.reload()
      await open()
      await fields.getByText('第 1 / 1 张', {exact: true}).waitFor()
      await titleReview.getByText('已选拒绝', {exact: true}).waitFor()
      assert.equal(await bodyReview.getByText('已选修订', {exact: true}).count(), 0)
      assert.equal(await summary.count(), 0)
      await bodyReview.getByRole('button', {name: '修订本卡'}).click()
      assert.equal(await fields.getByRole('textbox', {name: '本卡修订意见'}).inputValue(), '保留相同组的修订说明')
      await fields.getByRole('button', {name: '取消修订'}).click()
      await changeText('mixed-same-card-external-restore', '原正文')
      await page.reload()
      await open()
      await bodyReview.getByRole('button', {name: '批准本卡'}).click()
      await summary.getByText('正文独立组：批准', {exact: true}).waitFor()
      await summary.getByText('名称独立组：拒绝', {exact: true}).waitFor()
      await summary.getByRole('button', {name: '提交本轮确认'}).click()
      await panel.getByRole('article').filter({hasText: sameCard}).last()
        .getByRole('status', {name: '画布执行结果'}).getByText('已写入 1 张 · 已拒绝 1 张', {exact: true}).waitFor()
      const fieldDocument = await readDocument()
      assert.equal(fieldDocument.cards.find(card => card.id === 'shared-field-review').text, '批次批准的正文')
      assert.ok(!Object.values(fieldDocument.display_titles ?? {}).includes('批次拒绝的卡名'))
    }
    console.log('Verified dependent cards, shared choices, rejection impact and atomic batch writes across both canvas kinds.')
  } else if (process.env.CANVAS_ASSISTANT_CONFLICT_ONLY || process.env.CANVAS_ASSISTANT_CONFLICT_RETRY_ONLY ||
    process.env.CANVAS_ASSISTANT_CONFLICT_PREVIEW_ALL_ONLY || abandonConflicts) {
    const previewAll = process.env.CANVAS_ASSISTANT_CONFLICT_PREVIEW_ALL_ONLY
    const retryConflicts = process.env.CANVAS_ASSISTANT_CONFLICT_RETRY_ONLY || previewAll
    for (const canvas of [free, scene]) {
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
      { id: 'linked-model', type: 'model.text' }, ...(abandonConflicts ? [{ id: 'revised-model', type: 'model.text' }] : [])],
      display_titles: { ...canvas.document.display_titles,
        'card:conflict-2': '构图卡 2', 'card:conflict-3': '构图卡 3', 'card:conflict-4': '构图卡 4',
        'card:linked-reference': '关联参考卡', 'card:linked-model': '关联模型卡',
        ...(abandonConflicts ? { 'card:revised-model': '修订模型卡' } : {}),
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
      await open()
      const projectQuery = canvas.project_id ? '?project_id=' + canvas.project_id : ''
      const response = await writeJson(api + '/api/v1/studio/chat/sessions/canvas/' + canvas.id + '/turns' + projectQuery, 'POST', {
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
      assert.equal(original.groups.length, retryConflicts ? 4 : 5)
      const modified = await writeJson(canvasUrl(''), 'PUT', {
        request_id: 'conflict-edit', expected_revision: revision,
        document: { ...draft, edges: draft.edges.filter(edge => edge.id !== 'edge-from-removed-card'),
          input_order: canvas.document.input_order,
          display_titles: retryConflicts ? draft.display_titles : {
          ...draft.display_titles, 'card:conflict-2': '手动卡名 2',
        }, cards: draft.cards.filter(card => retryConflicts || card.id !== 'conflict-4').map(card =>
          (['conflict-2', 'conflict-3', 'conflict-4'].includes(card.id) || previewAll && card.id === 'conflict-1')
            ? { ...card, text: '手动构图 ' + card.id.at(-1) } : card) },
      })
      assert.ok(modified.ok, await modified.clone().text())
      const decision = await writeJson(canvasUrl('/assistant/proposals/four-conflicts'), 'POST', {
        action: 'approve', expected_revision: revision, decision_id: 'conflict-approve',
        group_ids: original.groups.map(group => group.id),
      })
      assert.ok(decision.ok, await decision.clone().text())
      assert.equal((await decision.json()).data.conflicts.length, abandonConflicts ? 5 : retryConflicts && !previewAll ? 3 : 4)
      if (abandonConflicts) {
        const source = (await readCanvasChat(canvas.id, projectQuery)).turns.find(turn => turn.request_id === 'four-conflicts')
        const sourceDecisions = new Map(source.approval_audit.filter(audit => audit.outcome === 'conflict')
          .map(audit => [audit.group_ids[0], audit.decision_id]))
        const before = (await (await fetch(canvasUrl(''))).json()).data
        const [writingGroup, pendingGroup] = [original.groups[1], original.groups[3]]
        const revised = await writeJson(canvasUrl('/assistant/proposals/four-conflicts'), 'POST', {
          action: 'resolve_conflicts', decision_id: 'revise-before-abandon', expected_revision: before.revision,
          confirmation_text: '修订第三组', conflict_choices: [{
            source_id: source.request_id, group_id: pendingGroup.id, decision_id: sourceDecisions.get(pendingGroup.id),
            action: 'revise', card_id: 'conflict-3', feedback: '把第三组连到修订模型卡',
          }],
        })
        assert.ok(revised.ok, await revised.clone().text())
        const preview = await writeJson(canvasUrl('/assistant/proposals/four-conflicts'), 'POST', {
          action: 'repreview_conflicts', decision_id: 'pending-for-abandon', expected_revision: before.revision,
          confirmation_text: '先重新预演第二组和第四组', conflict_choices: [writingGroup, pendingGroup].map(group => ({
            source_id: source.request_id, group_id: group.id, decision_id: sourceDecisions.get(group.id), action: 'repreview',
          })),
        })
        assert.ok(preview.ok, await preview.clone().text())
        const previewTurns = (await readCanvasChat(canvas.id, projectQuery)).turns.filter(turn => turn.conflict_retry)
        const writingVersion = previewTurns.find(turn => turn.conflict_retry.group_id === writingGroup.id)
        const pendingVersion = previewTurns.find(turn => turn.conflict_retry.group_id === pendingGroup.id)
        assert.ok(pendingVersion?.proposal.groups[0].edits.some(edit => edit.target.target_card === 'revised-model'))
        const approve = (version, id) => writeJson(canvasUrl('/assistant/proposals/' + version.request_id), 'POST', {
          action: 'approve', decision_id: id, expected_revision: before.revision, group_ids: [version.proposal.groups[0].id],
        })
        await writeFile(approvalGate, '')
        const writing = approve(writingVersion, 'signed-before-abandon')
        let savedRevision
        try {
          const writingAudit = async () => (await readCanvasChat(canvas.id, projectQuery)).turns
            .find(turn => turn.request_id === writingVersion.request_id).approval_audit ?? []
          for (let attempt = 0; attempt < 40 && !(await writingAudit()).length; attempt++) await delay(125)
          assert.deepEqual((await writingAudit()).map(entry => entry.outcome), ['approved'])
          const edited = await writeJson(canvasUrl(''), 'PUT', {
            request_id: 'change-signed-conflict', expected_revision: before.revision,
            document: { ...before.document, cards: before.document.cards.map(card => card.id === 'conflict-2'
              ? { ...card, text: '已批准后再次修改' } : card) },
          })
          assert.ok(edited.ok, await edited.clone().text())
          savedRevision = (await edited.json()).data.revision
          await page.reload()
          await open()
          const result = panel.getByRole('status', { name: '画布执行结果' })
          await result.getByText(/已写入 1 张.*已批准，正在写入/).waitFor()
          const conflict = await openDecision(conflictTitle)
          const previewApproval = panel.getByRole('region', { name: '重新预演审批' })
          await previewApproval.waitFor()
          await conflict.getByRole('button', { name: '放弃剩余改动', exact: true }).click()
          const summary = panel.getByRole('group', { name: '本轮确认选择' })
          await summary.getByText(/独立改名.*放弃/).waitFor()
          await summary.getByText(/构图 3.*放弃/).waitFor()
          await summary.getByText(/构图卡 3 → 修订模型卡/).waitFor()
          await summary.getByText(/构图卡 4 → 关联模型卡/).waitFor()
          await summary.getByText(/关联参考卡 → 关联模型卡/).waitFor()
          assert.equal(await summary.getByText(/ · 构图 2：/).count(), 0)
          assert.equal((await (await fetch(canvasUrl(''))).json()).data.revision, savedRevision)
          await summary.getByRole('button', { name: '提交本轮确认' }).click()
          await result.getByText(/已写入 1 张.*3 张已放弃，保留画布当前值.*已批准，正在写入/).waitFor()
          await previewApproval.waitFor({ state: 'hidden' })
          const late = await approve(pendingVersion, 'late-approval-after-abandon')
          assert.equal(late.status, 409, await late.text())
        } finally {
          await rm(approvalGate, { force: true })
        }
        const originalReceipt = await writing
        assert.ok(originalReceipt.ok, await originalReceipt.clone().text())
        assert.equal((await originalReceipt.json()).data.conflicts.length, 1)
        await page.reload()
        await open()
        const result = panel.getByRole('status', { name: '画布执行结果' })
        await result.getByText(/已写入 1 张.*1 张待处理冲突.*3 张已放弃，保留画布当前值/).waitFor()
        const conflict = await openDecision(conflictTitle)
        await conflict.getByRole('button', { name: '放弃剩余改动', exact: true }).click()
        const summary = panel.getByRole('group', { name: '本轮确认选择' })
        await summary.getByRole('button', { name: '提交本轮确认' }).click()
        await conflict.waitFor({ state: 'hidden' })
        await result.getByText('已写入 1 张 · 3 张已放弃，保留画布当前值', { exact: true }).waitFor()
        await result.getByText('查看详情', { exact: true }).click()
        assert.equal(await result.getByText('已放弃，保留画布当前值', { exact: true }).count(), 4)
        const final = (await (await fetch(canvasUrl(''))).json()).data
        assert.equal(final.revision, savedRevision)
        assert.deepEqual(final.document.cards.filter(card => card.id.startsWith('conflict-')).map(card => card.text),
          ['建议构图 1', '已批准后再次修改', '手动构图 3'])
        continue
      }
      if (previewAll) {
        const before = (await (await fetch(canvasUrl(''))).json()).data
        const source = (await readCanvasChat(canvas.id, projectQuery)).turns.find(turn => turn.request_id === 'four-conflicts')
        const sourceDecisions = new Map(source.approval_audit.filter(audit => audit.outcome === 'conflict')
          .map(audit => [audit.group_ids[0], audit.decision_id]))
        const previewed = await writeJson(canvasUrl('/assistant/proposals/four-conflicts'), 'POST', {
          action: 'resolve_conflicts', decision_id: 'seed-pending-previews', expected_revision: before.revision,
          confirmation_text: '先重新预演三个改动组', conflict_choices: original.groups.slice(0, 3).map(group => ({
            source_id: source.request_id, group_id: group.id, decision_id: sourceDecisions.get(group.id), action: 'repreview',
          })),
        })
        assert.ok(previewed.ok, await previewed.clone().text())
        const prior = new Map((await readCanvasChat(canvas.id, projectQuery)).turns.filter(turn => turn.conflict_retry)
          .map(turn => [turn.conflict_retry.group_id, turn]))
        assert.equal(prior.size, 3)
        const latest = await writeJson(canvasUrl(''), 'PUT', {
          request_id: 'preview-group-changed', expected_revision: before.revision,
          document: { ...before.document, cards: before.document.cards.filter(card => card.id !== 'conflict-3')
            .map(card => card.id === 'conflict-2' ? { ...card, text: '构图 2 再次修改' }
              : card.id === 'conflict-4' ? { ...card, text: '建议构图 4' } : card) },
        })
        assert.ok(latest.ok, await latest.clone().text())
        const savedRevision = (await latest.json()).data.revision
        await page.reload()
        await open()
        const conflict = await openDecision(conflictTitle)
        await decisionEntry(approvalTitle, panel.locator(`[data-assistant-turn="${prior.get(original.groups[0].id).request_id}"]`)).waitFor()
        await conflict.getByRole('button', { name: '全部重新预演' }).click()
        const summary = panel.getByRole('group', { name: '本轮确认选择' })
        for (const number of [2, 3, 4]) await summary.getByText(new RegExp(`构图卡 ${number}.*重新预演`)).waitFor()
        await summary.getByRole('button', { name: '提交本轮确认' }).click()
        const previewEntry = panel.getByRole('region', { name: '重新预演审批' })
        await previewEntry.waitFor()
        assert.equal(await previewEntry.count(), 1)
        const approval = await openDecision(approvalTitle, previewEntry)
        assert.equal(await panel.getByRole('region', { name: '修改建议', exact: true }).count(), 1)
        await showProposalDetails(approval)
        await approval.getByText('建议构图 1', { exact: true }).waitFor()
        await approval.getByText('查看差异', { exact: true }).last().click()
        await approval.getByText('构图 2 再次修改', { exact: true }).waitFor()
        await approval.getByText('建议构图 2', { exact: true }).waitFor()
        assert.equal(await approval.getByText('建议构图 4', { exact: true }).count(), 0)
        const updatedHistory = (await readCanvasChat(canvas.id, projectQuery)).turns
        const bulkTurn = updatedHistory.find(turn => turn.conflict_preview_versions?.length)
        assert.equal(bulkTurn.conflict_preview_versions[0], prior.get(original.groups[0].id).request_id)
        assert.notEqual(bulkTurn.conflict_preview_versions[1], prior.get(original.groups[1].id).request_id)
        for (const group of original.groups.slice(1, 3)) {
          const older = prior.get(group.id)
          assert.equal(updatedHistory.find(turn => turn.request_id === older.request_id).proposal.state, 'superseded')
          const obsolete = await writeJson(canvasUrl('/assistant/proposals/' + older.request_id), 'POST', {
            action: 'approve', expected_revision: savedRevision, decision_id: 'try-old-' + group.id,
            group_ids: [older.proposal.groups[0].id],
          })
          assert.equal(obsolete.status, 409)
        }
        const result = panel.getByRole('status', { name: '画布执行结果' })
        await result.getByText(/1 张当前已符合建议/).waitFor()
        const unread = (await (await fetch(canvasUrl(''))).json()).data
        assert.equal(unread.revision, savedRevision)
        await approval.getByRole('button', { name: '逐卡审批' }).click()
        const composer = panel.getByRole('textbox', { name: '给画布助手发消息' })
        await composer.fill('确认')
        await composer.press('Enter')
        await approval.getByText('第 2 / 2 张', { exact: true }).waitFor()
        const afterText = (await readCanvasChat(canvas.id, projectQuery)).turns
        assert.equal(afterText.filter(turn => turn.confirmation_submission).length,
          updatedHistory.filter(turn => turn.confirmation_submission).length)
        assert.equal((await (await fetch(canvasUrl(''))).json()).data.revision, savedRevision)
        await approval.getByRole('button', { name: '返回总览' }).click()
        await openDecision(conflictTitle)
        await conflict.getByRole('button', { name: '逐卡处理' }).click()
        await conflict.getByText('改动目标或来源已变化，请重新预演', { exact: true }).waitFor()
        await conflict.getByRole('button', { name: '重新预演此组' }).click()
        assert.equal(await summary.getByRole('listitem').count(), 1)
        await summary.getByText(/构图卡 3.*重新预演/).waitFor()
        await summary.getByRole('button', { name: '提交本轮确认' }).click()
        await summary.waitFor({ state: 'hidden' })
        const scoped = (await readCanvasChat(canvas.id, projectQuery)).turns
        assert.deepEqual(scoped.findLast(turn => turn.confirmation_issues?.length).confirmation_issues.map(issue => issue.group_id),
          [original.groups[2].id])
        for (const id of bulkTurn.conflict_preview_versions) {
          assert.equal(scoped.find(turn => turn.request_id === id).proposal.state, 'pending')
        }
        await openDecision(approvalTitle, previewEntry)
        const settled = page.waitForRequest(request => request.method() === 'POST'
          && decodeURIComponent(new URL(request.url()).pathname).endsWith('/assistant/proposals/' + bulkTurn.request_id))
        await decideProposal(approval)
        const approvalBody = (await settled).postDataJSON()
        assert.equal(approvalBody.group_ids ?? null, null)
        assert.deepEqual(approvalBody.confirmation_version_choices.map(choice => choice.source_id), bulkTurn.conflict_preview_versions)
        await result.getByText(/已写入 2 张/).waitFor()
        const final = (await (await fetch(canvasUrl(''))).json()).data
        assert.equal(final.revision, savedRevision + 2)
        assert.deepEqual(final.document.cards.filter(card => card.id.startsWith('conflict-')).map(card => card.text),
          ['建议构图 1', '建议构图 2', '建议构图 4'])
        await page.getByRole('button', { name: '撤销操作', exact: true }).click()
        await result.getByText(/2 张曾写入，后已撤销/).waitFor()
        await page.getByRole('status', { name: '画布保存状态' }).getByText('已保存', { exact: true }).waitFor()
        const restored = (await (await fetch(canvasUrl(''))).json()).data
        assert.equal(restored.revision, savedRevision + 3)
        assert.deepEqual(restored.document.cards.filter(card => card.id.startsWith('conflict-')).map(card => card.text),
          ['手动构图 1', '构图 2 再次修改', '建议构图 4'])
        await page.reload()
        await open()
        assert.equal(await panel.getByRole('region', { name: '重新预演审批' }).count(), 0)
        await panel.getByRole('status', { name: '画布执行结果' }).getByText(/1 张当前已符合建议/).waitFor()
        continue
      }
      await page.reload()
      await open()
      const result = panel.getByRole('status', { name: '画布执行结果' })
      await result.getByText('已写入 1 张 · 3 张待处理冲突', { exact: true }).waitFor()
      const card = await openDecision(conflictTitle)
      assert.equal(await card.count(), 1)
      const totalReviewCards = retryConflicts ? 3 : 4
      await card.getByText(`${totalReviewCards} 张卡待处理`, { exact: true }).waitFor()
      await card.getByText(`其余 ${totalReviewCards - 2} 张`, { exact: true }).waitFor()
      const checkProgress = number => card.getByText(`第 ${number} / ${totalReviewCards} 张`, { exact: true }).waitFor()
      assert.equal(await card.getByText('原始构图 2', { exact: true }).count(), 0)
      const overview = card.getByRole('button', { name: '返回总览' })
      const showConflicts = card.getByText('查看冲突明细', { exact: true })
      await showConflicts.click()
      const fourthCard = card.getByRole('button', { name: '构图卡 4 待处理', exact: true })
      await fourthCard.press('Enter')
      await checkProgress(3)
      assert.equal(await card.locator('h4:focus').textContent(), '构图卡 4')
      if (!retryConflicts) {
        await card.getByText('已删除', { exact: true }).waitFor()
        await card.getByText('关联参考卡 → 关联模型卡', { exact: true }).waitFor()
        const removedEdge = card.getByText('构图卡 4 → 关联模型卡', { exact: true })
        await removedEdge.waitFor()
        await removedEdge.locator('..').getByText('· text → text', { exact: true }).waitFor()
        await card.getByRole('button', { name: '整组保留当前值' }).waitFor()
      }
      await overview.press('Enter')
      assert.ok(await fourthCard.evaluate(element => element === document.activeElement))
      await card.getByRole('button', { name: '逐卡处理', exact: true }).press('Enter')
      await checkProgress(1)
      if (!retryConflicts) await verifyDecisionPalettes(card, canvas.project_id ? 'storyboard-conflicts' : 'free-conflicts', 1440)
      await card.getByText('原始构图 2', { exact: true }).waitFor()
      await card.getByText('手动构图 2', { exact: true }).waitFor()
      await card.getByText('建议构图 2', { exact: true }).waitFor()
      assert.equal(await card.getByText('手动构图 3', { exact: true }).count(), 0)
      const keep = card.getByRole('button', { name: '保留当前值', exact: true })
      const retry = card.getByRole('button', { name: '仍采用建议值', exact: true })
      const batch = panel.getByRole('group', { name: '本轮确认选择' })
      const submit = batch.getByRole('button', { name: '提交本轮确认', exact: true })
      const showCard = async name => {
        await openDecision(conflictTitle)
        if (await overview.isVisible()) await overview.click()
        if (!await showConflicts.evaluate(element => element.parentElement.open)) await showConflicts.click()
        await card.getByRole('button', { name, exact: true }).press('Enter')
      }
      const readHistory = () => readCanvasChat(canvas.id, projectQuery)
      const seedUnrelatedApproval = async () => {
        const current = (await (await fetch(canvasUrl(''))).json()).data
        const unrelated = await writeJson(api + '/api/v1/studio/chat/sessions/canvas/' + canvas.id + '/turns' + projectQuery, 'POST', {
          request_id: 'unrelated-pending', text: '独立待审批验收', stream_reply: true,
          context: { draft: current.document, revision: current.revision, scope: 'canvas' },
        })
        assert.equal(unrelated.status, 202, await unrelated.clone().text())
        const approvalArticle = panel.locator('[data-assistant-turn="unrelated-pending"]')
        await decisionEntry(approvalTitle, approvalArticle).waitFor()
        return { approvalArticle, revision: current.revision }
      }
      const approvalArticle = turn => panel.locator(`[data-assistant-turn="${turn.request_id}"]`)
      const approvalFor = turn => openDecision(approvalTitle, approvalArticle(turn))
      if (retryConflicts) await keep.click()
      else {
        const textGroup = card.locator('.canvas-assistant-conflicts > section').filter({ hasText: '建议构图 2' })
        const titleGroup = card.locator('.canvas-assistant-conflicts > section').filter({ hasText: '建议卡名 2' })
        await textGroup.getByRole('button', { name: '输入修订意见' }).click()
        await textGroup.getByRole('textbox', { name: '修订意见' }).fill('尚未提交的修订意见')
        await textGroup.getByRole('button', { name: '保留当前值', exact: true }).click()
        await checkProgress(1)
        await titleGroup.getByRole('button', { name: '保留当前值', exact: true }).click()
      }
      await checkProgress(2)
      assert.equal(await card.locator('h4:focus').textContent(), '构图卡 3')
      const beforeSubmission = (await readHistory()).turns.find(turn => turn.request_id === 'four-conflicts')
      assert.equal(beforeSubmission.approval_audit.some(audit => audit.kept_current), false)
      if (!retryConflicts) {
        await page.reload()
        await open()
        await checkProgress(2)
      }
      if (retryConflicts) {
        const { revision } = await seedUnrelatedApproval()
        const composer = panel.getByRole('textbox', { name: '给画布助手发消息' })
        await composer.fill('确认')
        await composer.press('Enter')
        await checkProgress(3)
        assert.equal((await (await fetch(canvasUrl(''))).json()).data.revision, revision)
        const afterText = (await readHistory()).turns
        assert.equal(afterText.find(turn => turn.request_id === 'unrelated-pending').proposal.state, 'pending')
        assert.equal(afterText.filter(turn => turn.confirmation_submission || turn.conflict_retry).length, 0)
      } else await keep.click()
      await checkProgress(3)
      if (retryConflicts) await retry.click()
      else {
        await card.getByRole('button', { name: '整组保留当前值' }).click()
        await checkProgress(4)
        assert.equal(await card.locator('h4:focus').textContent(), '关联参考卡')
        await card.getByText('已选择 保留当前值', { exact: true }).waitFor()
        await card.getByRole('button', { name: '继续核对' }).click()
      }
      await submit.waitFor()
      assert.ok(await submit.evaluate(button => button === document.activeElement))
      await batch.getByText(/构图卡 3 · 构图 3：/).waitFor()
      assert.equal((await readHistory()).turns.filter(turn => turn.confirmation_submission || turn.conflict_retry).length, 0)
      assert.equal((await (await fetch(canvasUrl(''))).json()).data.document.cards.find(item => item.id === 'conflict-3').text, '手动构图 3')
      if (!retryConflicts) {
        await page.reload()
        await open()
        await submit.waitFor()
        await batch.getByText(/构图卡 3 · 构图 3：/).waitFor()
        const conflictBatchPath = '**/chat/sessions/canvas/*/proposals/four-conflicts*'
        await page.route(conflictBatchPath, route => route.abort('failed'), { times: 1 })
        await submit.click()
        await batch.getByRole('alert').waitFor()
        await page.reload()
        await open()
        const staleRetry = batch.getByRole('button', { name: '重试本轮确认', exact: true })
        await page.route(conflictBatchPath, route => route.fulfill({ status: 409 }), { times: 1 })
        await staleRetry.click()
        await batch.waitFor({ state: 'hidden' })
        await panel.getByText('未能完成审批，请核对画布状态后重试。', { exact: true }).waitFor()
        assert.equal((await readHistory()).turns.filter(turn => turn.confirmation_submission).length, 0)
        const { approvalArticle: unrelatedArticle } = await seedUnrelatedApproval()
        const unrelatedApproval = await openDecision(approvalTitle, unrelatedArticle)
        await unrelatedApproval.getByRole('button', { name: '逐卡审批' }).click()
        await unrelatedApproval.getByRole('button', { name: '批准本卡' }).click()
        await batch.getByText('独立待审批：批准', { exact: true }).waitFor()
        await batch.getByRole('button', { name: '返回修改' }).click()
        await unrelatedApproval.getByRole('button', { name: '返回总览' }).click()
        await showCard('手动卡名 2 已选择')
        assert.equal(await card.getByRole('textbox', { name: '修订意见' }).inputValue(), '尚未提交的修订意见')
        await card.getByRole('button', { name: '继续核对' }).click()
        let originalBody
        await page.route(conflictBatchPath, async route => {
          originalBody = route.request().postDataJSON()
          const processed = await route.fetch()
          assert.ok(processed.ok(), await processed.text())
          await route.abort('failed')
        }, { times: 1 })
        await submit.click()
        await batch.getByRole('alert').waitFor()
        assert.equal((await readHistory()).turns.filter(turn => turn.confirmation_submission).length, 1)
        await page.reload()
        await open()
        const retrySubmission = batch.getByRole('button', { name: '重试本轮确认', exact: true })
        await retrySubmission.waitFor()
        const submittedAgain = page.waitForRequest(request => request.method() === 'POST'
          && request.url().includes('/proposals/four-conflicts'))
        await retrySubmission.click()
        assert.deepEqual((await submittedAgain).postDataJSON(), originalBody)
      } else {
        await submit.click()
      }
      await batch.waitFor({ state: 'hidden' })
      const submitted = (await readHistory()).turns.filter(turn => turn.confirmation_submission)
      assert.equal(submitted.length, 1)
      const summaryTurn = panel.locator(`[data-assistant-turn="${submitted[0].request_id}"]`)
      await summaryTurn.getByText(/构图卡 3 · 构图 3：/).waitFor()

      if (retryConflicts) {
        const replays = (await readHistory()).turns.filter(turn => turn.conflict_retry)
        assert.equal(replays.length, 2)
        assert.ok(replays.every(turn => turn.confirmation_child))
        const source = replays.find(turn => turn.conflict_retry.group_id === '3')
        const sourceRetry = replays.find(turn => turn.conflict_retry.group_id === '4')
        const approval = activeDecision(approvalTitle)
        await showCard('构图卡 3 待重新批准')
        const openReapproval = card.getByRole('button', { name: '查看新差异' })
        await openReapproval.click()
        await approval.getByText('手动构图 3', { exact: true }).waitFor()
        await approval.getByText('建议构图 3', { exact: true }).waitFor()
        assert.equal(await decisionEntry(approvalTitle, approvalArticle(source)).getAttribute('aria-expanded'), 'true')
        await approval.getByRole('button', { name: '逐卡审批', exact: true }).press('Enter')
        await showCard('构图卡 3 待重新批准')
        await openReapproval.press('Enter')
        assert.equal(await approval.locator('[data-approval-review-heading]:focus').textContent(), '构图卡 3')
        await approval.getByRole('button', { name: '返回总览', exact: true }).press('Enter')
        const stalePath = canvasUrl('/assistant/proposals/' + source.request_id)
        const approvalPath = new URL(stalePath).pathname
        const isApprovalRequest = url => new URL(url).pathname === approvalPath
        let releaseDecision
        const held = new Promise(resolve => { releaseDecision = resolve })
        await page.route(isApprovalRequest, async route => {
          await held
          await route.continue()
        }, { times: 1 })
        const sent = page.waitForRequest(request => request.method() === 'POST' && isApprovalRequest(request.url()))
        await decideProposal(approval)
        const retryDecision = (await sent).postDataJSON()
        const beforeRace = (await (await fetch(canvasUrl(''))).json()).data
        const concurrent = await writeJson(canvasUrl(''), 'PUT', {
          request_id: 'edit-after-retry-preview', expected_revision: beforeRace.revision,
          document: { ...beforeRace.document, cards: beforeRace.document.cards.map(item =>
            item.id === 'conflict-3' ? { ...item, text: '更新后的手动构图 3' } : item) },
        })
        assert.ok(concurrent.ok, await concurrent.clone().text())
        const browserReceipt = page.waitForResponse(response => isApprovalRequest(response.url()))
        releaseDecision()
        assert.equal((await (await browserReceipt).json()).data.conflicts[0].current, '更新后的手动构图 3')
        await result.getByText(/已写入 1 张.*1 张待处理冲突.*1 张保留画布当前值/).waitFor()
        await showCard('构图卡 4 待重新批准')
        assert.equal(await card.getByText(/第 .* 张/).count(), 0)
        assert.equal(await card.locator('h4:focus').textContent(), '构图卡 4')
        const receipt = await writeJson(stalePath, 'POST', retryDecision)
        assert.ok(receipt.ok, await receipt.clone().text())
        assert.equal((await receipt.json()).data.conflicts[0].current, '更新后的手动构图 3')
        await showCard('构图卡 3 待处理')
        await card.getByText('更新后的手动构图 3', { exact: true }).waitFor()
        await card.getByText('第 1 / 1 张', { exact: true }).waitFor()
        assert.equal(await card.getByRole('button', { name: '上一张卡' }).count(), 0)
        await retry.click()
        await submit.click()
        await batch.waitFor({ state: 'hidden' })
        const retryOfSource = (await readHistory()).turns.find(turn => turn.conflict_retry?.source_id === source.request_id)
        const currentApproval = await approvalFor(retryOfSource)
        await showProposalDetails(currentApproval)
        await currentApproval.getByText('更新后的手动构图 3', { exact: true }).waitFor()
        await decideProposal(currentApproval)
        await result.getByText(/已写入 2 张.*1 张保留画布当前值/).waitFor()
        const fourthApproval = await approvalFor(sourceRetry)
        await fourthApproval.getByRole('button', { name: '修订建议' }).waitFor()
        const current = (await (await fetch(canvasUrl(''))).json()).data
        const unrelated = await writeJson(api + '/api/v1/studio/chat/sessions/canvas/' + canvas.id + '/turns' + projectQuery, 'POST', {
          request_id: 'wrong-revision-scope', text: '将冲突构图改成侧面，错误范围', stream_reply: true,
          revises: sourceRetry.request_id, context: { draft: current.document, revision: current.revision, scope: 'canvas' },
        })
        assert.equal(unrelated.status, 202, await unrelated.clone().text())
        await panel.getByText('修订需要保留原冲突改动组的操作范围。', { exact: true }).waitFor()
        await decideProposal(fourthApproval, '拒绝全部')
        await showCard('构图卡 4 待处理')
        await card.getByRole('button', { name: '输入修订意见' }).click()
        const notePrefix = '将冲突构图改成侧面' + '长'.repeat(370) + '🎞'.repeat(12)
        const noteEnding = '保留备注末尾'
        const note = notePrefix + '长'.repeat(16000 - notePrefix.length - noteEnding.length) + noteEnding
        await card.getByRole('textbox', { name: '修订意见' }).fill(note)
        await card.getByRole('button', { name: '记录修订意见' }).click()
        await batch.getByText(new RegExp(noteEnding + '$')).waitFor()
        const longSubmission = page.waitForRequest(request => request.method() === 'POST'
          && request.url().includes('/proposals/four-conflicts'))
        await submit.click()
        const longBody = (await longSubmission).postDataJSON()
        assert.equal(longBody.conflict_choices[0].feedback, note)
        assert.ok(Array.from(longBody.confirmation_text).length <= 16000)
        assert.match(longBody.confirmation_text, /部分修订意见过长，已完整提交。$/)
        assert.ok(!/[\uD800-\uDFFF]/u.test(longBody.confirmation_text))
        await batch.waitFor({ state: 'hidden' })
        const revisedTurn = (await readHistory()).turns.findLast(turn => turn.conflict_retry?.group_id === '4' && turn.confirmation_child)
        const revisedApproval = await approvalFor(revisedTurn)
        await showProposalDetails(revisedApproval)
        await revisedApproval.getByText('侧面构图 4', { exact: true }).waitFor()
        await page.reload()
        await open()
        await showProposalDetails(revisedApproval)
        await revisedApproval.getByText('手动构图 4', { exact: true }).waitFor()
        await revisedApproval.getByText('侧面构图 4', { exact: true }).waitFor()
        await decideProposal(revisedApproval)
        await card.waitFor({ state: 'hidden' })
        await result.getByText('已写入 3 张 · 1 张保留画布当前值', { exact: true }).waitFor()
        assert.equal(await result.count(), 1)
        const output = (await (await fetch(canvasUrl(''))).json()).data.document.cards
        assert.deepEqual(output.filter(item => item.id.startsWith('conflict-')).map(item => item.text),
          ['建议构图 1', '手动构图 2', '建议构图 3', '侧面构图 4'])
        await panel.getByRole('textbox', { name: '给画布助手发消息' }).fill('哪张保留了原值')
        await panel.getByRole('button', { name: '发送消息' }).click()
        await panel.getByText('构图 2 保留了手动修改。', { exact: true }).waitFor()
        continue
      }
      await card.waitFor({ state: 'hidden' })
      await result.getByText('已写入 1 张 · 3 张保留画布当前值', { exact: true }).waitFor()
      assert.equal(await result.count(), 1)
      await page.reload()
      await open()
      assert.equal(await batch.count(), 0)
    }
    console.log(abandonConflicts ? 'Verified abandonment, pending version closure and approved execution on both canvas kinds.'
      : 'Verified grouped write conflicts and keep-current recovery on both canvas kinds.')
  } else if (process.env.CANVAS_ASSISTANT_CARD_REVIEW_ONLY) {
    for (const canvas of [free, scene]) {
      const path = base + (canvas.project_id ? storyboardCanvasPath(canvas) : '/canvases/' + canvas.id)
      const canvasUrl = canvas.project_id ? storyboardCanvasApi(canvasApi, canvas.id) : canvasApi + '/' + canvas.id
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
      const proposal = await openDecision(approvalTitle, panel.getByRole('article').filter({ hasText: request }).last())
      await proposal.getByRole('button', { name: '逐卡审批', exact: true }).click({ timeout: 5000 })
      const decide = async step => {
        await proposal.getByText(`第 ${step} / 6 张`, { exact: true }).waitFor()
        await proposal.getByText('逐卡写入 ' + step, { exact: true }).waitFor()
        assert.equal(await proposal.locator('[data-approval-review-heading]').evaluate(
          element => element === document.activeElement), true)
        await proposal.getByRole('button', { name: '批准本卡', exact: true }).click()
      }
      await decide(1)
      await decide(2)
      await proposal.getByText('第 3 / 6 张', { exact: true }).waitFor()
      await proposal.getByRole('button', { name: '修订本卡', exact: true }).click()
      await proposal.getByRole('textbox', { name: '本卡修订意见' }).fill('刷新后保留的构图意见')
      const approvalEntry = decisionEntry(approvalTitle, panel.getByRole('article').filter({ hasText: request }).last())
      await proposal.getByRole('button', { name: '收起确认卡' }).click()
      await proposal.waitFor({ state: 'hidden' })
      assert.ok(await approvalEntry.evaluate(button => button === document.activeElement))
      await approvalEntry.press('Enter')
      await proposal.getByText('第 3 / 6 张', { exact: true }).waitFor()
      assert.equal(await proposal.getByRole('textbox', { name: '本卡修订意见' }).inputValue(), '刷新后保留的构图意见')
      await page.reload()
      await open()
      await proposal.getByText('第 3 / 6 张', { exact: true }).waitFor({ timeout: 3500 })
      assert.equal(await proposal.getByRole('textbox', { name: '本卡修订意见' }).inputValue(), '刷新后保留的构图意见')
      await proposal.getByRole('button', { name: '取消修订', exact: true }).click()
      const query = canvas.project_id ? '?project_id=' + canvas.project_id : ''
      const inspect = async () => (await readCanvasChat(canvas.id, query)).turns.find(item => item.text === request)
      let turn = await inspect()
      assert.deepEqual(turn.proposal.groups.map(group => group.state), Array(6).fill('pending'))
      await proposal.getByRole('button', { name: '返回总览', exact: true }).click()
      assert.equal(await proposal.getByRole('button', { name: '逐卡审批', exact: true }).evaluate(
        element => element === document.activeElement), true)
      await proposal.getByRole('button', { name: '逐卡审批', exact: true }).click()
      for (let step = 3; step <= 6; step += 1) await decide(step)
      const inputSummary = panel.getByRole('group', { name: '本轮确认选择' })
      await inputSummary.getByText('镜头 1：批准', { exact: true }).waitFor()
      await inputSummary.getByText('镜头 6：批准', { exact: true }).waitFor()
      await page.reload()
      await open()
      await inputSummary.getByText('镜头 1：批准', { exact: true }).waitFor()
      await inputSummary.getByText('镜头 6：批准', { exact: true }).waitFor()
      const submit = inputSummary.getByRole('button', { name: '提交本轮确认' })
      assert.equal(await submit.evaluate(element => element === document.activeElement), true)
      await inputSummary.getByRole('button', { name: '返回修改', exact: true }).click()
      await proposal.getByText('第 6 / 6 张', { exact: true }).waitFor()
      await proposal.getByRole('button', { name: '上一张卡', exact: true }).click()
      await decide(5)
      await submit.waitFor()
      assert.equal(await submit.evaluate(element => element === document.activeElement), true)
      await verifyDecisionPalettes(inputSummary, 'confirmation-batch-' + (canvas.project_id ? 'storyboard' : 'free'), 390)
      const readCards = async () => (await (await fetch(canvasUrl)).json()).data.document.cards
        .map(card => card.text).filter(value => value?.startsWith('逐卡写入 ')).sort()
      assert.deepEqual(await readCards(), [])
      turn = await inspect()
      assert.deepEqual(turn.proposal.groups.map(group => group.state), Array(6).fill('pending'))
      const decisionUrl = '**/assistant/proposals/' + turn.request_id + '*'
      let lostDecision
      await page.route(decisionUrl, async route => {
        lostDecision = route.request().postDataJSON()
        const receipt = await route.fetch()
        assert.ok(receipt.ok(), await receipt.text())
        await route.abort('failed')
      }, { times: 1 })
      await submit.click()
      await inputSummary.getByText('未能完成审批，请核对画布状态后重试。', { exact: true }).waitFor()
      assert.ok(lostDecision.decision_id)
      assert.deepEqual(await readCards(), Array.from({ length: 6 }, (_, index) => '逐卡写入 ' + (index + 1)))
      await page.reload()
      const replay = page.waitForRequest(request => request.method() === 'POST'
        && new URL(request.url()).pathname.endsWith('/assistant/proposals/' + turn.request_id))
      await page.getByRole('button', { name: '恢复本地内容', exact: true }).click()
      assert.deepEqual((await replay).postDataJSON(), lostDecision)
      await page.getByRole('button', { name: '恢复本地内容', exact: true }).waitFor({ state: 'hidden' })
      await open()
      await panel.getByText('已写入 6 张', { exact: true }).waitFor()
      assert.deepEqual(await readCards(), Array.from({ length: 6 }, (_, index) => '逐卡写入 ' + (index + 1)))
      const messages = (await readCanvasChat(canvas.id, query)).turns.filter(item => item.confirmation_submission)
      assert.equal(messages.length, 1)
      assert.match(messages[0].text, /镜头 1：批准/)
      assert.match(messages[0].text, /镜头 6：批准/)
      turn = await inspect()
      const cardId = turn.proposal.groups[0].edits[0].card_id
      await page.locator(`[data-card-id="${cardId}"]`).waitFor()
      await panel.getByRole('button', { name: '关闭画布助手' }).click()
      await page.getByRole('button', { name: '撤销操作', exact: true }).click()
      for (let attempt = 0; attempt < 20 && (await readCards()).length; attempt++) await delay(150)
      assert.deepEqual(await readCards(), [])
      await open()
      await panel.getByText('6 张曾写入，后已撤销', { exact: true }).waitFor()
    }
    console.log('Verified ordinary approval confirmation batches on both canvas kinds.')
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
      const draft = { ...canvas.document, cards: [...canvas.document.cards, video,
        ...['first', 'second', 'old'].map(name => ({ id: 'approval-' + name, type: 'content.text', text: '参考 ' + name })),
      ], edges: [...canvas.document.edges, { id: 'approval-edge', source_card: 'approval-first', source_port: 'text',
        target_card: 'approval-target', target_port: 'text' }],
      input_order: { ...canvas.document.input_order, 'approval-target': { text: ['approval-edge'] } },
      display_titles: { ...canvas.document.display_titles, 'card:approval-target': '孙悟空｜镜头设计',
        'card:approval-first': '孙悟空｜镜头参考', 'card:approval-second': '孙悟空｜镜头参考', 'card:approval-old': '过期初稿' } }
      const saved = await fetch(canvasUrl, { method: 'PUT', headers,
        body: JSON.stringify({ request_id: 'approval-summary-seed', expected_revision: canvas.revision, document: draft }) })
      assert.ok(saved.ok, await saved.clone().text())
      await page.setViewportSize({ width: 375, height: 880 })
      await page.goto(path)
      await open()
      const composer = panel.getByRole('textbox', { name: '给画布助手发消息' })
      const submit = async text => {
        await composer.fill(text)
        await panel.getByRole('button', { name: '发送消息' }).click()
        const proposal = await openDecision(approvalTitle, panel.getByRole('article').filter({ hasText: text }).last())
        await proposal.getByText('查看修改明细', { exact: true }).waitFor()
        return proposal
      }
      const decide = async (proposal, name) => {
        let sent = 0
        const failFirstDecision = async route => {
          if (route.request().method() !== 'POST') return route.fallback()
          sent += 1
          await route.abort('failed')
        }
        await page.route('**/assistant/proposals/**', failFirstDecision)
        try {
          await proposal.getByRole('button', { name, exact: true }).click()
          const summary = panel.getByRole('group', { name: '本轮确认选择' })
          await summary.waitFor()
          assert.equal(sent, 0)
          await summary.getByRole('button', { name: '提交本轮确认', exact: true }).click()
          await summary.getByText('未能完成审批，请核对画布状态后重试。').waitFor()
        } finally {
          await page.unroute('**/assistant/proposals/**', failFirstDecision)
        }
        const decision = page.waitForResponse(response => response.request().method() === 'POST' &&
          new URL(response.url()).pathname.includes('/proposals/'))
        await panel.getByRole('group', { name: '本轮确认选择' }).getByRole('button', { name: '提交本轮确认', exact: true }).click()
        const receipt = await decision
        assert.ok(receipt.ok(), await receipt.text())
        return (await (await fetch(canvasUrl)).json()).data.document
      }
      const linkOnly = await submit('审批总览验收：仅断线')
      await linkOnly.getByText('断开 1 条连线', { exact: true }).waitFor()
      await showProposalDetails(linkOnly)
      await linkOnly.getByText('孙悟空｜镜头参考 · text → 孙悟空｜镜头设计 · text').waitFor()
      assert.ok((await decide(linkOnly, '拒绝全部')).edges.some(edge => edge.id === 'approval-edge'))

      const combined = await submit('审批总览验收：完整修改')
      await combined.getByText('孙悟空｜镜头设计 × 1', { exact: true }).waitFor()
      await combined.getByText('孙悟空｜镜头参考 × 2', { exact: true }).waitFor()
      await combined.getByText('其余 1 张', { exact: true }).waitFor()
      await combined.getByText('断开 1 条连线 · 删除 1 张卡片', { exact: true }).waitFor()
      assert.ok(await combined.evaluate(element => element.scrollWidth <= element.clientWidth))
      await verifyDecisionPalettes(combined, canvas.project_id ? 'storyboard-approval' : 'free-approval', 375)
      assert.equal(await combined.getByText('镜头定稿', { exact: true }).isVisible(), false)
      await showProposalDetails(combined)
      await combined.getByText('镜头定稿', { exact: true }).waitFor()

      await combined.getByRole('button', { name: '修订建议', exact: true }).click()
      const revised = await submit('审批总览验收：修订为远景')
      await showProposalDetails(revised)
      await revised.getByText('远景定稿', { exact: true }).waitFor()
      const applied = await decide(revised, '同意全部')
      assert.equal(applied.cards.find(card => card.id === 'approval-target').config.seconds, 3)
      assert.equal(applied.cards.find(card => card.id === 'approval-target').prompt.segments[0].text, '远景定稿')
      assert.equal(applied.cards.find(card => card.id === 'approval-first').text, '参考一更新')
      assert.equal(applied.edges.some(edge => edge.id === 'approval-edge'), false)
      assert.equal(applied.cards.some(card => card.id === 'approval-old'), false)
    }
    console.log('Verified compact approvals, revision and scope across both canvas kinds.')
  } else if (process.env.CANVAS_ASSISTANT_PARAMETER_ONLY) {
    for (const [canvas, choice] of [[free, parameterChoices[0]], [scene, parameterChoices[1]]]) {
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
      await page.goto(path)
      await open()
      const question = panel.getByRole('form', { name: '创作问题' })
      await question.getByText(parameterQuestion).waitFor()
      const design = panel.getByText(parameterDesign, { exact: true })
      const independentPreview = panel.getByRole('region', { name: '修改预演' }).getByText('确认右侧构图', { exact: true })
      await design.waitFor()
      await independentPreview.waitFor()
      assert.equal(await panel.getByRole('button', { name: '送审', exact: true }).count(), 0)
      await page.reload()
      await open()
      await design.waitFor()
      await independentPreview.waitFor()
      const storyboard = Boolean(canvas.project_id)
      await page.getByRole('button', { name: '画布配色', exact: true }).click()
      await page.getByRole('menuitemradio', { name: storyboard ? '经典深色' : '雾蓝纯色', exact: true }).click()
      await page.setViewportSize({ width: storyboard ? 375 : 1440, height: 880 })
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
      if (storyboard) {
        const custom = question.getByRole('textbox', { name: '自定义回答' })
        await custom.fill('先暂缓时长，仅保留构图说明')
        assert.ok(await submit.isEnabled())
        await custom.press('Enter')
      } else {
        const option = question.getByRole('button', { name: choice })
        await option.focus()
        await option.press('Enter')
      }
      await question.waitFor({ state: 'hidden' })
      const proposal = await openDecision()
      await proposal.getByText('文本内容卡 × 1', { exact: true }).waitFor()
      await design.waitFor()
      const group = proposal.getByRole('checkbox', { name: '构图说明' })
      assert.equal(await group.isVisible(), false, 'complete differences start collapsed')
      await proposal.getByText('查看修改明细', { exact: true }).click()
      await group.waitFor()
      if (choice === parameterChoices[0]) await proposal.getByRole('checkbox', { name: '镜头时长' }).waitFor()
      assert.ok(await proposal.evaluate(el => el.scrollWidth <= el.clientWidth))
      const write = proposal.getByRole('button', { name: '同意全部', exact: true })
      await write.and(page.locator(':enabled')).waitFor()
      await proposal.evaluate(el => el.scrollIntoView({ block: 'center' }))
      await proposal.screenshot({ path: join(output, storyboard ? 'approval-narrow-dark.png' : 'approval-desktop-light.png') })
      const decision = page.waitForResponse(response => response.request().method() === 'POST' &&
        new URL(response.url()).pathname.includes('/proposals/'))
      await write.click()
      await submitConfirmation()
      const approvalResponse = await decision
      assert.ok(approvalResponse.ok(), await approvalResponse.text())
      const savedCanvas = (await (await fetch(canvasUrl)).json()).data
      assert.equal(savedCanvas.document.cards.find(card => card.id === 'parameter-notes').text, '确认右侧构图')
      assert.equal(savedCanvas.document.cards.find(card => card.id === 'parameter-shot').config.seconds,
        choice === parameterChoices[0] ? 3 : 8)

      const result = panel.getByRole('status', { name: '画布执行结果' })
      const written = choice === parameterChoices[0] ? 2 : 1
      const receipt = result.getByText('已写入 ' + written + ' 张', { exact: true })
      await receipt.waitFor()
      await proposal.waitFor({ state: 'hidden' })
      await page.reload()
      await open()
      await receipt.waitFor()
      assert.equal(await result.count(), 1)
      await result.getByText('查看详情', { exact: true }).click()
      await result.getByText('人工审批 · 已写入画布', { exact: true }).first().waitFor()
    }
    console.log('Verified parameter choice and deferral across both canvas kinds.')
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
        const proposal = await openDecision()
        await showProposalDetails(proposal)
        await proposal.getByText('定稿镜头', { exact: true }).waitFor()
        await panel.getByText(/此问题的预演额度已用完/).waitFor()
      } else assert.equal(await proposal.count(), 0)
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
      const proposal = await openDecision()
      await showProposalDetails(proposal)
      await proposal.getByText('定稿镜头', { exact: true }).waitFor()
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
    const proposal = await openDecision()
    await showProposalDetails(proposal)
    await proposal.getByText('定稿镜头', { exact: true }).waitFor()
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
  } else {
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

  for (const canvas of [free, scene]) {
    const url = canvas.project_id ? storyboardCanvasApi(canvasApi, canvas.id) : canvasApi + '/' + canvas.id
    const saved = (await (await fetch(url)).json()).data
    const card = (id, text, generated = false) => ({
      id, type: 'model.video', model_id: 'original-video-generator',
      prompt: { segments: [{ id: 'text', kind: 'text', text }] }, config: { ratio: '16:9' },
      ...(generated ? { generated_prompt: { version: 1, designs: [], edit_confirmed: true } } : {}),
    })
    const document = { ...saved.document, cards: [...(saved.document.cards || []),
      card('target', '已保存正文', true), card('other', '另一个同名模型卡'),
      ...(canvas.project_id ? [{ id: 'camera-movement', type: 'direction.movement',
        fields: { movement_speed: { text: '快速推近' } } }] : [])] }
    if (canvas.project_id) {
      for (const shot of ['target', 'other']) {
        const edgeId = 'shared-movement-' + shot
        document.edges.push({ id: edgeId, source_card: 'camera-movement', source_port: 'text',
          target_card: shot, target_port: 'text' })
        document.input_order[shot] = { text: [edgeId] }
      }
    }
    const seeded = await fetch(url, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ request_id: 'scope-fixture', expected_revision: saved.revision, document }),
    })
    assert.ok(seeded.ok, await seeded.clone().text())
    await page.goto(base + (canvas.project_id ? storyboardCanvasPath(canvas) : '/canvases/' + canvas.id))
    await page.locator('[data-card-id="target"]').click()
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
    const callDetails = panel.getByRole('button', { name: '调用详情', exact: true }).last()
    await callDetails.click()
    await panel.getByText('read_canvas', { exact: true }).last().waitFor()
    await callDetails.click()
    assert.deepEqual(observed.at(-1).target_card_ids, ['other'])
    await panel.getByRole('textbox', { name: '给画布助手发消息' }).fill('只从摄影角度看')
    await panel.getByRole('button', { name: '发送消息' }).click()
    await panel.getByText('建议保持景别，再选择机位。', { exact: true }).waitFor()
    await panel.getByRole('button', { name: '调用详情', exact: true }).last().click()
    await panel.getByText('本轮使用的技能', { exact: true }).waitFor()
    await panel.getByText('镜头与场面调度', { exact: true }).waitFor()
    await panel.getByText(/加载耗时/).waitFor()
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
    await page.reload()
    await open()
    await panel.getByText('browser-tool-model', { exact: true }).waitFor()
    await panel.getByRole('button', { name: '关闭画布助手' }).click()
    const target = canvas.project_id ? 'camera-movement' : 'target'
    await page.getByRole('button', { name: '适应全部', exact: true }).click()
    await page.locator('[data-card-id="' + target + '"]').click()
    if (canvas.project_id) await page.getByRole('button', { name: '关闭详情', exact: true }).click()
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
    await writer.fill('把这张卡的推近放慢')
    await panel.getByRole('button', { name: '发送消息' }).click()
    const proposal = await openDecision()
    await showProposalDetails(proposal)
    await proposal.getByText('缓慢推近', { exact: true }).waitFor()
    const original = canvas.project_id ? '快速推近' : '已保存正文'
    await proposal.getByText(original, { exact: true }).waitFor()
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
    await showProposalDetails(proposal)
    await proposal.getByText(original, { exact: true }).waitFor()
    const storedText = async () => {
      const current = (await (await fetch(url)).json()).data
      const edited = current.document.cards.find(item => item.id === target)
      return canvas.project_id ? edited.fields.movement_speed.text : edited.prompt.segments[0].text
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
      await showProposalDetails(proposal)
      assert.ok(await proposal.getByRole('button', { name: '写入所选 0 组' }).isDisabled())
      await confirmation.fill('确认')
      await confirmation.press('Enter')
      await panel.getByText('请使用建议卡上的批准按钮，或回复「全部确认」。', { exact: true }).waitFor()
      assert.equal(await storedText(), original)
      const pathDifference = proposal.locator('dl').filter({ hasText: '直线' })
      await pathDifference.getByRole('button', { name: '修订此字段' }).click()
      await confirmation.fill('改为弧线，其他修改保留')
      await panel.getByRole('button', { name: '发送消息' }).click()
      await openDecision(approvalTitle, panel.getByRole('article').filter({ hasText: '改为弧线，其他修改保留' }).last())
      await showProposalDetails(proposal)
      await proposal.getByText('弧线', { exact: true }).waitFor()
      await proposal.getByRole('checkbox', { name: '推进轨迹' }).check()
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
    await panel.getByRole('status', { name: '画布执行结果' }).last().getByText(/已写入 [1-9]/).waitFor()
    assert.equal(approvalRequests.length, 1)
    page.off('request', trackApproval)
    assert.equal(await storedText(), '缓慢推近')
    const storedMovement = async () => (await (await fetch(url)).json()).data.document.cards
      .find(item => item.id === target).fields
    if (canvas.project_id) {
      await page.setViewportSize({ width: 375, height: 460 })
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
      const fields = await storedMovement()
      assert.equal(fields.movement_path.text, '弧线')
      assert.notEqual(fields.movement_start.text, '走廊入口')
    }
    await page.screenshot({ path: join(output, canvas.project_id ? 'assistant-scene-edit.png' : 'assistant-free-edit.png') })
    await panel.getByRole('button', { name: '关闭画布助手' }).click()
    await page.getByRole('button', { name: '撤销操作', exact: true }).click()
    for (let attempt = 0; attempt < 40 && await storedText() !== original; attempt++) await delay(150)
    assert.equal(await storedText(), original, 'one undo restores the saved field')
    if (canvas.project_id) {
      assert.notEqual((await storedMovement()).movement_path.text, '弧线')
      await page.getByRole('button', { name: '适应全部', exact: true }).click()
      await page.locator('[data-card-id="target"]').click()
      await open()
      await panel.getByRole('textbox', { name: '给画布助手发消息' }).fill('只把 target 的推近放慢')
      await panel.getByRole('button', { name: '发送消息' }).click()
      const isolated = await openDecision()
      await showProposalDetails(isolated)
      await isolated.getByText('新建专属运镜', { exact: true }).waitFor()
      await isolated.getByText('保留原运镜的卡片', { exact: true }).waitFor()
      await isolated.getByText('other', { exact: true }).waitFor()
      await isolated.getByRole('checkbox', { name: '只修改所选镜头的运镜' }).check()
      await decideProposal(isolated, '写入所选 1 组')
      await panel.getByRole('status', { name: '画布执行结果' }).last().getByText(/已写入 [1-9]/).waitFor()
      const shotBindings = async () => {
        const current = (await (await fetch(url)).json()).data.document
        return ['target', 'other'].map(id => current.cards.find(card => card.id === id).input_bindings[0].source.card_id)
      }
      const [selectedMovement, otherMovement] = await shotBindings()
      assert.notEqual(selectedMovement, 'camera-movement')
      assert.equal(otherMovement, 'camera-movement')
      await page.screenshot({ path: join(output, 'assistant-shared-movement.png') })
      await panel.getByRole('button', { name: '关闭画布助手' }).click()
      await page.getByRole('button', { name: '撤销操作', exact: true }).click()
      for (let attempt = 0; attempt < 40 && (await shotBindings())[0] !== 'camera-movement'; attempt++) await delay(150)
      assert.deepEqual(await shotBindings(), ['camera-movement', 'camera-movement'])
    } else {
      await open()
      const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAwAAAAMCAIAAADZF8uwAAAAF0lEQVR4nGP8z0AYMBGhhmFUEQOdgwAAz+ABFyTybdUAAAAASUVORK5CYII=', 'base64')
      await panel.getByLabel('上传对话参考素材').setInputFiles({ name: '首帧红船.png', mimeType: 'image/png', buffer: png })
      await panel.getByRole('button', { name: '移除 首帧红船', exact: true }).waitFor()
      await panel.getByRole('textbox', { name: '给画布助手发消息' }).fill('把这张图用作首帧')
      await panel.getByRole('button', { name: '发送消息' }).click()
      const structure = await openDecision()
      await showProposalDetails(structure)
      await structure.getByText('首帧红船', { exact: true }).waitFor()
      await structure.getByText('首帧', { exact: true }).waitFor()
      await structure.getByRole('checkbox', { name: '建卡、连线并采用首帧' }).check()
      await page.screenshot({ path: join(output, 'assistant-first-frame-preview.png') })
      await decideProposal(structure, '写入所选 1 组')
      await panel.getByRole('status', { name: '画布执行结果' }).last().getByText(/已写入 [1-9]/).waitFor()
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
      await panel.getByRole('textbox', { name: '给画布助手发消息' }).fill('把这张卡的推近放慢')
      await panel.getByRole('button', { name: '发送消息' }).click()
      const lastResult = panel.getByRole('status', { name: '画布执行结果' }).last()
      await lastResult.getByText('查看详情', { exact: true }).click()
      await lastResult.getByText('自动审批明确请求 · 已写入画布', { exact: true }).waitFor()
      assert.equal(await storedText(), '缓慢推近')
      await panel.getByRole('button', { name: '关闭画布助手' }).click()
      await page.getByRole('button', { name: '撤销操作', exact: true }).click()
      for (let attempt = 0; attempt < 40 && await storedText() !== original; attempt++) await delay(150)
      assert.equal(await storedText(), original)
      await page.reload()
      await open()
      await lastResult.getByText('查看详情', { exact: true }).click()
      await lastResult.getByText('自动审批明确请求 · 已写入画布', { exact: true }).waitFor()
      await panel.getByText('自动审批', { exact: true }).waitFor()
      await setMode('手动审批')
    } else {
      await open()
      await panel.getByText('手动审批', { exact: true }).waitFor()
    }
  }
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
  worker = spawn(python || 'uv', [...(python ? [] : ['run', '--no-sync', 'python']), '-m', 'tests.worker_process', '--sqlite-root', output], {
    cwd: join(root, '../backend'),
    env: { ...process.env, DATABASE_URL: 'sqlite+aiosqlite:///' + join(output, 'browser.sqlite'),
      CANVAS_BROWSER_DATABASE: join(output, 'browser.sqlite'), CANVAS_BROWSER_MEDIA_STORAGE: join(output, 'media'),
      S3_PUBLIC_BASE_URL: api, S3_BUCKET_NAME: '', S3_ENDPOINT_URL: '', S3_ORPHAN_CLEANUP_SCOPE: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  captureBackend(worker, output)
  await panel.getByText('已授权生成版本数 2 · 已生成', { exact: true }).waitFor({ timeout: 15_000 })
  assert.equal(await panel.getByRole('button', { name: '查看运行', exact: true }).count(), 2)
  await page.screenshot({ path: join(output, 'assistant-generation.png') })
  await panel.getByRole('button', { name: '查看运行', exact: true }).last().click()
  await page.getByRole('region', { name: '画布运行历史' }).locator('details[data-history-run][open]')
    .getByText('旁白生成完成', { exact: true }).waitFor()
  await page.goto(base + '/canvases/' + free.id)
  await page.locator('[data-card-id="voiceover"]').click()
  await open()
  await panel.getByRole('textbox', { name: '给画布助手发消息' }).fill('生成一版，完成后看看动作是否连贯')
  await panel.getByRole('button', { name: '发送消息' }).click()
  await panel.getByText('等待生成结果以审看').waitFor()
  await panel.getByRole('button', { name: '关闭画布助手' }).click()
  await open()
  await panel.getByText('该次运行没有可审看的图片或视频。', { exact: true }).waitFor({ timeout: 15_000 })
  await panel.getByRole('button', { name: '查看审看的运行', exact: true }).click()
  await page.getByRole('region', { name: '画布运行历史' }).locator('details[data-history-run][open]')
    .getByText('旁白生成完成', { exact: true }).waitFor()

  for (const canvas of [free, scene]) {
    const url = canvas.project_id ? storyboardCanvasApi(canvasApi, canvas.id) : canvasApi + '/' + canvas.id
    const extra = canvas.project_id ? '?project_id=' + canvas.project_id : ''
    const read = async (resource = '') => (await (await fetch(url.split('?')[0] + resource + extra)).json()).data
    const before = await read()
    const mirror = before.document.cards.find(card => card.id === 'other')
    const originalMovement = before.document.cards.find(card => card.id === 'camera-movement')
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
    await showProposalDetails(proposal)
    await proposal.getByText('缓慢推近', { exact: true }).waitFor()
    await panel.getByText('已授权生成版本数 1 · 批准修改后生成', { exact: true }).waitFor()
    assert.equal((await read('/runtime')).runs.length, originalRuns.length, 'no admission before approval')
    if (canvas.project_id) {
      await proposal.getByText('other', { exact: true }).waitFor()
      await proposal.getByRole('checkbox', { name: '只修改所选镜头的运镜' }).check()
    } else {
      await proposal.getByText(target.prompt.segments[0].text, { exact: true }).waitFor()
      await proposal.getByRole('checkbox', { name: '推近速度' }).check()
    }
    const actions = panel.getByRole('region', { name: '本轮执行摘要' }).last()
    await actions.getByRole('checkbox', { name: '一并批准布局' }).check()
    await actions.getByRole('button', { name: '批准所选动作' }).click()
    await panel.getByRole('status', { name: '画布执行结果' }).last().getByText(/已写入 [1-9]/).waitFor()
    await panel.getByText('连续画面 0–2 秒为红色，没有音轨，无法判断声画同步。', { exact: true })
      .last().waitFor({ timeout: 30_000 })
    const after = (await read()).document
    const afterTarget = after.cards.find(card => card.id === 'target')
    assert.deepEqual(after.cards.find(card => card.id === 'other'), mirror)
    if (canvas.project_id) {
      assert.deepEqual(after.cards.find(card => card.id === 'camera-movement'), originalMovement)
      const movement = afterTarget.input_bindings[0].source.card_id
      assert.notEqual(movement, originalMovement.id)
      assert.equal(after.cards.find(card => card.id === movement).fields.movement_speed.text, '缓慢推近')
    } else {
      assert.equal(afterTarget.prompt.segments[0].text, '缓慢推近')
      assert.ok(after.cards.every(card => !card.type.startsWith('direction.')))
    }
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
    const [observation] = turn.generation.review.results[0].evidence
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
  await showProposalDetails(draftProposal)
  await draftProposal.getByText('潮水涌入', { exact: true }).last().waitFor()
  assert.equal(await totalCanvases(), beforeDrafts + 2)
  await draftProposal.getByRole('checkbox', { name: '新建文本', exact: false }).check()
  await draftProposal.getByRole('button', { name: '写入所选 1 组' }).click()
  await panel.getByRole('status', { name: '画布执行结果' }).last().getByText(/已写入 [1-9]/).waitFor()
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
  await showProposalDetails(writeProposal)
  await writeProposal.getByText('镜头 01 用慢速推近。', { exact: true }).last().waitFor()
  assert.equal((await (await fetch(writePath)).json()).data.revision, writeCanvas.revision)
  await sendWrite()
  await panel.getByRole('status', { name: '画布执行结果' }).last().getByText(/已写入 [1-9]/).waitFor()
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
  await showProposalDetails(exactProposal)
  await exactProposal.getByRole('checkbox', { name: '新建文本', exact: false }).check()
  await decideProposal(exactProposal, '写入所选 1 组')
  await panel.getByRole('status', { name: '画布执行结果' }).last().getByText(/已写入 [1-9]/).waitFor()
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
