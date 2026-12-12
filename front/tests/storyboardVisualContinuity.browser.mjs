import { enterStoryboardCanvas, openStoryboardReview } from './generationCanvasWorkbench.browser-helpers.mjs'
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import { browserOutput, browserCleanup, captureBackend } from './browser-runtime.mjs'
import { omitMissingStoryboardImages, closePrecheck } from './generationCanvasWorkbench.browser-helpers.mjs'

const { chromium } = createRequire(import.meta.url)('playwright')
const root = fileURLToPath(new URL('..', import.meta.url))
const output = await browserOutput('jellyfish-storyboard-visual-continuity-')
const fixture = join(output, 'clip.mp4')
execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=red:s=160x90:d=0.5',
  '-f', 'lavfi', '-i', 'color=c=blue:s=160x90:d=0.5', '-filter_complex', '[0:v][1:v]concat=n=2:v=1:a=0',
  '-c:v', 'libx264', '-y', fixture])
const api = 'http://127.0.0.1:8732', studio = api + '/api/v1/studio'
const project = 'canvas-project', chapter = 'storyboard-visual-continuity-chapter', text = '前门的阿同拿着信封。后门的阿同等待。'
const base = studio + '/generation-canvases'
const canvasUrl = (id, suffix = '') => `${base}/${id}${suffix}?project_id=${project}`
const controls = api + '/test/runtime-controls'
const backend = spawn('uv', ['run', '--no-sync', 'python', '-m', 'tests.generation_canvas_runtime_browser_server'], {
  cwd: join(root, '../backend'), env: { ...process.env, UV_CACHE_DIR: '/tmp/jellyfish-uv-cache',
    CANVAS_BROWSER_SCENE_OBJECTS: '1', CANVAS_BROWSER_SCENE_STORYBOARD: '1', CANVAS_BROWSER_STORYBOARD_VIDEO_FIXTURE: fixture,
    CANVAS_BROWSER_MEDIA_STORAGE: join(output, 'media'), CANVAS_BROWSER_DATABASE: join(output, 'browser.sqlite'),
    CANVAS_BROWSER_PORT: '8732' }, stdio: ['ignore', 'pipe', 'pipe'],
})
captureBackend(backend, output)
let server, browser, page
const cleanup = browserCleanup(() => ({ browser, server, backend }))
async function request(url, method = 'GET', body) {
  const response = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) })
  assert.ok(response.ok, await response.clone().text())
  const result = await response.json()
  return result.data ?? result
}

async function poll(read, predicate, description) {
  let current
  for (let attempt = 0; attempt < 160; attempt++) {
    current = await read()
    if (predicate(current)) return current
    await delay(100)
  }
  throw new Error(description + ' ' + JSON.stringify(current).slice(0, 1200))
}

try {
  await poll(async () => {
    if (backend.exitCode !== null) throw new Error('isolated backend exited')
    return fetch(base).then(response => response.ok, () => false)
  }, Boolean, 'isolated backend did not start')
  await request(studio + '/chapters', 'POST', { id: chapter, project_id: project, index: 0, title: '候车', raw_text: text })
  const chapterApi = `${studio}/projects/${project}/directing/chapters/${chapter}`
  server = await createServer({ root, cacheDir: join(output, 'vite-cache'), server: {
    host: '127.0.0.1', port: 4732, strictPort: true, hmr: false, proxy: { '/api': api },
  } })
  await server.listen()
  browser = await chromium.launch({ headless: true, channel: process.env.PLAYWRIGHT_CHANNEL })
  page = await browser.newPage({ viewport: { width: 1440, height: 960 } })
  await page.addInitScript(() => { window.__ENV = { BACKEND_URL: window.location.origin } })
  page.setDefaultTimeout(16000)
  const projectUrl = `http://127.0.0.1:4732/projects/${project}`

  const sequence = await request(chapterApi + '/sequences', 'POST', { title: '两人等候', position: 0,
    source_version: createHash('sha256').update(text).digest('hex'), span: { start: 0, end: text.length } })
  const scene = `${chapterApi}/sequences/${sequence.id}`
  await page.goto(`${projectUrl}/chapters/${chapter}/workbench-management?sequence=${sequence.id}&step=objects`)
  await page.getByRole('button', { name: '提取对象', exact: true }).click()
  await page.locator('.ant-modal-confirm').filter({ hasText: '确认提取对象？' }).getByRole('button', { name: '开始提取', exact: true }).click()
  await page.getByRole('region', { name: '阿同 · 后门的阿同', exact: true }).waitFor()
  const task = await request(scene + '/storyboards', 'POST', { request_id: randomUUID(), name: '视觉承接',
    mode: 'faithful', production_model_id: 'story-video-model', pending_modality: 'video' })
  const ready = await poll(() => request(scene + '/storyboards/' + task.task_id),
    item => ['succeeded', 'failed'].includes(item.status), 'storyboard did not finish')
  assert.equal(ready.status, 'succeeded', JSON.stringify(ready))
  const canvas = task.canvas_id
  await page.goto(`${projectUrl}/chapters/${chapter}/sequences/${sequence.id}/canvas-workbench?canvas=${task.canvas_id}&storyboardTask=${task.task_id}`)
  await enterStoryboardCanvas(page)
  const state = await poll(() => request(canvasUrl(canvas)), item => item.document.storyboard, 'storyboard was not saved')
  const [first, later] = state.document.storyboard.shots.map(item => item.model_card_ids[0])
  assert.ok(first && later)
  const omitImages = (id, names, targetCanvas = canvas) => omitMissingStoryboardImages(page, id,
    () => request(canvasUrl(targetCanvas)),
    () => request(canvasUrl(targetCanvas, '/precheck'), 'POST', { card_id: id }), names)
  await omitImages(first, ['阿同', '信封'])
  await omitImages(later, ['阿同（2）'])
  const preparedCanvas = await request(canvasUrl(canvas))
  const model = page.locator(`[data-card-id="${later}"]`)
  const open = async () => {
    await model.getByRole('button', { name: '卡片操作' }).click()
    await model.getByRole('button', { name: '视觉承接', exact: true }).click()
  }
  const dialog = page.getByRole('dialog', { name: '视觉承接', exact: true })
  await open()
  await dialog.getByText('前镜尚无成功视频，可先生成当前镜头。').waitFor()
  await dialog.getByRole('button', { name: '取消', exact: true }).click()
  await model.getByRole('button', { name: '生成视频', exact: true }).click()
  const preview = page.getByRole('dialog', { name: '运行预检', exact: true })
  await poll(() => preview.getByRole('button', { name: /^(?:仍然)?生成(?:文本|图片|视频)$/ }).isEnabled(), Boolean, 'video precheck was not ready: ' + await preview.textContent())
  await closePrecheck(page)
  const run = async (id, targetCanvas = canvas, expectedStatus = 'succeeded') => {
    const checked = await request(canvasUrl(targetCanvas, '/precheck'), 'POST', { card_id: id })
    assert.ok(checked.can_run, JSON.stringify(checked.diagnostics))
    const result = await request(canvasUrl(targetCanvas, '/runs'), 'POST', { request_id: randomUUID(), preview_token: checked.preview_token })
    const runtime = await poll(() => request(canvasUrl(targetCanvas, '/runtime')), item => item.runs.find(r => r.id === result.run_id)?.lifecycle === 'finished', 'video did not finish')
    const node = runtime.runs.find(r => r.id === result.run_id).nodes[0]
    assert.equal(node.status, expectedStatus)
    return node
  }
  const predecessor = await run(first)
  await page.reload()
  await open()
  const slider = dialog.getByRole('slider', { name: '视频时间位置' })
  await page.waitForFunction(() => !document.querySelector('[aria-label="视频时间位置"]')?.disabled)
  const purpose = dialog.getByRole('combobox', { name: '参考用途' })
  assert.equal(await purpose.inputValue(), '')
  assert.equal(await dialog.getByRole('button', { name: '定位尾帧并用作首帧' }).count(), 0)
  await dialog.getByRole('checkbox', { name: '同机位接续连续动作' }).check()
  await dialog.getByRole('button', { name: '定位尾帧并用作首帧' }).click()
  assert.equal(await purpose.inputValue(), 'first_frame')
  assert.equal(await slider.inputValue(), await slider.getAttribute('max'))
  await slider.fill('600')
  const adopt = dialog.getByRole('button', { name: '确认采用', exact: true })
  const savePath = new URL(canvasUrl(canvas)).pathname
  const matchesSave = url => url.pathname === savePath
  let rejected = false
  const rejectFirst = async route => {
    if (rejected || route.request().method() !== 'PUT') return route.continue()
    rejected = true
    const body = route.request().postDataJSON()
    body.document.storyboard.visual_continuity[later].binding_id = 'missing-binding'
    return route.continue({ postData: JSON.stringify(body) })
  }
  await page.route(matchesSave, rejectFirst)
  await adopt.click()
  await dialog.getByText(/承接尚未确认/).waitFor()
  assert.deepEqual(await request(canvasUrl(canvas)), preparedCanvas, 'rejected adoption leaves the saved graph unchanged')
  await page.unroute(matchesSave, rejectFirst)
  const command = page.waitForRequest(sent => sent.method() === 'PUT' && new URL(sent.url()).pathname === savePath)
  await adopt.click()
  await dialog.waitFor({ state: 'hidden' })
  const adopted = await request(canvasUrl(canvas))
  assert.equal(adopted.revision, preparedCanvas.revision + 1, 'one document save includes the still and adoption')
  assert.equal((await request(canvasUrl(canvas), 'PUT', (await command).postDataJSON())).revision, adopted.revision,
    'the exact confirmation replays its committed revision')
  const relation = adopted.document.storyboard.visual_continuity[later]
  const binding = adopted.document.cards.find(card => card.id === later).input_bindings.find(item => item.id === relation.binding_id)
  const frame = adopted.document.cards.find(card => card.id === binding.source.card_id)
  assert.equal(binding.input_port, 'first_frame')
  assert.equal(frame.frame_origin.source_file_id, predecessor.outputs[0].file_id)
  assert.equal(frame.frame_origin.at_ms, 600)
  assert.equal(frame.frame_origin.result_set_id, predecessor.result_set_id)
  assert.equal((await request(controls)).media_calls.length, 1, 'adoption does not start a task')
  await run(later)
  assert.equal((await request(controls)).media_calls.at(-1).path, '/ent/v2/img2video')
  const fixedBytes = Buffer.from(await (await fetch(studio + '/files/' + frame.file_id + '/download')).arrayBuffer())
  assert.equal((await request(controls)).media_calls.at(-1).body.images[0], 'data:image/png;base64,' + fixedBytes.toString('base64'))
  await page.getByRole('button', { name: '撤销操作', exact: true }).click()
  await poll(() => request(canvasUrl(canvas)), item => !item.document.cards.some(card => card.id === frame.id), 'undo did not save')
  await page.getByRole('button', { name: '重做操作', exact: true }).click()
  await poll(() => request(canvasUrl(canvas)), item => item.document.storyboard.visual_continuity?.[later], 'redo did not save')
  await page.reload()
  await model.getByRole('button', { name: '引用', exact: true }).click()
  await page.getByRole('dialog', { name: '卡片引用' }).getByRole('button', { name: /来源视频.*0.600/ }).waitFor()
  const updateNotice = model.getByText('来源镜头有新结果', { exact: true })
  const originalRuntime = await request(canvasUrl(canvas, '/runtime'))
  const originalVideo = originalRuntime.current_outputs[later][0].file_id
  await request(controls, 'POST', { media_fail_next: true })
  await run(first, canvas, 'failed')
  assert.equal(await updateNotice.count(), 0, 'a failed upstream run is not a new successful result')
  const beforeUpdate = await request(canvasUrl(canvas))
  const replacement = await run(first)
  await updateNotice.waitFor()
  assert.deepEqual(await request(canvasUrl(canvas)), beforeUpdate, 'new source results never change the saved adoption')
  await page.reload()
  await updateNotice.waitFor()
  await open()
  const sourceChoice = dialog.getByRole('combobox', { name: '视频来源' })
  const compare = async (node) => {
    await sourceChoice.selectOption({ value: `${node.id}:0` })
    await dialog.getByLabel('待选帧视频').evaluate((element, file) => {
      if (!element.getAttribute('src')?.includes(file)) throw new Error('wrong comparison video')
    }, node.outputs[0].file_id)
  }
  await compare(predecessor)
  await compare(replacement)
  const waitForComparisonLayout = (width) => page.waitForFunction(viewport => {
    const panel = document.querySelector('.ant-modal[role="dialog"]')
    if (!panel || getComputedStyle(panel).opacity !== '1' || [...panel.classList].some(name => name.startsWith('ant-zoom-'))) return false
    const box = panel.getBoundingClientRect()
    return innerWidth === viewport && box.width > 0 && box.x >= -0.5 && box.right <= viewport + 0.5
  }, width)
  await waitForComparisonLayout(1440)
  await page.screenshot({ path: join(output, 'continuity-update-desktop.png') })
  await page.setViewportSize({ width: 390, height: 844 })
  await waitForComparisonLayout(390)
  await page.screenshot({ path: join(output, 'continuity-update-narrow.png') })
  await page.setViewportSize({ width: 1440, height: 960 })
  await dialog.getByRole('button', { name: '保留当前采用', exact: true }).click()
  assert.deepEqual(await request(canvasUrl(canvas)), beforeUpdate)
  assert.equal((await request(canvasUrl(canvas, '/cards/' + later + '/compile'))).video_media.frames.first.file_id, frame.file_id)
  await open()
  await compare(replacement)
  await page.waitForFunction(() => !document.querySelector('[aria-label="视频时间位置"]')?.disabled)
  await slider.fill('100')
  const callsBeforeReplacement = (await request(controls)).media_calls.length
  await dialog.getByRole('button', { name: '确认重新采用', exact: true }).click()
  await dialog.waitFor({ state: 'hidden' })
  const replaced = await request(canvasUrl(canvas))
  const selectedBinding = replaced.document.cards.find(card => card.id === later).input_bindings.find(item => item.id === relation.binding_id)
  const newFrame = replaced.document.cards.find(card => card.id === selectedBinding.source.card_id)
  assert.equal(replaced.revision, beforeUpdate.revision + 1)
  assert.equal(newFrame.frame_origin.result_set_id, replacement.result_set_id)
  assert.equal(newFrame.frame_origin.at_ms, 100)
  assert.ok(replaced.document.cards.some(card => card.id === frame.id), 'the old still remains available')
  assert.equal((await request(controls)).media_calls.length, callsBeforeReplacement, 'replacement starts no runs')
  const stale = (await request(canvasUrl(canvas, '/runtime'))).current_outputs[later][0]
  assert.equal(stale.file_id, originalVideo)
  assert.equal(stale.basis_current, false)
  await run(later)
  const newBytes = Buffer.from(await (await fetch(studio + '/files/' + newFrame.file_id + '/download')).arrayBuffer())
  assert.notDeepEqual(newBytes, fixedBytes)
  assert.equal((await request(controls)).media_calls.at(-1).body.images[0], 'data:image/png;base64,' + newBytes.toString('base64'))
  await updateNotice.waitFor({ state: 'hidden' })
  await page.getByRole('button', { name: '撤销操作', exact: true }).click()
  await poll(() => request(canvasUrl(canvas)), item => item.document.cards.find(card => card.id === later)?.input_bindings.some(input =>
    input.id === relation.binding_id && input.source.card_id === frame.id), 'undo did not restore the old fixed frame')
  await page.reload()
  await updateNotice.waitFor()
  const acceptFixtureModelUpdates = async (drawer, diff, modelIds) => {
    for (const [heading, cards] of [['修改', diff.modified], ['移除', diff.removed]]) {
      const section = drawer.locator('section').filter({ has: page.getByRole('heading', { name: new RegExp(`^${heading} \\d+ 张$`) }) })
      for (const [index, card] of cards.entries()) {
        if (card.manually_edited && modelIds.includes(card.id)) {
          await section.getByRole('listitem').nth(index).getByRole('checkbox', { name: `覆盖${card.name}` }).check()
        }
      }
    }
  }
  let latestDiff
  const openReextract = async (revision, targetCanvas = canvas, manuallyEdited = [first, later]) => {
    await request(controls, 'POST', { visual_continuity_revision: revision })
    assert.equal(await page.getByRole('button', { name: '重新提取', exact: true }).count(), 0)
    // Seed a legacy operation through the public API; the canvas offers no new extraction action.
    const resumed = await request(`${scene}/canvases/${targetCanvas}/storyboards`, 'POST', {
      request_id: randomUUID(), production_model_id: 'story-video-model', pending_modality: 'video', mode: 'faithful',
    })
    const finished = await poll(() => request(scene + '/storyboards/' + resumed.task_id),
      item => ['succeeded', 'failed'].includes(item.status), 'legacy extraction did not finish')
    assert.equal(finished.status, 'succeeded', JSON.stringify(finished))
    const reviewed = page.waitForResponse(response => new URL(response.url()).pathname.endsWith(`/storyboards/${resumed.task_id}/diff`))
    await page.goto(`${projectUrl}/chapters/${chapter}/workbench-management?sequence=${sequence.id}&step=storyboard&canvas=${targetCanvas}&storyboardTask=${resumed.task_id}`)
    await openStoryboardReview(page)
    const diff = page.getByRole('dialog', { name: '处理分镜提取结果', exact: true })
    await diff.getByText('人工新增的卡片会保留。', { exact: false }).waitFor()
    latestDiff = (await (await reviewed).json()).data
    // Precheck setup explicitly unadopts empty subjects, so review treats those model cards as manual edits.
    await acceptFixtureModelUpdates(diff, latestDiff, manuallyEdited)
    return diff
  }
  const applyReextract = async (diff, targetCanvas = canvas) => {
    const before = await request(canvasUrl(targetCanvas))
    const apply = diff.getByRole('button', { name: '应用并进入画布', exact: true }).and(page.locator(':enabled'))
    const reviewPlan = diff.getByRole('button', { name: '审查当前方案', exact: true }).and(page.locator(':enabled'))
    if (await Promise.race([apply.waitFor().then(() => false), reviewPlan.waitFor().then(() => true)])) {
      await reviewPlan.click()
    }
    await apply.click()
    await diff.waitFor({ state: 'hidden' })
    return poll(() => request(canvasUrl(targetCanvas)), item => item.revision > before.revision, 're-extraction was not saved')
  }
  const checkAdoption = async () => {
    const current = await request(canvasUrl(canvas))
    assert.deepEqual(current.document.storyboard.visual_continuity[later], relation)
    assert.ok(current.document.cards.some(card => card.id === frame.id && card.file_id === frame.file_id))
    await run(later)
    assert.equal((await request(controls)).media_calls.at(-1).body.images[0], 'data:image/png;base64,' + fixedBytes.toString('base64'))
  }
  const changed = await openReextract('design')
  await changed.getByText(/设计变化.*人工承接/).waitFor()
  const unchanged = await request(canvasUrl(canvas))
  await changed.getByRole('button', { name: '暂不处理', exact: true }).click()
  await changed.waitFor({ state: 'hidden' })
  assert.deepEqual(await request(canvasUrl(canvas)), unchanged, 'cancelling the review leaves the saved adoption unchanged')
  await openStoryboardReview(page)
  await acceptFixtureModelUpdates(changed, latestDiff, [first, later])
  const redesigned = await applyReextract(changed)
  const usesRearPerformance = ({ document }, target) => {
    const card = document.cards.find(card => card.id === target)
    const object = document.storyboard.objects.find(obj => obj.object_id === document.storyboard.shots[1].object_ids[0])
    return card.prompt.segments.some(part => part.text?.includes('身体动作：等待')) &&
      card.prompt_basis.some(item => item.card_id === object.description_card_id)
  }
  assert.ok(usesRearPerformance(redesigned, later), 'the target model takes the newly extracted design')
  await checkAdoption()
  const removedSource = await openReextract('source')
  await removedSource.getByText(/来源镜头已移除/).waitFor()
  const withoutSource = await applyReextract(removedSource)
  assert.ok(!withoutSource.document.storyboard.shots.some(shot => shot.model_card_ids.includes(first)))
  await checkAdoption()
  await model.getByRole('button', { name: '引用', exact: true }).click()
  const missingSource = page.getByRole('dialog', { name: '卡片引用' })
  await missingSource.getByText('来源卡片已删除或不可用', { exact: true }).waitFor()
  assert.equal(await missingSource.getByRole('button', { name: /来源视频/ }).count(), 0)
  await page.keyboard.press('Escape')
  await open()
  await dialog.getByText('来源镜头已不可用，仍使用已保存的固定画面。', { exact: true }).waitFor()
  assert.equal(await dialog.getByRole('slider', { name: '视频时间位置' }).count(), 0)
  await dialog.getByRole('button', { name: '移除承接', exact: true }).click()
  await dialog.getByRole('button', { name: '仅移除承接', exact: true }).click()
  await dialog.waitFor({ state: 'hidden' })
  const released = await request(canvasUrl(canvas))
  assert.equal(released.document.storyboard.visual_continuity?.[later]?.binding_id ?? null, null)
  const forged = structuredClone(withoutSource.document)
  forged.storyboard.visual_continuity[later].binding_id = 'forged-continuity-binding'
  forged.cards.find(card => card.id === later).input_bindings.find(item => item.id === relation.binding_id).id = 'forged-continuity-binding'
  const invalidUndo = await fetch(canvasUrl(canvas), { method: 'PUT', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ request_id: randomUUID(), expected_revision: released.revision, document: forged }) })
  assert.equal(invalidUndo.status, 422, 'unavailable source cannot authorize an unaccepted input')
  assert.deepEqual(await request(canvasUrl(canvas)), released)
  assert.ok(released.document.cards.some(card => card.id === frame.id))
  await page.getByRole('button', { name: '撤销操作', exact: true }).click()
  await poll(() => request(canvasUrl(canvas)), item => item.document.storyboard.visual_continuity?.[later]?.binding_id === relation.binding_id,
    'undo must restore the exact saved frame even though the source shot no longer exists')
  await checkAdoption()
  await page.getByRole('button', { name: '撤销操作', exact: true }).click()
  await poll(() => request(canvasUrl(canvas)), item => item.document.storyboard.shots.some(shot => shot.model_card_ids.includes(first)), 'source shot undo did not save')
  await checkAdoption()
  const sourceVideo = studio + '/files/' + frame.frame_origin.source_file_id
  const { key: videoKey } = await request(sourceVideo + '/storage-info')
  assert.equal((await fetch(sourceVideo, { method: 'DELETE' })).status, 409, 'published history protects the original video')
  await request(controls, 'POST', { unavailable_media_key: videoKey })
  await model.getByRole('button', { name: '引用', exact: true }).click()
  const unavailableVideo = page.getByRole('dialog', { name: '卡片引用' })
  await unavailableVideo.getByText('来源视频已不可用', { exact: true }).waitFor()
  await unavailableVideo.getByText('0.600 秒', { exact: true }).waitFor()
  assert.equal(await unavailableVideo.getByRole('button', { name: /来源视频/ }).count(), 0)
  await page.keyboard.press('Escape')
  await open()
  await sourceChoice.selectOption({ value: `${predecessor.id}:0` })
  await dialog.getByText('视频暂不可播放，无法选帧', { exact: true }).waitFor()
  assert.equal(await dialog.getByRole('slider', { name: '视频时间位置' }).count(), 0)
  assert.equal(await dialog.getByRole('button', { name: /确认.*采用/ }).isDisabled(), true)
  await dialog.getByRole('button', { name: /^(取消|保留当前采用)$/ }).click()
  await page.reload()
  await checkAdoption()
  await request(controls, 'POST', { unavailable_media_key: null })
  const removedTarget = await openReextract('target')
  await removedTarget.getByText(/接收镜头已移除/).waitFor()
  const withoutTarget = await applyReextract(removedTarget)
  assert.ok(!withoutTarget.document.storyboard.visual_continuity?.[later])
  assert.ok(!withoutTarget.document.cards.some(card => card.id === later), 'the adopted binding alone does not pin an obsolete model card')
  assert.ok(withoutTarget.document.cards.some(card => card.id === frame.id))
  await page.getByRole('button', { name: '撤销操作', exact: true }).click()
  await poll(() => request(canvasUrl(canvas)), item => item.document.storyboard.visual_continuity?.[later], 'target shot undo did not save')
  await page.reload()
  await checkAdoption()
  await request(controls, 'POST', { visual_continuity_revision: null })
  const objects = await request(scene + '/objects')
  const images = `${studio}/entities/character/object-browser-character/images`
  const primary = (await request(images)).items[0]
  await request(`${images}/${primary.id}`, 'PATCH', { is_primary: true })
  const rear = objects.objects.find(item => item.excerpt === '后门的阿同')
  await request(`${scene}/objects/${rear.id}`, 'PUT', { expected_revision: objects.revision,
    asset_id: 'object-browser-character' })
  const second = await request(scene + '/storyboards', 'POST', { request_id: randomUUID(), name: '带主体参考的视觉承接',
    mode: 'faithful', production_model_id: 'story-video-model', pending_modality: 'video' })
  const secondCanvas = second.canvas_id
  await page.goto(`${projectUrl}/chapters/${chapter}/sequences/${sequence.id}/canvas-workbench?canvas=${second.canvas_id}&storyboardTask=${second.task_id}`)
  await enterStoryboardCanvas(page)
  const prepared = await poll(() => request(canvasUrl(secondCanvas)), item => item.document.storyboard, 'second storyboard was not saved')
  const [beforeId, afterId] = prepared.document.storyboard.shots.map(item => item.model_card_ids[0])
  assert.equal((await request(canvasUrl(secondCanvas, '/cards/' + afterId + '/compile'))).video_media.subjects.length, 1)
  await omitImages(beforeId, ['阿同', '信封'], secondCanvas)
  await run(beforeId, secondCanvas)
  await page.reload()
  const afterCard = page.locator(`[data-card-id="${afterId}"]`)
  await afterCard.getByRole('button', { name: '卡片操作' }).click()
  await afterCard.getByRole('button', { name: '视觉承接', exact: true }).click()
  await dialog.getByRole('checkbox', { name: '同机位接续连续动作' }).check()
  await dialog.getByRole('button', { name: '定位尾帧并用作首帧' }).click()
  await adopt.click()
  await dialog.getByRole('button', { name: '切换为首帧并停用主体参考' }).click()
  await dialog.waitFor({ state: 'hidden' })
  const switched = (await request(canvasUrl(secondCanvas))).document.storyboard.visual_continuity[afterId]
  assert.equal(Object.values(switched.suspended.input_bindings).length, 1)
  const freshSource = await run(beforeId, secondCanvas)
  await afterCard.getByText('来源镜头有新结果', { exact: true }).waitFor()
  await afterCard.getByRole('button', { name: '卡片操作' }).click()
  await afterCard.getByRole('button', { name: '视觉承接', exact: true }).click()
  await compare(freshSource)
  await page.waitForFunction(() => !document.querySelector('[aria-label="视频时间位置"]')?.disabled)
  await slider.fill('100')
  await dialog.getByRole('button', { name: '确认重新采用', exact: true }).click()
  await dialog.waitFor({ state: 'hidden' })
  const reselected = await request(canvasUrl(secondCanvas))
  assert.deepEqual(reselected.document.storyboard.visual_continuity[afterId], switched,
    'reselection keeps the same binding and suspended subject inputs')
  const newAdoption = reselected.document.cards.find(card => card.id === afterId).input_bindings.find(input => input.id === switched.binding_id)
  assert.equal(reselected.document.cards.find(card => card.id === newAdoption.source.card_id).frame_origin.result_set_id, freshSource.result_set_id)

  const updated = await applyReextract(await openReextract('design', secondCanvas, [beforeId]), secondCanvas)
  assert.deepEqual(updated.document.storyboard.visual_continuity[afterId], switched)
  const actual = await request(canvasUrl(secondCanvas, '/cards/' + afterId + '/compile'))
  assert.equal(actual.video_media.subjects.length, 0)
  assert.ok(actual.video_media.frames.first.file_id)
  assert.ok(usesRearPerformance(updated, afterId), 'switching generated subject references does not freeze the extracted design')
  const removal = await openReextract('target', secondCanvas)
  await removal.getByText(/接收镜头已移除/).waitFor()
  const noSwitchedTarget = await applyReextract(removal, secondCanvas)
  assert.ok(!noSwitchedTarget.document.storyboard.visual_continuity?.[afterId])
  const tampered = structuredClone(updated.document)
  Object.values(tampered.storyboard.visual_continuity[afterId].suspended.input_bindings)[0].subject_name = '与回执不一致'
  const rejectedRestore = await fetch(`${scene}/storyboards/${noSwitchedTarget.document.storyboard.task_id}/restore`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
      request_id: randomUUID(), expected_revision: noSwitchedTarget.revision, direction: 'undo', document: tampered,
    }),
  })
  assert.equal(rejectedRestore.status, 422)
  assert.equal((await rejectedRestore.json()).data.code, 'INVALID_STORYBOARD_RESTORE')
  const restoreResponse = page.waitForResponse(response => response.url().endsWith('/restore') && response.request().method() === 'POST')
  await page.getByRole('button', { name: '撤销操作', exact: true }).click()
  const response = await restoreResponse
  assert.ok(response.ok(), await response.text())
  const restored = await poll(() => request(canvasUrl(secondCanvas)), item => item.document.storyboard.visual_continuity?.[afterId],
    'undo did not restore switched continuity')
  assert.deepEqual(restored.document.storyboard.visual_continuity[afterId], switched)
  await afterCard.getByRole('button', { name: '卡片操作' }).click()
  await afterCard.getByRole('button', { name: '视觉承接', exact: true }).click()
  await dialog.getByRole('button', { name: '移除承接', exact: true }).click()
  await dialog.getByRole('button', { name: '仅移除承接', exact: true }).click()
  await dialog.waitFor({ state: 'hidden' })
  const paused = (await request(canvasUrl(secondCanvas))).document.storyboard.visual_continuity[afterId]
  assert.equal(paused.binding_id, null)
  const pausedAfterReextract = await applyReextract(await openReextract('design', secondCanvas), secondCanvas)
  assert.deepEqual(pausedAfterReextract.document.storyboard.visual_continuity[afterId], paused)
  const afterPause = await request(canvasUrl(secondCanvas, '/cards/' + afterId + '/compile'))
  assert.equal(afterPause.video_media.frames.first, null)
  assert.equal(afterPause.video_media.subjects.length, 0)
  const deletePausedTarget = await openReextract('target', secondCanvas)
  await deletePausedTarget.getByText(/接收镜头已移除.*暂停参考/).waitFor()
  await applyReextract(deletePausedTarget, secondCanvas)
  await page.getByRole('button', { name: '撤销操作', exact: true }).click()
  const restoredPause = await poll(() => request(canvasUrl(secondCanvas)), item => item.document.storyboard.visual_continuity?.[afterId]?.binding_id === null,
    'undo did not restore the exact inactive suspension')
  assert.deepEqual(restoredPause.document.storyboard.visual_continuity[afterId], paused)
  await afterCard.getByRole('button', { name: '卡片操作' }).click()
  await afterCard.getByRole('button', { name: '视觉承接', exact: true }).click()
  await compare(freshSource)
  await page.waitForFunction(() => !document.querySelector('[aria-label="视频时间位置"]')?.disabled)
  await slider.fill('200')
  await purpose.selectOption('first_frame')
  await adopt.click()
  await dialog.waitFor({ state: 'hidden' })
  const readopted = (await request(canvasUrl(secondCanvas))).document.storyboard.visual_continuity[afterId]
  assert.ok(readopted.binding_id)
  assert.deepEqual(readopted.suspended, paused.suspended)
  assert.equal((await request(canvasUrl(secondCanvas, '/cards/' + afterId + '/compile'))).video_media.subjects.length, 0)

  console.log('Storyboard visual continuity: later-shot adoption, actual provider input, one save, undo, and reopen')
} finally {
  await cleanup()
}
