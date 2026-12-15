import { objectMenu } from './storyboardObjectMenu.mjs'
import { openCanvasCard } from './generationCanvasWorkbench.browser-helpers.mjs'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import { createServer } from 'vite'
import { browserOutput, browserCleanup, captureBackend } from './browser-runtime.mjs'
const { chromium } = createRequire(import.meta.url)('playwright')
const root = fileURLToPath(new URL('..', import.meta.url))
const output = await browserOutput('jellyfish-chapter-canvas-')
const api = 'http://127.0.0.1:8788'
const backend = spawn(process.env.CANVAS_TEST_PYTHON || 'python3', ['-m', 'tests.generation_canvas_runtime_browser_server'], {
  cwd: join(root, '../backend'), env: { ...process.env, CANVAS_BROWSER_SCENE_OBJECTS: '1', CANVAS_BROWSER_STORYBOARD_REEXTRACT: '1', CANVAS_TEST_CONTEXT: '1', CANVAS_BROWSER_STORYBOARD_RECOVERY: '1',
    CANVAS_BROWSER_MEDIA_STORAGE: join(output, 'media'), PYTHONPATH: join(root, '../backend'), CANVAS_BROWSER_DATABASE: join(output, 'browser.sqlite'), CANVAS_BROWSER_PORT: '8788' }, stdio: ['ignore', 'pipe', 'pipe'],
})
captureBackend(backend, output)
let server, browser, page
const cleanup = browserCleanup(() => ({ browser, server, backend }))
try {
  let ready = false
  for (let i = 0; i < 80; i++) {
    if (backend.exitCode !== null) throw new Error('isolated backend exited: ' + output)
    try { if ((await fetch(`${api}/health`)).ok) { ready = true; break } } catch {}
    await delay(250)
  }
  assert.ok(ready)
  server = await createServer({ root, cacheDir: join(output, 'vite-cache'), server: { host: '127.0.0.1', port: 4788, strictPort: true, open: false, proxy: { '/api': api } } })
  await server.listen()
  browser = await chromium.launch({ headless: true, channel: process.env.PLAYWRIGHT_CHANNEL || 'chrome' })
  page = await browser.newPage({ hasTouch: true, viewport: { width: 1366, height: 768 } })
  page.setDefaultTimeout(12000)
  let editorWindow
  page.on('request', request => { editorWindow = request.headers()['x-storyboard-window'] || editorWindow })
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.addInitScript(() => { window.__ENV = { BACKEND_URL: window.location.origin } })
  const chapters = api + '/api/v1/studio/chapters'
  const request = async (url, method = 'GET', body) => {
    const headers = { 'Content-Type': 'application/json' }
    if (editorWindow && (method === 'POST' || method === 'PUT' && body?.revision > 0) && url.includes('/storyboard-drafts/')) {
      headers['X-Storyboard-Window'] = editorWindow
    }
    const response = await fetch(url, { method, headers, body: body && JSON.stringify(body) })
    assert.ok(response.ok, await response.clone().text())
    return (await response.json()).data
  }
  const origin = 'http://127.0.0.1:4788'
  const query = '?project_id=canvas-project'
  const button = name => page.getByRole('button', { name, exact: true })
  const raw = '静候五秒。窗外大雨。'
  await request(chapters, 'POST', { id: 'queue', project_id: 'canvas-project', title: '改稿', index: 1, raw_text: raw })
  const source_version = Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(raw))).toString('hex')
  const llm = api + '/api/v1/llm'
  const settings = await request(llm + '/model-settings')
  const selectDefault = default_video_model_id => request(llm + '/model-settings', 'PUT', {
    default_text_model_id: settings.default_text_model_id, default_video_model_id,
  })
  await request(llm + '/models', 'POST', { id: 'alternate', category: 'video', name: 'viduq2-pro', provider_id: 'story-video-provider' })
  await request(llm + '/models/story-video-model', 'PATCH', { capability_profile: {
    video_modes: { first_frame: { duration_by_resolution: { '720p': [5] } } },
  } })
  const modelSection = view => view.getByRole('region', { name: '目标视频模型', exact: true })
  const overviewId = crypto.randomUUID()
  const overview = chapters + '/overview/storyboard-drafts/' + overviewId
  const passage = '推门。' + '雨'.repeat(1000)
  await request(chapters, 'POST', { id: 'overview', project_id: 'canvas-project', title: '外景', index: 3, raw_text: passage })
  const initial = await request(overview + query, 'PUT', { revision: 0, stage: 'configure',
    source_version: Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(passage))).toString('hex'),
    scenes: [{ id: 'first', title: '门口', span: { start: 0, end: 3 } },
      { id: 'second', title: '街道', span: { start: 3, end: passage.length }, selected: false }] })
  await request(overview + '/context' + query, 'PUT', { revision: initial.revision, scene_id: 'first', model_id: null,
    shooting_notes: [{ id: 'light', text: '自然光', choice: 'adopt' },
      { id: 'rain', text: '雨幕'.repeat(180), scope: { start: 2, end: 20 }, choice: 'delegate' }] })
  await page.goto(origin + '/projects/canvas-project?tab=chapters&canvases=overview&draft=' + overviewId)
  await modelSection(page).getByText('仅生成分镜设计', { exact: true }).waitFor()
  assert.doesNotMatch(await modelSection(page).innerText(), /\d+ 秒/)
  await button('查看场次 · 街道').click()
  await button('场次承接 · 2').click()
  await page.getByLabel('街道承接场次').click()
  const saved = page.waitForResponse(response => response.url().includes('/overview/storyboard-drafts/') && response.request().method() === 'PUT')
  await page.getByText('01 · 门口', { exact: true }).last().click()
  await button('确认承接关系').click()
  assert.ok((await saved).ok())
  await button('更换模型').click()
  const dialog = page.getByRole('dialog', { name: '改选目标视频模型' })
  await dialog.getByText('应用范围 · 街道').waitFor()
  const search = dialog.getByRole('textbox', { name: '搜索视频模型' })
  await search.fill('VIDU')
  const option = dialog.getByRole('button', { name: 'viduq2', exact: true })
  await option.focus()
  await dialog.getByText(/首帧.*720p.*秒/).first().waitFor()
  const endpoint = '**/models/story-video-model/capability?*'
  await page.route(endpoint, route => route.abort())
  await option.press('Enter')
  await dialog.getByRole('button', { name: '重试保存' }).waitFor()
  assert.equal((await request(overview + query)).contexts.second?.model_id ?? null, null)
  await page.unroute(endpoint)
  await dialog.getByRole('button', { name: '重试保存' }).click()
  await dialog.waitFor({ state: 'hidden' })
  const persisted = (await request(overview + query)).revision
  await button('更换模型').tap()
  await dialog.getByRole('button', { name: '查看能力 · viduq2', exact: true }).tap()
  await dialog.getByText(/首帧.*720p.*秒/).first().waitFor()
  await option.tap()
  await dialog.waitFor({ state: 'hidden' })
  assert.equal((await request(overview + query)).revision, persisted)
  await button('更多能力').click()
  await page.getByText('单独设置', { exact: true }).waitFor()
  await page.reload()
  await button('查看场次 · 街道').click()
  await modelSection(page).getByText('viduq2', { exact: true }).waitFor()
  assert.equal(await page.getByRole('checkbox', { name: '街道' }).isChecked(), false)
  const reopened = await request(overview + query)
  assert.equal(reopened.scenes[1].predecessor_id, 'first')
  assert.equal(reopened.contexts.first.model_id, null)
  assert.equal(reopened.contexts.second.model_id, 'story-video-model')
  await button('原文与解释').click()
  await page.getByRole('combobox', { name: '解释范围' }).waitFor()
  await page.getByText('全章 · 采用解释').waitFor()
  await page.getByText('选段 · 交由生成设计').waitFor()
  const row = button('查看场次 · 街道')
  const rowTop = (await row.boundingBox()).y
  const source = page.getByRole('region', { name: '原文正文' })
  assert.equal(await source.textContent(), passage.slice(3))
  await page.getByRole('combobox', { name: '原文范围' }).click()
  await page.getByText('全章原文', { exact: true }).last().click()
  assert.equal(await source.textContent(), passage)
  await page.getByRole('combobox', { name: '原文范围' }).click()
  await page.getByText('本场原文', { exact: true }).last().click()
  assert.equal((await row.boundingBox()).y, rowTop)
  for (const [width, height] of [[1440, 900], [1024, 440], [375, 812], [390, 800]]) {
    await page.setViewportSize({ width, height })
    assert.ok(await source.evaluate(node => node.scrollWidth <= node.clientWidth && node.getBoundingClientRect().right <= innerWidth))
    await page.screenshot({ path: join(output, `overview-${width}.png`) })
  }
  await page.setViewportSize({ width: 1366, height: 768 })
  await selectDefault('alternate')
  const draft = crypto.randomUUID()
  const url = origin + '/projects/canvas-project?tab=chapters&canvases=queue&draft=' + draft
  const path = chapters + '/queue/storyboard-drafts/' + draft
  const scenes = [{ id: 'opening', title: '开场', span: { start: 0, end: 5 } }]
  const read = () => request(path + query)
  await request(path + query, 'PUT', { revision: 0, stage: 'division', scenes, source_version })
  await page.goto(url)
  await button('确认划分').waitFor()
  assert.equal((await selectDefault('story-video-model')).default_video_model_id, 'story-video-model')
  const provider = body => request(llm + '/providers/story-video-provider', 'PATCH', body)
  await provider({ api_key: '' })
  await button('确认划分').click()
  await button('确认离开').click()
  await objectMenu(page).waitFor()
  assert.equal((await read()).contexts.opening?.model_id, 'story-video-model')

  const batch = page.getByRole('dialog', { name: '设置目标视频模型' })
  await button('目标视频模型').click()
  await batch.getByLabel('视频模型', { exact: true }).click()
  await page.getByText('viduq2-pro', { exact: true }).last().click()
  await batch.getByText(/1–10 秒/).waitFor()
  await batch.getByRole('button', { name: /取\s*消/ }).click()
  assert.equal((await read()).contexts.opening.model_id, 'story-video-model')
  await provider({ api_key: 'test' })
  await selectDefault('alternate')
  const other = await browser.newPage({ viewport: { width: 390, height: 800 } })
  other.setDefaultTimeout(12000)
  await other.addInitScript(() => { window.__ENV = { BACKEND_URL: window.location.origin } })
  await request(llm + '/models', 'POST', { id: 'discrete', category: 'video', name: 'custom-duration',
    provider_id: 'canvas-runtime-provider', capability_profile: {
      video_modes: { text_to_video: { duration_by_resolution: { '720p': [4, 5] } } },
    } })
  await provider({ status: 'disabled' })
  await other.goto(url)
  await modelSection(other).getByRole('button', { name: '更多能力' }).hover()
  await other.getByText(/1–10 秒/).waitFor()
  await modelSection(other).getByText('viduq2', { exact: true }).waitFor()
  await other.close()
  await button('目标视频模型').click()
  await batch.getByLabel('视频模型', { exact: true }).click()
  const discrete = page.getByText('custom-duration', { exact: true }).last()
  await discrete.waitFor()
  assert.equal(await page.getByText('viduq2-pro', { exact: true }).count(), 0)
  await discrete.click()
  await batch.getByText(/文生视频.*720p.*4、5 秒/).waitFor()
  await batch.getByRole('button', { name: /取\s*消/ }).click()
  await provider({ status: 'active' })
  await button('更多能力').click()
  await page.getByText('初始预选', { exact: true }).waitFor()
  assert.equal(await page.getByRole('heading', { name: '场次承接' }).count(), 0)
  await page.getByText(/1–10 秒/).waitFor()
  await page.getByText(/支持比例/).waitFor()
  await page.getByText(/首帧.*720p.*秒/).first().waitFor()
  await page.getByText(/规划.*预设视频生成卡.*不会生成视频/).waitFor()
  await button('更换模型').click()
  await button('仅生成分镜设计').click()
  await dialog.waitFor({ state: 'hidden' })
  await modelSection(page).getByText('仅生成分镜设计', { exact: true }).waitFor()
  const both = [...scenes, { id: 'rain', title: '雨景', span: { start: 5, end: 10 } }]
  const configure = { stage: 'configure', source_version, scenes: both }
  const added = await request(path + query, 'PUT', { ...configure, revision: (await read()).revision })
  assert.equal(added.contexts.opening.model_id, null)
  assert.equal(added.contexts.rain.model_id, 'story-video-model')

  await page.reload()
  await button('生成分镜（2 场）').click()
  await button('创建画布').waitFor()
  await page.getByText('1 镜 · 预计 5 秒 · 0 个制作片段', { exact: true }).waitFor()
  const progress = page.getByRole('navigation', { name: '场次进度' })
  await progress.getByRole('button').filter({ hasText: '雨景' }).click()
  await page.getByText('1 镜 · 预计 5 秒 · 1 个制作片段', { exact: true }).waitFor()
  assert.equal(await page.getByLabel('雨景镜头 1 描述').isVisible(), false)
  await page.getByText('镜头 1 · 窗外大雨。', { exact: true }).click()
  await page.getByLabel('雨景镜头 1 描述').waitFor()
  await page.getByText('第 1 段 · 5 秒', { exact: true }).waitFor()
  const generated = await read()
  assert.deepEqual(generated.runs.map(run => run.context.model_id), [null, 'story-video-model'])
  const renamed = await request(path + query, 'PUT', { ...configure, revision: generated.revision,
    scenes: [{ ...scenes[0], id: 'replacement', title: '静候' }, both[1]] })
  assert.deepEqual(renamed.runs.map(run => run.task_id), generated.runs.map(run => run.task_id))
  await page.reload()
  await button('创建画布').click()
  await page.waitForURL('**/canvases/' + generated.canvas_id)
  const { document } = await request(api + '/api/v1/studio/generation-canvases/' + generated.canvas_id + query)
  const [opening, rain] = document.storyboard.shots
  assert.equal(opening.estimated_seconds, 5)
  assert.deepEqual(opening.model_card_ids, [])
  const videos = document.cards.filter(card => card.type === 'model.video')
  assert.deepEqual(videos.map(card => card.id), rain.model_card_ids)
  assert.deepEqual(videos.map(card => card.model_id), ['story-video-model'])
  const tasks = await request(api + '/api/v1/film/tasks' + query)
  assert.equal(tasks.items.filter(task => task.task_kind === 'directing_storyboard').length, 2)
  assert.ok(!tasks.items.some(task => task.task_kind === 'video_generation'))

  const confirmAnother = async expected => {
    const id = crypto.randomUUID()
    const endpoint = chapters + '/queue/storyboard-drafts/' + id + query
    await request(endpoint, 'PUT', { ...configure, scenes, revision: 0 })
    await page.goto(origin + '/projects/canvas-project?tab=chapters&canvases=queue&draft=' + id)
    await objectMenu(page).waitFor()
    await modelSection(page).getByText(expected, { exact: true }).waitFor()
    return endpoint
  }
  await confirmAnother('viduq2-pro')
  await selectDefault(null)
  const design = await confirmAnother('仅生成分镜设计')
  await selectDefault('story-video-model')
  const kept = await request(design, 'PUT', { ...configure, revision: (await request(design)).revision })
  assert.equal(kept.contexts.rain?.model_id ?? null, null)
  const redivideId = crypto.randomUUID()
  const redivide = chapters + '/queue/storyboard-drafts/' + redivideId
  const readDivision = () => request(redivide + query)
  const revise = async (scenes, fields = {}) => request(redivide + query, 'PUT', {
    ...configure, scenes, revision: (await readDivision()).revision, ...fields,
  })
  const first = await request(redivide + query, 'PUT', { ...configure, scenes, revision: 0 })
  await request(redivide + '/video-model' + query, 'PUT', { revision: first.revision, model_id: 'alternate', overwrite: true })
  await selectDefault('alternate')
  const expanded = await revise(both)
  assert.equal(expanded.contexts.opening.model_id, 'alternate')
  assert.equal(expanded.contexts.rain.model_id, 'story-video-model')
  const combined = [{ ...scenes[0], span: { start: 0, end: 10 } }]
  await assert.rejects(revise(combined), /目标视频模型/)
  await request(redivide + '/context' + query, 'PUT', {
    revision: expanded.revision, scene_id: 'opening', model_id: null, model_changed: true,
  })
  await page.goto(origin + '/projects/canvas-project?tab=chapters&canvases=queue&draft=' + redivideId)
  const adjust = async action => {
    await button('场次划分').click()
    await button('场次 1 操作').click()
    await page.getByRole('menuitem', { name: action }).click()
    await button('确认应用').click()
    await button('确认修改').click()
  }
  await adjust('拆分场次')
  await objectMenu(page).waitFor()
  const split = await readDivision()
  assert.equal(split.scenes.length, 3)
  for (const scene of split.scenes.slice(0, 2)) {
    assert.equal(split.contexts[scene.id].model_id, null)
    assert.equal(split.contexts[scene.id].individual_model, true)
  }
  await adjust('与后场合并')
  await objectMenu(page).waitFor()
  const joined = await readDivision()
  assert.equal(joined.contexts.opening.model_id, null)
  assert.equal(joined.contexts.opening.individual_model, true)
  for (const merge_model_sources of [{}, { opening: 'unrelated' }]) {
    await assert.rejects(revise(combined, { merge_model_sources }), /目标视频模型/)
  }
  await adjust('与后场合并')
  const pick = page.getByRole('dialog', { name: '选择合并后的目标视频模型' })
  await pick.getByText(/开场.*仅生成分镜设计/).waitFor()
  await pick.getByText(/雨景.*viduq2/).waitFor()
  assert.ok(await button('采用所选模型').isDisabled())
  await button('取消合并').click()
  assert.deepEqual((await readDivision()).scenes, joined.scenes)
  assert.deepEqual((await readDivision()).contexts, joined.contexts)
  await adjust('与后场合并')
  await pick.getByText(/雨景.*viduq2/).click()
  await button('采用所选模型').click()
  await objectMenu(page).waitFor()
  await page.reload()
  await modelSection(page).getByText('viduq2', { exact: true }).waitFor()
  const merged = await readDivision()
  assert.equal(merged.scenes.length, 1)
  assert.equal(merged.contexts.opening.model_id, 'story-video-model')
  assert.equal(merged.contexts.opening.individual_model, true)

  await revise([scenes[0], { ...both[1], predecessor_id: 'opening' }])
  await page.reload()
  await button('生成分镜（2 场）').click()
  await button('处理待办（1）').click()
  await page.getByLabel('雨景承接说明').fill('静候结束后看向窗外。')
  await button('保存并继续生成').click()
  await page.getByRole('dialog', { name: '核对承接与生成范围' }).getByRole('button', { name: '确认生成' }).click()
  await button('创建画布').waitFor()
  const runs = (await readDivision()).runs
  assert.equal(runs.length, 2)
  await adjust('拆分场次')
  const impact = page.getByRole('dialog', { name: '核对改稿影响' })
  await impact.getByText('直接影响 · 开场、雨景').waitFor()
  await impact.getByText('依赖后场 · 无').waitFor()
  await button('确认改稿').click()
  await objectMenu(page).waitFor()
  const changed = await readDivision()
  assert.equal(changed.runs.length, 0)
  assert.equal(changed.scenes.at(-1).continuity_text ?? null, null)
  assert.deepEqual(changed.scenes.map(scene => changed.contexts[scene.id].model_id),
    ['story-video-model', 'story-video-model', 'story-video-model'])

  await selectDefault('story-video-model')
  const performance = '她走到门边，手搭上门把。门外响起两声敲击，她停住。她慢慢收回手，退后一步。'
  await request(chapters, 'POST', { id: 'door', project_id: 'canvas-project', title: '门边', index: 2, raw_text: performance })
  const videoProfile = seconds => ({ video_modes: {
    text_to_video: { supported: true, ratios: ['16:9'], duration_by_resolution: { '720p': seconds } },
  } })
  await request(llm + '/models', 'POST', { id: 'long', category: 'video', name: 'viduq3-pro',
    provider_id: 'story-video-provider', capability_profile: videoProfile([15]) })
  await request(llm + '/models/story-video-model', 'PATCH', { capability_profile: videoProfile([5]) })
  await selectDefault(null)
  for (const [model, name, seconds] of [[null, null, []], ['long', 'viduq3-pro', [15]], ['story-video-model', 'viduq2', [5, 5, 5]]]) {
    const id = crypto.randomUUID()
    const endpoint = chapters + '/door/storyboard-drafts/' + id + query
    await request(endpoint, 'PUT', { revision: 0, stage: 'configure',
      source_version: Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(performance))).toString('hex'),
      scenes: [{ id: 'door', title: '门边', span: { start: 0, end: performance.length } }] })
    await page.goto(origin + '/projects/canvas-project?tab=chapters&canvases=door&draft=' + id)
    await button('改选 · 门边 · 仅分镜设计 · 初始预选').click()
    const picker = page.getByRole('dialog', { name: '改选目标视频模型' })
    await picker.getByRole('button', { name: name || '仅生成分镜设计', exact: true }).click()
    await picker.waitFor({ state: 'hidden' })
    await button('原文与解释').click()
    await button('编辑本场补充').click()
    await page.getByLabel('本场补充', { exact: true }).fill('全段 15 秒，保持同一视点。')
    await button('保存本场补充').click()
    if (model === 'long') await request(api + '/test/runtime-controls', 'POST', { pause_worker: true })
    await button('生成分镜（1 场）').click()
    if (model === 'long') {
      await progress.getByText('排队中', { exact: true }).waitFor()
      await request(llm + '/models/long', 'PATCH', { capability_profile: videoProfile([5]) })
      await request(api + '/test/runtime-controls', 'POST', { pause_worker: false })
    }
    await page.getByText('1 镜 · 预计 15 秒 · ' + seconds.length + ' 个制作片段', { exact: true }).waitFor()
    if (model === 'long') await request(llm + '/models/long', 'PATCH', { capability_profile: videoProfile([15]) })
    const draft = await request(endpoint)
    assert.deepEqual(draft.runs[0].shot_timings, [{ estimated_seconds: 15, segment_seconds: seconds }])
    await button('创建画布').click()
    await page.waitForURL('**/canvases/' + draft.canvas_id)
    const canvas = api + '/api/v1/studio/generation-canvases/' + draft.canvas_id
    const { document } = await request(canvas + query)
    assert.equal(document.storyboard.shots.length, 1)
    const [shot] = document.storyboard.shots
    assert.equal(shot.estimated_seconds, 15)
    const segments = shot.segments ?? []
    assert.deepEqual(segments.map(piece => piece.model_card_id), shot.model_card_ids)
    assert.deepEqual(segments.map(piece => piece.seconds), seconds)
    const cards = doc => shot.model_card_ids.map(id => doc.cards.find(card => card.id === id))
    assert.deepEqual(cards(document).map(card => card.model_id), seconds.map(() => model))
    assert.deepEqual(cards(document).map(card => card.config.seconds), seconds)
    if (segments.length < 2) continue
    for (const [i, piece] of segments.slice(1).entries()) {
      assert.ok(piece.start_state)
      assert.deepEqual(piece.start_state, segments[i].end_state)
    }
    const middle = segments[1].model_card_id
    await openCanvasCard(page, middle)
    await page.getByRole('combobox', { name: '选择模型', exact: true }).click()
    const saved = page.waitForResponse(response => response.request().method() === 'PUT' &&
      response.url().includes('/generation-canvases/' + draft.canvas_id + '?'))
    await page.getByText('viduq3-pro', { exact: true }).last().click()
    assert.ok((await saved).ok())
    await page.getByRole('status', { name: '画布保存状态' }).filter({ hasText: '已保存' }).waitFor()
    const changed = (await request(canvas + query)).document
    assert.deepEqual(changed.storyboard.shots, document.storyboard.shots)
    assert.deepEqual(cards(changed).map(card => card.model_id), [model, 'long', model])
    assert.deepEqual(cards(changed).map(card => card.config.seconds), seconds)
    await button('预检运行').click()
    await page.getByRole('dialog', { name: '运行预检' }).getByText(/未声明支持该时长/).first().waitFor()
  }
  assert.ok(!(await request(api + '/api/v1/film/tasks' + query)).items.some(task => task.task_kind === 'video_generation'))
  await selectDefault('story-video-model')
  await request(llm + '/providers/story-video-provider', 'PATCH', { status: 'disabled' })
  assert.equal((await request(llm + '/model-settings')).default_video_model_id, 'story-video-model')
  await confirmAnother('仅生成分镜设计')
  assert.deepEqual(errors, [])
} catch (error) {
  console.error(output, await page?.locator('body').innerText())
  throw error
} finally {
  await cleanup()
}
