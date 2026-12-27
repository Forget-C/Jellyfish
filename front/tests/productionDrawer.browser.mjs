import { closeCanvasDetails } from './generationCanvasWorkbench.browser-helpers.mjs'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { readFile } from 'node:fs/promises'
import { browserOutput, chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const fixture = join(await browserOutput('s10a-ready-clip-'), 'clip.mp4')
execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=blue:s=1280x720:d=8',
  '-c:v', 'libx264', '-y', fixture])
const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 's10a-production-drawer-', port: 19341, apiPort: 18341, env: { CANVAS_BROWSER_SCENE_STORYBOARD: '1', CHAPTER_IDENTITY_TEST: '1', CANVAS_BROWSER_STORYBOARD_VIDEO_FIXTURE: fixture },
})
try {
  const page = await device()
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const project = 'canvas-project'
  const query = '?project_id=' + project
  const chapter = studio + '/chapters/retained'
  await send(studio + '/chapters', { id: 'retained', project_id: project, title: '旧雨', index: 1, raw_text: '月下雨停。' })
  const { id, document } = await send(chapter + '/canvases' + query + '&request_id=' + crypto.randomUUID(), undefined, 'POST')
  const path = studio + '/generation-canvases/' + id + query
  const shot = { id: 'door', type: 'direction.shot', name: '开门',
    production_positions: [{ position_id: 'first', purpose: 'start_frame' }, { position_id: 'second', purpose: 'key_frame' }],
    productions: [{ model_card_id: 'sun', position_id: 'first', role: 'start_frame' }] }
  await send(path, { request_id: crypto.randomUUID(), expected_revision: 0,
    document: { ...document, cards: [...document.cards, shot, { id: 'sun', type: 'model.image',
      prompt: { segments: [{ kind: 'text', id: 'day', text: '晴空' }] },
      config: { count: 1, target_ratio: '1:1', resolution_profile: 'standard' } }],
      display_titles: { 'card:sun': '日光' } } }, 'PUT')
  await page.goto(origin + '/canvases', { waitUntil: 'commit' })
  await page.getByRole('button', { name: /新建画布/ }).waitFor()
  await page.goto(origin + '/projects/canvas-project/chapters/retained/canvases/' + id)
  await page.locator('article[data-card-id="door"]').waitFor()
  const writes = []
  page.on('request', request => {
    if (request.url().includes('/generation-canvases/') && request.method() !== 'GET') writes.push(request.url())
  })
  const button = name => page.getByRole('button', { name, exact: true })
  await button('生成控制').click({ timeout: 4000 })
  const drawer = page.getByRole('complementary', { name: '生成控制' })
  const expandShot = async () => {
    const group = drawer.getByRole('button', { name: '开门' })
    if (await group.getAttribute('aria-expanded') === 'false') await group.click()
  }
  await expandShot()
  await drawer.getByText('关键图 2', { exact: true }).waitFor()
  await drawer.getByText('尚未建卡').waitFor()
  await drawer.getByText('日光', { exact: true }).waitFor()
  await drawer.getByRole('button', { name: '查看成果' }).click()
  await page.getByText('没有符合筛选条件的文件').waitFor()
  await page.setViewportSize({ width: 390, height: 844 })
  await page.getByRole('dialog', { name: '画布成果' }).getByRole('button', { name: '生成控制' }).click()
  await page.getByRole('dialog', { name: '生成控制' }).getByText('日光', { exact: true }).waitFor()
  await button('定位原卡').click()
  await page.locator('.generation-card-editor:visible').waitFor()
  const chooser = page.getByRole('combobox', { name: '选择模型', exact: true })
  await chooser.press('ArrowDown')
  await page.locator('.ant-select-dropdown:visible').getByText('gpt-image-1', { exact: true }).first().waitFor()
  await chooser.press('Escape')
  await page.locator('.generation-card-editor:visible').getByText('选择模型', { exact: true }).first().waitFor({ timeout: 3000 })
  await closeCanvasDetails(page)
  assert.deepEqual(writes, [])
  await page.goto('about:blank')
  await page.setViewportSize({ width: 1440, height: 900 })
  const { revision, document: saved } = await send(path)
  const form = new FormData()
  form.append('project_id', project)
  form.append('file', new Blob([await page.screenshot()], { type: 'image/png' }), 'day.png')
  form.append('usage_kind', 'generation_upload')
  const upload = await fetch(api + '/api/v1/studio/files/upload', { method: 'POST', body: form })
  assert.ok(upload.ok, await upload.clone().text())
  const sun = saved.cards.find(card => card.id === 'sun')
  assert.ok(!sun.model_id)
  sun.model_id = 'story-image-model'
  saved.cards.push({ ...sun, id: 'moon' }, { id: 'outside', type: 'direction.shot', name: '窗外',
    production_positions: [{ position_id: 'moonlight', purpose: 'key_frame' }],
    productions: [{ model_card_id: 'moon', position_id: 'moonlight', role: 'image' }] })
  saved.display_titles['card:moon'] = '月光'
  saved.cards.push({ id: 'words', type: 'model.text' }, { id: 'other', type: 'content.image', file_id: (await upload.json()).data.id }, { id: 'night', type: 'model.video',
    input_bindings: [{ id: 'frame', input_port: 'first_frame',
      source: { canvas_id: id, card_id: 'sun', port_id: 'image', position: 1 } }] })
  saved.display_titles['card:other'] = '日光'
  saved.groups = [{ id: 'group', name: '折叠编组', card_ids: ['sun'], collapsed: true }]
  saved.input_order = { night: { first_frame: ['other-edge', 'sun-edge'] } }
  saved.edges = ['other', 'sun'].map(source_card => ({ id: source_card + '-edge', source_card,
    source_port: 'image', target_card: 'night', target_port: 'first_frame' }))
  await send(path, { request_id: crypto.randomUUID(), expected_revision: revision, document: saved }, 'PUT')
  await page.goto(origin + '/projects/canvas-project/chapters/retained/canvases/' + id)
  await page.locator('article[data-card-id="door"]').waitFor()
  await button('生成控制').click()
  await expandShot()
  await drawer.getByRole('article').getByText('等待素材', { exact: true }).waitFor({ timeout: 4000 })
  await page.locator('article[data-card-id="sun"]').waitFor({ state: 'hidden' })
  const check = name => drawer.getByRole('checkbox', { name, exact: true })
  const filter = drawer.getByLabel('筛选生成卡')
  await check('选择未生成项').check({ timeout: 3000 })
  await drawer.getByText('已选 2 张，筛选外 0 张').waitFor()
  await check('选择开门').uncheck()
  assert.equal(await check('选择未生成项').getAttribute('aria-checked'), 'mixed')
  await filter.selectOption({ label: '等待素材' })
  assert.equal(await drawer.getByRole('article').count(), 1)
  await button('加入前置卡').click()
  await drawer.getByText('已选 2 张，筛选外 2 张').waitFor()
  await button('定位前置').click()
  await page.locator('article[data-card-id="sun"]').waitFor()
  await button('生成控制').click()
  await drawer.getByText('已选 2 张，筛选外 2 张').waitFor()
  await filter.selectOption({ label: '图片' })
  await drawer.getByText('窗外', { exact: true }).click()
  await check('选择日光').uncheck()
  await drawer.getByText('已选 1 张，筛选外 0 张').waitFor()
  for (const [label, count] of [['视频', 1], ['未生成', 4], ['可以生成', 2], ['需要处理', 2],
    ['上次失败', 0], ['输入变化', 0], ['有成果未选片', 0], ['全部', 4]]) {
    await filter.selectOption({ label })
    assert.equal(await drawer.getByRole('article').count(), count, label)
  }
  await check('选择开门').check()
  assert.equal(await check('选择未生成项').isChecked(), true)
  await check('选择未生成项').uncheck()
  await drawer.getByText('已选 0 张，筛选外 0 张').waitFor()
  await check('选择日光').check()
  await drawer.getByText('已选 1 张，筛选外 0 张').waitFor()
  await drawer.getByText('关键图 2', { exact: true }).waitFor()
  assert.deepEqual(writes, [])
  await page.goto('about:blank')
  const before = await send(path)
  assert.equal(before.document.groups[0].collapsed, true)
  const frame = before.document.cards.find(card => card.id === 'night').input_bindings[0]
  frame.source = { ...frame.source, card_id: 'other', position: 0 }
  const door = before.document.cards.find(card => card.id === 'door')
  door.alternatives = [{ alternative_id: 'rain', replaces: 'whole', production_positions: [{ position_id: 'alt', purpose: 'key_frame' }] }]
  door.production_positions.push({ position_id: 'fixed', purpose: 'key_frame',
    external_sources: [{ card_id: 'other', file_id: before.document.cards.find(card => card.id === 'other').file_id }] })
  for (const [key, position_id, title] of [['west', 'second', '西侧'], ['east', 'second', '东侧'], ['cloud', 'alt', '乌云'], ['sky', 'fixed', '蓝天']]) {
    before.document.cards.push({ ...sun, id: key })
    before.document.display_titles['card:' + key] = title
    door.productions.push({ model_card_id: key, position_id, role: 'image' })
  }
  await send(path, { request_id: crypto.randomUUID(), expected_revision: before.revision, document: before.document }, 'PUT')
  await page.goto(origin + '/projects/canvas-project/chapters/retained/canvases/' + id)
  await button('生成控制').click()
  await drawer.getByText('已选 0 张，筛选外 0 张').waitFor()
  await drawer.locator('img').waitFor()
  assert.equal(await drawer.getByRole('article').getByText('等待素材').count(), 0)
  assert.deepEqual(writes, [])
  await expandShot()
  await check('选择开门').check()
  await drawer.getByText('已选 1 张，筛选外 0 张').waitFor()
  assert.ok(await check('选择日光').isChecked())
  for (const name of ['西侧', '东侧', '乌云', '蓝天']) {
    assert.equal(await check('选择' + name).isChecked(), false)
    await check('选择' + name).check()
  }
  await drawer.getByText('已选 5 张，筛选外 0 张').waitFor()
  await drawer.getByText('外部成果仍保留，另行尝试').waitFor()
  assert.deepEqual(writes, [])
  const after = await send(path)
  assert.equal(after.revision, before.revision + 1)
  const receipts = await send(controls)
  assert.deepEqual([receipts.calls, receipts.check_calls, receipts.media_calls], [[], [], []])
  await page.goto('about:blank')
  const endpoint = suffix => studio + '/generation-canvases/' + id + suffix + query
  const { preview_token, diagnostics } = await send(endpoint('/precheck'), { card_id: 'sun' })
  assert.ok(preview_token, JSON.stringify(diagnostics))
  await send(endpoint('/runs'), { request_id: crypto.randomUUID(), preview_token })
  let result
  for (let i = 0; i < 100; i++) {
    result = (await send(endpoint('/runtime'))).runs[0]?.nodes[0]
    if (['succeeded', 'failed', 'blocked'].includes(result?.status)) break
    await new Promise(resolve => setTimeout(resolve, 100))
  }
  assert.equal(result?.status, 'succeeded', result?.error_message)
  assert.equal((await send(controls)).media_calls.length, 1)
  await page.goto(origin + '/projects/canvas-project/chapters/retained/canvases/' + id)
  await button('生成控制').click()
  await expandShot()
  await drawer.getByText('已产出，勾选将重做，可能再次计费').waitFor()
  await check('选择未生成项').check()
  assert.equal(await check('选择日光').isChecked(), false)
  await check('选择日光').check()
  await drawer.getByText('已选 2 张，筛选外 0 张').waitFor()
  assert.deepEqual(writes, [])
  assert.equal((await send(controls)).media_calls.length, 1)
  await page.goto('about:blank')
  const batch = await send(path)
  batch.document.cards.find(card => card.id === 'sun').config.count = 3
  const video = { type: 'model.video', model_id: 'story-video-model', prompt: sun.prompt }
  Object.assign(batch.document.cards.find(card => card.id === 'night'), video, { config: { seconds: 5, resolution: '720p' } })
  batch.document.cards.find(card => card.id === 'night').input_bindings[0].source = { canvas_id: id, card_id: 'moon', port_id: 'image', position: 1 }
  batch.document.cards.push({ ...video, id: 'daytime', config: { seconds: 8, resolution: '720p', ratio: '16:9' } })
  Object.assign(batch.document.display_titles, { 'card:night': '后段', 'card:daytime': '前段' })
  await send(path, { request_id: crypto.randomUUID(), expected_revision: batch.revision, document: batch.document }, 'PUT')
  await page.goto(origin + '/projects/canvas-project/chapters/retained/canvases/' + id)
  await button('生成控制').click()
  await expandShot()
  for (const name of ['日光', '前段', '后段']) await check('选择' + name).check()
  const targets = []
  page.on('request', request => {
    if (request.url().includes('/precheck?')) targets.push(request.postDataJSON().card_id)
  })
  await button('核对本次生成').click({ timeout: 3000 })
  await drawer.getByText('费用未知', { exact: true }).waitFor({ timeout: 5000 })
  assert.deepEqual(targets.sort(), ['daytime', 'night', 'sun'])
  assert.match(await drawer.innerText(), /全部安排.*3 张图片.*2 个视频.*13 秒/)
  assert.match(await drawer.innerText(), /可提交.*2 次.*3 张图片.*1 个视频.*8 秒/)
  await check('本次提交 前段').uncheck()
  assert.match(await drawer.innerText(), /可提交.*1 次.*3 张图片.*0 个视频/)
  await button('逐项核对').click()
  await button('下一张卡').click()
  await drawer.getByText('第 2 / 3 张', { exact: true }).waitFor()
  await button('返回总览').click()
  assert.equal(await check('本次提交 前段').isChecked(), false)
  await drawer.locator('summary').filter({ hasText: '前段' }).click()
  await drawer.getByLabel('实际提交文本').filter({ visible: true }).getByText('晴空').first().waitFor({ timeout: 3000 })
  await drawer.locator('summary').filter({ hasText: '后段 · 未就绪' }).click({ timeout: 3000 })
  await drawer.getByLabel('预检问题').filter({ visible: true }).first().waitFor({ timeout: 3000 })
  await button('取消核对').click()
  // 编辑器可以先保存默认画幅。浏览器使用前端代理端口，按公开路径核对。
  const savedPath = new URL(path).pathname
  assert.deepEqual(writes.filter(url => ![savedPath, savedPath + '/precheck'].includes(new URL(url).pathname)), [])
  assert.equal((await send(endpoint('/runtime'))).runs.length, 1)
  assert.equal((await send(controls)).media_calls.length, 1)
  await button('核对本次生成').click()
  // 等真实提交落库后中断一次响应，恢复只能查询原请求。
  let accepted, items
  const submissions = []
  page.on('request', request => {
    if (request.url().includes('/run-selection?')) submissions.push(request.postDataJSON())
  })
  await page.route('**/run-selection?*', async route => {
    items = route.request().postDataJSON()
    accepted = (await (await route.fetch()).json()).data
    await route.abort()
  }, { times: 1 })
  const lost = page.waitForEvent('requestfailed', request => request.url().includes('/run-selection?'))
  await button('确认生成就绪项').click({ timeout: 5000 })
  await lost
  assert.deepEqual(items.map(item => item.card_id).sort(), ['daytime', 'sun'])
  assert.deepEqual(accepted.map(item => item.status), ['accepted', 'accepted'])
  await page.reload()
  await button('生成控制').click()
  // 第一张查询断线时第二张仍应独立恢复。
  await page.route('**/run-receipt?*', route => route.abort(), { times: 1 })
  await button('核实运行请求').click({ timeout: 5000 })
  await drawer.getByText('已受理', { exact: true }).first().waitFor({ timeout: 5000 })
  await drawer.getByRole('strong').filter({ hasText: /^待核实$/ }).waitFor({ timeout: 3000 })
  await button('核实运行请求').click({ timeout: 5000 })
  await drawer.getByText('已受理', { exact: true }).nth(1).waitFor({ timeout: 5000 })
  await drawer.getByText('未提交', { exact: true }).waitFor({ timeout: 3000 })
  assert.equal(submissions.length, 1)
  let nodes
  for (let i = 0; i < 120; i++) {
    const { runs } = await send(endpoint('/runtime'))
    assert.equal(runs.length, 3)
    nodes = accepted.map(item => runs.find(run => run.id === item.receipt.run_id).nodes[0])
    if (nodes.every(node => node.status === 'succeeded')) break
    await new Promise(resolve => setTimeout(resolve, 150))
  }
  const calls = (await send(controls)).media_calls.slice(1)
  console.log('Selection', calls.map(call => call.body), nodes.map(node => [node.card_id, node.status, node.outputs.length]))
  assert.equal(calls.length, 2)
  assert.ok(calls.every(call => call.body.prompt === '晴空'))
  assert.equal(calls.find(call => call.body.model === 'gpt-image-1').body.n, 3)
  assert.equal(calls.find(call => call.body.model === 'viduq2').body.duration, 8)
  assert.equal(nodes.find(node => node.card_id === 'sun').outputs.length, 3)
  assert.equal(nodes.find(node => node.card_id === 'daytime').outputs.length, 1)
  assert.ok(nodes.every(node => node.status === 'succeeded' && node.outputs.every(output => output.file_id)))
  for (const node of nodes) {
    for (const output of node.outputs) {
      const download = await page.request.get(studio + '/files/' + output.file_id + '/download')
      assert.equal(download.status(), 200)
      const bytes = await download.body()
      if (node.card_id === 'daytime') assert.deepEqual(bytes, await readFile(fixture))
      else assert.equal(bytes.subarray(1, 4).toString(), 'PNG')
    }
  }
  assert.deepEqual(await send(endpoint('/run-selection'), items), accepted)
  assert.equal((await send(endpoint('/runtime'))).runs.length, 3)
  assert.equal(await drawer.getByRole('checkbox', { checked: true }).count(), 0)
  await page.goto('about:blank')
  const shared = await send(path)
  const cards = ['left', 'right', 'changed']
  for (const card of cards) {
    shared.document.cards.push({ ...video, id: card, input_bindings: [frame], config: { seconds: 5, resolution: '720p', ratio: '16:9' } })
    shared.document.edges.push({ id: card + '-edge', source_card: 'other', source_port: 'image',
      target_card: card, target_port: 'first_frame' })
    shared.document.input_order[card] = { first_frame: [card + '-edge'] }
  }
  const save = revision => send(path, { expected_revision: revision, request_id: crypto.randomUUID(), document: shared.document }, 'PUT')
  await save(shared.revision)
  const commands = []
  for (const card_id of cards) {
    const preview = await send(endpoint('/precheck'), { card_id })
    assert.ok(preview.can_run, JSON.stringify(preview.diagnostics))
    commands.push({ card_id, request_id: crypto.randomUUID(), preview_token: preview.preview_token })
  }
  shared.document.cards.at(-1).prompt = { segments: [{ kind: 'text', id: 'day', text: '阴天' }] }
  await save(shared.revision + 1)
  await send(controls, { media_hold: true })
  await page.goto(origin + '/projects/canvas-project/chapters/retained/canvases/' + id)
  await button('生成控制').waitFor()
  let partial
  await page.route('**/run-selection?*', async route => {
    partial = (await (await route.fetch()).json()).data
    await route.abort()
  }, { times: 1 })
  const disconnected = await page.evaluate(async ({ url, commands }) => {
    try {
      await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(commands) })
      return false
    } catch { return true }
  }, { url: new URL(endpoint('/run-selection')).pathname + query, commands })
  assert.ok(disconnected)
  await page.reload()
  assert.deepEqual(partial.map(item => item.status), ['accepted', 'accepted', 'stale'])
  const queryReceipt = ({ request_id, preview_token }) => page.request.post(endpoint('/run-receipt'), { data: { request_id, preview_token } })
  const rejection = await queryReceipt(commands[2])
  assert.equal(rejection.status(), 409)
  assert.equal((await rejection.json()).data.target.rejected_card, 'changed')
  for (const [index, command] of commands.slice(0, 2).entries()) {
    assert.deepEqual((await (await queryReceipt(command)).json()).data, partial[index].receipt)
  }
  assert.deepEqual(await send(endpoint('/run-selection'), commands), partial)
  const states = async () => (await send(endpoint('/runtime'))).runs.flatMap(run => run.nodes)
    .filter(node => cards.includes(node.card_id)).map(node => node.status).sort()
  for (let i = 0; i < 80 && (await send(controls)).media_calls.length < 4; i++) await new Promise(resolve => setTimeout(resolve, 100))
  assert.equal((await send(controls)).media_calls.length, 4)
  assert.deepEqual(await states(), ['queued', 'running'])
  await send(controls, { media_hold: false })
  for (let i = 0; i < 120 && !(await states()).every(status => status === 'succeeded'); i++) await new Promise(resolve => setTimeout(resolve, 150))
  assert.deepEqual(await states(), ['succeeded', 'succeeded'])
  const final = await send(controls)
  assert.equal(final.media_calls.length, 5)
  assert.equal(final.video_queries.length, 3)
  assert.equal(final.video_downloads.length, 3)
  assert.deepEqual(final.media_calls[3].body.images, final.media_calls[4].body.images)
  assert.ok(final.media_calls[3].body.images[0].startsWith('data:image/png;base64,'))
  // 让第一项提交后迟到，第二项排队取消，未选项仍正常完成。
  const previousState = await send(endpoint('/runtime'))
  await send(controls, { media_hold: true, media_cancel_reply: 'accepted', media_poll_reply: 'hold_cancelled' })
  const retry = []
  for (const card_id of ['left', 'right', 'daytime']) {
    const preview = await send(endpoint('/precheck'), { card_id })
    assert.ok(preview.can_run, JSON.stringify(preview.diagnostics))
    retry.push({ card_id, request_id: crypto.randomUUID(), preview_token: preview.preview_token })
  }
  const batchRuns = await send(endpoint('/run-selection'), retry)
  assert.deepEqual(batchRuns.map(item => item.status), ['accepted', 'accepted', 'accepted'])
  const readNodes = async () => {
    const { runs } = await send(endpoint('/runtime'))
    return batchRuns.map(item => runs.find(run => run.id === item.receipt.run_id).nodes[0])
  }
  for (let i = 0; i < 80 && (await send(controls)).media_calls.length < 6; i++) await new Promise(resolve => setTimeout(resolve, 100))
  assert.equal((await send(controls)).media_calls.length, 6)
  const active = await readNodes()
  const running = active.find(node => node.status === 'running')
  const queued = active.filter(node => node.status === 'queued')
  assert.ok(running)
  assert.equal(queued.length, 2)
  await page.reload()
  await button('生成控制').click()
  for (const node of [running, queued[0]]) await check('取消任务 ' + node.task_id).check({ timeout: 4000 })
  await drawer.getByText('已发出的请求可能产生费用。').waitFor()
  const cancelled = node => endpoint('/runs/' + node.run_id + '/nodes/' + node.id + '/cancel')
  await page.route('**' + new URL(cancelled(running)).pathname + '?*', route => route.abort(), { times: 1 })
  await drawer.getByRole('button', { name: '取消所选任务（2）' }).click()
  await check('取消任务 ' + queued[0].task_id).waitFor({ state: 'detached', timeout: 5000 })
  assert.ok(await check('取消任务 ' + running.task_id).isChecked())
  await drawer.getByRole('button', { name: '取消所选任务（1）' }).click()
  for (let i = 0; i < 60 && !(await readNodes()).every(node => node.id === queued[1].id || node.stage === 'cancelling' || node.status === 'cancelled'); i++) await new Promise(resolve => setTimeout(resolve, 100))
  assert.equal((await readNodes()).find(node => node.id === queued[0].id).status, 'cancelled')
  assert.equal((await readNodes()).find(node => node.id === running.id).stage, 'cancelling')
  await send(cancelled(queued[0]), undefined, 'POST')
  await send(controls, { media_hold: false })
  const task = taskId => send(api + '/api/v1/film/tasks/' + taskId + '/status')
  await drawer.getByText(/本地取消中.*远端取消已受理/).waitFor({ timeout: 10000 })
  assert.equal((await task(running.task_id)).remote_cancellation, 'accepted')
  await send(controls, { media_poll_reply: 'success' })
  for (let i = 0; i < 120 && (await readNodes()).some(node => ['running', 'queued'].includes(node.status)); i++) await new Promise(resolve => setTimeout(resolve, 150))
  const nextState = await send(endpoint('/runtime'))
  assert.equal(nextState.runs.length, previousState.runs.length + 3)
  for (const node of await readNodes()) {
    if (node.id === queued[1].id) assert.equal(node.status, 'succeeded')
    else {
      assert.equal(node.status, 'cancelled')
      assert.deepEqual(nextState.current_outputs[node.card_id], previousState.current_outputs[node.card_id])
    }
  }
  await page.reload()
  await button('生成控制').click()
  await drawer.getByText(/本地已停止.*远端取消未确认/).waitFor({ timeout: 4000 })
  assert.equal((await task(running.task_id)).remote_cancellation, 'unconfirmed')
  await drawer.getByText(/本地已停止.*尚未发出请求/).waitFor({ timeout: 4000 })
  const cancellationCalls = await send(controls)
  console.log('Cancellation', cancellationCalls.media_calls.length, cancellationCalls.video_queries.length, cancellationCalls.video_downloads.length)
  assert.equal(cancellationCalls.media_calls.length, 7)
  assert.deepEqual(cancellationCalls.video_cancellations, ['storyboard-video-6'])
  assert.equal(cancellationCalls.video_queries.length, 5)
  assert.ok(cancellationCalls.video_queries.some(path => path.includes('storyboard-video-6')))
  assert.equal(cancellationCalls.video_downloads.length, 4)
  // 单项取消由提供方明确确认，不再查询或下载。
  await send(controls, { media_hold: true, media_cancel_reply: 'confirmed' })
  const single = await send(endpoint('/precheck'), { card_id: queued[1].card_id })
  const receipt = await send(endpoint('/runs'), { request_id: crypto.randomUUID(), preview_token: single.preview_token })
  for (let i = 0; i < 80 && (await send(controls)).media_calls.length < 8; i++) await new Promise(resolve => setTimeout(resolve, 100))
  assert.equal((await send(controls)).media_calls.length, 8)
  await check('取消任务 ' + receipt.task_ids[0]).check({ timeout: 4000 })
  await drawer.getByRole('button', { name: '取消所选任务（1）' }).click()
  await drawer.getByText(/本地取消中/).waitFor({ timeout: 4000 })
  await send(controls, { media_hold: false })
  await drawer.getByText(/本地已停止.*远端已取消/).waitFor({ timeout: 6000 })
  assert.equal((await task(receipt.task_ids[0])).remote_cancellation, 'confirmed')
  const confirmed = await send(controls)
  assert.deepEqual(confirmed.video_cancellations, ['storyboard-video-6', 'storyboard-video-8'])
  assert.equal(confirmed.media_calls.length, 8)
  assert.equal(confirmed.video_queries.length, 5)
  assert.equal(confirmed.video_downloads.length, 4)
  console.log('Production drawer passed', id)
} finally { await cleanup() }
