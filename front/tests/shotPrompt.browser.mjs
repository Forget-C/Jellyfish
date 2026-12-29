import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
import { startAssistant } from './appearanceAssistant.browser-helpers.mjs'

const multi = process.argv.includes('--multi')
const mixed = process.argv.includes('--mixed')
const alternatives = mixed || multi || process.argv.includes('--alternatives')
const stalled = process.argv.includes('--stalled')
const once = process.argv.includes('--once')
const rebind = process.argv.includes('--rebind')
const unsupported = process.argv.includes('--bound-frame')
const rejectDraft = process.argv.includes('--reject-draft')
const writingReference = rejectDraft || rebind || process.argv.includes('--writing-reference')
const reference = process.argv.includes('--reference')
const correct = stalled || once || reference || process.argv.includes('--correct')
const adjacent = correct || process.argv.includes('--adjacent')
const review = adjacent || process.argv.includes('--review')
const defer = process.argv.includes('--defer')
const rollover = process.argv.includes('--rollover')
const pause = review && (rollover || defer || process.argv.includes('--pause'))
const report = '第1段声音断裂，敲门声遗漏，建议补写'
const requests = []
const corrections = []
const late = process.argv.includes('--late')
const started = Promise.withResolvers()
const release = Promise.withResolvers()
const assistant = await startAssistant(async (messages, turn) => {
  requests.push(JSON.stringify(messages))
  const results = turn.filter(m => m.role === 'tool')
  if (writingReference && results.length === 1) return { role: 'assistant', tool_calls: [{
    id: 'skill', type: 'function', index: 0,
    function: { name: 'load_canvas_skill', arguments: JSON.stringify({ skill_id: 'video-generation' }) },
  }] }
  const tools = results.filter(m => m.tool_call_id !== 'skill')
  if (rollover && requests.length === 1) await new Promise(resolve => setTimeout(resolve, 2500))
  if (correct) {
    const json = value => ({ role: 'assistant', content: JSON.stringify(value) })
    const task = turn[0].content
    if (task.startsWith('修正候选')) {
      const { card_id, attempt } = JSON.parse(task.split('\n').at(-1))
      corrections.push([card_id, attempt])
      return json({ text: card_id === 'draft' ? '雨夜敲门声' : '门铃骤响，追到街边' + attempt })
    }
    if (task.startsWith('独立复核')) {
      const { card_id } = JSON.parse(task.split('\n').at(-1))
      return json(card_id === 'draft' ? { resolved: true } : { resolved: false, progress: stalled ? '未落实的字句' : '追到街边' })
    }
    if (tools.length) return json({ findings: [
      { card_id: 'draft', layer: reference ? '引用' : '正文', evidence: '遗漏敲门声', segment_id: reference ? 'sound' : 'body' },
      { card_id: 'clip', layer: '正文', evidence: '不可修正选区外卡', segment_id: 'body' },
      { card_id: 'next', layer: '正文', evidence: '追到街边的声音缺失', segment_id: 'body' },
      { card_id: 'draft', layer: '镜头', evidence: '上游待核实', segment_id: 'body' },
    ] })
  }
  if (pause && tools.length === 1) return { role: 'assistant', tool_calls: [{
    id: 'consent', type: 'function', index: 0, function: { name: 'ask_canvas_question',
      arguments: JSON.stringify({ question: requests.length > 2 ? '还需核对吗？' : '继续核对敲门声吗？', continue_for: rollover ? 300 : 1 }) },
  }] }
  if (review && tools.length) return { role: 'assistant', content: report }
  if ((late || rebind) && tools.length >= 2) {
    started.resolve()
    await release.promise
  }
  if (tools.length >= 2) return { role: 'assistant', content: '已准备雨夜初稿' }
  const name = tools.length ? 'preview_canvas_changes' : 'read_canvas'
  const args = tools.length ? { groups: [{ title: '雨夜改稿', changes: [{
    kind: 'edit_field', change: { card_id: 'draft', target: { kind: 'model_prompt_segment', segment_id: 'body', basis_ids: [] }, text: '雨夜的街道' },
  }] }] } : {}
  if (alternatives && tools.length) {
    const second = structuredClone(args.groups[0])
    second.title = '街灯改稿'
    second.changes[0].change.text = '街灯下的雨夜'
    args.groups.push(second)
    if (mixed) args.groups.push({ title: '调整时长', changes: [{
      kind: 'edit_field', change: { card_id: 'draft', target: { kind: 'video_duration' }, text: '5' },
    }] })
    if (multi) {
      for (const [card_id, text] of [['next', '门铃雨声'], ['clip', '雨夜回家']]) {
        const group = structuredClone(second)
        group.title = text
        Object.assign(group.changes[0].change, { card_id, text })
        args.groups.push(group)
      }
    }
  }
  return { role: 'assistant', tool_calls: [{ id: name, type: 'function', index: 0, function: { name, arguments: JSON.stringify(args) } }] }
})
const { api, studio, origin, browser, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 's10a-draft-prompt-', port: 19328, apiPort: 18328, env: { CANVAS_BROWSER_ASSISTANT_PROVIDER: assistant.url, CHAPTER_IDENTITY_TEST: '1', CANVAS_BROWSER_STORYBOARD_VIDEO_FIXTURE: '1' },
}).catch(error => { assistant.close(); throw error })
async function exercise() {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  context.setDefaultTimeout(15000)
  await context.addInitScript(() => { window.__ENV = { BACKEND_URL: window.location.origin } })
  let page = await context.newPage()
  const controls = api + '/test/runtime-controls'
  const { send, track } = storyboardRequests(page, controls)
  const project = 'canvas-project'
  const query = '?project_id=' + project
  const chapter = studio + '/chapters/retained'
  await send(studio + '/chapters', { id: 'retained', project_id: project, title: '旧雨', index: 1, raw_text: '月下雨停。' })
  const { id, document } = await send(chapter + '/canvases' + query + '&request_id=' + crypto.randomUUID(), undefined, 'POST')
  const path = studio + '/generation-canvases/' + id + query
  const shot = { id: 'rain', type: 'direction.shot', name: '雨停', production_positions: [
    { purpose: 'segment', position_id: 'original', intent: '原版敲一次' },
  ], alternatives: [{ alternative_id: 'alternate', replaces: ['original'], production_positions: [
    { purpose: 'segment', position_id: 'p2', start: '门闭', intent: '敲三次后转身', end: '背向门', handoff: '等待上镜画面' },
  ] }], productions: [{ model_card_id: 'clip', role: 'segment' }, { model_card_id: 'draft', role: 'segment', position_id: 'p2' }] }
  const clip = { id: 'clip', type: 'model.video', model_id: 'story-video-model', prompt: { segments: [{ id: 'body', kind: 'text', text: '未选卡私有正文' }] } }
  const draft = { ...clip, id: 'draft', prompt: { segments: [{ id: 'body', kind: 'text', text: '手写雨夜' }] } }
  const next = { ...clip, id: 'next', prompt: { segments: [{ id: 'body', kind: 'text', text: '门铃骤响' }] } }
  if (mixed) draft.config = { seconds: 8 }
  if (unsupported) {
    const upload = await page.request.post(studio + '/files/upload', { multipart: {
      project_id: project, usage_kind: 'generation_upload', file: { name: 'frame.png', mimeType: 'image/png',
        buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGMwCFgAAAHUASELh2rEAAAAAElFTkSuQmCC', 'base64') },
    } })
    assert.ok(upload.ok(), await upload.text())
    const frame = { id: 'frame', type: 'content.image', file_id: (await upload.json()).data.id }
    const binding = { id: 'start', input_port: 'first_frame', source: { canvas_id: id, card_id: 'frame', port_id: 'image', position: 0 } }
    document.cards.push(frame)
    draft.input_bindings = [binding]
    document.edges = [{ id: 'start', source_card: 'frame', source_port: 'image', target_card: 'draft', target_port: 'first_frame' }]
    document.input_order = { draft: { first_frame: ['start'] } }
  }
  if (reference || writingReference) {
    document.cards.push({ id: 'noise', type: 'content.text', text: '敲门声' })
    document.edges = [{ id: 'foley', source_card: 'noise', source_port: 'text', target_card: 'draft', target_port: 'text' }]
    document.input_order = { draft: { text: ['foley'] } }
    draft.prompt.segments.push({ id: 'sound', kind: 'reference', binding_id: 'foley' })
    draft.input_bindings = [{ id: 'foley', input_port: 'text', source: { canvas_id: id, card_id: 'noise', port_id: 'text', position: 0 } }]
  }
  if (review || multi) {
    shot.alternatives[0].production_positions.push({ purpose: 'segment', position_id: 'p3', intent: '追到街边' })
    shot.productions.push({ model_card_id: 'next', role: 'segment', position_id: 'p3' })
  }
  await send(path, { request_id: crypto.randomUUID(), expected_revision: 0, document: { ...document, cards: [...document.cards, shot, clip, draft, ...(review || multi ? [next] : [])] } }, 'PUT')
  await page.goto(origin + '/projects/canvas-project/chapters/retained/canvases/' + id)
  if (rejectDraft) {
    await page.getByRole('button', { name: '打开画布助手' }).click()
    const assistantPanel = page.getByRole('complementary', { name: '画布助手' })
    await assistantPanel.getByRole('combobox', { name: '审批模式' }).click()
    await page.locator('.ant-select-item-option').getByText('自动审批明确请求', { exact: true }).click()
    await assistantPanel.locator('.ant-select-content').filter({ hasText: '自动审批' }).waitFor()
    await assistantPanel.getByRole('button', { name: '关闭画布助手' }).click()
  }
  if (multi) {
    await page.getByRole('button', { name: '打开画布助手', exact: true }).click()
    const assistantPanel = page.getByRole('complementary', { name: '画布助手' })
    await assistantPanel.getByRole('textbox', { name: '给画布助手发消息' }).fill('给整张画布的三张视频卡分别改写雨夜提示词，手写雨夜提供两份候选')
    await assistantPanel.getByRole('button', { name: '发送消息' }).click()
    await assistantPanel.getByRole('radio', { name: '街灯改稿' }).check({ timeout: 15000 })
    const choose = name => assistantPanel.getByRole('button', { name, exact: true }).click()
    await choose('同意')
    const compare = assistantPanel.getByRole('region', { name: '正文差异' })
    await compare.filter({ hasText: '门铃雨声' }).waitFor()
    await choose('同意')
    await compare.filter({ hasText: '雨夜回家' }).waitFor()
    assert.equal((await send(path)).revision, 1)
    await choose('拒绝')
    await assistantPanel.getByRole('status', { name: '画布执行结果' }).last().waitFor()
    const result = await send(path)
    const texts = cards => ['draft', 'next', 'clip'].map(key => cards.find(card => card.id === key).prompt.segments[0].text)
    assert.deepEqual(texts(result.document.cards), ['街灯下的雨夜', '门铃雨声', '未选卡私有正文'])
    await page.reload()
    assert.deepEqual(texts((await send(path)).document.cards), texts(result.document.cards))
    assert.equal(requests.length, 3)
    const receipts = await send(controls)
    assert.deepEqual([receipts.check_calls, receipts.media_calls], [[], []])
    console.log('Multi prompt passed', id)
    return
  }
  await page.locator('article[data-card-id="draft"]').click()
  const button = name => page.getByRole('button', { name, exact: true })
  await button('提示词操作').click()
  if (review) {
    await page.getByRole('menuitem', { name: '审查提示词' }).click({ timeout: 5000 })
    if (adjacent) await page.getByRole('checkbox', { name: '同时审查下一段' }).check({ timeout: 5000 })
    if (correct) {
      await page.getByRole('checkbox', { name: '为每张卡的一项正文或引用问题提供修正候选' }).check({ timeout: 3000 })
      if (!once) await page.getByRole('checkbox', { name: '有新依据或实质进展时允许再修正一次' }).check()
    }
    const linked = correct && process.argv.includes('--linked')
    const initial = linked && page.waitForRequest(request =>
      request.method() === 'POST' && request.url().includes('/chat/sessions/canvas/' + id + '/turns'))
    await button('开始审查').click()
    if (correct) {
      const panel = page.getByRole('complementary', { name: '画布助手' })
      const initialCalls = stalled || once ? 6 : 8
      const stop = stalled ? /没有有效新依据或实质进展/ : once ? /未授权再次修正/ : /已达两次上限/
      await panel.getByText(stop).first().waitFor({ timeout: 12000 })
      assert.match(await panel.innerText(), /雨夜敲门声/)
      assert.match(await panel.innerText(), /上游待核实/)
      assert.match(await panel.innerText(), /忽略选区外的问题/)
      if (reference) assert.match(requests.at(-1), /foley/)
      assert.equal(requests.length, initialCalls)
      assert.doesNotMatch(requests.join(''), /未选卡私有正文|原版敲一次/)
      await page.reload()
      await button('打开画布助手').click()
      await panel.getByText(stop).first().waitFor()
      const restored = (await send(path)).document.cards.find(card => card.id === 'draft')
      assert.deepEqual(restored.prompt.segments, draft.prompt.segments)
      assert.equal(requests.length, initialCalls)
      const expected = [['draft', 1], ['next', 1]]
      if (!once && !stalled) expected.push(['next', 2])
      assert.deepEqual(corrections, expected)
      if (initial) {
        const original = (await initial).postDataJSON()
        const retryId = crypto.randomUUID()
        const session = studio + '/chat/sessions/canvas/' + id
        await send(session + '/turns', { ...original, request_id: retryId,
          retry: { mode: 'linked', source_request_id: original.request_id } })
        let result
        for (let i = 0; i < 100 && !result; i++) {
          const snapshot = (await send(session + '/snapshot')).history
          result = snapshot.turns.find(turn => turn.request_id === retryId)
          if (!result) await page.waitForTimeout(100)
        }
        assert.ok(result, '关联重试须取得终态回执')
        assert.equal(requests.length, initialCalls + 2, '关联重试只能重新读取和核对，不增加修正次数')
        assert.deepEqual(corrections, expected)
        assert.deepEqual((await send(path)).document.cards.find(card => card.id === 'draft').prompt.segments, draft.prompt.segments)
      }
      console.log('Prompt correction passed', id, corrections)
      return
    }
    if (pause) {
      let form = page.getByRole('form', { name: '创作问题' })
      await form.getByText('继续核对敲门声吗？').waitFor({ timeout: 8000 })
      const history = async () => (await send(studio + '/chat/sessions/canvas/' + id + '/snapshot')).history
      const before = await history()
      const revision = (await send(path)).revision
      assert.equal(before.pending_progress.execution_budget.running, false)
      if (rollover) {
        const original = page
        page = await context.newPage()
        track(page)
        await page.goto(original.url())
        await page.getByRole('button', { name: '取得编辑权' }).click()
        await original.getByText('此画布当前只读', { exact: true }).waitFor()
        form = page.getByRole('form', { name: '创作问题' })
        assert.equal(before.pending_question.continuation, 'new_turn')
        assert.ok(before.pending_progress.execution_budget.remaining_seconds < 300)
      } else await page.reload()
      await button('打开画布助手').click()
      await form.getByText('继续核对敲门声吗？').waitFor()
      await form.getByText(/本轮剩余 \d+ 秒.*已完成 1 项工具调用/).waitFor({ timeout: 3000 })
      assert.equal(requests.length, 2)
      const reopened = await history()
      assert.equal(reopened.pending_request.request_id, before.pending_request.request_id)
      assert.deepEqual(reopened.pending_progress.execution_budget, before.pending_progress.execution_budget)
      await form.getByRole('button', { name: defer ? '暂缓' : rollover ? '开启新轮次继续' : '继续本轮' }).click()
      if (defer) {
        await form.waitFor({ state: 'hidden' })
        await page.reload()
        await button('打开画布助手').click()
        const finished = await history()
        assert.ok(!finished.pending_request)
        assert.equal(finished.turns.at(-1).request_id, before.pending_request.request_id)
        assert.equal((await send(path)).revision, revision)
        assert.equal(requests.length, 2)
        console.log('Prompt review deferred', id, before.pending_progress.execution_budget)
        return
      }
      if (rollover) {
        await form.getByText('还需核对吗？').waitFor()
        const next = await history()
        assert.notEqual(next.pending_request.request_id, before.pending_request.request_id)
        assert.equal(next.turns.at(-1).request_id, before.pending_request.request_id)
        await page.reload()
        await button('打开画布助手').click()
        await form.getByText('还需核对吗？').waitFor()
        const restored = await history()
        assert.deepEqual(restored.pending_progress.execution_budget, next.pending_progress.execution_budget)
        assert.equal(restored.pending_request.request_id, next.pending_request.request_id)
        const source = before.pending_request.request_id
        const decision = { question_id: before.pending_question.id, continuation: 'continue', answer: '继续' }
        const replay = await send(studio + '/chat/sessions/canvas/' + id + '/turns/' + source + '/answer', decision)
        assert.equal(replay.turn_id, next.pending_request.request_id)
        assert.equal(next.turns.at(-1).continued_turn_id, replay.turn_id)
        assert.equal(requests.length, 4)
        assert.equal((await send(path)).revision, revision)
        console.log('Review rollover', id, before.pending_progress.execution_budget, next.pending_progress.execution_budget)
        // execution_budget 按轮展示。新轮额度无法证明原操作的累计或追加上限。
        const budget = restored.pending_progress.execution_budget
        assert.equal(budget.running, false)
        assert.equal(budget.limit_seconds, 300)
        assert.equal(budget.remaining_seconds + budget.used_seconds, budget.limit_seconds)
        return
      }
    }
    await page.getByText(report, { exact: true }).waitFor()
    assert.equal(requests.length, pause ? 3 : 2)
    for (const value of ['专业技能 video-generation', '手写雨夜', '敲三次后转身', '遗漏', '重复', '状态跳变', '时序', '声音断裂', '对象错配'])
      assert.ok(requests.join('').includes(value), value)
    for (const value of ['门铃骤响', '追到街边']) assert.equal(requests.join('').includes(value), adjacent)
    assert.doesNotMatch(requests.join(''), /未选卡私有正文|原版敲一次/)
    const saved = await send(path)
    assert.equal(saved.document.cards.find(card => card.id === 'draft').prompt.segments[0].text, '手写雨夜')
    await page.reload()
    await button('打开画布助手').click()
    await page.getByText(report, { exact: true }).waitFor()
    assert.equal((await send(path)).revision, saved.revision)
    assert.equal(requests.length, pause ? 3 : 2)
    const receipts = await send(controls)
    assert.deepEqual([receipts.check_calls, receipts.media_calls], [[], []])
    console.log('Prompt review passed', id)
    return
  }
  await page.getByRole('menuitem', { name: '智能编写' }).click({ timeout: 5000 })
  await page.getByRole('textbox', { name: '本次生成建议' }).fill('采用雨夜')
  if (unsupported) {
    assert.equal((await send(path)).document.cards.find(card => card.id === 'draft').input_bindings[0].source.card_id, 'frame')
    await page.getByRole('dialog', { name: '智能编写' }).getByText('请核对参与者身份与素材引用').waitFor()
    assert.ok(await button('开始编写').isDisabled())
    assert.equal(requests.length, 0)
    assert.equal((await send(path)).revision, 1)
    const receipts = await send(controls)
    assert.deepEqual([receipts.calls, receipts.check_calls, receipts.media_calls], [[], [], []])
    console.log('Bound frame protected', id)
    return
  }
  assert.ok(await button('开始编写').isEnabled(), '智能编写应支持正文已引用的文字')
  await button('开始编写').click()
  const panel = page.getByRole('complementary', { name: '画布助手' })
  const approve = panel.getByRole('button', { name: '同意', exact: true })
  const editor = page.getByRole('textbox', { name: '模型正文', exact: true })
  if (rebind) {
    await Promise.race([started.promise, page.waitForTimeout(20000).then(() => { throw new Error('预演未返回') })])
    const current = await send(path)
    const doc = current.document
    doc.cards.push({ id: 'newNoise', type: 'content.text', text: '未授权雷鸣' })
    doc.cards.find(card => card.id === 'draft').input_bindings[0].source.card_id = 'newNoise'
    doc.edges[0].source_card = 'newNoise'
    await send(path, { request_id: crypto.randomUUID(), expected_revision: current.revision, document: doc }, 'PUT')
    const latest = await send(path)
    release.resolve()
    await panel.getByText('已准备雨夜初稿', { exact: true }).waitFor()
    await page.reload()
    await button('打开画布助手').click()
    await panel.getByText('已准备雨夜初稿', { exact: true }).waitFor()
    assert.equal(await approve.count(), 0)
    const session = studio + '/chat/sessions/canvas/' + id
    const turn = (await send(session + '/snapshot')).history.turns.find(item => item.proposal)
    assert.equal(turn.proposal.state, 'superseded')
    const refused = await page.request.post(session + '/proposals/' + turn.request_id + query, {
      data: { action: 'approve', expected_revision: latest.revision, decision_id: crypto.randomUUID(),
        group_ids: [turn.proposal.groups[0].id] },
    })
    assert.equal(refused.status(), 409, await refused.text())
    assert.match(requests.join(''), /敲门声/)
    assert.doesNotMatch(requests.join(''), /未授权雷鸣/)
    assert.deepEqual(await send(path), latest)
    const receipts = await send(controls)
    assert.deepEqual([receipts.calls, receipts.check_calls, receipts.media_calls], [[], [], []])
    console.log('Rebound prompt protected', id)
    return
  }
  if (late) {
    await Promise.race([started.promise, page.waitForTimeout(20000).then(() => { throw new Error('预演未返回') })])
    await button('提示词操作').click()
    await page.getByRole('menuitem', { name: '编辑提示词', exact: true }).click()
    await button('继续编辑').click()
    await page.getByRole('dialog', { name: '编辑提示词' }).waitFor({ state: 'hidden' })
    await editor.fill('等待时手写街道')
    assert.equal(await editor.textContent(), '等待时手写街道')
    await button('保存修改').click()
    assert.equal(await editor.textContent(), '等待时手写街道')
    await page.getByRole('status', { name: '画布保存状态' }).filter({ hasText: '已保存' }).waitFor()
    release.resolve()
    await panel.getByText('已准备雨夜初稿', { exact: true }).waitFor()
    assert.equal(await editor.textContent(), '等待时手写街道')
    await panel.getByText('发起时正文', { exact: true }).waitFor({ timeout: 5000 })
    for (const text of ['手写雨夜', '等待时手写街道', '雨夜的街道']) assert.ok((await panel.textContent()).includes(text))
    assert.equal(await button('编辑候选').count(), 0)
    assert.equal((await send(path)).document.cards.find(card => card.id === 'draft').prompt.segments[0].text, '等待时手写街道')
    assert.equal(await approve.count(), 0)
    await page.reload()
    await button('打开画布助手').click()
    await panel.getByText('发起时正文', { exact: true }).waitFor()
    assert.equal(await approve.count(), 0)
    const session = studio + '/chat/sessions/canvas/' + id
    const turn = (await send(session + '/snapshot')).history.turns.find(item => item.proposal)
    assert.equal(turn.proposal.state, 'superseded')
    const latest = await send(path)
    const refused = await page.request.post(session + '/proposals/' + turn.request_id + query, {
      data: { action: 'approve', expected_revision: latest.revision, decision_id: crypto.randomUUID(),
        group_ids: [turn.proposal.groups[0].id] },
    })
    assert.equal(refused.status(), 409, await refused.text())
    assert.equal((await send(path)).revision, latest.revision)
    assert.equal(requests.length, 3)
    const receipts = await send(controls)
    assert.deepEqual([receipts.calls, receipts.check_calls, receipts.media_calls], [[], [], []])
    console.log('Late prompt protected', id)
    return
  }
  await approve.waitFor()
  if (writingReference) assert.match(await editor.textContent(), /手写雨夜/)
  else assert.equal(await editor.textContent(), '手写雨夜')
  assert.equal(requests.length, writingReference ? 4 : 3)
  const received = requests.join('')
  if (writingReference) {
    assert.match(received, /敲门声/)
    assert.match(received, /先写主体初始姿态/)
  }
  for (const value of ['采用雨夜', '手写雨夜', '门闭', '敲三次后转身', '背向门', '等待上镜画面', 'story-video-model'])
    assert.ok(received.includes(value), value)
  assert.doesNotMatch(received, /原版敲一次|月下雨停|未选卡私有正文/)
  const comparison = panel.getByRole('region', { name: '正文差异' })
  if (alternatives) {
    assert.equal(await comparison.count(), 2, await panel.innerText())
    if (mixed) assert.equal(await panel.getByRole('radio').count(), 2, await panel.innerText())
    assert.ok(await approve.isDisabled())
    const session = studio + '/chat/sessions/canvas/' + id
    const turn = (await send(session + '/snapshot')).history.turns.find(item => item.proposal)
    const ids = turn.proposal.groups.map(group => group.id)
    const revision = (await send(path)).revision
    for (const extra of [{ group_ids: ids.slice(0, 1) }, { group_ids: ids, approval_mode: 'automatic' },
      { group_ids: ids, confirmation_text: '全部采用', confirmation_choices: ids.map(group_id => ({ group_id, action: 'approve' })) }]) {
      const rejected = await page.request.post(session + '/proposals/' + turn.request_id + query, {
        data: { action: 'approve', expected_revision: revision, decision_id: crypto.randomUUID(), ...extra },
      })
      assert.equal(rejected.status(), 422, await rejected.text())
      assert.match(await rejected.text(), /候选只能选择一份/)
    }
    assert.equal((await send(path)).revision, revision)
    await panel.getByRole('radio', { name: '街灯改稿' }).check()
    if (mixed) {
      const duration = panel.getByRole('checkbox', { name: '采用调整时长' })
      assert.equal(await duration.isChecked(), false)
      if (process.argv.includes('--duration')) await duration.check()
    }
  }
  await comparison.first().waitFor({ timeout: 5000 })
  if (writingReference) assert.match(await comparison.first().textContent(), /@文本1.*foley.*noise.*敲门声/)
  assert.match(await comparison.first().textContent(), /手写雨夜/)
  assert.match(await comparison.first().textContent(), /雨夜的街道/)
  await comparison.first().getByRole('button', { name: '下一处' }).click()
  if (rejectDraft) {
    assert.equal((await send(path)).revision, 1)
    await panel.getByRole('button', { name: '拒绝', exact: true }).click()
    await panel.getByRole('status', { name: '画布执行结果' }).last().waitFor()
    await page.reload()
    await button('打开画布助手').click()
    await panel.getByText('已准备雨夜初稿', { exact: true }).waitFor()
    const snapshot = await send(studio + '/chat/sessions/canvas/' + id + '/snapshot')
    assert.equal(snapshot.history.turns.find(item => item.proposal).proposal.state, 'rejected')
    assert.equal(await approve.count(), 0)
    const saved = await send(path)
    assert.equal(saved.revision, 1)
    const unchanged = saved.document.cards.find(card => card.id === 'draft')
    assert.equal(unchanged.prompt.segments[0].text, '手写雨夜')
    assert.equal(unchanged.input_bindings[0].source.card_id, 'noise')
    const receipts = await send(controls)
    assert.deepEqual([receipts.calls, receipts.check_calls, receipts.media_calls], [[], [], []])
    console.log('Rejected prompt preserved', id)
    return
  }
  const revoke = process.argv.includes('--revoke')
  const conflict = process.argv.includes('--manual-conflict')
  const manual = conflict || revoke || process.argv.includes('--edit')
  const accepted = manual ? '雨夜的街道，灯光亮起' : alternatives ? '街灯下的雨夜' : '雨夜的街道'
  if (manual) {
    await button('编辑候选').click({ timeout: 5000 })
    const candidate = panel.getByRole('textbox', { name: '编辑候选正文' })
    if (alternatives) assert.equal(await candidate.inputValue(), '街灯下的雨夜')
    await candidate.fill(accepted)
    assert.ok((await comparison.nth(alternatives ? 1 : 0).textContent()).includes(accepted))
    assert.equal(await editor.textContent(), '手写雨夜')
    // Switch identity only when the second write reaches the public save boundary.
    const target = '**/generation-canvases/' + id + '?*'
    if (conflict) await page.route(target, async route => {
      if (route.request().method() === 'PUT') {
        const current = await send(path)
        current.document.cards.find(card => card.id === 'draft').prompt.segments[0].text = '并发保存的手写稿'
        await send(path, { request_id: crypto.randomUUID(), document: current.document, expected_revision: current.revision }, 'PUT')
      }
      await route.continue()
    })
    if (revoke) await page.route(target, async route => {
      if (route.request().method() === 'PUT') await send(controls, { subject: ['default', 'reader'] })
      await route.continue()
    })
    const write = page.waitForResponse(response =>
      response.request().method() === 'PUT' && response.url().includes('/generation-canvases/' + id))
    await button('拒绝原建议并采用编辑稿').click()
    if (conflict) {
      assert.equal((await write).status(), 409)
      await page.unroute(target)
      await page.reload()
      await page.locator('article[data-card-id="draft"]').click()
      await editor.filter({ hasText: '并发保存的手写稿' }).waitFor({ timeout: 5000 })
      assert.equal((await send(path)).document.cards.find(card => card.id === 'draft').prompt.segments[0].text, '并发保存的手写稿')
      assert.equal(requests.length, writingReference ? 4 : 3)
      console.log('Manual draft conflict protected', id)
      return
    }
    if (revoke) {
      assert.equal((await write).status(), 403)
      assert.equal(await editor.textContent(), '手写雨夜')
      assert.equal((await send(path)).document.cards.find(card => card.id === 'draft').prompt.segments[0].text, '手写雨夜')
      await page.unroute(target)
      await send(controls, { subject: ['default', 'admin'] })
      await page.reload()
      await page.locator('article[data-card-id="draft"]').click()
      await editor.filter({ hasText: '手写雨夜' }).waitFor()
      assert.equal((await send(path)).document.cards.find(card => card.id === 'draft').prompt.segments[0].text, '手写雨夜')
      assert.equal(requests.length, writingReference ? 4 : 3)
      console.log('Revoked manual prompt protected', id)
      return
    }
    const saved = await write
    assert.ok(saved.ok())
    const replay = await send(path, saved.request().postDataJSON(), 'PUT')
    assert.equal(replay.revision, (await saved.json()).data.revision)
    assert.equal((await send(path)).revision, replay.revision)
  } else await approve.click()
  await editor.filter({ hasText: accepted }).waitFor()
  await page.getByRole('status', { name: '画布保存状态' }).filter({ hasText: '已保存' }).waitFor()
  const saved = await send(path)
  assert.equal(saved.document.cards.find(card => card.id === 'draft').prompt.segments[0].text, accepted)
  assert.equal(saved.document.cards.find(card => card.id === 'clip').prompt.segments[0].text, '未选卡私有正文')
  if (writingReference) {
    const target = saved.document.cards.find(card => card.id === 'draft')
    assert.equal(target.prompt.segments[1].binding_id, 'foley')
    assert.equal(target.input_bindings[0].source.card_id, 'noise')
  }
  if (mixed) assert.equal(saved.document.cards.find(card => card.id === 'draft').config.seconds, process.argv.includes('--duration') ? 5 : 8)
  await panel.getByRole('button', { name: '关闭画布助手' }).click()
  for (const [action, expected] of [['撤销操作', '手写雨夜'], ['重做操作', accepted]]) {
    await button(action).click()
    await page.getByRole('status', { name: '画布保存状态' }).filter({ hasText: '已保存' }).waitFor()
    assert.equal((await send(path)).document.cards.find(card => card.id === 'draft').prompt.segments[0].text, expected)
  }
  await page.reload()
  await page.locator('article[data-card-id="draft"]').click()
  await editor.filter({ hasText: accepted }).waitFor()
  assert.equal(requests.length, writingReference ? 4 : 3)
  await send(controls, { subject: ['default', 'reader'] })
  const other = await device({ viewport: { width: 390, height: 844 } })
  const reread = await storyboardRequests(other, controls).send(path)
  assert.deepEqual(reread.document.cards.find(card => card.id === 'draft'), saved.document.cards.find(card => card.id === 'draft'))
  await other.goto(page.url())
  await other.locator('article[data-card-id="draft"]').press('Enter')
  await other.getByRole('textbox', { name: '模型正文' }).filter({ hasText: accepted }).waitFor()
  assert.equal(requests.length, writingReference ? 4 : 3)
  const receipts = await send(controls)
  assert.deepEqual([receipts.calls, receipts.check_calls, receipts.media_calls], [[], [], []])
  console.log('Shot prompt passed', id)
}
try { await exercise() } finally { release.resolve(); assistant.close(); await cleanup() }
