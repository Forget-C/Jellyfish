import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 's10a-result-history-', port: 29390, apiPort: 28390, env: { CANVAS_BROWSER_SCENE_STORYBOARD: '1', CHAPTER_IDENTITY_TEST: '1', CANVAS_BROWSER_STORYBOARD_VIDEO_FIXTURE: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const project = 'canvas-project'
  const query = '?project_id=' + project
  const chapter = studio + '/chapters/retained'
  await send(studio + '/chapters', { id: 'retained', project_id: project, title: '旧雨', index: 1, raw_text: '月下雨停。' })
  const { id, document } = await send(chapter + '/canvases' + query + '&request_id=' + crypto.randomUUID(), undefined, 'POST')
  const path = studio + '/generation-canvases/' + id + query
  const shot = { id: 'door', type: 'direction.shot', name: '开门',
    production_positions: [{ position_id: 'first', purpose: 'start_frame' }],
    productions: ['sun', 'moon'].map(model_card_id => ({ model_card_id, position_id: 'first', role: 'start_frame' })) }
  const street = { id: 'street', type: 'direction.shot', name: '街道',
    production_positions: [{ position_id: 'last', purpose: 'end_frame' }] }
  const attempts = ['sun', 'moon', 'trial'].map(key => ({ id: key, type: 'model.image', model_id: 'story-image-model',
    prompt: { segments: [{ kind: 'text', id: 'day', text: key }] },
    config: { count: key === 'sun' ? 3 : 1, target_ratio: '1:1', resolution_profile: 'standard' } }))
  const save = async data => send(path, { request_id: crypto.randomUUID(), expected_revision: data.revision,
    document: data.document }, 'PUT')
  const red = execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=red:s=128x128',
    '-frames:v', '1', '-c:v', 'png', '-f', 'image2pipe', 'pipe:1'])
  const upload = await page.request.post(studio + '/files/upload', { multipart: {
    project_id: project, usage_kind: 'generation_upload', file: { name: 'red.png', mimeType: 'image/png', buffer: red },
  } })
  assert.ok(upload.ok(), await upload.text())
  const file_id = (await upload.json()).data.id
  document.edges = [{ id: 'light', source_card: 'photo', source_port: 'image', target_card: 'moon', target_port: 'image' }]
  document.input_order = { moon: { image: ['light'] } }
  attempts[1].input_bindings = [{ id: 'actual', input_port: 'image', prompt_owned: false,
    source: { canvas_id: id, card_id: 'photo', port_id: 'image', position: 0 } }]
  shot.production_positions[0].external_sources = [{ card_id: 'photo', file_id }]
  document.cards.push(shot, street, ...attempts, { id: 'photo', type: 'content.image', file_id })
  const invalid = await page.request.put(path, { data: { request_id: crypto.randomUUID(), expected_revision: 0,
    document: { ...document, material_notes: { [file_id]: 'x'.repeat(2001) } } } })
  assert.equal(invalid.status(), 422)
  const blank = await page.request.put(path, { data: { request_id: crypto.randomUUID(), expected_revision: 0,
    document: { ...document, continuity_notes: { door: { [file_id]: { observation: ' ', decision: '暂缓' } } } } } })
  assert.equal(blank.status(), 422)
  await save({ revision: 0, document })
  const endpoint = suffix => studio + '/generation-canvases/' + id + suffix + query
  const generate = async (card, partial = false) => {
    const { preview_token, diagnostics } = await send(endpoint('/precheck'), { card_id: card.id })
    assert.ok(preview_token, JSON.stringify(diagnostics))
    const { run_id } = await send(endpoint('/runs'), { request_id: crypto.randomUUID(), preview_token })
    let run
    for (let i = 0; i < 100; i++) {
      run = (await send(endpoint('/runtime'))).runs.find(item => item.id === run_id)
      if (run?.lifecycle === 'finished') break
      await new Promise(resolve => setTimeout(resolve, 100))
    }
    if (partial) return run
    assert.equal(run.nodes[0].status, 'succeeded', run.nodes[0].error_message)
    assert.equal(run.production?.position_id, card.id === 'trial' ? undefined : 'first')
    assert.deepEqual(run.nodes[0].outputs.map(o => o.source.position), card.id === 'sun' ? [0, 1, 2] : [0])
  }
  for (const card of attempts) await generate(card)
  if (process.argv.includes('--partial')) {
    const prior = (await send(endpoint('/runtime'))).current_outputs.sun[0].file_id
    await send(controls, { truncate_second_image: true })
    const run = await generate(attempts[0], true)
    assert.equal(run.nodes[0].status, 'failed')
    assert.equal(run.nodes[0].outputs.length, 1)
    const partial = run.nodes[0].outputs[0].file_id
    await page.goto(origin + '/projects/canvas-project/chapters/retained/canvases/' + id)
    await page.getByRole('button', { name: '画布成果', exact: true }).click()
    const drawer = page.getByRole('complementary', { name: '画布成果' })
    const button = name => drawer.getByRole('button', { name, exact: true })
    await button('镜头选片').click()
    await button('试看 · ' + prior.slice(0, 8)).click()
    await button('对比 · ' + partial.slice(0, 8)).click({ timeout: 3000 })
    const images = drawer.locator('img[data-preview-file-id]')
    await images.nth(1).waitFor()
    for (const image of await images.all()) await image.evaluate(img => img.decode())
    await button('对比 · ' + partial.slice(0, 8)).locator('..').getByRole('button', { name: '选用 sun · 结果 1' }).click()
    await page.getByRole('status', { name: '画布保存状态' }).filter({ hasText: '已保存' }).waitFor()
    const reopened = (await send(path)).document.cards.find(card => card.id === 'door')
    assert.equal(reopened.production_positions[0].selection.file_id, partial)
    const state = await send(endpoint('/runtime'))
    assert.equal(state.current_outputs.sun[0].file_id, prior)
    assert.equal(state.runs.find(item => item.id === run.id).nodes[0].status, 'failed')
    console.log('Partial selection passed')
  } else {
  const moved = await send(path)
  moved.document.cards.find(card => card.id === 'door').productions.shift()
  moved.document.cards.find(card => card.id === 'street').productions = ['sun', 'trial'].map(model_card_id =>
    ({ model_card_id, position_id: 'last', role: 'end_frame' }))
  const changed = moved.document.cards.find(card => card.id === 'sun')
  changed.prompt.segments[0].text = '黄昏'
  changed.config.count = 1
  await save(moved)
  const results = page.getByRole('complementary', { name: '画布成果' })
  let files = 6
  const check = async (restored = false) => {
    await page.getByRole('button', { name: '画布成果', exact: true }).click()
    await results.getByText('共 ' + files + ' 项文件').waitFor({ timeout: 5000 })
    if (restored) {
      assert.equal(await page.getByRole('switch', { name: '高亮问题卡片' }).getAttribute('aria-checked'), 'true')
      await results.getByRole('button', { name: '按文件' }).waitFor({ timeout: 4000 })
      assert.equal(await results.getByRole('checkbox', { checked: true }).count(), 0)
      assert.equal(await results.locator('[data-preview-file-id]').count(), 0)
    } else await results.getByRole('button', { name: '按分镜' }).click()
    assert.equal(await results.getByRole('heading', { name: '街道' }).count(), 0)
    await results.getByText(/^开门 · 起始图/).first().waitFor({ timeout: 5000 })
    assert.equal(await results.getByText(/^开门 · 起始图/).count(), files - 2)
    await results.getByText('外部成果 · 开门 · 起始图 1').waitFor()
    await results.getByRole('heading', { name: '未关联' }).waitFor()
    await results.getByText(/结果 3/).waitFor({ timeout: 3000 })
  }
  await page.goto(origin + '/projects/canvas-project/chapters/retained/canvases/' + id)
  const highlight = tab => tab.getByRole('switch', { name: '高亮问题卡片' })
  await highlight(page).click()
  await check()
  await results.getByRole('checkbox').first().click()
  await page.reload()
  await check(true)
  const thirdRow = results.locator('li.generation-drawer-row').filter({ hasText: /结果 3/ })
  await thirdRow.locator('summary').click()
  const usage = thirdRow.getByRole('button', { name: /^定位使用卡片/ })
  await usage.click()
  await results.waitFor({ state: 'hidden' })
  await page.waitForFunction(() => document.activeElement?.closest('[data-card-id]')?.dataset.cardId === 'sun', null, { timeout: 5000 })
  await page.getByRole('button', { name: '返回画布成果', exact: true }).click()
  await usage.waitFor()
  await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label')?.startsWith('定位使用卡片'), null, { timeout: 5000 })
  assert.equal((await send(endpoint('/runtime'))).runs.length, 3)
  const sun = (await send(endpoint('/runtime'))).runs.find(run => run.nodes[0].card_id === 'sun')
  const first = sun.nodes[0].outputs[0].file_id
  const compare = async () => {
    await results.getByRole('button', { name: '镜头选片' }).click()
    await results.getByRole('button', { name: '试看 · ' + first.slice(0, 8) }).click()
    await results.getByRole('button', { name: '对比 · ' + file_id.slice(0, 8) }).click({ timeout: 3000 })
    const images = results.locator('img[data-preview-file-id]')
    await images.nth(1).waitFor()
    for (const image of await images.all()) await image.evaluate(img => img.decode())
    const [left, right] = await Promise.all([images.first().boundingBox(), images.last().boundingBox()])
    assert.ok(left.x + left.width <= right.x + 1 && left.y === right.y)
    await results.getByText('原输入与依据').first().click()
    await results.getByText('sun', { exact: true }).first().waitFor({ timeout: 3000 })
  }
  await compare()
  const copy = results.getByRole('button', { name: '复制原输入' })
  await copy.click({ timeout: 3000 })
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('正文').check()
  await dialog.getByRole('button', { name: /取 *消/ }).click()
  const current = async () => (await send(path)).document.cards.find(card => card.id === 'sun')
  assert.equal((await current()).prompt.segments[0].text, '黄昏')
  await copy.click()
  await dialog.getByLabel('正文').check()
  await dialog.getByRole('button', { name: '确认覆盖' }).click()
  await page.getByRole('status', { name: '画布保存状态' }).filter({ hasText: '已保存' }).waitFor()
  assert.equal((await current()).prompt.segments[0].text, 'sun')
  assert.equal((await current()).config.count, 1)
  const continuity = results.getByText('实际连续性', { exact: true }).first()
  await continuity.click({ timeout: 3000 })
  const observed = results.getByLabel('实际观察 · ' + first.slice(0, 8))
  const fact = '右手持灯，穿黑衣，靠门站立'
  await observed.fill(fact)
  const record = doc => doc.continuity_notes?.door
  assert.equal(record((await send(path)).document), undefined)
  await results.getByRole('button', { name: '确认手记' }).click()
  const note = results.getByRole('textbox', { name: '素材备注 · ' + first.slice(0, 8) })
  const content = '保留红光，右侧偏暗，后期补色'
  await note.fill(content)
  for (let i = 0; i < 50 && (await send(path)).document.material_notes?.[first] !== content; i++) await page.waitForTimeout(100)
  await generate(attempts[1])
  files++
  await results.getByRole('button', { name: '选用 moon · 结果 1' }).nth(1).waitFor({ timeout: 5000 })
  assert.ok(await note.evaluate(el => el === document.activeElement))
  assert.equal(await note.inputValue(), content)
  assert.deepEqual(await results.locator('img[data-preview-file-id]').evaluateAll(rows =>
    rows.map(row => row.dataset.previewFileId)), [first, file_id])
  const removed = await send(path)
  assert.deepEqual(record(removed.document), { [first]: { observation: fact, decision: '暂缓' } })
  assert.deepEqual(removed.document.material_notes, { [first]: content })
  assert.equal(removed.document.cards.find(card => card.id === 'door').production_positions[0].selection, undefined)
  removed.document.cards = removed.document.cards.filter(card => card.id !== 'sun')
  removed.document.cards.find(card => card.id === 'street').productions.shift()
  await save(removed)
  await page.reload()
  await check(true)
  assert.equal(await results.getByText(/来源卡已删除/).count(), 3)
  const original = (await send(endpoint('/runtime'))).runs.find(run => run.nodes[0].card_id === 'sun')
  const third = original.nodes[0].outputs.find(output => output.source.position === 2)
  const selected = async () => (await send(path)).document.cards.find(card => card.id === 'door').production_positions[0].selection
  assert.equal(await selected(), undefined)
  await compare()
  await continuity.click()
  assert.equal(await observed.inputValue(), fact)
  assert.equal(await note.inputValue(), content)
  await results.getByRole('button', { name: '结束试看' }).click()
  assert.equal(await selected(), undefined)
  const choose = async (label, expected) => {
    await results.getByRole('button', { name: label, exact: true }).click({ timeout: 4000 })
    for (let i = 0; i < 50; i++) {
      if ((await selected())?.file_id === expected) return
      await page.waitForTimeout(100)
    }
    assert.equal((await selected())?.file_id, expected)
  }
  await choose('选用 sun · 结果 3', third.file_id)
  assert.equal((await selected()).position, 2)
  assert.equal((await page.request.delete(studio + '/files/' + third.file_id)).status(), 409)
  const other = await device({ viewport: { width: 1280, height: 850 } })
  const missing = { unavailable_media_key: 'generated/' + original.nodes[0].task_id + '/2' }
  await send(controls, missing)
  const originalUrl = studio + '/files/' + third.file_id + '/download'
  assert.equal((await page.request.get(originalUrl)).ok(), false)
  const artist = ['default', 'artist']
  await send(controls, { subject: artist })
  await other.goto(page.url())
  assert.equal(await highlight(other).getAttribute('aria-checked'), 'false')
  await other.getByRole('button', { name: '画布成果', exact: true }).click()
  await other.getByRole('button', { name: '镜头选片' }).click()
  await other.getByText('已选用 sun · 结果 3').waitFor()
  const panel = other.getByRole('complementary', { name: '画布成果' })
  await panel.getByRole('button', { name: '试看 · ' + third.file_id.slice(0, 8) }).click()
  await panel.getByText('选片原件读取失败').waitFor({ timeout: 4000 })
  assert.equal((await selected()).file_id, third.file_id)
  await send(controls, { unavailable_media_key: null, subject: artist })
  assert.equal((await other.request.get(originalUrl)).status(), 200)
  const originalPath = '/files/' + third.file_id + '/download'
  await other.route(url => url.pathname.endsWith(originalPath) && url.searchParams.has('preview'), async route => {
    await send(controls, { subject: artist, denied_projects: [project] })
    await route.continue()
  }, { times: 1 })
  const denied = other.waitForResponse(response => new URL(response.url()).pathname.endsWith(originalPath))
  await panel.getByRole('button', { name: '重试原件' }).click()
  assert.equal((await denied).status(), 404)
  await panel.getByText('选片原件读取失败').waitFor()
  assert.equal((await other.request.get(studio + '/files/' + third.file_id)).status(), 404)
  await send(controls, { subject: artist, denied_projects: [] })
  await panel.getByRole('button', { name: '重试原件' }).click()
  const recovered = panel.getByRole('img', { name: 'sun · 结果 3' })
  await recovered.waitFor()
  assert.equal(await recovered.getAttribute('data-preview-file-id'), third.file_id)
  assert.ok(await recovered.evaluate(async image => { await image.decode(); return image.naturalWidth > 0 }))
  await panel.getByRole('button', { name: '定位镜头' }).click()
  await panel.waitFor({ state: 'hidden' })
  await other.close()
  await send(controls, { subject: ['default', 'admin'] })
  await page.reload()
  await check(true)
  await results.getByRole('button', { name: '镜头选片' }).click()
  await send(controls, missing)
  await results.getByRole('button', { name: '试看 · ' + third.file_id.slice(0, 8) }).click()
  await results.getByText('选片原件读取失败').waitFor({ timeout: 4000 })
  await choose('替换为 photo · 外部成果', file_id)
  await send(controls, { unavailable_media_key: null })
  await choose('取消选片', undefined)
  await results.getByRole('button', { name: '镜头选片' }).click()
  await page.getByRole('button', { name: '画布成果', exact: true }).click()
  for (const [action, expected] of [['撤销操作', file_id], ['重做操作', undefined]]) {
    await page.getByRole('button', { name: action, exact: true }).click()
    await page.getByRole('status', { name: '画布保存状态' }).filter({ hasText: '已保存' }).waitFor()
    assert.equal((await selected())?.file_id, expected)
  }
  await page.getByRole('button', { name: '画布成果', exact: true }).click()
  await results.getByText(/结果 3/).click()
  await results.getByRole('button', { name: '查看运行' }).click()
  await page.locator('[data-history-node="' + original.nodes[0].id + '"]').waitFor({ timeout: 5000 })
  assert.deepEqual((await send(controls)).media_calls.map(call => call.body.prompt), ['sun', 'moon', 'trial', 'moon'])
  assert.deepEqual(await (await page.request.get(studio + '/files/' + file_id + '/download')).body(), red)
  assert.equal((await page.request.delete(studio + '/files/' + file_id)).status(), 409)
  const movie = execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi',
    '-i', 'testsrc2=s=128x128:r=10:d=1', '-c:v', 'libx264', '-bf', '0', '-threads', '1',
    '-movflags', 'frag_keyframe+empty_moov', '-f', 'mp4', 'pipe:1'])
  const video = await page.request.post(studio + '/files/upload', { multipart: {
    project_id: project, usage_kind: 'generation_upload', file: { name: 'test.mp4', mimeType: 'video/mp4', buffer: movie },
  } })
  assert.ok(video.ok(), await video.text())
  const clip = (await video.json()).data.id
  const before = await send(path)
  before.document.cards.push({ id: 'movie', type: 'content.video', file_id: clip })
  const door = data => data.document.cards.find(card => card.id === 'door')
  door(before).alternatives = [{ alternative_id: 'night', replaces: 'whole', production_positions: [
    { position_id: 'nightVideo', purpose: 'video', external_sources: [{ card_id: 'movie', file_id: clip }] },
  ] }]
  await save(before)
  await page.reload()
  await page.getByRole('button', { name: '画布成果', exact: true }).click()
  await results.getByRole('button', { name: '镜头选片' }).click()
  await results.getByRole('button', { name: '选用 movie · 外部成果' }).click()
  await page.getByRole('status', { name: '画布保存状态' }).filter({ hasText: '已保存' }).waitFor()
  const fixed = await send(path)
  assert.equal(door(fixed).alternatives[0].production_positions[0].selection.file_id, clip)
  assert.equal(door(fixed).production_positions[0].selection, undefined)
  fixed.document.cards = fixed.document.cards.filter(card => card.id !== 'movie')
  delete door(fixed).alternatives[0].production_positions[0].external_sources
  await save(fixed)
  assert.deepEqual(await (await page.request.get(studio + '/files/' + clip + '/download')).body(), movie)
  assert.equal((await page.request.delete(studio + '/files/' + clip)).status(), 409)
  assert.deepEqual((await send(controls)).media_calls.map(call => call.body.prompt), ['sun', 'moon', 'trial', 'moon'])
  const moon = (await send(endpoint('/runtime'))).runs.find(run => run.nodes[0].card_id === 'moon')
  const previous = moon.nodes[0].outputs[0].file_id
  const draft = await send(path)
  const target = data => data.document.cards.find(card => card.id === 'moon')
  target(draft).prompt.segments[0].text = '雨夜'
  target(draft).config.count = 2
  const bindings = target(draft).input_bindings
  target(draft).input_bindings = []
  await save(draft)
  const retry = async () => {
    await page.reload()
    await page.getByRole('button', { name: '画布成果', exact: true }).click()
    await results.getByRole('button', { name: '镜头选片' }).click()
    await results.getByRole('button', { name: '试看 · ' + previous.slice(0, 8) }).click()
    await results.getByText('原输入与依据').first().click()
    await results.getByRole('button', { name: '按此结果再生成' }).click()
  }
  await retry()
  await dialog.getByText(/原参考、用途或顺序无法还原/).waitFor({ timeout: 4000 })
  assert.ok(await dialog.getByRole('button', { name: '确认覆盖' }).isDisabled())
  await dialog.getByRole('button', { name: /取 *消/ }).click()
  assert.equal((await send(endpoint('/runtime'))).runs.length, 4)
  const repaired = await send(path)
  target(repaired).input_bindings = bindings
  await save(repaired)
  await page.reload()
  await page.getByRole('button', { name: '画布成果', exact: true }).click()
  await results.getByRole('button', { name: '镜头选片' }).click()
  await results.getByRole('button', { name: '选用 moon · 结果 1' }).first().click()
  await page.getByRole('status', { name: '画布保存状态' }).filter({ hasText: '已保存' }).waitFor()
  const pick = await selected()
  assert.deepEqual(target(await send(path)), target(repaired))
  await results.getByRole('button', { name: '试看 · ' + previous.slice(0, 8) }).click()
  await results.getByText('原输入与依据').first().click()
  await results.getByRole('button', { name: '按此结果再生成' }).click()
  await dialog.getByRole('button', { name: '确认覆盖' }).click()
  await page.getByRole('status', { name: '画布保存状态' }).filter({ hasText: '已保存' }).waitFor()
  assert.equal(target(await send(path)).config.count, 1)
  assert.equal(target(await send(path)).prompt.segments[0].text, 'moon')
  assert.equal((await send(endpoint('/runtime'))).runs.length, 4)
  await generate(attempts[1])
  assert.deepEqual((await send(controls)).media_calls.map(call => call.body.prompt), ['sun', 'moon', 'trial', 'moon', 'moon'])
  const calls = (await send(controls)).media_calls
  assert.equal(calls[1].body.images.length, 1)
  assert.deepEqual(calls[4], calls[1])
  assert.deepEqual(await selected(), pick)
  assert.equal((await send(endpoint('/runtime'))).runs.length, 5)
  console.log('Result history and independent shot selections passed', id)
  }
} finally { await cleanup() }
