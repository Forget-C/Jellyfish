import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
import { startAssistant } from './appearanceAssistant.browser-helpers.mjs'
import { openCanvasCard, closeCanvasDetails, toggleRunHistory, openRunHistoryRecord } from './generationCanvasWorkbench.browser-helpers.mjs'

const dir = await mkdtemp(tmpdir() + '/s10a94-clip-')
const fixture = dir + '/sample.mp4'
const encode = colors => execFileSync('ffmpeg', ['-y', '-v', 'error', ...colors.flatMap((color, index) =>
  ['-f', 'lavfi', '-i', 'color=' + color + ':s=128x128:r=10:d=' + [7, 0.5, 0.5][index]]), '-f', 'lavfi', '-i', 'sine=frequency=440:duration=8',
  '-filter_complex', '[0:v][1:v][2:v]concat=n=3:v=1:a=0', '-map', '3:a', '-c:v', 'libx264', '-c:a', 'aac', '-movflags', '+faststart', fixture])
const first = '林渡进工厂走廊，敲击三次，第三声第七秒结束。'
const second = '停顿才转身。'
const still = '林渡站在工厂走廊，顶光'
const requests = []
let phase = 'plan'
const assistant = await startAssistant(async (messages, turn) => {
  requests.push(JSON.stringify(messages))
  const tools = turn.filter(m => m.role === 'tool')
  if (phase === 'plan' && tools.length) return { role: 'assistant', content: '接点 7 秒，生成 8+5 秒。前段：' + first }
  if (tools.length >= 3) return { role: 'assistant', content: '已准备走廊初稿' }
  const name = ['read_canvas', 'load_canvas_skill', 'preview_canvas_changes'][tools.length]
  const args = tools.length === 1 ? { skill_id: 'image-generation' } : tools.length === 2 ? { groups: [{ title: '走廊改稿', changes: [{
    kind: 'edit_field', change: { card_id: 'sun', target: { kind: 'model_prompt_segment', segment_id: 'day', basis_ids: [] }, text: phase === 'write' ? still : still + '柔和' },
  }] }] } : phase === 'plan' ? { view: 'detail', card_ids: ['door'] } : {}
  return { role: 'assistant', tool_calls: [{ id: name, type: 'function', index: 0, function: { name, arguments: JSON.stringify(args) } }] }
})
encode(['red', 'lime', 'blue'])
const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 's10a94-journey-', port: 29394, apiPort: 28394, env: { CANVAS_BROWSER_ASSISTANT_PROVIDER: assistant.url, CANVAS_DIRECT_CHECK: '1', CANVAS_BROWSER_SCENE_OBJECTS: '1', CANVAS_BROWSER_SCENE_STORYBOARD: '1', CHAPTER_IDENTITY_TEST: '1', CANVAS_BROWSER_STORYBOARD_PLANNING: '1', CANVAS_BROWSER_STORYBOARD_VIDEO_FIXTURE: fixture },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const subject = user => send(controls, { subject: ['default', user] })
  await subject('admin')
  await send(studio + '/chapters', { id: 'trial', project_id: 'canvas-project', title: '试拍', index: 1, raw_text: '' })
  const row = (view, index) => view.getByRole('row').filter({
    has: view.getByRole('button', { name: index + '. 试拍 · 编辑章节', exact: true }),
  })
  const url = origin + '/projects/canvas-project?tab=chapters'
  const button = name => page.getByRole('button', { name, exact: true })
  await page.goto(url)
  await row(page, 1).getByText('0 张画布', { exact: true }).waitFor()
  await row(page, 1).getByRole('button', { name: '画布', exact: true }).click()
  await button('新建画布').click()
  await page.getByRole('menuitem', { name: '直接创建' }).click()
  await page.waitForURL(/projects\/canvas-project\/chapters\/trial\/canvases\/[^/]+$/)
  const id = page.url().split('/').at(-1)
  const read = () => send(studio + '/generation-canvases/' + id + '?project_id=canvas-project')
  const initial = await read()
  assert.ok(!initial.document.cards.some(c => c.type === 'direction.shot' || c.type.startsWith('model.')))
  assert.equal(initial.document.fixed_source.chapter_id, 'trial')
  assert.ok(!initial.scene && !initial.document.fixed_source.delivery && !initial.document.storyboard)
  const shot = { id: 'door', name: '走廊', type: 'direction.shot', estimated_duration: { text: '12秒' },
    visible_result: { text: first + second } }
  const path = studio + '/generation-canvases/' + id + '?project_id=canvas-project'
  await send(path, { request_id: crypto.randomUUID(), expected_revision: initial.revision,
    document: { ...initial.document, cards: [shot, ...initial.document.cards] } }, 'PUT')
  const settings = api + '/api/v1/llm/model-settings'
  await send(settings, { default_text_model_id: (await send(settings)).default_text_model_id,
    default_video_model_id: 'planning-default' }, 'PUT')
  const open = async () => {
    await page.reload()
    await page.locator('article[data-card-id="door"]').press('Enter')
    await button('更多制作操作').click()
    await page.getByRole('menuitem', { name: '只规划', exact: true }).click()
  }
  await open()
  await page.getByText(/需要创作判断/).waitFor()
  assert.equal(requests.length, 0)
  await button('请求智能规划').click()
  await button('采用接点建议').click()
  assert.equal(requests.length, 2)
  await page.getByText(/使用 12 秒 · 计划生成 13 秒 · 余量 1 秒/).waitFor()
  const plan = (await send(studio + '/chat/sessions/canvas/' + id + '/snapshot')).history.turns[0]
  assert.ok(plan.skills.some(skill => skill.id === 'script-planning'))
  assert.deepEqual(plan.read_cards.map(card => card.card_id), ['door'])
  await button('保留安排').click()
  await closeCanvasDetails(page)
  await button('保存画布').click()
  await page.getByLabel('画布保存状态').filter({ hasText: '已保存' }).waitFor()
  const planned = await read()
  const result = planned.document
  assert.equal(result.cards.length, initial.document.cards.length + 1)
  const parts = result.cards[0].production_positions
  assert.deepEqual(parts.map(p => [p.use_seconds, p.video_plan.config.seconds, p.intent]), [[7, 8, first], [5, 5, second]])
  assert.equal(parts[0].handoff, parts[1].start)
  parts[0].start = '林渡走进走廊'
  parts[1].end = '转身面对门口'
  await send(path, { request_id: crypto.randomUUID(), expected_revision: planned.revision, document: result }, 'PUT')
  const saved = () => page.getByLabel('画布保存状态').filter({ hasText: '已保存' }).waitFor()
  await page.reload()
  await page.locator('article[data-card-id="door"]').press('Enter')
  await button('创建生成卡').click()
  await page.getByRole('checkbox', { name: /创建后进入编写/ }).check()
  await button('确认创建 2 张').click()
  const writing = page.getByRole('dialog', { name: '选择编写目标' })
  await writing.waitFor()
  await button('采用所选正文').click()
  await saved()
  const state = await read()
  const [front, after] = state.document.cards.filter(c => c.type === 'model.video')
  assert.ok(front.prompt.segments[0].text.includes(first))
  assert.ok(after.prompt.segments[0].text.includes(second))
  assert.equal(requests.length, 2)
  const save = ({ revision, document }) => send(path, { request_id: crypto.randomUUID(), expected_revision: revision, document }, 'PUT')
  const endpoint = suffix => studio + '/generation-canvases/' + id + suffix + '?project_id=canvas-project'
  const scene = state.document.cards.find(c => c.id === 'door')
  scene.production_positions.unshift({ position_id: 'start', purpose: 'start_frame', start: '林渡进走廊', intent: '走廊站定' })
  scene.productions.push({ model_card_id: 'sun', position_id: 'start', role: 'start_frame' })
  state.document.cards.push({ id: 'sun', type: 'model.image', model_id: 'story-image-model',
    prompt: { segments: [{ kind: 'text', id: 'day', text: '走廊站定' }] },
    config: { count: 3, target_ratio: '16:9', resolution_profile: 'standard' } })
  state.document.display_titles = { 'card:sun': '日光', ['card:' + front.id]: '前段', ['card:' + after.id]: '后段' }
  await save(state)
  phase = 'write'
  await page.reload()
  await openCanvasCard(page, 'sun')
  await button('提示词操作').press('Enter')
  await page.getByRole('menuitem', { name: '智能编写' }).click()
  await page.getByRole('textbox', { name: '本次生成建议' }).fill('采用顶光')
  await button('开始编写').click()
  const panel = page.getByRole('complementary', { name: '画布助手' })
  await panel.getByRole('button', { name: '同意', exact: true }).click()
  await panel.getByRole('status', { name: '画布执行结果' }).last().waitFor()
  assert.equal((await read()).document.cards.find(c => c.id === 'sun').prompt.segments[0].text, still)
  assert.equal(requests.length, 6)
  assert.ok(requests.slice(2).join('').includes('采用顶光'))
  await page.reload()
  await button('生成控制').click()
  const drawer = page.getByRole('complementary', { name: '生成控制' })
  await drawer.getByText('走廊', { exact: true }).click()
  // 相同交接文字只是提示。没有采用首帧时仍可独立试拍。
  const checkAfter = () => send(endpoint('/precheck'), { card_id: after.id })
  assert.ok((await checkAfter()).can_run)
  await drawer.getByRole('checkbox', { name: '选择后段', exact: true }).check()
  await button('核对本次生成').click()
  await drawer.locator('summary').filter({ hasText: '后段 · 可提交' }).waitFor()
  await button('取消核对').click()
  // 明确采用前段手动选帧卡的输出。无结果时单卡和范围都应等待。
  const pending = await read()
  pending.document.cards.push({ id: 'manual', type: 'processor.pick_frame' })
  pending.document.cards.find(c => c.id === after.id).input_bindings = [{
    id: 'join', input_port: 'first_frame', source: { canvas_id: id, card_id: 'manual', port_id: 'image', position: 0 },
  }]
  pending.document.edges = [...(pending.document.edges ?? []),
    { id: 'from', source_card: front.id, source_port: 'video', target_card: 'manual', target_port: 'video' },
    { id: 'use', source_card: 'manual', source_port: 'image', target_card: after.id, target_port: 'first_frame' }]
  pending.document.input_order = { ...pending.document.input_order, manual: { video: ['from'] }, [after.id]: { first_frame: ['use'] } }
  await save(pending)
  assert.equal((await checkAfter()).can_run, false)
  await page.reload()
  await button('生成控制').click()
  const shotGroup = drawer.getByRole('button', { name: '走廊' })
  if (await shotGroup.getAttribute('aria-expanded') === 'false') await shotGroup.click()
  await drawer.getByText('待承接', { exact: true }).waitFor()
  for (const name of ['日光', '前段', '后段']) await drawer.getByRole('checkbox', { name: '选择' + name, exact: true }).check()
  await button('核对本次生成').click()
  await button('确认生成就绪项').waitFor()
  const calls = async () => (await send(controls)).media_calls.map(row => row.body)
  const verifyTasks = async ids => {
    const tasks = await send(api + '/api/v1/film/tasks?target_type=canvas_node')
    assert.ok(!tasks.next_cursor)
    assert.deepEqual(tasks.items.map(task => task.task_id).sort(), [...ids].sort())
    for (const task of tasks.items) assert.equal(task.status, 'succeeded')
  }
  await verifyTasks([])
  assert.deepEqual(await calls(), [])
  assert.deepEqual((await send(endpoint('/runtime'))).runs, [])
  assert.match(await drawer.innerText(), /可提交.*2 次.*3 张图片.*1 个视频.*8 秒/)
  await button('确认生成就绪项').click()
  const wait = async read => {
    for (let i = 0; i < 100; i++) {
      const value = await read()
      if (value) return value
      await page.waitForTimeout(150)
    }
    assert.fail('未收到结果')
  }
  const complete = count => wait(async () => {
    const { runs } = await send(endpoint('/runtime'))
    if (runs.length < count || runs.some(r => r.lifecycle !== 'finished')) return
    assert.equal(runs.length, count)
    for (const run of runs) assert.equal(run.nodes[0].status, 'succeeded', run.nodes[0].error_message)
    return runs
  })
  const initialRuns = await complete(2)
  const taskRecords = runs => runs.flatMap(run => run.nodes.map(node => [run.id, node.card_id, node.task_id]))
    .sort(([a], [b]) => a.localeCompare(b))
  const accepted = taskRecords(initialRuns)
  assert.equal(accepted.length, 2)
  assert.ok(accepted.every(([, , task]) => task))
  assert.equal(new Set(accepted.map(([, , task]) => task)).size, 2)
  const image = initialRuns.find(r => r.nodes[0].card_id === 'sun')
  const clip = initialRuns.find(r => r.nodes[0].card_id === front.id)
  assert.equal(image.nodes[0].outputs.length, 3)
  assert.equal((await calls()).length, 2)
  assert.equal((await calls()).find(body => body.n === 3).prompt, still)
  assert.equal((await calls()).find(body => body.duration === 8).prompt, clip.nodes[0].basis.input.text)
  const download = async key => {
    const response = await page.request.get(studio + '/files/' + key + '/download')
    assert.ok(response.ok())
    return response.body()
  }
  for (const output of image.nodes[0].outputs) assert.equal((await download(output.file_id)).subarray(1, 4).toString(), 'PNG')
  const select = async (run, position, index, modality = 'video') => {
    const data = await read()
    const node = run.nodes[0]
    const file_id = node.outputs[index].file_id
    data.document.cards.find(c => c.id === 'door').production_positions[position].selection = {
      file_id, card_id: node.card_id, position: index, run_id: run.id, modality,
    }
    await save(data)
    return file_id
  }
  const stillId = await select(image, 0, 1, 'image')
  const frontId = await select(clip, 1, 0)
  assert.equal((await checkAfter()).can_run, false)
  await verifyTasks(accepted.map(([, , task]) => task))
  assert.deepEqual(taskRecords((await send(endpoint('/runtime'))).runs), accepted)
  // 取消动态采用，保留候选连线，改用历史原件固定取帧。
  const detached = await read()
  detached.document.cards.find(c => c.id === after.id).input_bindings = []
  await save(detached)
  const original = await readFile(fixture)
  assert.deepEqual(await download(frontId), original)
  await page.reload()
  await button('生成控制').click()
  const group = drawer.getByRole('button', { name: '走廊' })
  if (await group.getAttribute('aria-expanded') === 'false') await group.click()
  await button('从前段成果选帧').click()
  const slider = page.getByRole('slider', { name: '视频时间位置' })
  await wait(async () => await slider.inputValue() === '7000')
  assert.equal(await page.getByRole('combobox', { name: '前段视频' }).inputValue(), frontId)
  await button('固定为后段首帧').click()
  const fixed = await wait(async () => (await read()).document.cards.find(c => c.frame_origin))
  assert.equal(fixed.frame_origin.source_file_id, frontId)
  assert.equal(fixed.frame_origin.at_ms, 7000)
  const pixels = await download(fixed.file_id)
  const rgb = execFileSync('ffmpeg', ['-v', 'error', '-i', 'pipe:0', '-vf', 'scale=1:1', '-pix_fmt', 'rgb24',
    '-f', 'rawvideo', 'pipe:1'], { input: pixels })
  assert.ok(rgb[1] > 230 && rgb[0] < 20 && rgb[2] < 20)
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'color=yellow:s=128x128:r=10:d=5', '-c:v', 'libx264', fixture])
  const preview = await send(endpoint('/precheck'), { card_id: after.id })
  assert.ok(preview.preview_token, JSON.stringify(preview.diagnostics))
  assert.equal(preview.input.video_media.frames.first.file_id, fixed.file_id)
  assert.equal((await calls()).length, 2)
  await page.reload()
  await button('生成控制').click()
  if (await group.getAttribute('aria-expanded') === 'false') await group.click()
  const next = drawer.getByRole('checkbox', { name: '选择后段', exact: true })
  await next.waitFor()
  assert.equal(await next.isChecked(), false)
  await verifyTasks(accepted.map(([, , task]) => task))
  assert.deepEqual(taskRecords((await send(endpoint('/runtime'))).runs), accepted)
  assert.equal((await calls()).length, 2)
  const receipt = await send(endpoint('/runs'), { request_id: crypto.randomUUID(), preview_token: preview.preview_token })
  const last = (await complete(3)).find(run => run.id === receipt.run_id)
  assert.ok(last.nodes[0].task_id)
  assert.equal(last.nodes[0].card_id, after.id)
  assert.ok(accepted.every(([, , task]) => task !== last.nodes[0].task_id))
  await verifyTasks([...accepted.map(([, , task]) => task), last.nodes[0].task_id])
  const lastId = await select(last, 2, 0)
  const body = (await calls())[2]
  assert.equal(body.duration, 5)
  assert.equal(body.prompt, preview.input.text)
  assert.deepEqual(Buffer.from(body.images[0].split(',')[1], 'base64'), pixels)
  assert.deepEqual(await download(lastId), await readFile(fixture))
  await page.reload()
  await button('画布成果').click()
  await button('镜头选片').click()
  await button('设计预览').click()
  await button('全画布').click()
  await button('正式连播').click()
  const player = page.getByRole('region', { name: '实际成果' }).locator('video')
  for (const duration of [8, 5]) await wait(async () => player.evaluate((el, seconds) =>
    el.duration === seconds && el.currentTime > 0 && !el.paused, duration))
  const canvasUrl = page.url()
  await page.reload()
  await button('画布成果').click()
  await button('镜头选片').click()
  await button('原件交接').click()
  await button('核对原件').click()
  const review = page.getByRole('region', { name: '核对原件' })
  await review.waitFor()
  const downloads = review.getByRole('button', { name: '下载原件' })
  assert.equal(await downloads.count(), 3)
  const names = []
  for (const [index, key] of [stillId, frontId, lastId].entries()) {
    const pending = page.waitForEvent('download')
    await downloads.nth(index).click()
    const file = await pending
    names.push(file.suggestedFilename())
    assert.deepEqual(await readFile(await file.path()), await download(key))
  }
  await button('附制作说明').click()
  const pendingCsv = page.waitForEvent('download')
  await button('下载制作说明 CSV').click()
  const csv = await readFile(await (await pendingCsv).path(), 'utf8')
  assert.equal(csv.trim().split('\r\n').length, 4)
  for (const name of names) assert.ok(csv.includes(name))
  await page.reload()
  await toggleRunHistory(page)
  const history = page.getByRole('region', { name: '画布运行历史', exact: true })
  const record = await openRunHistoryRecord(history, { cardId: 'sun', runId: image.id })
  await record.getByRole('button', { name: '预览输出 2', exact: true }).click()
  await record.getByRole('button', { name: '另存为图片内容卡', exact: true }).click()
  await record.getByRole('status').filter({ hasText: '已另存为独立内容卡' }).waitFor()
  await page.goto('about:blank')
  const updated = await send(path)
  const copy = updated.document.cards.find(card => card.file_id === stillId)
  assert.equal(copy.file_id, image.nodes[0].outputs[1].file_id)
  assert.equal(copy.origin.run_id, image.id)
  assert.equal(copy.origin.position, 1)
  updated.document.cards.push({ id: 'check', type: 'review.check', check_model_id: 'view', enabled_categories: ['requirements'],
    acceptance_requirements: [{ id: 'light', content: '确认光线' }] })
  const edges = ['sun', copy.id].map(source_card => ({ id: 'edge-' + source_card, source_card,
    source_port: 'check_basis', target_card: 'check', target_port: 'check_basis' }))
  updated.document.edges = [...(updated.document.edges ?? []), ...edges]
  updated.document.input_order = { ...updated.document.input_order, check: { check_basis: edges.map(row => row.id) } }
  updated.document.display_titles['card:' + copy.id] = '旧日光'
  await save(updated)
  const checkCopy = async () => {
    await page.goto(canvasUrl)
    await openCanvasCard(page, 'check')
    await page.getByRole('tab', { name: '产物验收' }).click()
    await page.getByRole('combobox', { name: /生成目标|验收目标/ }).click()
    await page.locator('.ant-select-dropdown:visible').getByText('旧日光', { exact: true }).click()
    const report = await run('验收内容')
    await page.goto('about:blank')
    return report
  }
  assert.deepEqual((await send(controls)).check_calls, [])
  const run = async name => {
    const response = page.waitForResponse(r => r.url().includes('/checks/') && r.request().method() === 'POST')
    await page.getByRole('button', { name, exact: true }).click()
    const accepted = await response
    const body = accepted.request().postDataJSON()
    assert.equal(body.expected_calls, 1)
    assert.equal(body.check_model_id, 'view')
    const receipt = await accepted.json()
    assert.ok(receipt.data, JSON.stringify(receipt))
    for (let i = 0; i < 60; i++) {
      const report = (await send(endpoint('/checks/check/reports'))).find(row => row.id === receipt.data.id)
      if (report?.results?.length) return report
      if (report?.executions?.some(row => row.status === 'failed')) assert.fail(JSON.stringify(report.executions))
      await page.waitForTimeout(150)
    }
    assert.fail(JSON.stringify(await send(endpoint('/checks/check/reports'))).slice(-1500))
  }

  const historical = await checkCopy()
  assert.equal(historical.content.file_id, copy.file_id)
  assert.deepEqual((await send(controls)).check_calls[0].pixels, [[0, 128, 128]])
  // 内容副本没有可改写的生成正文，另行明确选择原生成卡的同一份产物。
  await page.goto(canvasUrl)
  await openCanvasCard(page, 'check')
  await page.getByRole('tab', { name: '产物验收' }).click()
  await page.getByRole('combobox', { name: /生成目标|验收目标/ }).click()
  await page.locator('.ant-select-dropdown:visible').getByText('日光', { exact: true }).click()
  await page.getByRole('combobox', { name: '当前输出' }).click()
  await page.locator('.ant-select-dropdown:visible').getByText(/当前输出.*位置 2$/).click()
  const product = await run('检查所选产物')
  assert.equal(product.product.position, 1)
  assert.equal(product.basis.input.text, still)
  phase = 'repair'
  const beforeRepair = requests.length
  await page.reload()
  await openCanvasCard(page, 'check')
  await page.getByRole('tab', { name: '检查记录' }).click()
  const historyPanel = page.getByRole('region', { name: '检查报告' })
  await historyPanel.getByRole('button', { name: '请助手修改 · sun' }).click()
  const comparison = panel.getByRole('region', { name: '正文差异' })
  await comparison.waitFor()
  const received = requests.slice(beforeRepair).join('')
  for (const value of [still, '确认光线', '背景颜色可见', '保留原件', '用一个时刻组织提示词']) assert.ok(received.includes(value), value)
  assert.ok((await comparison.textContent()).includes(still + '柔和'))
  await panel.getByRole('button', { name: '同意', exact: true }).click()
  await wait(async () => (await read()).document.cards.find(c => c.id === 'sun').prompt.segments[0].text === still + '柔和')
  const other = await device()
  await other.goto(canvasUrl)
  await other.getByRole('button', { name: '画布成果', exact: true }).click()
  await other.getByRole('button', { name: '镜头选片', exact: true }).click()
  const reopen = storyboardRequests(other, controls).send
  const final = await reopen(path)
  assert.deepEqual(final.document.fixed_source, initial.document.fixed_source)
  assert.ok(!final.scene && !final.document.storyboard)
  assert.deepEqual(final.document.cards.find(c => c.id === 'door').production_positions.map(p => p.selection.file_id),
    [stillId, frontId, lastId])
  assert.deepEqual(final.document.cards.find(c => c.frame_origin).frame_origin, fixed.frame_origin)
  const reports = await reopen(endpoint('/checks/check/reports'))
  assert.equal(reports.length, 2)
  assert.equal(reports.find(r => r.id === historical.id).content.file_id, stillId)
  assert.deepEqual(reports.find(r => r.id === product.id).results, product.results)
  assert.equal(final.document.cards.find(c => c.id === 'sun').prompt.segments[0].text, still + '柔和')
  const turns = (await reopen(studio + '/chat/sessions/canvas/' + id + '/snapshot')).history.turns
  assert.equal(turns.length, 5)
  assert.ok(turns.every(turn => !turn.error_code && !turn.generation))
  assert.equal(requests.length, 10)
  const files = (await reopen(endpoint('/files') + '&media_type=image')).items
  assert.ok(files.find(f => f.file_id === fixed.file_id).used_by.some(use => use.card_id === after.id && use.reasons.includes('first_frame')))
  for (const key of [stillId, frontId, lastId, fixed.file_id]) {
    const file = await other.request.get(studio + '/files/' + key + '/download')
    assert.ok(file.ok())
    assert.deepEqual(await file.body(), await download(key))
  }
  const totals = await reopen(controls)
  assert.equal(totals.media_calls.length, 3)
  assert.equal(totals.check_calls.length, 2)
  assert.equal((await reopen(endpoint('/runtime'))).runs.length, 3)
  process.stdout.write(JSON.stringify({ id, accepted, lastTask: last.nodes[0].task_id, stillId, frontId, lastId, fixed: fixed.file_id, reports: reports.map(r => r.id), text: requests.length }) + '\n')
} finally {
  assistant.close()
  await cleanup()
  await rm(dir, { recursive: true })
}
