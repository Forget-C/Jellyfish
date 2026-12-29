import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'

const calls = []
const clips = []
const question = '过渡镜头采用哪种景别？'
const reply = '两段色差大，建议增加远景过渡。第三段未提供，补拍设计暂停。'
const tool = (id, name, args) => ({ role: 'assistant', tool_calls: [
  { index: 0, id, type: 'function', function: { name, arguments: JSON.stringify(args) } },
] })

const parallel = Promise.withResolvers()

export async function respond(body, response) {
  calls.push(body)
  const { model, stream } = body
  console.log(model, stream, body.tools?.length, calls.length)
  const index = calls.length
  // 第二项独立请求到达后才返回第一项，串行执行无法通过。
  if (index === 2) await parallel.promise
  if (index === 3) parallel.resolve()
  const content = body.messages.at(-1).content
  const opinion = { role: 'assistant', content: Array.isArray(content) ? '两段色差大' : '证据不足：第三段未提供' }
  const message = [
    tool('dispatch', 'delegate_canvas_tasks', { tasks: [
      { id: 'review', role: 'footage-continuity-review', task: '核对衔接', card_ids: ['cut'], attachment_file_ids: clips },
      { id: 'design', role: 'storyboard-design', task: '建议改镜', card_ids: ['cut'], depends_on: ['review'] },
      { id: 'missing', role: 'storyboard-design', task: '核实第三段构图', card_ids: ['pickup'] },
      { id: 'extra', role: 'storyboard-design', task: '补拍设计', card_ids: ['pickup'], depends_on: ['missing'] },
    ] }),
    opinion, opinion,
    { role: 'assistant', content: '增加过渡镜头' },
    tool('choice', 'ask_canvas_question', { question, options: ['远景', '近景'] }),
  ][index - 1] ?? { role: 'assistant', content: reply }
  const data = JSON.stringify({
    id: 'completion-' + index, object: stream ? 'chat.completion.chunk' : 'chat.completion', created: 1, model,
    choices: [{ index: 0, finish_reason: message.tool_calls ? 'tool_calls' : 'stop', [stream ? 'delta' : 'message']: message }],
  })
  response.writeHead(200, { 'Content-Type': stream ? 'text/event-stream' : 'application/json' })
  response.end(stream ? 'data: ' + data + '\n\ndata: [DONE]\n\n' : data)
}

export async function verify(page, canvas, api, browserBase) {
  const url = api + '/api/v1/studio/generation-canvases/' + canvas.id
  const update = await fetch(url, {
    method: 'PUT', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      request_id: 'specialist-targets', expected_revision: canvas.revision,
      document: { ...canvas.document, cards: [
        { id: 'cut', type: 'content.text', text: '第一处衔接，保留左手持伞' },
        { id: 'pickup', type: 'content.text', text: '第二处补拍，保留窗边构图' },
      ] },
    }),
  })
  assert.ok(update.ok, await update.clone().text())
  canvas = (await (await fetch(url)).json()).data
  page.setDefaultTimeout(30000)
  const session = api + '/api/v1/studio/chat/sessions/canvas/' + canvas.id
  const read = async () => (await (await fetch(session + '/snapshot')).json()).data.history
  const panel = page.getByRole('complementary', { name: '画布助手' })
  const open = () => page.getByRole('button', { name: '打开画布助手', exact: true }).click()
  await page.goto(browserBase + '/canvases/' + canvas.id)
  await open()
  await panel.getByRole('combobox', { name: '助手模型' }).click()
  await page.locator('.ant-select-item-option').getByText(/qwen3\.8-omni-flash/).click()
  for (const color of ['red', 'blue']) {
    const buffer = execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=' + color + ':s=128x128:r=10:d=2',
      '-c:v', 'libx264', '-bf', '0', '-threads', '1', '-movflags', 'frag_keyframe+empty_moov', '-f', 'mp4', 'pipe:1'])
    const upload = page.waitForResponse(r => r.url().endsWith('/files/upload'))
    await panel.getByLabel('上传对话参考素材').setInputFiles({ name: color + '.mp4', mimeType: 'video/mp4', buffer })
    clips.push((await (await upload).json()).data.id)
    await panel.getByRole('button', { name: '移除 ' + color, exact: true }).waitFor()
    await panel.getByRole('button', { name: '添加素材或引用' }).click()
    await page.getByRole('menuitem', { name: '允许专项审看 ' + clips.length + ' · ' + color }).click()
  }
  const receipt = page.waitForResponse(r => r.url().endsWith('/turns') && r.request().method() === 'POST')
  await panel.getByRole('textbox', { name: '给画布助手发消息' }).fill('审看第一处两段衔接，再委派分镜。另核实第二处第三段构图后给出补拍设计。')
  await panel.getByRole('button', { name: '发送消息' }).click()
  assert.equal((await receipt).status(), 202)
  const form = panel.getByRole('form', { name: '创作问题' })
  await form.getByText(question).waitFor()
  const paused = await read()
  assert.deepEqual(paused.pending_progress.tool_calls.map(call => [call.name, call.state]),
    [['delegate_canvas_tasks', 'completed'], ['ask_canvas_question', 'paused']])
  assert.equal(calls.length, 5)
  await page.reload()
  await open()
  await form.getByText(question).waitFor()
  const reopened = await read()
  const budget = paused.pending_progress.execution_budget
  assert.equal(budget.running, false)
  assert.equal(budget.used_seconds + budget.remaining_seconds, 300)
  assert.deepEqual(reopened.pending_progress.execution_budget, budget)
  assert.deepEqual(reopened.pending_question, paused.pending_question)
  // 并行完成顺序与持久化后的返回顺序可能不同，按委派编号核对完整回执。
  const byId = items => Object.fromEntries(items.map(task => [task.id, task]))
  assert.equal(reopened.pending_progress.subtasks.length, 4)
  assert.equal(paused.pending_progress.subtasks.length, 4)
  assert.deepEqual(byId(reopened.pending_progress.subtasks), byId(paused.pending_progress.subtasks))
  assert.equal(calls.length, 5)
  await form.getByRole('button', { name: '远景' }).press('Enter')
  await panel.getByText(reply, { exact: true }).waitFor()
  await panel.getByText('专项任务结果', { exact: true }).click()
  await panel.getByText('增加过渡镜头', { exact: true }).waitFor()
  await panel.getByText('依赖的素材审看或分镜任务尚未成功', { exact: true }).waitFor()
  const { turns } = await read()
  assert.equal(turns.length, 1)
  const [turn] = turns
  assert.equal(turn.tool_calls.filter(call => call.name === 'delegate_canvas_tasks' && call.state === 'completed').length, 1)
  const tasks = byId(turn.subtasks)
  assert.equal(turn.subtasks.length, 4)
  assert.deepEqual(tasks, byId(paused.pending_progress.subtasks))
  assert.equal(tasks.review.status, 'completed')
  assert.equal(tasks.design.status, 'completed')
  assert.equal(tasks.missing.status, 'failed')
  assert.equal(tasks.extra.status, 'blocked')
  assert.deepEqual(tasks.review.evidence.map(e => e.file_id), clips)
  assert.deepEqual(tasks.review.skills.map(skill => skill.id), ['footage-review'])
  assert.deepEqual(tasks.design.skills.map(skill => skill.id), ['script-planning', 'shot-staging'])
  assert.equal(tasks.design.result, '增加过渡镜头')
  assert.equal(turn.proposal, null)
  assert.equal(turn.question_answers[0].question_id, paused.pending_question.id)
  assert.equal(calls.length, 6)
  const [main, , , design, synthesis, answered] = calls
  const concurrent = calls.slice(1, 3)
  const review = concurrent.find(body => Array.isArray(body.messages.at(-1).content))
  const missing = concurrent.find(body => body !== review)
  assert.equal(tasks.missing.result, '证据不足：第三段未提供')
  assert.deepEqual(tasks.missing.evidence, [])
  assert.deepEqual(tasks.extra.card_ids, ['pickup'])
  assert.deepEqual(tasks.design.card_ids, ['cut'])
  assert.ok(!missing.tools)
  assert.match(JSON.stringify(missing), /保留窗边构图/)
  assert.doesNotMatch(JSON.stringify(missing), /保留左手持伞|video_url|核对衔接/)
  for (const body of [review, design]) {
    assert.match(JSON.stringify(body), /保留左手持伞/)
    assert.doesNotMatch(JSON.stringify(body), /保留窗边构图|核实第三段构图/)
  }
  assert.deepEqual(JSON.parse(design.messages.at(-1).content).前置范围,
    [{ 任务编号: 'review', 卡片编号: ['cut'], 观察方式: ['video_sequence', 'video_sequence'] }])
  const videos = body => body.messages.at(-1).content.filter(c => c.type === 'video_url')
  assert.equal(videos(main).length, 2)
  assert.ok(JSON.stringify(videos(review)) === JSON.stringify(videos(main)))
  assert.ok(!review.tools && !design.tools)
  assert.ok(calls.every(call => call.model === 'qwen3.8-omni-flash'))
  assert.ok([main, synthesis, answered].every(call => call.tools?.length))
  assert.deepEqual(JSON.parse(design.messages.at(-1).content).前置结果, ['两段色差大'])
  assert.ok(!JSON.stringify(design).includes('video_url'))
  assert.match(JSON.stringify(synthesis), /增加过渡镜头/)
  assert.match(JSON.stringify(synthesis), /blocked/)
  assert.match(JSON.stringify(answered), /远景/)
  const saved = (await (await fetch(api + '/api/v1/studio/generation-canvases/' + canvas.id)).json()).data
  assert.deepEqual(saved.document, canvas.document)
  assert.equal(saved.revision, canvas.revision)
  console.log(turn.request_id, paused.pending_progress.execution_budget, turn.subtasks.map(t => t.status))
}
