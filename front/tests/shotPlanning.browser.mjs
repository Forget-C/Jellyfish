import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { closeCanvasDetails } from './generationCanvasWorkbench.browser-helpers.mjs'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'shot-planning-', port: 19314, apiPort: 18314, env: { CANVAS_BROWSER_SCENE_OBJECTS: '1', CANVAS_BROWSER_SCENE_STORYBOARD: '1', CHAPTER_IDENTITY_TEST: '1', CANVAS_BROWSER_STORYBOARD_PLANNING: '1', CANVAS_BROWSER_STORYBOARD_VIDEO_FIXTURE: '1' },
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
  const shot = { id: 'door', name: '开门', type: 'direction.shot', estimated_duration: { text: '5秒' } }
  const endpoint = studio + '/generation-canvases/' + id + '?project_id=canvas-project'
  await send(endpoint, { request_id: crypto.randomUUID(), expected_revision: initial.revision,
    document: { ...initial.document, cards: [shot, ...initial.document.cards] } }, 'PUT')
  const open = async () => {
    await page.reload()
    await page.locator('article[data-card-id="door"]').press('Enter')
    await button('更多制作操作').click()
    await page.getByRole('menuitem', { name: '只规划', exact: true }).click()
  }
  const provider = status => send(api + '/api/v1/llm/providers/planning-video-provider', { status }, 'PATCH')
  await provider('disabled')
  await open()
  await page.getByText(/提示词限制未知/).waitFor()
  await page.getByText('手工安排', { exact: true }).first().waitFor()
  await button('保留安排').click()
  const save = async () => {
    await closeCanvasDetails(page)
    await button('保存画布').click()
    await page.getByLabel('画布保存状态').filter({ hasText: '已保存' }).waitFor()
    return (await read()).document.cards[0].production_positions[0]
  }
  const manual = await save()
  assert.equal(manual.purpose, 'video')
  assert.equal(manual.video_plan, undefined)
  await provider('active')
  const settings = api + '/api/v1/llm/model-settings'
  await send(settings, { default_text_model_id: (await send(settings)).default_text_model_id,
    default_video_model_id: 'planning-default' }, 'PUT')
  await open()
  await page.getByText('viduq2', { exact: true }).first().waitFor()
  await page.getByText('单段可拍', { exact: true }).waitFor()
  await page.getByRole('combobox', { name: '规划视频模型' }).click()
  await page.getByRole('option', { name: 'viduq2-pro' }).click()
  await page.getByText('单段可拍', { exact: true }).waitFor()
  await button('保留安排').click()
  const saved = await save()
  assert.equal(saved.position_id, manual.position_id)
  assert.equal(saved.video_plan.capability.model_id, 'planning-alternate')
  assert.equal(saved.video_plan.config.seconds, 5)
  await open()
  await page.getByText('viduq2-pro', { exact: true }).first().waitFor()
  const result = await read()
  assert.equal(result.document.cards.length, initial.document.cards.length + 1)
  await button('取消').last().click()
  const update = (document, expected_revision = result.revision) => ({ request_id: crypto.randomUUID(), expected_revision, document })
  const changePositions = production_positions => ({ ...result.document, cards: [
    { ...result.document.cards[0], production_positions }, ...result.document.cards.slice(1),
  ] })
  for (const invalid of [{ ...saved, manual_rebuild: 'yes' }, { ...saved, purpose: 'audio' }, { ...saved, video_plan: { ...saved.video_plan, model_id: 'wrong' } }]) {
    const rejected = await page.request.put(endpoint, { data: update(changePositions([invalid])) })
    assert.equal(rejected.status(), 422)
  }
  const first = { ...saved, purpose: 'segment', handoff: '站定' }
  const second = { purpose: 'segment', position_id: 'second', start: '站定' }
  const split = changePositions([first, second])
  split.cards[0].productions = [{ role: 'segment', position_id: 'second', model_card_id: 'linked' }]
  split.cards.push({ id: 'linked', type: 'model.video', model_id: 'planning-default', config: { seconds: 5, resolution: '720p' },
    prompt: { segments: [{ id: 'p', kind: 'text', text: '站定' }] } })
  await send(endpoint, update(split), 'PUT')
  const compiled = page.waitForResponse(response => response.url().includes('/cards/linked/compile'))
  await open()
  const preview = (await (await compiled).json()).data
  assert.equal(preview.text, '站定')
  assert.equal(preview.can_run, true, JSON.stringify(preview.diagnostics))
  await page.getByRole('spinbutton', { name: '规划秒数' }).last().fill('6')
  await page.getByText(/请核对时长档位/).waitFor()
  await page.getByText('单段可拍', { exact: true }).waitFor()
  await page.getByRole('spinbutton', { name: '规划秒数' }).last().fill('5')
  await page.getByText('单段可拍', { exact: true }).nth(1).waitFor()
  await button('保留安排').click()
  await save()
  const segments = (await read()).document.cards[0].production_positions
  assert.deepEqual(segments.map(item => item.video_plan.model_id), ['planning-alternate', 'planning-default'])
  assert.equal(segments[0].handoff, segments[1].start)
  const checked = await send(studio + '/generation-canvases/' + id + '/precheck?project_id=canvas-project', { card_id: 'linked' })
  assert.equal(checked.can_run, true, JSON.stringify(checked.diagnostics))
  assert.equal(checked.input.text, preview.text)
  assert.deepEqual(checked.execution_nodes, ['linked'])
  await page.reload()
  await page.locator('article[data-card-id="door"]').press('Enter')
  await button('添加备选拍法').click()
  await button('确认范围').click()
  await button('更多制作操作').click()
  await page.getByRole('menuitem', { name: '只规划', exact: true }).click()
  await page.getByText('单段可拍', { exact: true }).waitFor()
  await button('保留安排').click()
  await save()
  const finalShot = (await read()).document.cards[0]
  assert.deepEqual(finalShot.production_positions, segments)
  assert.equal(finalShot.alternatives[0].production_positions[0].video_plan.model_id, 'planning-default')
  await send(api + '/api/v1/llm/models', { id: 'planning-frame', name: 'viduq3-pro',
    category: 'video', provider_id: 'planning-video-provider' })
  const upload = await page.request.post(studio + '/files/upload', { multipart: {
    project_id: 'canvas-project', usage_kind: 'generation_upload', file: { name: 'photo.png', mimeType: 'image/png',
      buffer: execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=red:s=128x128',
        '-frames:v', '1', '-c:v', 'png', '-f', 'image2pipe', 'pipe:1']) },
  } })
  assert.ok(upload.ok(), await upload.text())
  const file_id = (await upload.json()).data.id
  const before = await read()
  const mixed = structuredClone(before.document)
  const door = mixed.cards[0]
  mixed.cards.push({ id: 'photo', type: 'content.image', file_id })
  door.production_positions = [
    { purpose: 'start_frame', position_id: 'frame' },
    { purpose: 'image', position_id: 'still' },
    { ...segments[0], position_id: 'second' },
    { ...segments[1], position_id: 'later' },
    { purpose: 'live_action', position_id: 'real', external_sources: [{ card_id: 'photo', file_id }] },
    { purpose: 'black', position_id: 'fade' },
  ]
  await send(endpoint, update(mixed, before.revision), 'PUT')
  const create = async () => {
    await page.reload()
    await page.locator('article[data-card-id="door"]').press('Enter')
    await button('更多制作操作').click()
    await page.getByRole('menuitem', { name: '规划并创建', exact: true }).click({ timeout: 5000 })
  }
  await create()
  for (const name of ['规划图片模型 · 起始图 · 1', '规划图片模型 · 独立图片 · 2']) {
    const model = page.getByRole('combobox', { name, exact: true })
    await model.click()
    await page.getByRole('option', { name: 'gpt-image-1', exact: true }).waitFor()
    await model.press('Enter')
  }
  await page.getByText(/等待前段素材/).first().waitFor()
  await page.getByRole('checkbox', { name: /创建后进入编写/ }).check()
  await button('确认创建 3 张').click()
  const writing = page.getByRole('dialog', { name: '选择编写目标' })
  await writing.getByRole('button', { name: /起始图/ }).waitFor()
  await writing.getByRole('button', { name: /制作片段/ }).waitFor()
  assert.equal(await writing.getByRole('button', { name: /linked/ }).count(), 0)
  await writing.getByRole('button', { name: '取消' }).click()
  await save()
  const after = (await read()).document
  assert.equal(after.cards.length, mixed.cards.length + 3)
  const attempts = after.cards[0].productions
  assert.deepEqual(attempts.map(item => item.position_id), ['frame', 'still', 'second', 'later'])
  assert.equal(attempts[2].model_card_id, 'linked')
  assert.equal(attempts[1].role, 'image')
  assert.equal(after.cards.find(card => card.id === attempts[1].model_card_id).type, 'model.image')
  assert.deepEqual(after.cards.find(item => item.id === 'linked'), mixed.cards.find(item => item.id === 'linked'))
  const image = after.cards.find(item => item.id === attempts[0].model_card_id)
  assert.equal(image.type, 'model.image')
  assert.equal(image.model_id, 'story-image-model')
  const later = after.cards.find(item => item.id === attempts[3].model_card_id)
  assert.equal(later.type, 'model.video')
  assert.equal(later.model_id, 'planning-default')
  assert.equal(later.config.seconds, 5)
  assert.equal(attempts[3].applied_video?.config.seconds, 5)
  assert.equal(later.config.resolution, '720p')
  assert.equal(later.prompt?.segments?.length || 0, 0)
  assert.equal(later.input_bindings?.length || 0, 0)
  const blocked = await send(studio + '/generation-canvases/' + id + '/precheck?project_id=canvas-project', { card_id: later.id })
  assert.equal(blocked.can_run, false)
  await create()
  await page.getByText('无需新增生成卡', { exact: true }).waitFor()
  await button('取消').last().click()
  await button('备选 1 · 整镜').click()
  await button('更多制作操作').click()
  await page.getByRole('menuitem', { name: '规划并创建', exact: true }).click()
  await page.getByRole('combobox', { name: '采用首帧' }).click({ timeout: 5000 })
  await page.getByRole('option', { name: /photo/ }).click()
  const planDialog = page.getByRole('dialog', { name: '规划并创建' })
  await planDialog.getByText(/参考数量限制待核实/).waitFor()
  assert.ok(await button('确认创建 0 张').isDisabled())
  await page.getByRole('combobox', { name: '规划视频模型' }).click()
  await page.getByRole('option', { name: 'viduq3-pro', exact: true }).click()
  await planDialog.getByText(/画幅待核实/).waitFor()
  await page.getByRole('combobox', { name: '画幅' }).click()
  await page.getByRole('option', { name: 'auto', exact: true }).waitFor({ state: 'attached' })
  await page.getByRole('combobox', { name: '画幅' }).press('Enter')
  await planDialog.getByText('单段可拍', { exact: true }).waitFor()
  await button('确认创建 1 张').click()
  await save()
  const alt = (await read()).document
  const altShot = alt.cards[0]
  const altPosition = altShot.alternatives[0].production_positions[0]
  assert.deepEqual(altPosition.video_plan.first_frame, { card_id: 'photo', file_id })
  assert.equal(altPosition.video_plan.mode, 'first_frame')
  assert.deepEqual(altShot.production_positions, after.cards[0].production_positions)
  const altId = altShot.productions.find(item => item.position_id === altPosition.position_id).model_card_id
  const altVideo = alt.cards.find(item => item.id === altId)
  assert.equal(altVideo.model_id, 'planning-frame')
  assert.equal(altVideo.config.ratio, 'auto')
  assert.equal(altVideo.input_bindings.length, 1)
  assert.equal(altVideo.input_bindings[0].input_port, 'first_frame')
  assert.equal(altVideo.input_bindings[0].source.card_id, 'photo')
  assert.equal(altVideo.input_bindings[0].source.position, 0)
  await page.reload()
  await page.locator('article[data-card-id="door"]').press('Enter')
  await button('备选 1 · 整镜').click()
  await button('更多制作操作').click()
  await page.getByRole('menuitem', { name: '只规划', exact: true }).click()
  await page.getByRole('combobox', { name: '规划视频模型' }).click()
  await page.getByRole('option', { name: 'viduq2', exact: true }).click()
  await page.getByText(/参考能力变化.*photo/).waitFor({ timeout: 4000 })
  assert.ok(await button('保留安排').isDisabled())
  await button('取消').last().click()
  assert.deepEqual((await read()).document, alt)
  await button('当前拍法').click()
  await button('实拍 5').click()
  await page.getByRole('button', { name: /^解除外部成果 / }).click()
  await page.getByRole('button', { name: /^解除制作归属 / }).first().click()
  await save()
  const detached = await read()
  assert.deepEqual(detached.document.cards[0].production_positions.map(item => !!item.manual_rebuild),
    [true, false, false, false, true, false])
  await create()
  await button('重建起始图 1').click({ timeout: 3000 })
  await page.getByRole('combobox', { name: '规划图片模型 · 起始图 · 1' }).click()
  await page.getByRole('option', { name: 'gpt-image-1', exact: true }).click()
  await button('确认创建 1 张').click()
  await save()
  const current = await read()
  assert.equal(current.document.cards.length, alt.cards.length + 1)
  assert.deepEqual(current.document.cards.find(card => card.id === image.id), image)
  assert.ok(!current.document.cards[0].production_positions[0].manual_rebuild)
  const corridor = { ...shot, estimated_duration: { text: '12秒' }, production_positions: [
    { purpose: 'video', position_id: 'walk', start: '走廊', end: '转身', intent: '听完第三声才转身' },
  ] }
  await send(endpoint, update({ ...current.document, cards: [corridor, ...current.document.cards.slice(1)] }, current.revision), 'PUT')
  await open()
  await button('拆分片段').click({ timeout: 5000 })
  const usage = page.getByRole('spinbutton', { name: '使用秒数' })
  const generation = page.getByRole('spinbutton', { name: '规划秒数' })
  await usage.first().fill('7')
  await usage.last().fill('5')
  await page.getByLabel('动作接点', { exact: true }).fill('第三声敲击结束')
  await generation.first().fill('7')
  await generation.last().fill('5')
  await page.getByText(/请核对时长档位/).waitFor()
  assert.ok(await button('保留安排').isDisabled())
  await generation.first().fill('8')
  await page.getByText(/预计 12 秒.*使用 12 秒.*计划生成 13 秒.*余量 1 秒/).waitFor()
  await button('保留安排').click()
  await save()
  const afterSplit = await read()
  assert.equal(afterSplit.document.cards.length, current.document.cards.length)
  const cuts = afterSplit.document.cards[0].production_positions
  assert.deepEqual(cuts.map(item => [item.use_seconds, item.video_plan.config.seconds]), [[7, 8], [5, 5]])
  assert.deepEqual([cuts[0].start, cuts[0].handoff, cuts[1].start, cuts[1].end], ['走廊', '第三声敲击结束', '第三声敲击结束', '转身'])
  await open()
  await button('合并下一段').click()
  assert.equal(await usage.count(), 1)
  await button('取消').last().click()
  assert.deepEqual((await read()).document.cards[0].production_positions, cuts)
  for (const use_seconds of [0, -1, '7']) {
    const invalid = { ...corridor, production_positions: [{ ...cuts[0], use_seconds }] }
    const rejected = await page.request.put(endpoint, { data: update({ ...current.document, cards: [invalid] }, afterSplit.revision) })
    assert.equal(rejected.status(), 422)
  }
  await open()
  await button('合并下一段').click()
  await page.getByText('本段使用时长超过生成时长').waitFor()
  assert.ok(await button('保留安排').isDisabled())
  await page.getByRole('combobox', { name: '规划视频模型' }).click()
  await page.getByRole('option', { name: '手工安排' }).click()
  await button('保留安排').click()
  const merged = await save()
  assert.deepEqual([merged.start, merged.end, merged.use_seconds], ['走廊', '转身', 12])
  assert.match(merged.intent, /听完第三声才转身.*第三声敲击结束/)
  assert.equal(merged.video_plan, undefined)
  // 将已保存的两个规划分别用作合成生成卡输入，预检只授权被选中的那张卡。
  const prompts = ['林渡走到走廊，三声敲击，第七秒结束后保持姿势', '停顿后转身']
  const trialCards = cuts.map(({ video_plan }, index) => ({
    id: 'trial-' + index, type: 'model.video', model_id: video_plan.model_id, config: video_plan.config,
    prompt: { segments: [{ id: 'action', kind: 'text', text: prompts[index] }] },
  }))
  const positions = cuts.map((cut, index) => ({
    role: 'segment', position_id: cut.position_id, model_card_id: trialCards[index].id,
  }))
  await send(endpoint, update({ ...afterSplit.document, cards: [
    { ...afterSplit.document.cards[0], productions: positions }, ...afterSplit.document.cards.slice(1), ...trialCards,
  ] }, (await read()).revision), 'PUT')
  const planned = await read()
  let plannedSeconds = 0
  for (const [index, card] of trialCards.entries()) {
    const check = await send(studio + '/generation-canvases/' + id + '/precheck?project_id=canvas-project', { card_id: card.id })
    assert.equal(check.can_run, true, JSON.stringify(check.diagnostics))
    assert.deepEqual(check.execution_nodes, [card.id])
    assert.equal(check.revision, planned.revision)
    assert.equal(check.input.text, prompts[index])
    plannedSeconds += planned.document.cards.find(item => item.id === card.id).config.seconds
  }
  assert.equal(plannedSeconds, 13)
  // 旧卡手工布局，另有同位置试验卡。仅补最后两个缺项。
  const dense = structuredClone(planned.document)
  const base = dense.cards[0]
  base.production_positions.push(...cuts.map((cut, i) => ({ ...cut, position_id: 'gap-' + i })))
  base.productions.push({ ...positions[0], model_card_id: 'linked' })
  dense.groups = [
    { id: 'manual', kind: 'group', name: '手工', card_ids: ['trial-0', 'trial-1'] },
    { id: 'pile', kind: 'stack', name: '堆叠', card_ids: [image.id, later.id] },
  ]
  await send(endpoint, update(dense, planned.revision), 'PUT')
  const geometry = () => page.evaluate(() => ({
    transform: document.querySelector('.generation-world').style.transform,
    frames: Object.fromEntries([...document.querySelectorAll('article[data-card-id], [data-group-id], [data-stack-id]')].map(el =>
      [el.dataset.cardId || el.dataset.groupId || el.dataset.stackId,
        { x: el.offsetLeft, y: el.offsetTop, w: el.offsetWidth, h: el.offsetHeight }])),
  }))
  await create()
  const beforeFill = await geometry()
  assert.ok(beforeFill.frames.manual && beforeFill.frames.pile)
  const path = '**/generation-canvases/' + id + '?project_id=*'
  await page.route(path, async route => {
    if (route.request().method() !== 'PUT') return route.continue()
    const response = await route.fetch()
    assert.ok(response.ok(), await response.text())
    await route.abort('failed')
  })
  await button('确认创建 2 张').dblclick({ timeout: 5000 })
  await closeCanvasDetails(page)
  await button('保存画布').click()
  await page.getByText('请求结果未知，请重试核实原请求', { exact: true }).first().waitFor()
  await page.unroute(path)
  const observer = await device()
  const observed = await storyboardRequests(observer, controls).send(endpoint)
  await observer.close()
  const filled = observed.document
  assert.equal(filled.cards.length, dense.cards.length + 2)
  assert.deepEqual(filled.groups, dense.groups.map(group => ({ ...group, collapsed: false })))
  const links = filled.cards[0].productions
  assert.deepEqual(links.slice(0, 3), base.productions)
  const [one, two] = links.slice(3).map(link => link.model_card_id)
  const placed = await geometry()
  assert.equal(placed.transform, beforeFill.transform)
  for (const [key, { x, y }] of Object.entries(beforeFill.frames)) {
    assert.equal(placed.frames[key].x, x, key)
    assert.equal(placed.frames[key].y, y, key)
  }
  const firstAdded = placed.frames[one], secondAdded = placed.frames[two]
  assert.ok(firstAdded.x >= placed.frames.door.x + placed.frames.door.w && firstAdded.x === secondAdded.x && secondAdded.y > firstAdded.y,
    JSON.stringify(placed))
  for (const added of [firstAdded, secondAdded]) for (const old of Object.values(placed.frames)) {
    if (old !== added) assert.ok(added.x >= old.x + old.w || old.x >= added.x + added.w ||
      added.y >= old.y + old.h || old.y >= added.y + added.h)
  }
  page.once('dialog', dialog => dialog.accept())
  await page.reload()
  await button('恢复本地内容').click()
  await button('恢复本地内容').waitFor({ state: 'hidden' })
  await page.locator('article[data-card-id="door"]').press('Enter')
  await button('更多制作操作').click()
  await page.getByRole('menuitem', { name: '规划并创建', exact: true }).click()
  await page.getByText('无需新增生成卡', { exact: true }).waitFor()
  await button('取消').last().click()
  await page.getByRole('button', { name: new RegExp('^定位制作卡 .*' + one.slice(0, 8)) }).click({ timeout: 3000 })
  await page.locator('article[data-card-id="' + one + '"][data-selected="true"]').waitFor()
  assert.deepEqual(await read().then(value => [value.revision, value.document.cards]), [observed.revision, filled.cards])
  const chosen = page.locator('article[data-card-id="' + one + '"]')
  await chosen.press('Delete')
  await button('确认删除').click()
  await chosen.waitFor({ state: 'detached' })
  await button('保存画布').click()
  await page.getByLabel('画布保存状态').filter({ hasText: '已保存' }).waitFor()
  await create()
  assert.ok(await button('确认创建 0 张').isDisabled())
  await button('重建视频片段 3').waitFor()
  await button('取消').last().click()
  await page.getByRole('button', { name: /^解除制作归属 .*linked$/ }).click()
  await save()
  const remaining = (await read()).document.cards[0]
  assert.deepEqual(remaining.production_positions.map(item => !!item.manual_rebuild), [false, false, true, false])
  assert.equal(remaining.productions[0].model_card_id, 'trial-0')
  const batch = await read()
  for (const position_id of ['original', 'restored', 'edited']) {
    batch.document.cards[0].production_positions.push({ ...cuts[1], position_id })
  }
  await send(endpoint, update(batch.document, batch.revision), 'PUT')
  await create()
  await button('确认创建 3 张').click()
  await save()
  const staged = await read()
  const target = (doc, pos) => doc.cards.find(card => card.id === doc.cards[0].productions.find(link => link.position_id === pos).model_card_id)
  target(staged.document, 'restored').config.seconds = 8
  await send(endpoint, update(staged.document, staged.revision), 'PUT')
  const changed = await read()
  const doc = changed.document
  target(doc, 'restored').config.seconds = 5
  target(doc, 'edited').model_id = 'planning-frame'
  target(doc, 'gap-1').prompt = target(doc, cuts[1].position_id).prompt
  target(doc, 'gap-1').config.seed = 123
  doc.cards[0].productions.push({ ...positions[1], position_id: 'gap-1', model_card_id: 'linked' })
  for (const pos of doc.cards[0].production_positions.slice(3)) pos.video_plan.config.seconds = 8
  const invalidBasis = structuredClone(doc)
  invalidBasis.cards[0].productions.find(p => p.applied_video).applied_video.first_frame = { card_id: 'photo', file_id: '' }
  assert.equal((await page.request.put(endpoint, { data: update(invalidBasis, changed.revision) })).status(), 422)
  await send(endpoint, update(doc, changed.revision), 'PUT')
  const refresh = async theme => {
    await page.reload()
    if (theme) {
      await button('画布配色').press('Enter')
      await page.getByRole('menuitemradio', { name: theme, exact: true }).click()
    }
    await page.locator('article[data-card-id="door"]').press('Enter')
    await button('更多制作操作').click()
    await page.getByRole('menuitem', { name: '更新配置', exact: true }).click({ timeout: 5000 })
  }
  await refresh()
  await page.getByText(/需核对/).first().waitFor()
  await button('确认更新 3 张').click()
  await save()
  const revised = (await read()).document
  for (const pos of ['gap-1', 'original', 'restored']) {
    const prior = target(doc, pos)
    assert.equal(prior.config.seconds, 5)
    assert.deepEqual(target(revised, pos), { ...prior, config: { ...prior.config, seconds: 8 } })
  }
  assert.deepEqual(target(revised, 'edited'), target(doc, 'edited'))
  assert.deepEqual(revised.cards.find(card => card.id === 'linked'), doc.cards.find(card => card.id === 'linked'))
  const prepared = await send(studio + '/generation-canvases/' + id + '/precheck?project_id=canvas-project', { card_id: two })
  assert.equal(prepared.input.text, prompts[1])
  await refresh()
  assert.ok(await button('确认更新 0 张').isDisabled())
  await button('取消').last().click()
  await closeCanvasDetails(page)
  const frameBatch = await read()
  const ready = frameBatch.document.cards[0].production_positions
  ready.find(pos => pos.position_id === 'original').video_plan = altPosition.video_plan
  const missing = structuredClone(altPosition.video_plan)
  missing.first_frame.file_id = crypto.randomUUID()
  ready.find(pos => pos.position_id === 'restored').video_plan = missing
  await send(endpoint, update(frameBatch.document, frameBatch.revision), 'PUT')
  await refresh()
  await page.getByText(/首帧来源已变化/).waitFor({ timeout: 4000 })
  await button('确认更新 1 张').click()
  await save()
  const withFrame = (await read()).document
  assert.deepEqual(target(withFrame, 'restored'), target(revised, 'restored'))
  const framed = target(withFrame, 'original')
  assert.equal(framed.model_id, 'planning-frame')
  assert.equal(framed.config.ratio, 'auto')
  assert.deepEqual(framed.input_bindings.map(binding => binding.source), altVideo.input_bindings.map(binding => binding.source))
  const review = await read()
  const basis = (value, pos) => value.cards[0].productions.find(link => link.position_id === pos)
  delete basis(review.document, 'gap-1').applied_video
  target(review.document, 'gap-1').config.seconds = 5
  const invalidKeep = structuredClone(review.document)
  basis(invalidKeep, 'edited').kept_video = ''
  assert.equal((await page.request.put(endpoint, { data: update(invalidKeep, review.revision) })).status(), 422)
  await send(endpoint, update(review.document, review.revision), 'PUT')
  const reviewRow = pos => page.getByRole('group', { name: target(review.document, pos).id, exact: true })
  for (const theme of ['经典深色', '雾蓝纯色', '雾蓝微渐变']) {
    await refresh(theme)
    await reviewRow('edited').getByText(/本次提案/).waitFor({ timeout: 4000 })
    const defer = reviewRow('edited').getByRole('button', { name: '暂缓', exact: true })
    await reviewRow('edited').getByRole('button', { name: '采用整组' }).click()
    for (const width of [390, 1440]) {
      await page.setViewportSize({ width, height: 844 })
      await defer.click({ timeout: 4000 })
      assert.equal(await defer.getAttribute('aria-pressed'), 'true')
      const bounds = await defer.boundingBox()
      assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= width, theme)
      if (process.env.JELLYFISH_BROWSER_OUTPUT) await page.screenshot({
        path: process.env.JELLYFISH_BROWSER_OUTPUT + '/defer-' + theme + '-' + width + '.png',
      })
    }
    assert.ok(await button('确认更新 0 张').isDisabled())
  }
  await reviewRow('edited').getByRole('button', { name: '保留手改' }).click()
  // 缺少上次应用依据且同位置有多张尝试，不按显示顺序默认覆盖。
  assert.equal(await reviewRow('gap-1').count(), 0)
  await page.getByRole('button', { name: new RegExp(target(review.document, 'gap-1').id) }).click()
  await reviewRow('gap-1').getByRole('button', { name: '采用整组' }).click()
  for (const pos of ['edited', 'gap-1']) {
    const selected = reviewRow(pos).getByRole('button', { pressed: true })
    assert.equal(await selected.getAttribute('data-variant'), 'secondary')
  }
  assert.equal(await button('确认更新 1 张').getAttribute('data-variant'), 'primary')
  await button('确认更新 1 张').click()
  await closeCanvasDetails(page)
  await button('撤销操作').click()
  await save()
  assert.deepEqual((await read()).document.cards, review.document.cards)
  await button('重做操作').click()
  await save()
  const accepted = await read()
  const connections = doc => doc.cards[0].productions.map(link => [link.position_id, link.model_card_id, link.role])
  assert.deepEqual(connections(accepted.document), connections(staged.document).concat([['gap-1', 'linked', 'segment']]))
  assert.deepEqual(accepted.document.cards.map(card => card.id), staged.document.cards.map(card => card.id))
  assert.equal(accepted.document.cards[0].production_positions.find(pos => pos.position_id === 'gap-0').manual_rebuild, true)
  assert.equal(target(accepted.document, 'gap-1').config.seconds, 8)
  assert.deepEqual(target(accepted.document, 'gap-1').prompt, target(review.document, 'gap-1').prompt)
  assert.deepEqual(target(accepted.document, 'edited'), target(review.document, 'edited'))
  assert.deepEqual(basis(accepted.document, 'edited').applied_video, basis(review.document, 'edited').applied_video)
  await refresh()
  await page.getByText(/首帧来源已变化/).waitFor({ timeout: 4000 })
  assert.equal(await reviewRow('edited').count(), 0)
  await button('取消').last().click()
  accepted.document.cards[0].production_positions.find(pos => pos.position_id === 'edited').video_plan = altPosition.video_plan
  await send(endpoint, update(accepted.document, accepted.revision), 'PUT')
  await refresh()
  await reviewRow('edited').getByRole('button', { name: '采用整组' }).click({ timeout: 4000 })
  await button('确认更新 1 张').click()
  await save()
  assert.deepEqual(target((await read()).document, 'edited').input_bindings.map(item => item.source), framed.input_bindings.map(item => item.source))
  // 同一位置先就绪、再改配置、缺一张卡，最后加入手改冲突，逐次重开核对优先级。
  const sample = structuredClone(staged.document)
  const original = sample.cards[0].production_positions.find(pos => pos.position_id === 'original')
  sample.cards[0] = { ...shot, production_positions: [original], productions: [basis(sample, 'original')] }
  const primary = async name => {
    await send(endpoint, update(sample, (await read()).revision), 'PUT')
    await page.reload()
    await page.locator('article[data-card-id="door"]').press('Enter')
    await button(name).waitFor({ timeout: 5000 })
    assert.equal(await page.getByRole('button', { name: /^(规划制作|创建生成卡|补齐生成卡|更新生成卡|查看差异|查看生成卡)$/ }).count(), 1)
  }
  await primary('查看生成卡')
  original.video_plan.config.seconds = 8
  await primary('更新生成卡')
  sample.cards[0].production_positions.push({ ...cuts[1], position_id: 'new-slot' })
  await primary('补齐生成卡')
  target(sample, 'original').model_id = 'planning-frame'
  await primary('查看差异')
  await button('查看差异').click()
  await page.getByText(/模型已手改/).waitFor()
  await button('取消').last().click()
  const receipts = await send(controls)
  assert.deepEqual([receipts.calls, receipts.check_calls, receipts.media_calls], [[], [], []])
  console.log('Shot planning passed', id)
} finally { await cleanup() }
