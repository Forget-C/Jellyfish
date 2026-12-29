import assert from 'node:assert/strict'
import { requireAssistantTestDatabase } from './assistantTestDatabase.mjs'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
import { startAssistant } from './appearanceAssistant.browser-helpers.mjs'
import { enterUnderstanding, analyzeChapter } from './chapter-entry.mjs'

requireAssistantTestDatabase()
const joint = process.argv.includes('--scene-review')
const art = joint || process.argv.includes('--single-art')
const background = process.argv.includes('--background-camera')
const reconnect = process.argv.includes('--reconnect-camera')
const single = reconnect || background || process.argv.includes('--single-camera')
const eligibility = single || process.argv.includes('--eligibility')
const requests = []
const editing = process.argv.includes('--editing-progress')
const compareProgress = editing || process.argv.includes('--compare-progress')
const standard = compareProgress || process.argv.includes('--standard-camera')
const sequence = process.argv.includes('--sequence')
const openGoal = sequence || standard || art || eligibility || process.argv.includes('--open-goal')
const workspaceReturn = process.argv.includes('--workspace-return')
const takeover = process.argv.includes('--takeover')
const layouts = process.argv.includes('--assistant-layouts')
const delta = layouts || takeover || process.argv.includes('--camera-delta')
const handoff = delta || process.argv.includes('--handoff')
const partial = handoff || workspaceReturn || process.argv.includes('--partial')
const mixedPreview = process.argv.includes('--mixed-preview')
const deliver = mixedPreview || partial || process.argv.includes('--full')
const cameraReply = delta ? '平视改成手持仰拍门楣会增加压迫感，建议固定低机位仰拍。' : '延续门框构图。'
const advice = '第一场沿用固定全景。第二场敲门缺摄影，拟提交一次摄影候选，停在核对。第三场开门待选空镜或跟拍。未受理。'
const received = []
let hold
const provider = await startAssistant(async (messages, currentTurn, metadata) => {
  if (hold) {
    const gate = hold
    hold = undefined
    gate.entered.resolve()
    await gate.release.promise
  }
  requests.push(metadata)
  received.push(JSON.stringify(messages))
  if (joint && received.at(-1).includes('遮住门牌')) return { role: 'assistant', content: '已核对遮挡决定。' }
  if (joint && currentTurn.some(m => m.tool_call_id === 'skill')) {
    return { role: 'assistant', content:
      '摄影拟露门牌，剪辑要求延后揭示。请先决定遮挡方式，美术暂缓。' }
  }
  if (background && received.length > 2) return { role: 'assistant', content: '只讨论门框构图。' }
  if (eligibility && !metadata.tools?.length) return { role: 'assistant', content: '机位可以靠近门框。' }
  if (partial && String(currentTurn[0]?.content).startsWith('只核对当前选区')) {
    return currentTurn.some(m => m.tool_call_id === 'selection')
      ? { role: 'assistant', content: '选区已核对。' }
      : { role: 'assistant', tool_calls: [{ id: 'selection', index: 0, type: 'function',
          function: { name: 'read_canvas', arguments: '{}' } }] }
  }
  if (takeover && received.at(-1).includes('请复核本场交付决定')) return { role: 'assistant', content: '本场交付已核对。' }
  if (deliver && received.at(-1).includes('第一场呢')) return { role: 'assistant', content: '第一场也可沿用。' }
  if (deliver && received.length > 2 && !messages.some(m => m.tool_call_id === 'read_canvas')) {
    return { role: 'assistant', tool_calls: [{ id: 'read_canvas', index: 0, type: 'function',
      function: { name: 'read_canvas', arguments: '{}' } }] }
  }
  if (deliver && received.length > 2) return { role: 'assistant', content: cameraReply }
  return messages.some(m => m.tool_call_id === 'skill')
    ? { role: 'assistant', content: art ? '沿用首场红门，其他场次分别核对。' : openGoal ? advice : partial ? '**建议贴近门框。**' : '建议贴近门框。' }
    : { role: 'assistant', tool_calls: [{ id: 'skill', index: 0, type: 'function',
        function: { name: 'load_canvas_skill', arguments: JSON.stringify({ skill_id: 'shot-staging' }) } }] }
})
const references = process.argv.includes('--references')
const port = layouts ? 39485 : takeover ? 39156 : editing ? 39161 : sequence ? 39134 : reconnect ? 39162 : delta ? 39133 : joint ? 39128 : compareProgress ? 39160 : standard ? 39155 : handoff ? 39132 : background ? 39157 : art ? 39127 : single ? 39118 : workspaceReturn ? 39158 : references ? 48107 : eligibility ? 39165 : openGoal ? 39114 : partial ? 39105 : deliver ? 39115 : 39101
const { api, studio, origin, device, cleanup, output } = await chapterDeliveryRuntime({
  prefix: 'plan-assistant-', port, apiPort: port - 1000, env: {
    ...(mixedPreview && { CANVAS_BROWSER_STORYBOARD_VIDEO_FIXTURE: '1' }),
    CANVAS_BROWSER_ASSISTANT_PROVIDER: provider.url, PORTRAIT_BROWSER_FIXTURE: '1', CHAPTER_IDENTITY_TEST: '1',
    CANVAS_BROWSER_ANALYSIS: JSON.stringify({ identities: [], empty: [{ unit: 1, excerpt: '黑场。', reason: '没有具体人物' }] }),
  },
}).catch(error => { provider.close(); throw error })
async function run() {
  console.log(output)
  let page = await device()
  const controls = api + '/test/runtime-controls'
  const { send, track } = storyboardRequests(page, controls)
  const { send: reread } = storyboardRequests(await device(), controls)
  const url = origin + '/projects/canvas-project?tab=chapters'
  const click = name => page.getByRole('button', { name, exact: true }).click()
  const { id } = await enterUnderstanding({ page, url, index: 2, title: '雨夜', raw: '黑场。' })
  const path = studio + '/chapters/' + id
  await click('剧本')
  await click('生成剧本')
  await analyzeChapter(page, { id, api, send }, '授权补查全文身份')
  const saved = page.waitForResponse(r => r.url().endsWith('/chapters/' + id) && r.request().method() === 'PATCH')
  await click('保存')
  assert.ok((await saved).ok())
  const lines = ['第一场关灯', '第二场敲门']
  if (!deliver && !openGoal) lines.push('第三场开门')
  if (openGoal) lines.push('第三场开门', '第四场天亮')
  const scenes = lines.map((text, i) => ({ id: 's' + i, location: '门外', items: [{ id: 'a' + i, kind: 'action', text }] }))
  const objects = art ? [{ id: 'guard', name: '门卫', origin: 'manual' }] : undefined
  if (art) {
    scenes[2].participants = [{ id: 'visitor', name: '门卫', object_id: 'guard' }]
    scenes[2].items[0].participant_ids = ['visitor']
  }
  const chapter = await send(path, { structured_script: { scenes, objects } }, 'PATCH')
  let candidate
  const create = async name => {
    const url = path + '/shooting-plans/' + crypto.randomUUID()
    const edit_token = crypto.randomUUID()
    let plan = await send(url, { name, edit_token, basis_version: chapter.basis_version, revision: 0 }, 'PUT')
    if (joint && name === '门外长镜') {
      plan = await send(url, { name, edit_token, basis_version: chapter.basis_version, revision: plan.revision,
        direction: { statement: '保持悬念', decisions: { s2: '推门后才揭示', s1: '邻场秘密' },
          art: { s0: { text: '人工红门' } }, camera: { s2: { video_ratio: '', text: '近拍门牌' } },
          performance: { visitor: '门卫回头' }, sound: { a2: { layers: '门轴响' } },
          editing: { s2: { coverage: '延后揭示', continuity: '维持门轴方向' } } } }, 'PUT')
    }
    if (deliver && name === '独立讨论') {
      plan = await send(url, { name, edit_token, basis_version: chapter.basis_version, revision: plan.revision,
        add_shot: { id: crypto.randomUUID(), item_ids: ['a0', 'a1'], intent: '跨场', technique: '平视', picture: '门外', duration: 4,
          source_ranges: { a0: { scope: '关灯', handoff: '穿过走廊' }, a1: { scope: '敲门' } } } }, 'PUT')
    } else if (deliver) for (const item of ['a0', 'a1']) {
      plan = await send(url, { name, edit_token, basis_version: chapter.basis_version, revision: plan.revision,
        add_shot: { id: crypto.randomUUID(), item_ids: [item], intent: '门框', technique: '平视', picture: '门外', duration: 4 } }, 'PUT')
    }
    if (deliver && name === '门外长镜') {
      const shot = plan.shots[1].id
      plan = await send(url, { name, edit_token, basis_version: chapter.basis_version, revision: plan.revision,
        plan_still: { shot_id: shot, approach_id: shot, position: { position_id: 'p-door', purpose: 'external', intent: '门框' },
          source: '外拍组' } }, 'PUT')
      if (mixedPreview) {
        const model_id = 'story-video-model'
        await send(api + '/api/v1/llm/models/' + model_id, { capability_profile: { video_modes: {
          first_frame: { supported: true, ratios: ['16:9'], reference_kinds: ['image'], max_references: 1,
            duration_by_resolution: { '720p': [5] } },
        } } }, 'PATCH')
        const base = { name, edit_token, basis_version: chapter.basis_version }
        plan = await send(url, { ...base, revision: plan.revision, video_selection: { scene_id: 's1', model_id } }, 'PUT')
        plan = await send(url, { ...base, revision: plan.revision, plan_video: [{
          shot_id: shot, approach_id: shot, position: { position_id: 'p-video', purpose: 'video', start: '静止', end: '敲门', intent: '敲门' },
          segment: {}, start_seconds: 0, end_seconds: 4, model_id, mode: 'first_frame', resolution: '720p', ratio: '16:9',
          seconds: 5, references: ['image'],
        }] }, 'PUT')
      }
      const task = await send(url + '/direction-tasks', { edit_token, revision: plan.revision, camera: true,
        target: 's0', request_id: crypto.randomUUID() })
      const endpoint = api + '/api/v1/film/tasks/' + task.task_id + '/result'
      for (let attempt = 0; attempt < 100; attempt++) {
        const result = await reread(endpoint)
        if (result.status === 'succeeded') {
          candidate = { endpoint, result, id: task.task_id }
          break
        }
        assert.notEqual(result.status, 'failed', result.error)
        await page.waitForTimeout(150)
      }
      assert.ok(candidate)
      assert.match(JSON.stringify(candidate.result), /中景从远端客观观察/)
      assert.equal(candidate.result.metadata.design_targets.camera, 's0')
      assert.equal(candidate.result.result.status, 'candidate')
    }
    await send(url + '/editor', { action: 'release', edit_token })
    return url
  }
  const a = await create('门外长镜')
  const b = await create('独立讨论')
  const before = await send(a)
  const canvases = path + '/canvases?project_id=canvas-project'
  const original = await send(canvases)
  const open = async name => {
    await page.goto(origin + '/projects/canvas-project?tab=chapters')
    await page.getByRole('row').filter({ hasText: '雨夜' }).getByRole('button', { name: '画布', exact: true }).click()
    await click(name)
  }
  if (deliver) {
    const restricted = await reread(b)
    await open('独立讨论')
    await click('编辑摄影方向')
    await page.getByLabel('摄影场次').selectOption('s0')
    await click('打开方案助手')
    await click('预览交付影响')
    await page.getByRole('region', { name: '交付影响' }).getByText(/拒绝截断跨场镜头/).waitFor()
    await click('收起交付影响')
    assert.deepEqual(await reread(b), restricted)
    assert.deepEqual(await reread(canvases), original)
    assert.equal(received.length, 0)
    await click('返回画布列表')
  }
  await open('门外长镜')
  if (joint) {
    const discuss = async (question, reply) => {
      await click('编辑美术与环境')
      await page.getByLabel('美术场次').selectOption('s2')
      if (!received.length) await click('与助手讨论美术')
      const input = page.getByLabel('给方案助手发消息')
      assert.match(await input.getAttribute('placeholder') ?? '', /核对本场多专业设计/)
      await input.fill(question)
      await click('发送消息')
      await page.getByText(reply).waitFor({ timeout: 15000 })
    }
    await discuss('核对本场多专业设计，门牌何时揭示？', '摄影拟露门牌，剪辑要求延后揭示。请先决定遮挡方式，美术暂缓。')
    assert.deepEqual(await reread(a), before)
    for (const text of ['推门后才揭示', '近拍门牌', '门卫回头', '门轴响', '延后揭示', '维持门轴方向']) {
      assert.ok(received[0].includes(text), text)
    }
    assert.doesNotMatch(received[0], /邻场秘密|人工红门/)
    await page.getByLabel('本场美术决定', { exact: true }).fill('遮住门牌')
    await click('采用美术决定')
    await page.getByRole('button', { name: '编辑美术与环境' }).waitFor()
    const adopted = await reread(a)
    assert.deepEqual(adopted.direction, { ...before.direction, art: { ...before.direction.art, s2: { text: '遮住门牌', place_id: '' } } })
    await discuss('核对本场美术决定', '已核对遮挡决定。')
    assert.match(received.at(-1), /遮住门牌/)
    assert.doesNotMatch(received.at(-1), /邻场秘密|人工红门|门卫回头|门轴响/)
    assert.deepEqual(await reread(a), adopted)
    const control = await send(controls)
    assert.deepEqual(control.direction_calls ?? [], [])
    assert.deepEqual(control.media_calls, [])
    console.log(a, adopted.revision, received.length)
    return
  }
  if (openGoal) {
    await click('编辑导演决定')
    await page.getByRole('textbox', { name: '决定内容' }).fill('保持悬念')
    await click('保存并采用')
    await page.getByText('已采用 · 导演阐述').waitFor()
    if (art) {
      await click('编辑美术与环境')
      const scene = page.getByLabel('美术场次')
      await scene.selectOption('s0')
      await page.getByLabel('本场美术决定', { exact: true }).fill('人工例外：门框保持红色')
      await click('采用美术决定')
      await click('编辑美术与环境')
      await scene.selectOption('s0')
      await click('与助手讨论美术')
      const authorize = page.getByRole('button', { name: '授权助手补本场美术' })
      assert.equal(await authorize.count(), 0)
      const project = studio + '/projects/canvas-project'
      const [adopted, originalProject, originalChapter] = await Promise.all([a, project, path].map(url => reread(url)))
      assert.equal(adopted.shared_looks?.length ?? 0, 0)
      await page.getByLabel('给方案助手发消息').fill('前三场美术怎么设计？')
      await click('发送消息')
      await page.getByText('沿用首场红门，其他场次分别核对。').waitFor({ timeout: 15000 })
      assert.equal(received.length, 2)
      for (const line of [...lines.slice(0, 3), '保持悬念', '门框保持红色']) assert.ok(received[0].includes(line), line)
      assert.doesNotMatch(received[0], /第四场天亮/)
      assert.equal((await send(controls)).direction_calls?.length ?? 0, 0)
      await scene.selectOption('s1')
      await send(controls, { report_mode: 'blocked' })
      await authorize.click({ timeout: 4000 })
      const blocked = '美术设计受阻 · 表达要求冲突'
      await page.getByText(blocked, { exact: true }).waitFor({ timeout: 15000 })
      await page.locator('[data-design-receipt]').filter({ hasText: '第 2 场 · 门外 · 缺项 · ' + blocked }).waitFor()
      assert.deepEqual(await reread(a), adopted)
      await send(controls, { report_mode: 'done' })
      await scene.selectOption('s2')
      await authorize.click({ timeout: 4000 })
      await page.getByText('美术候选待核对', { exact: true }).waitFor({ timeout: 15000 })
      assert.equal(await authorize.count(), 0)
      const { direction_calls: calls, media_calls: media } = await send(controls)
      assert.equal(calls.length, 4)
      assert.deepEqual([calls[1], calls[3]].map(call => JSON.parse(call.at(-1)).target), ['s1', 's2'])
      assert.match(JSON.stringify(calls.slice(0, 2)), /第二场敲门/)
      assert.doesNotMatch(JSON.stringify(calls.slice(0, 2)), /第三场开门/)
      assert.match(JSON.stringify(calls.slice(2)), /第三场开门/)
      assert.match(JSON.stringify(calls.slice(2)), /门卫/)
      assert.doesNotMatch(JSON.stringify(calls.slice(2)), /第二场敲门/)
      assert.match(JSON.stringify(calls), /保持悬念/)
      assert.doesNotMatch(JSON.stringify(calls), /第一场关灯|第四场天亮|门框保持红色/)
      assert.deepEqual(media, [])
      assert.deepEqual(await reread(a), adopted)
      assert.deepEqual(await reread(project), originalProject)
      assert.deepEqual(await reread(path), originalChapter)
      return
    }
    await click('编辑摄影方向')
    const scene = page.getByLabel('摄影场次')
    await scene.selectOption('s0')
    await page.getByLabel('本场摄影方向', { exact: true }).fill('固定全景')
    await click('采用摄影方向')
    await click('编辑摄影方向')
    await scene.selectOption('s3')
    await click('打开方案助手')
    const initial = await reread(a)
    const tasks = async () => (await reread(api + '/api/v1/film/tasks?project_id=canvas-project')).items.map(t => t.task_id)
    const previous = await tasks()
    await page.getByLabel('给方案助手发消息').fill(sequence
      ? '授权补齐前三场摄影和美术，生成分镜，审查通过后加入画布，到此为止。'
      : eligibility ? '怎样让前三场更紧张' : '我想让前三场更紧张，怎么拍？')
    await click('发送消息')
    await page.getByText(advice).waitFor()
    assert.equal(received.length, 2)
    for (const line of lines.slice(0, 3)) assert.ok(received[0].includes(line), line)
    const prompt = JSON.parse(received[0]).find(message => message.role === 'system').content
    assert.match(prompt, /"已采用"\s*:\s*"固定全景"/)
    assert.equal(prompt.match(/"专业设计"\s*:\s*"缺项"/g)?.length, 2)
    assert.doesNotMatch(received[0], /第四场天亮/)
    const [turn] = await reread(a + '/assistant')
    assert.match(turn.label, /前 3 场/)
    const invalid = await page.request.post(a + '/assistant', { data: {
      ...turn.command, request_id: crypto.randomUUID(), text: '如何让前五场更紧张',
    } })
    assert.equal(invalid.status(), 409)
    assert.ok(turn.skills.some(skill => skill.id === 'script-planning'))
    assert.deepEqual(await reread(a), initial)
    assert.deepEqual(await tasks(), previous)
    assert.equal((await send(controls)).direction_calls?.length ?? 0, 0)
    if (sequence) {
      assert.deepEqual((await send(controls)).media_calls, [])
      await page.getByText('多步要求仅作讨论，不会连续受理。分镜须经审查，加入画布需另行确认，不会自动生成视频。').waitFor({ timeout: 3000 })
      console.log(turn.command.request_id, turn.label)
      return
    }
    if (!single) await click('收起方案助手')
    await scene.selectOption('s1')
    if (single || standard) await send(controls, { pause_worker: true })
    if (single) {
      const action = page.getByRole('region', { name: '助手单场摄影' })
      await action.getByText(/第 2 场.*最多两次文本请求，费用未知.*停在候选核对/).waitFor({ timeout: 3000 })
    }
    const receipt = page.waitForResponse(r => r.url().endsWith('/direction-tasks'))
    await click(single ? '授权助手补本场摄影' : '授权生成本场摄影')
    const response = await receipt
    assert.ok(response.ok(), await response.text())
    const task = (await response.json()).data.task_id
    if (standard) {
      await click('打开方案助手')
      const panel = page.getByRole('region', { name: '助手单场摄影' })
      await panel.getByText('已受理本场摄影 · ' + task).waitFor({ timeout: 5000 })
      await panel.getByText(/第 2 场.*缺项.*已排队/).waitFor({ timeout: 5000 })
      assert.equal((await reread(api + '/api/v1/film/tasks/' + task + '/result')).status, 'queued')
      let observer
      if (compareProgress) {
        observer = await device()
        await observer.goto(url)
        await observer.getByRole('button', { name: '任务中心', exact: true }).click()
        const card = observer.getByRole('dialog', { name: '任务中心' }).getByRole('group', { name: task })
        await card.getByText(task.slice(0, 8), { exact: true }).waitFor({ timeout: 8000 })
        await card.getByText('排队中', { exact: true }).waitFor()
      }
      const editor = page.getByLabel('给方案助手发消息')
      const capture = () => editor.evaluate(input => ({
        text: input.value, focused: document.activeElement === input,
        start: input.selectionStart, end: input.selectionEnd, scroll: input.scrollTop,
      }))
      let before
      if (editing) {
        if (process.argv.includes('--narrow')) await page.setViewportSize({ width: 390, height: 844 })
        await editor.fill('保留输入，稍后再讨论摄影。\n'.repeat(40))
        await editor.focus()
        await editor.evaluate(input => { input.setSelectionRange(65, 79); input.scrollTop = 80 })
        before = await capture()
        assert.ok(before.focused && before.end > before.start && before.scroll > 0)
      }
      await send(controls, { pause_worker: false })
      await panel.getByText(/第 2 场.*摄影候选待核对/).waitFor()
      if (observer) {
        const center = observer.getByRole('dialog', { name: '任务中心' })
        const card = center.getByRole('group', { name: task })
        await card.getByText('执行完成', { exact: true }).waitFor({ timeout: 8000 })
        if (editing) {
          await panel.getByRole('status').filter({ hasText: '摄影候选待核对' }).waitFor({ timeout: 2500 })
          assert.deepEqual(await capture(), before)
          assert.equal(await page.getByText('专业设计有更新', { exact: true }).count(), 0)
        }
        assert.doesNotMatch(await card.innerText(), /%/)
        await center.getByRole('button', { name: /历\s*史/ }).click()
        const history = observer.getByRole('dialog', { name: '任务历史' })
        await history.getByRole('row').filter({ hasText: '执行完成' }).getByText('查看结果').click()
        const result = observer.getByRole('dialog', { name: '任务结果' }).locator('p').filter({ hasText: task })
        assert.match(await result.innerText({ timeout: 5000 }), /执行完成/)
        assert.doesNotMatch(await result.innerText(), /%/)
        await observer.close()
      }
      await click('收起方案助手')
    }
    let followup
    if (single) {
      await page.getByText('已受理本场摄影 · ' + task).waitFor()
      if (background) {
        const text = '只讨论本场门框构图'
        await page.getByLabel('给方案助手发消息').fill(text)
        await click('发送消息')
        await page.getByText('只讨论门框构图。').waitFor()
        const turns = await reread(a + '/assistant')
        assert.equal(turns.length, 2)
        followup = turns[1]
        assert.notEqual(followup.command.request_id, turn.command.request_id)
        assert.equal(followup.command.text, text)
        assert.equal(followup.command.scene_id, 's1')
        assert.equal(followup.reply, '只讨论门框构图。')
      }
      await click('收起方案助手')
      if (reconnect) {
        await click('返回画布列表')
        await page.reload()
        await open('门外长镜')
        await click('编辑摄影方向')
        await page.getByLabel('摄影场次').selectOption('s1')
        await click('打开方案助手')
        await page.getByText(advice).waitFor()
        await click('查看设计进度')
        const queued = page.getByRole('region', { name: '设计进度' }).locator('p').filter({ hasText: task })
        await queued.getByText('摄影 · 已排队').waitFor()
        assert.equal(received.length, 2)
        assert.deepEqual(await tasks(), [task, ...previous])
        await page.close()
        assert.equal((await reread(controls)).direction_calls?.length ?? 0, 0)
        await reread(controls, { pause_worker: false })
        for (let i = 0; i < 100; i++) {
          if ((await reread(api + '/api/v1/film/tasks/' + task + '/result')).status === 'succeeded') break
          await new Promise(resolve => setTimeout(resolve, 150))
        }
        assert.equal((await reread(api + '/api/v1/film/tasks/' + task + '/result')).status, 'succeeded')
        const completed = await reread(controls)
        assert.equal(completed.direction_calls.length, 2)
        assert.deepEqual(completed.media_calls, [])
        assert.equal(received.length, 2)
        page = await device()
        track(page)
        await open('门外长镜')
        const claim = page.getByRole('button', { name: '接管方案' })
        await claim.or(page.locator('button:enabled').filter({ hasText: '编辑摄影方向' })).first().waitFor()
        if (await claim.isVisible()) await claim.click()
        await click('编辑摄影方向')
        await page.getByLabel('摄影场次').selectOption('s1')
        await click('查看设计进度')
        console.log(turn.command.request_id, task, '完成于关窗期间')
      } else {
        const replay = await send(a + '/direction-tasks', response.request().postDataJSON())
        assert.equal(replay.task_id, task)
        const queued = await reread(api + '/api/v1/film/tasks/' + task + '/result')
        assert.equal(queued.status, 'queued')
        assert.ok(queued.initiator_user_id)
        await click('查看设计进度')
        const progress = page.getByRole('region', { name: '设计进度' })
        const row = progress.locator('p').filter({ hasText: task })
        await row.getByText('摄影 · 已排队').waitFor({ timeout: 5000 })
        assert.ok((await row.innerText()).includes('发起人 · ' + queued.initiator_user_id))
        await send(controls, { pause_worker: false })
      }
    }
    if (!reconnect) await page.getByText('摄影候选待核对', { exact: true }).waitFor()
    await click('打开方案助手')
    await page.getByText(advice).waitFor()
    const result = await reread(api + '/api/v1/film/tasks/' + task + '/result')
    assert.equal(result.status, 'succeeded')
    if (single) {
      await click('刷新设计进度')
      const row = page.getByRole('region', { name: '设计进度' }).locator('p').filter({ hasText: task })
      await row.getByText('摄影 · 待核对').waitFor({ timeout: 5000 })
      assert.ok((await row.innerText()).includes(result.result.text))
    }
    assert.deepEqual(await tasks(), [task, ...previous])
    const { direction_calls: calls, media_calls: media } = await send(controls)
    assert.equal(calls.length, 2)
    assert.deepEqual(JSON.parse(calls[1].at(-1)).scenes.map(s => s.id), ['s1'])
    assert.doesNotMatch(JSON.stringify(calls), /第一场关灯|第三场开门|第四场天亮/)
    assert.deepEqual(media, [])
    assert.deepEqual(await reread(a), initial)
    if (standard) {
      await click('收起方案助手')
      const save = page.waitForResponse(r => new URL(r.url()).pathname === new URL(a).pathname && r.request().method() === 'PUT')
      await click('采用摄影方向')
      const saved = await save
      assert.ok(saved.ok(), await saved.text())
      assert.equal(saved.request().postDataJSON().direction_task_id, task)
      await page.getByRole('button', { name: '编辑摄影方向' }).waitFor()
      const adopted = await reread(a)
      assert.equal(adopted.direction.camera.s1.text, result.result.text)
      assert.equal(adopted.direction.camera.s0.text, '固定全景')
      assert.deepEqual(await tasks(), [task, ...previous])
      assert.equal((await send(controls)).direction_calls.length, 2)
      assert.equal(received.length, 2)
      console.log(task, result.initiator_user_id, adopted.revision)
      return
    }
    if (background) {
      assert.deepEqual(await reread(a + '/assistant'), [turn, followup])
      assert.equal(received.length, 3)
      console.log(turn.command.request_id, task, followup.command.request_id, result.status)
      return
    }
    assert.deepEqual(await reread(a + '/assistant'), [turn])
    assert.equal(received.length, 2)
    if (reconnect) return
    if (!eligibility) {
      for (const text of ['前一场的机位如何衔接？', '前两场还是前三场？', '不要讨论前三场']) {
        const ambiguous = await page.request.post(a + '/assistant', { data: {
          ...turn.command, request_id: crypto.randomUUID(), text,
        } })
        assert.equal(ambiguous.status(), 409)
      }
      assert.equal(received.length, 2)
      const two = await send(a + '/assistant', {
        ...turn.command, request_id: crypto.randomUUID(), text: '如何让前两场更紧凑',
      })
      assert.match(two.label, /前 2 场/)
      const basis = JSON.parse(received[2]).find(message => message.role === 'system').content
      assert.match(basis, /第一场关灯.*第二场敲门/s)
      assert.doesNotMatch(basis, /第三场开门|第四场天亮/)
    }
    if (eligibility) {
      const tools = requests[0].tools.map(t => t.function.name)
      assert.deepEqual(tools.sort(), ['load_canvas_skill', 'read_canvas_skill_example'])
      const stale = await page.request.post(a + '/direction-tasks', { data: {
        ...response.request().postDataJSON(), request_id: crypto.randomUUID(), edit_token: crypto.randomUUID(),
      } })
      assert.equal(stale.status(), 409, await stale.text())
      const llm = api + '/api/v1/llm'
      await send(llm + '/models/' + turn.model_id, { capability_profile: { tool_results: false, video_inputs: false } }, 'PATCH')
      await page.getByLabel('给方案助手发消息').fill('请调用工具审看视频，再讨论机位')
      const pending = page.waitForResponse(r => r.url().endsWith('/assistant') && r.request().method() === 'POST')
      await click('发送消息')
      const discussion = await pending
      assert.ok(discussion.ok(), await discussion.text())
      const last = (await reread(a + '/assistant')).at(-1)
      assert.equal(last.model_id, turn.model_id)
      assert.equal(requests.at(-1).model, requests[0].model)
      assert.equal(requests.at(-1).tools?.length ?? 0, 0)
      assert.match(last.reply, /不支持.*工具/)
      assert.match(last.reply, /视频.*手动/)
      assert.match(last.reply, /机位可以靠近门框/)
      await page.getByText(/不支持.*工具/).waitFor()
      const unavailable = await page.request.post(a + '/assistant', { data: {
        ...last.command, request_id: crypto.randomUUID(), text: '/missing-skill 请用这个专业方法分析',
      } })
      assert.equal(unavailable.status(), 409)
      assert.match(await unavailable.text(), /技能不可用.*手动/)
      assert.equal(requests.length, 3)
      assert.deepEqual(await tasks(), [task, ...previous])
      assert.deepEqual(await reread(a), initial)
      assert.deepEqual((await send(controls)).media_calls, [])
    }
    console.log(turn.command.request_id, task, result.status)
    return
  }
  await click('编辑摄影方向')
  await page.getByLabel('摄影场次').selectOption('s1')
  await click('打开方案助手')
  await page.getByLabel('给方案助手发消息').fill('只讨论机位')
  const post = page.waitForResponse(r => r.url().endsWith('/assistant') && r.request().method() === 'POST')
  await click('发送消息')
  const response = await post
  assert.ok(response.ok(), await response.text())
  await page.getByText('建议贴近门框。').waitFor()
  assert.equal(received.length, 2)
  assert.match(received[0], /第二场敲门/)
  assert.doesNotMatch(received[0], /实施步骤与涉及的卡片|转换为可审批的修改提案/)
  assert.doesNotMatch(received[0], /第一场关灯|独立讨论/)
  assert.match(received[1], /shot-staging/)
  const [turn] = await reread(a + '/assistant')
  assert.match(turn.label, /门外长镜 · 摄影 · 第 2 场 .*依据：已采用剧本/)
  assert.ok(turn.skills.some(skill => skill.id === 'shot-staging'))
  assert.deepEqual(await send(a + '/assistant', turn.command), turn)
  for (const command of [{ ...turn.command, text: '改稿' }, { ...turn.command, request_id: crypto.randomUUID(), scene_id: 'missing' }]) {
    const invalid = await page.request.post(a + '/assistant', { data: command })
    assert.equal(invalid.status(), 409)
  }
  assert.equal(received.length, 2)
  if (deliver) {
    const savedPlan = await reread(a)
    await click('预览交付影响')
    const preview = page.getByRole('region', { name: '交付影响' })
    await preview.getByText(/首次交付将新建配对画布/).waitFor()
    assert.match(await preview.innerText(), /可纳入/)
    assert.match(await preview.innerText(), /p-door.*随新镜卡加入/)
    if (mixedPreview) {
      assert.match(await preview.innerText(), /p-video.*受限，请核对视频模型和图片输入/)
      await click('收起交付影响')
      assert.deepEqual(await reread(a), savedPlan)
      assert.deepEqual(await reread(canvases), original)
      assert.equal(received.length, 2)
      console.log('静态位置可用，视频缺图，公开重读无变化')
      return
    }
    assert.match(await preview.innerText(), new RegExp(before.shots[1].id))
    assert.equal(await preview.getByRole('article').count(), 1)
    await preview.getByLabel('预览范围').selectOption('all')
    assert.equal(await preview.getByRole('article').count(), 2)
    await preview.getByLabel('预览范围').selectOption(before.shots[0].id)
    assert.equal(await preview.getByRole('article').count(), 1)
    assert.match(await preview.innerText(), new RegExp(before.shots[0].id))
    await click('收起交付影响')
    assert.deepEqual(await reread(a), savedPlan)
    assert.deepEqual(await reread(canvases), original)
    assert.equal(received.length, 2)
    assert.deepEqual((await reread(controls)).media_calls, [])
  }
  if (!handoff) await click('返回画布列表')
  if (deliver) {
    const tasks = await reread(api + '/api/v1/film/tasks')
    if (workspaceReturn) {
      await page.goto(origin + '/projects/canvas-project?tab=dashboard')
      await page.getByRole('group', { name: '选择章节' }).getByRole('button', { name: '雨夜' }).click()
      await click('画布')
      await click('门外长镜')
      await click('编辑摄影方向')
      await click('返回画布列表')
      await click('返回')
      await page.waitForURL('**/canvas-project?tab=dashboard')
      await page.goto(url)
      await click(/雨夜 · 编辑章节/)
      await click('剧本')
      await click('查看画布')
      await click('门外长镜')
      await click('编辑摄影方向')
      await click('返回画布列表')
      await click('返回')
      await page.getByRole('button', { name: '查看画布', exact: true }).waitFor()
      assert.deepEqual(await reread(a), before)
      assert.deepEqual(await reread(canvases), original)
    }
    const createTrial = async name => {
      const trial = await send(canvases + '&request_id=' + crypto.randomUUID(), {})
      await send(path + '/canvases/' + trial.id + '/name?project_id=canvas-project',
        { name, expected_revision: trial.revision }, 'PATCH')
      return trial
    }
    const existing = handoff && await createTrial(before.name)
    const trialUrl = existing && studio + '/generation-canvases/' + existing.id + '?project_id=canvas-project'
    const trialState = existing && await reread(trialUrl)
    const other = handoff && await reread(b)
    if (handoff) {
      await click('预览交付影响')
      await click('在交付区核对本场首交')
      assert.ok(await page.getByLabel('拟交付第 2 场').isChecked())
      assert.ok(!await page.getByLabel('拟交付第 1 场').isChecked())
      assert.deepEqual(await reread(a), before)
    } else {
      await open('门外长镜')
      for (const i of partial ? [2] : [1, 2]) await page.getByLabel('拟交付第 ' + i + ' 场', { exact: true }).check()
    }
    const submitted = page.waitForResponse(r => r.url().includes('/first-delivery?'))
    await click('交付并打开新画布')
    const result = await submitted
    assert.ok(result.ok(), await result.text())
    const { canvas_id } = (await result.json()).data
    await page.waitForURL('**/canvases/' + canvas_id)
    const canvas = studio + '/generation-canvases/' + canvas_id + '?project_id=canvas-project'
    let paired = await reread(canvas)
    assert.equal(paired.document.fixed_source.shooting_plan_id, before.id)
    assert.equal((await reread(a)).first_delivery.added.length, partial ? 1 : 2)
    assert.equal((await reread(a)).first_delivery.canvas_id, canvas_id)
    if (handoff) {
      const fixed = paired.document.fixed_source
      const receipt = (await reread(a)).first_delivery
      assert.deepEqual(receipt, (await result.json()).data)
      assert.equal(receipt.basis_version, before.basis_version)
      assert.equal(fixed.whole_chapter, true)
      assert.equal(paired.document.cards.find(c => c.id === fixed.card_id).text, before.structured_script.source_text)
      assert.deepEqual(Object.keys(fixed.shot_basis), [receipt.card_id])
      assert.equal(receipt.shot_id, before.shots[1].id)
      assert.equal(received.length, 2)
      assert.deepEqual((await reread(controls)).media_calls, [])
    }
    if (delta) {
      const { openCanvasCard, closeCanvasDetails } = await import('./generationCanvasWorkbench.browser-helpers.mjs')
      const details = await openCanvasCard(page, Object.keys(paired.document.fixed_source.shot_basis)[0])
      await details.getByRole('button', { name: '当前画布设计' }).click()
      await page.getByLabel('设计要求', { exact: true }).fill('手持仰拍门楣')
      await click('预览影响')
      await click('采用设计')
      await click('完成')
      await closeCanvasDetails(page)
      await click('保存画布')
      await page.getByLabel('画布保存状态').filter({ hasText: '已保存' }).waitFor()
      paired = await reread(canvas)
    }
    const delivered = await reread(canvases)
    assert.equal(delivered.items.length, original.items.length + (existing ? 2 : 1))
    if (existing) assert.deepEqual(delivered.items.map(row => row.id).sort(), [...original.items.map(row => row.id), existing.id, canvas_id].sort())
    else assert.equal(delivered.items[0].id, canvas_id)
    if (workspaceReturn) {
      const originalPlan = await reread(a)
      const manuscript = structuredClone(scenes)
      manuscript[0].items[0].text = '第一场改为开灯'
      await send(path, { structured_script: { scenes: manuscript } }, 'PATCH')
      const revised = await reread(path)
      const tab = await device({ viewport: { width: 1440, height: 900 } })
      const button = name => tab.getByRole('button', { name, exact: true })
      await tab.goto(url)
      await tab.getByRole('row').filter({ hasText: '雨夜' }).getByRole('button', { name: '画布', exact: true }).click()
      const pair = tab.getByRole('link', { name: before.name, exact: true })
      await pair.waitFor()
      assert.equal(await tab.getByText(before.name, { exact: true }).count(), 1)
      await button('返回').click()
      await button('任务中心').click()
      await tab.getByRole('dialog', { name: '任务中心' }).getByRole('button', { name: /历\s*史/ }).click()
      const history = tab.getByRole('dialog', { name: '任务历史' })
      await history.getByRole('row').filter({ hasText: before.name }).getByText('查看', { exact: true }).click()
      const receipt = tab.locator(':focus').filter({ hasText: candidate.id.slice(0, 8) })
      await receipt.waitFor({ timeout: 5000 })
      assert.match(await receipt.innerText(), /门外长镜.*第 1 场.*摄影/)
      await button('定位摄影').click()
      assert.equal(await tab.getByLabel('摄影场次').inputValue(), 's0')
      await button('打开方案助手').click()
      await button('查证上游资料').click()
      const source = tab.getByRole('region', { name: '上游查证' })
      await source.getByText('第一场关灯').waitFor()
      assert.doesNotMatch(await source.innerText(), /改为开灯/)
      await source.getByRole('checkbox', { name: '本轮对照当前正式剧本和原文' }).check()
      await source.getByText('第一场改为开灯').waitFor()
      await button('收起方案助手').click()
      assert.equal(await tab.getByLabel('摄影场次').inputValue(), 's0')
      await button('返回画布列表').click()
      await pair.waitFor()
      assert.deepEqual(await reread(a), originalPlan)
      assert.deepEqual(await reread(path), revised)
      assert.deepEqual((await reread(canvas)).document, paired.document)
      assert.deepEqual(await reread(candidate.endpoint), candidate.result)
      assert.deepEqual(await reread(api + '/api/v1/film/tasks'), tasks)
      assert.deepEqual((await reread(controls)).media_calls, [])
      assert.equal(received.length, 2)
      console.log('workspace', id, before.id, canvas_id, candidate.id, received.length)
      return
    }
    const trial = existing || await createTrial(paired.document.name)
    if (handoff) {
      assert.equal(trialState.document.name, paired.document.name)
      assert.deepEqual(await reread(trialUrl), trialState)
      assert.deepEqual(await reread(b), other)
    }
    const sameName = await reread(studio + '/chat/sessions/canvas/' + trial.id + '/snapshot')
    assert.equal(sameName.history.plan_turns, undefined)
    assert.deepEqual(sameName.history.turns, [])
    if (partial || references) {
      const card = paired.document.cards.find(c => c.type === 'direction.shot')
      await page.locator('[data-card-id="' + card.id + '"] > header').first().click()
      if (await page.locator('.generation-editor-mask').isVisible()) await page.keyboard.press('Escape')
    }
    await click('打开画布助手')
    await page.getByText('只讨论机位', { exact: true }).waitFor({ timeout: 5000 })
    const current = await reread(a)
    const peer = await device()
    const whileReplying = async (start, attempt) => {
      const gate = hold = { entered: Promise.withResolvers(), release: Promise.withResolvers() }
      try {
        await start()
        await Promise.race([gate.entered.promise, peer.waitForTimeout(12000).then(() => { throw Error('未收到请求') })])
        const blocked = await attempt()
        assert.equal(blocked.status(), 409, await blocked.text())
        assert.match(await blocked.text(), /上一轮回复/)
      } finally { gate.release.resolve() }
    }
    await page.getByRole('textbox', { name: '给画布助手发消息' }).fill(delta ? '只讨论当前选区，对照原方案评价我的手改拍法，不写入' : partial ? '只讨论当前选区，沿用刚才的摄影建议如何处理' : '延续之前的构图吗')
    if (references) {
      const sender = page.getByRole('textbox', { name: '给画布助手发消息' })
      await sender.fill('仅核对 @')
      await page.getByLabel('选择引用', { exact: true }).first().fill('镜头 2 ·')
      await page.locator('.ant-select-item-option').filter({ hasText: '镜头 2 ·' }).first().click({ timeout: 5000 })
      await sender.fill('仅核对刚才引用的镜头')
    }
    await whileReplying(() => click('发送消息'), () => peer.request.post(a + '/assistant', { data: {
      ...turn.command, request_id: crypto.randomUUID(), revision: current.revision,
    } }))
    await page.getByText(cameraReply).waitFor()
    if (!references && !delta) {
      assert.match(received[2], /只讨论机位/)
      assert.match(received[2], /建议贴近门框/)
    }
    await page.reload()
    await click('打开画布助手')
    await page.getByText(cameraReply).waitFor()
    await page.getByText('只讨论机位', { exact: true }).waitFor()
    assert.deepEqual(await reread(a + '/assistant'), [turn])
    assert.deepEqual(await reread(b + '/assistant'), [])
    assert.deepEqual(await reread(api + '/api/v1/film/tasks'), tasks)
    assert.deepEqual((await reread(canvas)).document, paired.document)
    const snapshot = await reread(studio + '/chat/sessions/canvas/' + canvas_id + '/snapshot')
    assert.deepEqual(snapshot.history.plan_turns, [turn])
    assert.equal(snapshot.history.turns.length, 1)
    if (references) {
      const basis = Object.entries(paired.document.fixed_source.shot_basis)
      const [first] = basis.find(([, value]) => value.scene.id === 's0')
      const [second] = basis.find(([, value]) => value.scene.id === 's1')
      assert.deepEqual(snapshot.history.turns[0].context.target_card_ids, [second])
      assert.ok(received.at(-1).includes(second))
      assert.ok(!received.at(-1).includes(first))
      const sender = page.getByRole('textbox', { name: '给画布助手发消息' })
      await sender.fill('仅核对 @')
      await page.getByLabel('选择引用', { exact: true }).first().fill('第 2 场 ·')
      await page.locator('.ant-select-item-option').filter({ hasText: '第 2 场 ·' }).first().click({ timeout: 5000 })
      await sender.fill('仅核对这一场')
      const post = page.waitForResponse(r => r.url().endsWith('/turns') && r.request().method() === 'POST')
      await click('发送消息')
      assert.deepEqual((await post).request().postDataJSON().context.card_ids, [second])
      await page.getByText(cameraReply).nth(1).waitFor()
    }
    if (partial) {
      assert.equal(snapshot.history.turns[0].context.scope, 'selection')
      assert.equal(snapshot.history.turns[0].context.cards.length, 1)
    }
    assert.ok(snapshot.history.turns[0].tool_calls.some(tool => tool.name === 'read_canvas' && tool.state === 'completed'))
    if (delta) {
      assert.ok(received.at(-1).includes('手持仰拍门楣'), '助手缺少实际拍法')
      assert.ok(received.at(-1).includes('平视'), '助手缺少原依据')
      assert.deepEqual(await reread(a), current)
    }
    assert.equal(snapshot.history.turns[0].reply, cameraReply)
    const returned = page.waitForEvent('popup')
    await page.getByRole('link', { name: '继续完善拍摄方案' }).click()
    const plan = await returned
    await plan.getByRole('button', { name: '打开方案助手' }).click()
    await plan.getByText(cameraReply).first().waitFor()
    const preview = plan.getByRole('region', { name: '交付影响' })
    const count = received.length
    const savedPlan = await reread(a)
    const list = await reread(canvases)
    await plan.getByRole('button', { name: '预览交付影响' }).click()
    await preview.getByLabel('预览范围').selectOption('all')
    const impact = await preview.innerText()
    assert.ok(impact.includes(canvas_id), impact)
    for (const item of savedPlan.first_delivery.added) {
      assert.ok(impact.includes(item.card_id))
    }
    assert.match(impact, /保留原镜卡/)
    assert.match(impact, /p-door.*保留现有位置/)
    assert.ok(paired.document.cards.some(card => card.production_positions?.some(item => item.position_id === 'p-door')))
    if (partial) assert.match(impact, /可补交新镜卡/)
    await plan.getByRole('button', { name: '收起交付影响' }).click()
    assert.deepEqual(await reread(a), savedPlan)
    assert.deepEqual(await reread(canvases), list)
    assert.deepEqual((await reread(canvas)).document, paired.document)
    assert.equal(received.length, count)
    if (partial) {
      await plan.getByLabel('摄影场次').selectOption('s0')
      await plan.getByLabel('给方案助手发消息').fill('第一场呢')
      await whileReplying(() => plan.getByRole('button', { name: '发送消息' }).click(),
        () => page.request.post(studio + '/chat/sessions/canvas/' + canvas_id + '/turns', { data: {
          text: '并发提问', request_id: crypto.randomUUID(),
        } }))
      await plan.getByText('第一场也可沿用。').waitFor()
      assert.ok(received.at(-1).includes(cameraReply))
      const last = (await reread(a + '/assistant')).at(-1)
      assert.equal(last.command.scene_id, 's0')
      assert.equal(last.after_canvas_sequence, 1)
      await page.reload()
      await click('打开画布助手')
      await page.locator('strong').filter({ hasText: '建议贴近门框。' }).first().waitFor({ timeout: 3000 })
      const log = page.getByRole('log').filter({ hasText: '第一场也可沿用。' })
      await log.waitFor()
      assert.match(await log.innerText(), new RegExp('只讨论机位.*' + cameraReply + '.*第一场也可沿用', 's'))
      assert.deepEqual((await reread(canvas)).document, paired.document)
    }
    assert.deepEqual(await reread(candidate.endpoint), candidate.result)
    const task = (await reread(api + '/api/v1/film/tasks')).items.find(row => row.task_id === candidate.id)
    assert.equal(task.target_id, before.id)
    assert.equal((await reread(a)).direction?.camera?.s0, undefined)
    assert.deepEqual((await reread(controls)).media_calls, [])
    if (!references) assert.equal(received.length, partial ? 5 : 4)
    if (handoff) {
      const button = name => plan.getByRole('button', { name, exact: true })
      await button('预览交付影响').click()
      await button('在交付区核对本场补交').click({ timeout: 5000 })
      assert.ok(await plan.getByLabel('拟交付第 1 场').isChecked())
      assert.ok(!await plan.getByLabel('拟交付第 2 场').isChecked())
      const pending = plan.waitForResponse(r => r.url().includes('/add-shots?'))
      await plan.getByRole('region', { name: '交付准备预览' }).getByRole('button', { name: '加入原画布' }).click()
      const addition = await pending
      assert.ok(addition.ok(), await addition.text())
      const receipt = (await addition.json()).data
      const updated = await reread(a)
      assert.deepEqual(updated.first_delivery, savedPlan.first_delivery)
      assert.deepEqual(updated.additions, [receipt])
      assert.equal(receipt.canvas_id, canvas_id)
      assert.deepEqual(receipt.added.map(row => row.shot_id), [before.shots[0].id])
      const latest = (await reread(canvas)).document
      const originalCard = savedPlan.first_delivery.card_id
      assert.deepEqual(latest.cards.find(c => c.id === originalCard), paired.document.cards.find(c => c.id === originalCard))
      assert.deepEqual(latest.fixed_source.shot_basis[originalCard], paired.document.fixed_source.shot_basis[originalCard])
      assert.deepEqual(latest.fixed_source.shot_basis[receipt.card_id].items, { a0: '第一场关灯' })
      await button('预览交付影响').click({ timeout: 5000 })
      await preview.getByText(/保留原镜卡/).waitFor()
      assert.ok((await preview.innerText()).includes(receipt.card_id))
      assert.deepEqual(await reread(b), other)
      assert.deepEqual(await reread(trialUrl), trialState)
      assert.deepEqual((await reread(canvases)).items.map(row => row.id).sort(), list.items.map(row => row.id).sort())
      assert.equal(received.length, 5)
      assert.deepEqual((await reread(controls)).media_calls, [])
      if (delta) {
        await button('收起方案助手').click()
        await plan.getByLabel('摄影场次').selectOption('s1')
        const proposed = '固定低机位仰拍'
        await plan.getByLabel('本场摄影方向', { exact: true }).fill(proposed)
        const saved = plan.waitForResponse(r => r.url().includes('/shooting-plans/') && r.request().method() === 'PUT')
        await button('采用摄影方向').click()
        assert.ok((await saved).ok())
        assert.equal((await reread(a)).direction.camera.s1.text, proposed)
        assert.deepEqual((await reread(canvas)).document, latest)
        const here = plan.url()
        if (layouts) {
          const { assistantLayouts } = await import('./assistantLayouts.mjs')
          await button('返回画布列表').click()
          await plan.getByRole('link', { name: before.name, exact: true }).and(plan.locator('a[href$="/canvases/' + canvas_id + '"]')).waitFor()
          await page.close()
          // 第二场采用后，第一场候选仍有效，但其可核对版本已跟随方案更新。
          const baseline = await reread(a)
          const taskBefore = await reread(candidate.endpoint)
          assert.equal(taskBefore.metadata.review_revision, baseline.revision)
          assert.deepEqual(taskBefore.result, candidate.result.result)
          console.log('matrix', baseline.id, canvas_id, candidate.id, baseline.revision)
          await assistantLayouts({ device, here, canvasId: canvas_id, candidate, plan: baseline, proposed })
          assert.deepEqual(await reread(candidate.endpoint), taskBefore)
          assert.deepEqual(await reread(a), baseline)
          assert.equal(received.length, 5)
          assert.deepEqual((await reread(canvas)).document, latest)
          return
        }
        await button('查看设计差异').click()
        await plan.getByLabel('筛选专业').selectOption('camera')
        const camera = plan.getByLabel('设计差异', { exact: true }).locator('details').filter({ has: plan.getByLabel('冲突取舍') })
        const choice = camera.getByLabel('冲突取舍')
        await choice.selectOption('keep', { timeout: 5000 })
        for (const text of ['平视', '手持仰拍门楣', proposed]) assert.ok((await camera.innerText()).includes(text))
        await choice.selectOption('')
        assert.equal(await button('更新画布').count(), 0)
        await choice.selectOption(takeover ? 'keep' : 'adopt')
        const applied = plan.waitForResponse(r => r.url().includes('/apply-design') && r.request().method() === 'POST')
        await button('更新画布').click()
        const response = await applied
        assert.ok(response.ok(), await response.text())
        const change = (await response.json()).data
        if (takeover) {
          assert.deepEqual(change.applied, {})
          assert.deepEqual(change.kept, { [originalCard]: ['camera'] })
          const decided = await reread(a)
          const priorTasks = (await reread(api + '/api/v1/film/tasks')).items.map(row => row.task_id)
          assert.equal(decided.kept_designs[originalCard].camera.actual, '手持仰拍门楣')
          await button('打开方案助手').click()
          await plan.getByRole('log').getByText(/摄影取舍记录.*手持仰拍门楣/).waitFor({ timeout: 4000 })
          await plan.getByLabel('@专业与场次').selectOption('camera:s1')
          await plan.getByLabel('给方案助手发消息').fill('请复核本场交付决定')
          const checked = plan.waitForResponse(r => r.url().endsWith('/assistant') && r.request().method() === 'POST')
          await button('发送消息').click()
          assert.ok((await checked).ok())
          assert.match(received.at(-1), /摄影取舍记录.*已选择保留画布的镜号.*不重提/)
          assert.equal(received.length, 6)
          assert.deepEqual(await reread(a), decided)
          assert.deepEqual((await reread(canvas)).document, latest)
          assert.deepEqual(await reread(trialUrl), trialState)
          const independent = await reread(candidate.endpoint)
          assert.deepEqual(independent, {
            ...candidate.result, metadata: { ...candidate.result.metadata, review_revision: decided.revision },
          })
          assert.deepEqual((await reread(api + '/api/v1/film/tasks')).items.map(row => row.task_id), priorTasks)
          assert.deepEqual((await reread(controls)).media_calls, [])
          console.log('takeover', change, candidate.id, decided.revision, received.length)
          return
        }
        assert.deepEqual(change.applied, { [originalCard]: ['camera'] })
        assert.equal(change.canvas_id, canvas_id)
        const after = await reread(canvas)
        assert.equal(after.revision, change.canvas_revision)
        const rest = doc => doc.cards.filter(c => c.id !== originalCard)
        assert.deepEqual(rest(after.document), rest(latest))
        assert.equal(after.document.cards.find(c => c.id === originalCard).design_requirements.cinematography, proposed + '\n平视')
        assert.equal(plan.url(), here)
        assert.deepEqual(await reread(trialUrl), trialState)
        assert.deepEqual((await reread(a)).first_delivery, updated.first_delivery)
        assert.deepEqual((await reread(controls)).media_calls, [])
        assert.equal(received.length, 5)
        console.log('delta', change)
      }
      console.log('handoff', before.id, canvas_id, originalCard, receipt.card_id, trial.id)
      return
    }
    if (partial) {
      const session = studio + '/chat/sessions/canvas/' + canvas_id
      const checkSelection = async text => {
        const request_id = crypto.randomUUID()
        const start = received.length
        const submitted = await page.request.post(session + '/turns', { data: { request_id, text,
          context: { draft: paired.document, revision: paired.revision, scope: 'selection',
            card_ids: snapshot.history.turns[0].context.target_card_ids },
        } })
        assert.equal(submitted.status(), 202, await submitted.text())
        for (let n = 0; n < 100; n++) {
          const latest = (await reread(session + '/snapshot')).history.turns.at(-1)
          if (latest.request_id === request_id) {
            assert.equal(latest.reply, '选区已核对。')
            return received.slice(start).join()
          }
          await page.waitForTimeout(100)
        }
        assert.fail('选区讨论未完成')
      }
      const ordinary = await checkSelection('只核对当前选区')
      assert.doesNotMatch(ordinary, /只讨论机位|建议贴近门框|第一场呢|第一场也可沿用/)
      const resumed = await checkSelection('只核对当前选区，沿用刚才的摄影建议')
      assert.match(resumed, /建议贴近门框/)
      assert.doesNotMatch(resumed, /第一场呢|第一场也可沿用/)
      const reset = await page.request.post(session + '/reset')
      assert.ok(reset.ok(), await reset.text())
      assert.deepEqual((await reread(session + '/snapshot')).history.plan_turns, [])
      const calls = received.length
      const stale = await page.request.post(a + '/assistant', { data: turn.command })
      assert.equal(stale.status(), 409)
      const expired = await page.request.post(a + '/assistant', { data: {
        ...turn.command, request_id: crypto.randomUUID(), revision: current.revision,
        borrow: { kind: 'exchange', chapter_id: current.chapter_id, plan_id: current.id, request_id: turn.command.request_id },
      } })
      assert.equal(expired.status(), 409, await expired.text())
      assert.equal(received.length, calls)
      const fresh = await send(a + '/assistant', { ...turn.command, request_id: crypto.randomUUID(),
        revision: current.revision, text: '重置后第一场呢' })
      assert.doesNotMatch(received.at(-1), /只讨论机位|建议贴近门框|延续门框构图/)
      assert.deepEqual((await reread(session + '/snapshot')).history.plan_turns, [fresh])
      assert.equal(fresh.after_canvas_sequence, 0)
    }
    return
  }
  await open('独立讨论')
  await click('编辑摄影方向')
  await click('打开方案助手')
  await page.getByLabel('给方案助手发消息').waitFor()
  assert.equal(await page.getByText('只讨论机位').count(), 0)
  assert.deepEqual(await reread(b + '/assistant'), [])
  await page.getByLabel('给方案助手发消息').fill('独立讨论一场')
  await click('发送消息')
  await page.getByText('建议贴近门框。').waitFor()
  assert.equal(received.length, 4)
  assert.match(received[2], /第一场关灯/)
  assert.doesNotMatch(received[2], /第二场敲门|门外长镜|只讨论机位/)
  await click('返回画布列表')
  await send(a + '/assistant', { ...turn.command, request_id: crypto.randomUUID(), scene_id: 's2', text: '即将移出' })
  const edit_token = crypto.randomUUID()
  await send(a + '/editor', { action: 'open', edit_token })
  const reduced = await send(a, { edit_token, name: before.name, revision: before.revision,
    basis_version: before.basis_version, shooting_order: ['s0', 's1'] }, 'PUT')
  await send(a + '/editor', { action: 'release', edit_token })
  const prior = await reread(a + '/assistant')
  await send(api + '/api/v1/llm/model-settings', { default_text_model_id: null }, 'PUT')
  await open('门外长镜')
  await click('打开方案助手')
  await page.getByText('建议贴近门框。').first().waitFor()
  assert.equal(await page.getByLabel('摄影场次').inputValue(), 's1')
  assert.equal(await page.getByText('独立讨论一场').count(), 0)
  await page.getByLabel('给方案助手发消息').fill('再讨论机位')
  const denied = page.waitForResponse(r => r.url().endsWith('/assistant') && r.request().method() === 'POST')
  await click('发送消息')
  assert.equal((await denied).status(), 503)
  await page.getByText('建议贴近门框。').first().waitFor()
  assert.equal(await page.getByLabel('给方案助手发消息').inputValue(), '再讨论机位')
  await click('返回画布列表')
  assert.equal(received.length, 6)
  assert.deepEqual(await reread(a + '/assistant'), prior)
  assert.deepEqual(await reread(a), reduced)
  assert.deepEqual(await reread(canvases), original)
  assert.deepEqual((await send(controls)).media_calls, [])
}
try { await run() } finally { await cleanup(); provider.close() }
