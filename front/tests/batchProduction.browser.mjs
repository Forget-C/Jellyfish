import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, rm, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
import { enterUnderstanding, analyzeChapter } from './chapter-entry.mjs'
import { openCanvasCard } from './generationCanvasWorkbench.browser-helpers.mjs'

const usage = process.argv.includes('--usage')
const subset = process.argv.includes('--subset')
const targetExit = process.argv.includes('--target-exit')
const queueFile = targetExit || process.argv.includes('--queue-file')
const queue = queueFile || process.argv.includes('--queue')
const lostRuns = process.argv.includes('--lost-runs')
const restart = process.argv.includes('--worker-restart')
const external = process.argv.includes('--external-unknown')
const cancellation = process.argv.includes('--cancellation')
const ownership = process.argv.includes('--ownership')
const publication = ownership || process.argv.includes('--publication')
const selection = publication || restart || cancellation || external || queue || lostRuns || usage || subset || process.argv.includes('--selection')
const dynamic = process.argv.includes('--dynamic')
const fixture = await mkdtemp(tmpdir() + '/s10b06-video-')
const movie = fixture + '/sample.mp4'
const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 's10b06-', ...(dynamic ? { port: 21702, apiPort: 21703 } : { port: 20602, apiPort: 20603 }),
  ...(selection && { prefix: 's10b22-', port: 22202, apiPort: 22203 }),
  ...(publication && { prefix: 's10b37-', port: 23702, apiPort: 23703 }),
  ...(ownership && { prefix: 's10b42-', port: 24202, apiPort: 24203 }),
  ...(restart && { prefix: 's10b29-', port: 22902, apiPort: 22903 }),
  ...(cancellation && { prefix: 's10b32-', port: 23202, apiPort: 23203 }),
  ...(external && { prefix: 's10b30-', port: 23002, apiPort: 23003 }),
  ...(lostRuns && { prefix: 's10b28-', port: 22802, apiPort: 22803 }),
  ...(usage && { prefix: 's10b24-', port: 22402, apiPort: 22403 }),
  ...(subset && { prefix: 's10b23-', port: 22302, apiPort: 22303 }),
  ...(queue && { prefix: 's10b26-', port: 22602, apiPort: 22603 }),
  ...(queueFile && { prefix: 's10b67-', port: 26702, apiPort: 26703 }),
  ...(targetExit && { prefix: 's10b68-', port: 26802, apiPort: 26803 }),
  env: { ...(external && { CANVAS_EXTERNAL_UNKNOWN: '1' }),
    ...(publication && { RECORD_IMAGE_DIGEST: '1' }),
    ...((publication || subset || queue) && { PORTRAIT_BROWSER_FIXTURE: '1' }), CANVAS_TEST_CONTEXT: '0', CANVAS_BROWSER_SCENE_STORYBOARD: '1',
    CANVAS_BROWSER_STORYBOARD_VIDEO_FIXTURE: movie, CHAPTER_IDENTITY_TEST: '1',
    CANVAS_BROWSER_ANALYSIS: JSON.stringify({ identities: [], empty: [{ unit: 1, excerpt: '黑场。', reason: '没有具体人物' }] }) },
})
try {
  await run()
} finally {
  await cleanup()
  await rm(fixture, { recursive: true })
}

async function run() {
  const page = await device()
  page.setDefaultNavigationTimeout(90000)
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const url = origin + '/projects/canvas-project?tab=chapters'
  const click = name => page.getByRole('button', { name, exact: true }).click({ timeout: 5000 })
  const { id } = await enterUnderstanding({ page, url, index: 2, title: '清晨', raw: '黑场。' })
  const path = studio + '/chapters/' + id
  await click('剧本')
  await click('生成剧本')
  await analyzeChapter(page, { id, api, send }, '授权补查全文身份')
  const saved = page.waitForResponse(r => r.url().endsWith('/chapters/' + id) && r.request().method() === 'PATCH')
  await click('保存')
  assert.ok((await saved).ok())
  const names = dynamic ? ['开门', '车走'] : ['天亮', '开门', '关门', '车走']
  const items = names.map((text, i) => ({ id: 'item' + i, kind: 'action', text }))
  const scenes = [{ id: 'yard', location: '空院', items: items.slice(0, dynamic ? 1 : 3) },
    { id: 'road', location: '公路', items: items.slice(dynamic ? 1 : 3) }]
  const chapter = await send(path, { structured_script: { scenes } }, 'PATCH')
  const query = '?project_id=canvas-project'
  const list = url + '&canvases=' + id
  const target = path + '/shooting-plans/' + crypto.randomUUID()
  const base = { edit_token: crypto.randomUUID(), name: '分批准备', basis_version: chapter.basis_version }
  const order = ['road', 'yard']
  const model_id = 'story-video-model'
  const keys = names.map(() => crypto.randomUUID())
  if (!dynamic && !selection) console.log('拍摄', order, '呈现', names, '首交 1、3，再补 2、4，交付重放无制作，各位置只运行一次，保留试验及手改', keys)
  let plan = { revision: 0 }
  const update = async data => { plan = await send(target, { ...base, revision: plan.revision, ...data }, 'PUT') }
  await send(api + '/api/v1/llm/models/' + model_id, { capability_profile: { video_modes: {
    text_to_video: { supported: true, ratios: ['16:9'], duration_by_resolution: { '720p': usage ? [5, 8] : [8] } },
    ...((publication || subset || queue) && { first_frame: { supported: true, ratios: ['16:9'], reference_kinds: ['image'],
      max_references: 1, duration_by_resolution: { '720p': [8] } } }),
  } } }, 'PATCH')
  await update({ shooting_order: order })
  if (dynamic) await update({ direction: { art: { yard: { text: '墙上刻字' }, road: { text: '路边石碑' } },
    shared: [{ targets: order, text: '冷白光' }] } })
  for (const scene_id of order) await update({ video_selection: { scene_id, model_id } })
  for (const [i, shot_id] of keys.entries()) {
    const owner = { shot_id, approach_id: shot_id }
    const position_id = 'segment' + i
    await update({ add_shot: { id: shot_id, item_ids: [items[i].id], intent: names[i], technique: '平视', picture: names[i], duration: usage ? 2 : 8 } })
    if (publication && !i) {
      await update({ plan_still: { ...owner, position: { purpose: 'start_frame', position_id: 'opening', intent: '晴空' } } })
      await update({ write_prompt: { ...owner, purpose: 'start_frame', position_id: 'opening', text: '晴空' } })
    }
    if (dynamic && !i) {
      await update({ plan_still: { ...owner, position: { purpose: 'start_frame', position_id: 'opening', intent: '院门' } } })
      await update({ write_prompt: { ...owner, purpose: 'start_frame', position_id: 'opening', text: '院门特写' } })
      await update({ plan_still: { ...owner, position: { purpose: 'audio', position_id: 'sound', intent: '门外雨声' } } })
    }
    await update({ plan_video: [{ ...owner, position: { position_id, purpose: 'video', start: '静止', end: names[i], intent: names[i] },
      segment: {}, start_seconds: 0, end_seconds: usage ? 2 : 8, model_id, mode: 'text_to_video', resolution: '720p', ratio: '16:9', seconds: usage ? 5 : 8 }] })
    if (subset && i === 1) continue
    await update({ write_prompt: { ...owner, position_id, purpose: 'video', text: names[i] } })
  }
  if (dynamic) for (const [shot_id, rows] of Object.entries(plan.shot_designs)) {
    for (const row of rows) await update({ apply_design: { shot_id, source: row.source, status: 'here', note: '保留墙面纹理' } })
  }
  await send(target + '/editor', { edit_token: base.edit_token, action: 'release' })
  assert.deepEqual(plan.shooting_order, order)
  const reader = await device()
  const { send: read } = storyboardRequests(reader, controls)
  const endpoint = key => (suffix = '') => studio + '/generation-canvases/' + key + suffix + query
  const save = async (url, change) => {
    const { revision, document } = await read(url())
    change(document)
    await send(url(), { request_id: crypto.randomUUID(), expected_revision: revision, document }, 'PUT')
    return read(url())
  }
  const prompt = text => ({ segments: [{ id: crypto.randomUUID(), kind: 'text', text }] })
  const initial = await read(controls)
  const expected = []
  const calls = async () => {
    const state = await read(controls)
    for (const key of ['analysis_calls', 'direction_calls', 'calls', 'check_calls', 'video_cancellations'])
      assert.deepEqual(state[key], initial[key])
    assert.deepEqual(state.media_calls.map(row => row.body.prompt), expected)
    if (dynamic) assert.deepEqual(state.media_calls, expected.map(prompt => ({ path: '/ent/v2/text2video',
      body: { model: 'viduq2', prompt, aspect_ratio: '16:9', duration: 8, resolution: '720p' } })))
    assert.equal(state.video_posts.length, expected.length)
    if (expected.length) {
      assert.equal(state.video_queries.length, expected.length)
      assert.equal(state.video_downloads.length, expected.length)
    }
  }
  await calls()
  console.log('准备', initial.analysis_calls.length, initial.direction_calls?.length)
  const make = async (url, card_id, text, color, row, positionId = row?.position_ids[0]) => {
    execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'color=' + color + ':s=128x128:r=10:d=' + (usage && row ? 5 : 8), '-c:v', 'libx264', movie])
    const before = (await read(url('/runtime'))).runs
    let receipt
    if (row) {
      const editor = await openCanvasCard(page, card_id)
      const preview = dynamic && page.waitForResponse(r => r.url().includes('/precheck?'))
      await editor.getByRole('button', { name: '预检运行', exact: true }).click()
      if (preview) {
        const { input } = (await (await preview).json()).data
        assert.equal(input.text, text)
        assert.deepEqual(input.media, [])
      }
      const dialog = page.getByRole('dialog', { name: '运行预检' })
      assert.ok((await dialog.innerText()).includes(text))
      await calls()
      const pending = page.waitForResponse(r => r.request().method() === 'POST' && new URL(r.url()).pathname.endsWith('/runs'))
      await dialog.getByRole('button', { name: /^(?:仍然)?生成视频$/ }).click()
      const response = await pending
      assert.ok(response.ok(), await response.text())
      receipt = (await response.json()).data
      assert.equal(receipt.production.shot_card_id, row.card_id)
      assert.equal(receipt.production.position_id, positionId)
    } else {
      const { preview_token } = await send(url('/precheck'), { card_id })
      receipt = await send(url('/runs'), { request_id: crypto.randomUUID(), preview_token })
    }
    expected.push(text)
    for (let attempt = 0; attempt < 120; attempt++) {
      const runs = (await read(url('/runtime'))).runs
      const run = runs.find(r => r.id === receipt.run_id)
      if (run?.lifecycle === 'finished') {
        assert.equal(runs.length, before.length + 1)
        assert.deepEqual(run.nodes.map(n => [n.card_id, n.status]), [[card_id, 'succeeded']])
        if (dynamic) assert.equal(run.nodes[0].basis.input.text, text)
        const file_id = run.nodes[0].outputs[0].file_id
        const download = await reader.request.get(studio + '/files/' + file_id + '/download')
        assert.deepEqual(await download.body(), await readFile(movie))
        await calls()
        console.log(text, card_id, run.id, file_id)
        return { run_id: run.id, card_id, file_id, modality: 'video', position: 0 }
      }
      await page.waitForTimeout(200)
    }
    assert.fail(receipt.run_id)
  }
  if (dynamic) {
    const { verifyLighting } = await import('./dynamicProduction.mjs')
    return verifyLighting({ page, list, click, base, target, plan, update, send, read, endpoint, save, calls, make, names, keys })
  }
  if (external || cancellation || publication) {
    if (ownership) console.log('天亮生成一次，固定下游首帧。三次重做时转移、解除、撤镜，均仅历史，禁止自动续做或改选')
    else if (publication) console.log('图片和视频各三次，移动改名、改后恢复均发布，换料仅历史，不自动选片或续做')
    else if (cancellation) console.log('保留天亮原件和选片，重做取消后迟到，开门排队撤销，关门正常完成。另验确认和未知，不重发。')
    else console.log('交付零调用，天亮查回，开门未知，停止后仅明确授权再发一次，原请求保留')
    await page.goto(list)
    await click(base.name)
    const first = await deliver(1, true)
    await calls()
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=blue:s=128x128:r=10:d=8', '-c:v', 'libx264', movie])
    if (publication) {
      const { verifyPublication } = await import('./verifyPublication.mjs')
      return verifyPublication({ ownership, page, device, first, b: endpoint(first.canvas_id), read, send, save, controls, reader, studio, movie, api })
    }
    if (cancellation) {
      const { verifyCancellation } = await import('./verifyCancellation.mjs')
      return verifyCancellation({ page, first, b: endpoint(first.canvas_id), read, send, save, click, controls, reader, studio, movie, api })
    }
    const { verifyExternal } = await import('./externalUnknown.mjs')
    return verifyExternal({ page, first, b: endpoint(first.canvas_id), read, click, controls, reader, studio, movie })
  }
  const trial = await send(path + '/canvases' + query + '&request_id=' + crypto.randomUUID(), {})
  const a = endpoint(trial.id)
  await send(path + '/canvases/' + trial.id + '/name' + query, { expected_revision: (await read(a())).revision, name: '独立试拍' }, 'PATCH')
  const experiment = { id: 'rain', type: 'model.video', model_id, config: { seconds: 8, resolution: '720p', ratio: '16:9' }, prompt: prompt('雨夜') }
  const original = await save(a, doc => doc.cards.push(experiment))
  const trialPick = await make(a, 'rain', '雨夜', 'blue')
  const blue = await readFile(movie)
  const history = await read(a('/runtime'))
  await page.goto(list)
  await click(base.name)
  async function deliver(scene, first) {
    await page.getByLabel('本次工作第 ' + scene + ' 场', { exact: true }).check({ timeout: 5000 })
    await page.getByLabel('拟交付第 ' + scene + ' 场', { exact: true }).check({ timeout: 5000 })
    const tasks = api + '/api/v1/film/tasks'
    const baseline = await read(tasks)
    if (first && !selection) await page.getByLabel('纳入第 2 镜', { exact: true }).uncheck({ timeout: 5000 })
    const pending = page.waitForResponse(r => r.url().includes(first ? '/first-delivery?' : '/add-shots?'))
    await click(first ? '交付并打开新画布' : '加入原画布')
    const response = await pending
    assert.ok(response.ok(), await response.text())
    const receipt = (await response.json()).data
    console.log(receipt)
    if (!first) {
      const url = endpoint(receipt.canvas_id)
      const snapshot = await read(url())
      assert.deepEqual(await send(target + '/add-shots' + query, response.request().postDataJSON()), receipt)
      assert.deepEqual(await read(url()), snapshot)
      await click('返回画布列表')
    }
    assert.deepEqual(await read(tasks), baseline)
    return receipt
  }
  const first = await deliver(1, true)
  if (restart) {
    const { workerRestart } = await import('./workerRestart.mjs')
    return workerRestart({ page, first, b: endpoint(first.canvas_id), list, read, send, calls, controls,
      studio, api, movie, blue, a, original, history })
  }
  if (lostRuns) {
    const { recoverRuns } = await import('./recoverRuns.mjs')
    return recoverRuns({ page, first, b: endpoint(first.canvas_id), list, save, read, click, calls, controls,
      studio, blue, a, original, history })
  }
  if (usage) {
    const { verifyUsage } = await import('./verifyUsage.mjs')
    return verifyUsage({ page, first, b: endpoint(first.canvas_id), list, save, read, click, calls, controls, make, a, history, api })
  }
  if (queueFile) {
    const { verifyQueueFile } = await import('./verifyQueueFile.mjs')
    return verifyQueueFile({ targetExit, page, first, b: endpoint(first.canvas_id), list, save, read, send, click, calls, controls, a, original, history, studio, reader, api, movie })
  }
  if (queue) {
    const { verifyQueue } = await import('./verifyQueue.mjs')
    return verifyQueue({ page, first, b: endpoint(first.canvas_id), list, save, read, send, click, calls, controls, a, original, history, studio, reader, api, movie })
  }
  if (subset) {
    const { verifySubset } = await import('./verifySubset.mjs')
    return verifySubset({ page, first, b: endpoint(first.canvas_id), list, save, read, send, click, calls, controls, a, original, history })
  }
  if (selection) {
    const { verifySelection } = await import('./verifySelection.mjs')
    return verifySelection({ page, first, b: endpoint(first.canvas_id), list, save, read, click, calls, controls, studio, trialPick, a, original, history })
  }
  assert.deepEqual(first.omitted.map(r => r.shot_id), [keys[1], keys[3]])
  const b = endpoint(first.canvas_id)
  const rows = []
  const picks = []
  const open = async (name, key) => {
    await page.goto(list)
    await page.getByRole('region', { name: '已有画布' }).getByRole('link', { name, exact: true }).click()
    await page.waitForURL('**/canvases/' + key)
  }
  const shoot = async (receipt, indices) => {
    assert.equal(receipt.canvas_id, first.canvas_id)
    assert.deepEqual(receipt.added.map(r => r.shot_id), indices.map(i => keys[i]))
    for (const [offset, i] of indices.entries()) {
      const row = rows[i] = receipt.added[offset]
      assert.deepEqual(row.position_ids, ['segment' + i])
      const { document } = await read(b())
      const shot = document.cards.find(c => c.id === row.card_id)
      const [link] = shot.productions
      assert.equal(link.position_id, row.position_ids[0])
      await open(base.name, first.canvas_id)
      picks[i] = await make(b, link.model_card_id, names[i], ['red', 'yellow', 'lime', 'magenta'][i], row)
      await page.goto(list)
      await save(b, doc => {
        doc.cards.find(c => c.id === row.card_id).production_positions[0].selection = picks[i]
      })
    }
  }
  await calls()
  await shoot(first, [0, 2])
  await save(b, doc => {
    doc.cards.find(c => c.id === first.card_id).visible_result = { text: '手改晨光' }
    doc.cards.push({ ...experiment, id: 'extra', prompt: prompt('额外试验') },
      { id: 'manual', type: 'direction.shot', name: '手工补镜', visible_result: { text: '回望' } })
  })
  const additions = []
  for (const [scene, i] of [[1, 1], [2, 3]]) {
    const before = await read(b())
    const runs = (await read(b('/runtime'))).runs
    await page.goto(list)
    await page.getByRole('region', { name: '已有画布' }).getByRole('button', { name: '拍摄设计' }).click()
    const receipt = await deliver(scene, false)
    additions.push(receipt)
    const after = await read(b())
    assert.equal(after.revision, before.revision + 1)
    assert.deepEqual(after.document.cards.slice(0, before.document.cards.length), before.document.cards)
    for (const [key, basis] of Object.entries(before.document.fixed_source.shot_basis))
      assert.deepEqual(after.document.fixed_source.shot_basis[key], basis)
    assert.deepEqual((await read(b('/runtime'))).runs, runs)
    assert.deepEqual(await read(target), { ...plan, first_delivery: first, additions })
    await calls()
    await shoot(receipt, [i])
  }

  // 补交追加镜头。导演正式调序，手工补镜留在末尾，不借临时播放顺序改变画布。
  const arranged = await save(b, doc => {
    const shots = rows.map(row => doc.cards.find(c => c.id === row.card_id))
    shots.push(doc.cards.find(c => c.id === 'manual'))
    doc.cards = doc.cards.map(c => c.type === 'direction.shot' ? shots.shift() : c)
  })
  assert.deepEqual(arranged.document.cards.filter(c => c.type === 'direction.shot').map(c => c.id),
    [...rows.map(r => r.card_id), 'manual'])
  await open('独立试拍', trial.id)
  await page.locator('[data-card-id="rain"]').waitFor()
  const download = await reader.request.get(studio + '/files/' + trialPick.file_id + '/download')
  assert.deepEqual(await download.body(), blue)
  assert.deepEqual(await read(a()), original)
  assert.deepEqual((await read(a('/runtime'))).runs, history.runs)
  await open(base.name, first.canvas_id)
  await click('画布成果')
  await click('设计预览')
  await click('全画布')
  await click('正式连播')
  const player = page.getByRole('region', { name: '实际成果' })
  for (const [i, pick] of picks.entries()) {
    if (i) await player.getByRole('button', { name: '下一镜', exact: true }).click()
    await player.locator('strong').filter({ hasText: pick.card_id }).waitFor({ timeout: 4000 })
    await page.waitForFunction(file => {
      const video = document.querySelector('[aria-label="实际成果"] video')
      return video?.src.includes(file) && video.readyState >= 2
    }, pick.file_id, { timeout: 5000 })
  }
  await player.getByRole('button', { name: '下一镜', exact: true }).click()
  await player.locator('strong').filter({ hasText: /手工补镜.*未选片/ }).waitFor({ timeout: 4000 })
  await calls()
  assert.deepEqual(await read(b()), arranged)
  assert.deepEqual(await read(target), { ...plan, first_delivery: first, additions })
  console.log('独立', trial.id, '配对', first.canvas_id, arranged.revision, expected)
}
