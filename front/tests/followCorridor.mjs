import { verifySelectedOriginal } from './selectedOriginal.mjs'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { manualHandoff } from './manualHandoff.mjs'
import { verifyHistoryCheck } from './historyCheck.mjs'
import { verifyOptimization } from './optimizeCheck.mjs'
import { openCanvasCard, closeCanvasDetails } from './generationCanvasWorkbench.browser-helpers.mjs'

const selection = run => ({
  card_id: run.nodes[0].card_id, run_id: run.id, file_id: run.nodes[0].outputs[0].file_id, modality: 'video', position: 0,
})

// 从普通参考切换到人工首帧，保留同一首交镜头、位置与已经发布的两段。
export async function followCorridor(context) {
  const { page, b, read, save, videoOwners, shot, detail } = context
  const [front, rear] = videoOwners.map(owner => owner.model_card_id)
  const { runs } = await read(b('/runtime'))
  assert.equal(runs.length, 3)
  const first = runs.find(run => run.nodes[0].card_id === front)
  const draft = await read(b())
  const target = draft.document.cards.find(card => card.id === rear)
  const old = await read(b('/precheck'), { card_id: rear })
  assert.equal(old.input.video_media.frames.first, null)
  assert.equal(old.input.video_media.reference_images.length, 1)
  target.input_bindings = []
  target.prompt.segments = target.prompt.segments.slice(0, 1)
  await save(b, draft)
  const stale = await page.request.post(b('/runs'), { data: { request_id: crypto.randomUUID(), preview_token: old.preview_token } })
  assert.equal(stale.status(), 409)
  const plan = await read(detail)
  const { receipts } = context
  const corridor = { receipts, finish: args => finish({ ...context, ...args, front, rear, receipts }) }
  await manualHandoff({ ...context, corridor, frameVersions: true, rear, made: selection(first), node: first.nodes[0],
    shotName: draft.document.display_titles['card:' + shot.id] || shot.name })
  assert.deepEqual(await read(detail), plan)
}

async function finish(context) {
  const { page, read, b, save, generate, path, ffmpeg, rear, front, image, check, controls, versions, runtime } = context
  const publish = async (id, color) => {
    ffmpeg('-y', '-f', 'lavfi', '-i', 'color=' + color + ':s=160x160:r=10:d=' + (id === rear ? 5 : 8), '-c:v', 'libx264', path)
    return selection(await generate(id))
  }
  assert.equal(check.input.text, '转身翻窗')
  assert.deepEqual(check.input.media.map(item => item.file_id), [check.input.video_media.frames.first.file_id])
  const joined = await publish(rear, 'white')
  const { path: route, body } = (await read(controls)).media_calls.at(-1)
  assert.equal(route, '/ent/v2/img2video')
  const { images, ...params } = body
  assert.deepEqual(params, { model: 'viduq3-turbo', prompt: '转身翻窗', duration: 5, resolution: '720p' })
  assert.equal(images.length, 1)
  assert.deepEqual(Buffer.from(images[0].split(',')[1], 'base64'), image)
  const draft = await read(b())
  const { cards, edges, input_order } = draft.document
  cards.push({ id: 'check', type: 'review.check', check_model_id: 'view', enabled_categories: ['requirements'],
    acceptance_requirements: [{ id: 'judgment-0', content: '第三次落手前保持背身', stage: 'post' }] })
  edges.push({ id: 'check-video', source_card: front, source_port: 'check_basis', target_card: 'check', target_port: 'check_basis' })
  input_order.check = { check_basis: ['check-video'] }
  await save(b, draft)
  versions.push(await publish(front, 'yellow'))
  const history = await verifyHistoryCheck({ ...context, corridor: true })
  versions.push(await publish(front, 'magenta'))
  assert.equal((await runtime()).current_outputs[front][0].file_id, versions[4].file_id)
  await optimizeAndExport({ ...context, joined, history })
}

// 历史内容卡只用于核实第二版。对仍有生成正文的第五版另行授权验收和建议。
async function optimizeAndExport(context) {
  const { b, read, save, runtime, page, controls, versions, history, front, joined, api, list, receipt, check, image,
    download, receipts, shot, studio, rear } = context
  const draft = await read(b())
  const { cards, edges, input_order } = draft.document
  cards.push({ ...cards.find(card => card.id === 'check'), id: 'current' })
  edges.push({ id: 'current-video', source_card: front, source_port: 'check_basis', target_card: 'current', target_port: 'check_basis' })
  input_order.current = { check_basis: ['current-video'] }
  await save(b, draft)
  const reports = () => read(b('/checks/current/reports'))
  const button = name => page.getByRole('button', { name, exact: true })
  await page.reload()
  await openCanvasCard(page, 'current')
  await page.getByRole('tab', { name: '产物验收' }).click()
  await button('检查所选产物').click()
  for (let i = 0; i < 100 && !(await reports())[0]?.results.length; i++) await page.waitForTimeout(200)
  const [report] = await reports()
  assert.equal(report.product.file_id, versions[4].file_id)
  assert.equal(report.product.run_id, versions[4].run_id)
  assert.equal(report.results[0].outcome, 'nonconforming')
  assert.match(report.results[0].suggestion, /转身提示/)
  const calls = await read(controls)
  assert.equal(calls.check_calls.length, 2)
  assert.equal(calls.check_calls[1].pixels.length, 1)
  const [[r, g, blue]] = calls.check_calls[1].pixels
  assert.ok(r > 230 && g < 20 && blue > 230)
  assert.deepEqual(calls.media_calls[8], calls.media_calls[2])
  assert.equal(calls.media_calls.length, 9)
  for (const key of ['video_posts', 'video_queries', 'video_downloads']) assert.equal(calls[key].length, 8)
  const tasks = () => read(api + '/api/v1/film/tasks')
  const baseline = await tasks()
  const state = await runtime()
  assert.equal(state.runs.length, 8)
  assert.equal(baseline.items.length, 12)
  assert.ok(baseline.items.every(task => task.status === 'succeeded'))
  const originals = new Map()
  for (const run of state.runs) {
    const item = selection(run)
    originals.set(item.file_id, await download(item.file_id))
  }
  assert.equal(originals.size, 8)
  if (process.argv.includes('--assistant-corridor')) {
    await openCanvasCard(page, rear)
    await closeCanvasDetails(page)
    await button('打开画布助手').click()
    const assistant = page.getByRole('complementary', { name: '画布助手' })
    const record = assistant.getByRole('button', { name: '查看选中卡运行 · ' + joined.run_id }).locator('..')
    await record.filter({ hasText: joined.file_id }).waitFor()
    const task = state.runs.find(run => run.id === joined.run_id).nodes[0].task_id
    assert.ok((await record.innerText()).includes(task))
    assert.ok(baseline.items.some(item => item.task_id === task))
    console.log('助手查回后段', joined.run_id, task, joined.file_id)
    await assistant.getByRole('button', { name: '关闭画布助手' }).click()
  }
  await verifyOptimization({ page, b, read, reports, report, target: front, checkId: 'current' })
  await page.reload()
  await button('画布成果').click()
  await button('镜头选片').click()
  await button('试看 · ' + joined.file_id.slice(0, 8)).locator('xpath=..').getByRole('button', { name: /^选用 / }).click()
  await page.getByRole('status', { name: '画布保存状态' }).filter({ hasText: '已保存' }).waitFor()
  const saved = await read(b())
  const picks = [versions[1], joined]
  const positions = saved.document.cards.find(card => card.id === shot.id).production_positions.filter(p => p.purpose === 'segment')
  assert.deepEqual(positions.map(p => p.selection), picks)
  const fixed = check.input.video_media.frames.first.file_id
  assert.equal(saved.document.cards.find(card => card.file_id === fixed).frame_origin.source_file_id, versions[2].file_id)
  await page.goto(list)
  await page.locator('a.chapter-canvas-open[href$="/canvases/' + receipt.canvas_id + '"]').click()
  await button('画布成果').click()
  await button('原件交接').click()
  await button('核对原件').click()
  const files = button('下载原件')
  await files.first().waitFor()
  assert.equal(await files.count(), 2)
  for (const [index, pick] of picks.entries()) {
    const [file] = await Promise.all([page.waitForEvent('download'), files.nth(index).click()])
    assert.deepEqual(await readFile(await file.path()), originals.get(pick.file_id))
  }
  await page.reload()
  assert.deepEqual(await read(b()), saved)
  assert.deepEqual(await reports(), [report])
  // 验收卡同时返回同目标报告和本卡历史。
  assert.deepEqual(await read(b('/checks/check/reports')), [report, history])
  assert.deepEqual((await runtime()).runs, state.runs)
  assert.equal((await runtime()).current_outputs[rear][0].file_id, joined.file_id)
  assert.deepEqual(await download(fixed), image)
  assert.equal(receipts.length, 8)
  for (const { command, receipt } of receipts) assert.deepEqual(await read(b('/run-receipt'), command), receipt)
  // 历史版本仍属于本画布。当前使用另按正式输出和选片核对。
  const catalog = await read(b('/files'))
  for (const [id, bytes] of originals) {
    assert.deepEqual(await download(id), bytes)
    const source = state.runs.find(run => selection(run).file_id === id).nodes[0].card_id
    assert.ok(catalog.items.find(item => item.file_id === id)?.sources.some(row => row.card_id === source))
    const usage = (await read(studio + '/files/' + id)).canvas_locations
    assert.equal(usage.some(row => row.canvas_id === receipt.canvas_id && row.kind === 'current_output'),
      [versions[4].file_id, joined.file_id].includes(id) || ![front, rear].includes(source))
    if (picks.some(pick => pick.file_id === id)) {
      assert.ok(usage.some(row => row.card_id === shot.id))
      await verifySelectedOriginal(context, receipt.canvas_id, id)
    }
  }
  const compact = process.argv.includes('--narrow-production')
  if (compact || process.argv.includes('--desktop-production')) {
    const { matrix } = await import('./productionMatrix.mjs')
    await matrix({ ...context, picks, fixed, originals, compact },
      compact ? [[375, 768], [683, 384], [768, 800], [390, 844], [767, 800]] : undefined)
    assert.deepEqual((await runtime()).runs, state.runs)
    assert.deepEqual(await reports(), [report])
    assert.deepEqual(await read(b('/checks/check/reports')), [report, history])
  }
  assert.deepEqual(await tasks(), baseline)
  const final = await read(controls)
  for (const key of ['calls', 'analysis_calls', 'direction_calls', 'check_calls', 'media_calls', 'video_posts',
    'video_queries', 'video_downloads', 'video_cancellations']) assert.deepEqual(final[key], calls[key])
  console.log('走廊重开', saved.id, saved.revision, versions, picks, history.id, report.id, baseline.items.map(t => [t.task_id, t.status]))
}
