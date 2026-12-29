import { verifySelectedOriginal } from './selectedOriginal.mjs'
import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { openCanvasCard, closeCanvasDetails } from './generationCanvasWorkbench.browser-helpers.mjs'

const prompt = text => ({ segments: [{ kind: 'text', id: crypto.randomUUID(), text }] })

// 先固定 A 的文件、选片和运行，再将首交回执绑定到事前登记的两个位置。
export async function prepareTrial({ corridor, page, device, updates, studio, path, query, plan, result, read, send, controls, api, list, fixture, continuity, manualSeven, frameVersions, archive }) {
  const endpoint = id => (suffix = '') => studio + '/generation-canvases/' + id + suffix + query
  const save = (url, { revision, document }) => send(url(), {
    request_id: crypto.randomUUID(), expected_revision: revision, document,
  }, 'PUT')
  const finish = async (url, run_id, card_id, position) => {
    for (let attempt = 0; attempt < (archive ? 260 : 120); attempt++) {
      const runs = (await read(url('/runtime'))).runs
      if (runs[0]?.lifecycle === 'finished') {
        assert.deepEqual(runs.map(r => r.id), [run_id])
        const [run] = runs
        assert.equal(run.production.position_id, position)
        assert.deepEqual(run.nodes.map(n => [n.card_id, n.status]), [[card_id, 'succeeded']])
        const [node] = run.nodes
        assert.equal(node.outputs.length, 1)
        const file_id = node.outputs[0].file_id
        const download = await page.request.get(studio + '/files/' + file_id + '/download')
        assert.deepEqual(await download.body(), await readFile(fixture + '/sample.mp4'))
        return { file_id, card_id, run_id, modality: 'video', position: 0 }
      }
      await page.waitForTimeout(200)
    }
    assert.fail('试拍未完成 ' + run_id)
  }
  const initial = await read(controls)
  assert.deepEqual(initial.media_calls, [])
  assert.deepEqual(initial.video_posts, [])
  assert.ok(initial.analysis_calls.length)
  console.log('准备', initial.analysis_calls.length, 'A 手改独立试拍一次并选片，保留待承接，B 交付前禁止其他制作')
  const { id } = await send(path + '/canvases' + query + '&request_id=' + crypto.randomUUID(), {})
  const a = endpoint(id)
  await send(path + '/canvases/' + id + '/name' + query, { expected_revision: (await read(a())).revision, name: plan.name }, 'PATCH')
  const trial = await read(a())
  assert.equal(trial.document.name, plan.name)
  trial.document.cards.push({ id: 'trial-shot', type: 'direction.shot', name: '独立手改',
    production_positions: [{ position_id: 'first', purpose: 'segment', handoff: '雨停' },
      { position_id: 'next', purpose: 'segment', start: '雨停' }],
    productions: [{ model_card_id: 'rain', position_id: 'first', role: 'segment' }] },
  { id: 'rain', type: 'model.video', model_id: 'story-video-model', config: { seconds: 8, resolution: '720p', ratio: '16:9' },
    prompt: prompt('独立试拍雨夜') })
  await save(a, trial)
  const { preview_token } = await send(a('/precheck'), { card_id: 'rain' })
  const { run_id } = await send(a('/runs'), { request_id: crypto.randomUUID(), preview_token })
  const selected = await finish(a, run_id, 'rain', 'first')
  const candidate = await read(a())
  candidate.document.cards.find(c => c.id === 'trial-shot').production_positions[0].selection = selected
  await save(a, candidate)
  const trialView = async zoom => {
    const popup = page.waitForEvent('popup')
    await page.evaluate(() => { window.open('about:blank') })
    const tab = await popup
    try {
      await tab.goto(list)
      await tab.locator('a.chapter-canvas-open[href$="/canvases/' + id + '"]').click()
      await tab.locator('[data-card-id="rain"]').waitFor()
      const world = tab.locator('.generation-world')
      const transform = () => world.evaluate(element => element.style.transform)
      if (zoom) {
        const before = await transform()
        await tab.getByRole('button', { name: '缩小', exact: true }).click()
        await tab.waitForFunction(value => document.querySelector('.generation-world').style.transform !== value, before)
      }
      return await transform()
    } finally {
      await tab.close()
    }
  }
  const viewport = process.argv.includes('--assistant-corridor') && await trialView(true)
  const original = await read(a())
  assert.deepEqual(original.document.cards.find(c => c.id === 'trial-shot').production_positions[0].selection, selected)
  const trialRuns = (await read(a('/runtime'))).runs
  const usage = await read(studio + '/files/' + selected.file_id)
  assert.ok(usage.canvas_locations.some(row => row.canvas_id === id))
  const bytes = await readFile(fixture + '/sample.mp4')
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'color=red:s=128x128:r=10:d=8', '-c:v', 'libx264', fixture + '/sample.mp4'])
  const positions = result.video_positions.map(row => row.position.position_id)
  assert.equal(new Set(positions).size, 2)
  console.log('保留 A', id, selected, '首交 B', plan.id, result.revision, result.shots[0].id, positions, corridor ? '起始图、无图前段、替身后段，再独立确认首帧，选二取三、当前四再出五，两次验收，优化停止' : '仅第一段一次视频')
  return async ({ receipt, canvas, shot, videoOwners, detail, baseline, prepared, recovery, compareEntries, raceCard }) => {
    const b = endpoint(receipt.canvas_id)
    const card = videoOwners[0].model_card_id
    const text = '门前连续跟拍，敲门三声'
    const tasks = api + '/api/v1/film/tasks'
    const passive = ['calls', 'analysis_calls', 'direction_calls', 'check_calls', 'video_cancellations']
    const media = ['media_calls', 'video_posts', 'video_queries', 'video_downloads']
    const verifyCalls = async (before, keys) => {
      const now = await read(controls)
      for (const key of keys) assert.deepEqual(now[key], before[key], key)
    }
    const verifyTrial = async () => {
      if (viewport) assert.equal(await trialView(false), viewport)
      assert.deepEqual(await read(a()), original)
      assert.deepEqual((await read(a('/runtime'))).runs, trialRuns)
      assert.deepEqual((await read(studio + '/files/' + selected.file_id)).canvas_locations, usage.canvas_locations)
      assert.deepEqual(await (await page.request.get(studio + '/files/' + selected.file_id + '/download')).body(), bytes)
    }
    const verifyIdle = async () => {
      await verifyTrial()
      assert.deepEqual((await read(b('/runtime'))).runs, [])
      assert.deepEqual(await read(tasks), baseline)
      await verifyCalls(prepared, [...passive, ...media])
    }
    assert.deepEqual(prepared.media_calls.map(c => c.body.prompt), ['独立试拍雨夜'])
    await verifyCalls(initial, passive)
    assert.equal(canvas.document.name, plan.name)
    assert.notEqual(id, receipt.canvas_id)
    assert.equal(receipt.revision, result.revision)
    assert.equal(receipt.plan_id, plan.id)
    assert.equal(receipt.basis_version, result.basis_version)
    if (corridor) {
      assert.deepEqual(receipt.added.map(row => row.card_id), [shot.id])
      await verifyIdle()
      assert.deepEqual([...receipt.added[0].position_ids].sort(), ['opening', ...positions].sort())
      return async receipts => {
        const { followCorridor } = await import('./followCorridor.mjs')
        await followCorridor({ receipts, receipt, canvas, shot, videoOwners, detail, page, studio, send, read, b, save, fixture, api, controls, list })
        await verifyTrial()
      }
    }
    assert.deepEqual(receipt.added, [{ scene_id: 'mill', shot_id: result.shots[0].id, card_id: shot.id, position_ids: positions }])
    await verifyIdle()
    await page.goto(list)
    const existing = page.getByRole('region', { name: '已有画布' })
    const design = existing.getByRole('button', { name: '拍摄设计', exact: true })
    await design.waitFor()
    assert.equal(await existing.getByRole('link', { name: plan.name, exact: true }).count(), 2)
    const draft = structuredClone(canvas)
    draft.document.cards.find(c => c.id === card).prompt = prompt(text)
    const rear = videoOwners[1].model_card_id
    if (manualSeven) {
      assert.equal(canvas.document.fixed_source.shot_basis[shot.id].incoming_bridges[positions[1]].kind, 'manual')
      assert.deepEqual(shot.production_positions.filter(p => p.purpose === 'segment').map(p => p.use_seconds), [7, 5])
      draft.document.cards.find(c => c.id === rear).prompt = prompt('保持跟拍，转身')
      execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'color=red:s=128x128:r=10:d=8',
        '-vf', 'drawbox=c=lime:t=fill:enable=between(t\\,7\\,7.4),drawbox=c=blue:t=fill:enable=gte(t\\,7.5)',
        '-c:v', 'libx264', fixture + '/sample.mp4'])
    }
    if (process.argv.includes('--review-media')) {
      draft.document.cards.find(c => c.id === shot.id).sound = { text: '设计对白：请进' }
      execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'color=red:s=128x128:r=10:d=8',
        '-f', 'lavfi', '-i', 'sine=frequency=440:duration=8', '-c:v', 'libx264', '-c:a', 'aac', fixture + '/sample.mp4'])
    }
    if (continuity) {
      // 首交之外的手工补镜与前段同角色、相邻，但没有承接或素材引用。
      const delivered = draft.document.cards.find(c => c.id === shot.id)
      const person = { participant_id: 'corridor', identity: '林渡', costume: '蓝衣' }
      delivered.participants = [...(delivered.participants ?? []), person]
      draft.document.cards.push({ id: 'adjacent', type: 'direction.shot', name: '走廊补镜',
        participants: [person], design_requirements: { continuity: '补镜独立备注' } })
      draft.document.design_requirements = { ...draft.document.design_requirements, continuity: '共同要求蓝衣' }
    }
    await save(b, draft)
    if (manualSeven) {
      const check = await read(b('/precheck'), { card_id: rear })
      console.log('未选帧', check.diagnostics)
      assert.equal(check.can_run, false)
      assert.ok(check.diagnostics.some(d => d.code === 'BRIDGE_FRAME_REQUIRED'))
    }
    const ready = await read(b())
    const open = async () => {
      await page.waitForURL('**/canvases/' + receipt.canvas_id)
      await openCanvasCard(page, shot.id)
      await closeCanvasDetails(page)
      return openCanvasCard(page, card)
    }
    await design.click()
    await page.getByRole('button', { name: '当前画布设计', exact: true }).click()
    await page.getByRole('dialog', { name: '当前画布设计' }).getByRole('button', { name: '完成' }).click()
    await open()
    await page.goto(list)
    await existing.getByRole('link', { name: '打开画布', exact: true }).click()
    if (process.argv.includes('--assistant-handoff')) {
      await page.waitForURL('**/canvases/' + receipt.canvas_id)
      await page.getByRole('button', { name: '生成控制', exact: true }).click()
      const drawer = page.getByRole('complementary', { name: '生成控制' })
      await drawer.getByRole('checkbox', { name: '选择未生成项' }).check()
      await drawer.getByRole('button', { name: '核对本次生成' }).click()
      await drawer.getByText('费用未知', { exact: true }).waitFor()
      assert.match(await drawer.innerText(), /全部安排.*2 个视频.*13 秒/)
      assert.match(await drawer.innerText(), /可提交.*1 个视频.*8 秒/)
      await verifyIdle()
      await page.reload()
    }
    const editor = await open()
    const preview = compareEntries && page.waitForResponse(r => r.url().includes('/precheck?')).then(r => r.json())
    await editor.getByRole('button', { name: '预检运行', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: '运行预检' })
    await dialog.waitFor()
    assert.ok((await dialog.innerText()).includes(text), await dialog.innerText())
    await verifyIdle()
    const accepted = page.waitForResponse(r => r.request().method() === 'POST' && new URL(r.url()).pathname.endsWith('/runs'))
    const confirm = dialog.getByRole('button', { name: /^(?:仍然)?生成视频$/ })
    const rival = raceCard && { card_id: card, request_id: crypto.randomUUID(),
      preview_token: (await read(b('/precheck'), { card_id: card })).preview_token }
    if (archive) await send(controls, { archive_interruptions: true })
    const clicks = []
    const observe = request => {
      if (request.method() === 'POST' && new URL(request.url()).pathname.endsWith('/runs')) {
        clicks.push(request.postDataJSON())
      }
    }
    if (raceCard) {
      page.on('request', observe)
      await send(controls, { media_hold: true })
      await confirm.dblclick()
    } else await confirm.click()
    const response = await accepted
    assert.ok(response.ok(), await response.text())
    const { data } = await response.json()
    const submitted = response.request().postDataJSON()
    if (recovery) assert.notEqual(data.request_id, recovery.id)
    assert.equal(data.request_id, submitted.request_id)
    assert.equal(data.card_id, card)
    assert.equal(data.canvas_id, receipt.canvas_id)
    assert.equal(data.production.shot_card_id, shot.id)
    assert.equal(data.production.position_id, positions[0])
    assert.equal(data.production.role, 'segment')
    let busy
    if (raceCard) {
      try {
        // 受控端已收到首单但尚未应答，另一会话用独立预检提交同一卡。
        for (let attempt = 0; attempt < 120; attempt++) {
          if ((await read(controls)).video_posts.length > prepared.video_posts.length) break
          await page.waitForTimeout(100)
        }
        const held = await read(controls)
        assert.equal(held.video_posts.length, prepared.video_posts.length + 1)
        assert.deepEqual(held.video_queries, prepared.video_queries)
        assert.deepEqual(clicks, [submitted])
        busy = await read(b('/run-selection'), [rival])
        assert.deepEqual(busy.map(i => [i.card_id, i.status, i.receipt]), [[card, 'busy', null]])
        assert.match(busy[0].message, /占用/)
        assert.ok(busy[0].message.includes(data.run_id))
        assert.deepEqual(await read(b('/runs'), submitted), data)
        console.log('竞争', rival.request_id, busy)
      } finally {
        page.off('request', observe)
        await send(controls, { media_hold: false })
      }
    }
    const made = await finish(b, data.run_id, card, positions[0])
    assert.notEqual(made.file_id, selected.file_id)
    const after = await read(controls)
    console.log('授权', data, made, after.media_calls, after.video_queries, after.video_downloads)
    await verifyCalls(prepared, passive)
    assert.deepEqual(after.media_calls, [...prepared.media_calls, { path: '/ent/v2/text2video',
      body: { model: 'viduq2', prompt: text, aspect_ratio: '16:9', duration: 8, resolution: '720p' } }])
    assert.equal(after.video_posts.length, prepared.video_posts.length + 1)
    assert.equal(after.video_queries.length, prepared.video_queries.length + (archive ? 3 : 1))
    assert.equal(after.video_downloads.length, prepared.video_downloads.length + (archive ? 2 : 1))
    if (archive) {
      assert.deepEqual(after.archive_faults, ['poll', 'download', 'save', 'publish'])
      assert.deepEqual(after.video_queries.slice(-3), Array(3).fill('/ent/v2/tasks/storyboard-video-2/creations'))
      assert.equal(new Set(after.video_downloads.slice(-2)).size, 1)
      console.log('原任务续收', after.archive_faults)
    }
    const runtime = await read(b('/runtime'))
    const [run] = runtime.runs
    const [node] = run.nodes
    assert.deepEqual(run.production, data.production)
    assert.deepEqual(data.task_ids, [node.task_id])
    assert.equal(node.basis.input.text, text)
    assert.ok(node.current_output_updated && node.result_set_id)
    console.log('结果集', node.result_set_id)
    await page.reload()
    const reopened = await open()
    await reopened.getByRole('region', { name: '当前正式输出', exact: true }).waitFor()
    assert.deepEqual((await read(b('/runtime'))).runs, runtime.runs)
    assert.deepEqual(await read(b('/run-receipt'), submitted), data)
    assert.deepEqual((await read(detail)).first_delivery, receipt)
    assert.deepEqual((await read(b())).document, ready.document)
    await verifyTrial()
    if (recovery) await recovery.reopen()
    await verifyCalls(after, [...passive, ...media])
    if (process.argv.includes('--after-access')) {
      await closeCanvasDetails(page)
      const { checkAfterAccess } = await import('./pairedAfterAccess.mjs')
      await checkAfterAccess({ page, b, read, send, controls, tasks, card, runtime, after, studio, made })
      await verifyCalls(after, passive)
      await verifyTrial()
      assert.deepEqual((await read(b())).document, ready.document)
      assert.deepEqual((await read(detail)).first_delivery, receipt)
      return
    }
    if (process.argv.includes('--access-check')) {
      await closeCanvasDetails(page)
      const { checkRunAccess } = await import('./pairedRunAccess.mjs')
      await checkRunAccess({ page, b, read, send, controls, tasks, card, submitted, data, runtime })
      await verifyCalls(after, [...passive, ...media])
      await verifyTrial()
      assert.deepEqual((await read(b())).document, ready.document)
      assert.deepEqual((await read(detail)).first_delivery, receipt)
      return
    }
    if (updates || process.argv.includes('--paired-playback')) {
      await closeCanvasDetails(page)
      const { pairedPlayback } = await import('./pairedPlayback.mjs')
      const before = await read(tasks)
      await pairedPlayback({ page, studio, b, read, save, shot, made, updates, device, fixture, tasks, detail, controls })
      if (updates) { await verifyCalls(after, passive); return verifyTrial() }
      assert.deepEqual(await read(tasks), before)
      assert.deepEqual((await read(b('/runtime'))).runs, runtime.runs)
      await verifyCalls(after, [...passive, ...media])
      await verifyTrial()
    }
    if (manualSeven) {
      await closeCanvasDetails(page)
      if (continuity) {
        await continuity.verify({ page, made, shot, b, read, save, controls, after, rear, detail })
        await verifyCalls(after, passive)
        return verifyTrial()
      }
      const { manualHandoff } = await import('./manualHandoff.mjs')
      const originalPlan = (process.argv.includes('--optimize-check') || process.argv.includes('--redo-check')) && await read(detail)
      await manualHandoff({ detail, page, device, frameVersions, send, api, studio, b, read, save, controls, after, rear, node, made, fixture,
        shotName: ready.document.display_titles['card:' + shot.id] || shot.name, position: positions[1] })
      if (originalPlan) assert.deepEqual(await read(detail), originalPlan)
      await verifyCalls(after, process.argv.includes('--five-versions') ? passive.filter(key => key !== 'check_calls') : passive)
      if (process.argv.includes('--delete-report')) {
        await verifySelectedOriginal({ page, read, studio }, id, selected.file_id)
      }
      await verifyTrial()
    }
    if (process.argv.includes('--review-media')) {
      await closeCanvasDetails(page)
      const { reviewMedia } = await import('./reviewMedia.mjs')
      await reviewMedia({ page, b, read, made, runtime, tasks })
      await verifyCalls(after, [...passive, ...media])
      await verifyTrial()
    }
    if (compareEntries) {
      const { compareControl } = await import('./compareControl.mjs')
      await compareControl({ page, read, endpoint: b, studio, controls, shot, canvas: ready, single: data,
        command: submitted, preview: (await preview).data, before: after })
      await verifyTrial()
    }
    if (raceCard) {
      const history = await read(b('/runtime'))
      const counts = await read(controls)
      const changed = await read(b())
      const newText = '改为仰拍，敲门两声'
      changed.document.cards.find(c => c.id === card).prompt = prompt(newText)
      await save(b, changed)
      const check = await read(b('/precheck'), { card_id: card })
      assert.equal(check.can_run, true)
      assert.equal(check.input.text, newText)
      const selection = b('/run-selection')
      for (const item of [{ ...submitted, card_id: videoOwners[1].model_card_id },
        { ...submitted, card_id: card, preview_token: check.preview_token }]) {
        const [refused] = await read(selection, [item])
        assert.equal(refused.status, 'blocked')
        assert.equal(refused.receipt, null)
        console.log('旧身份拒绝', refused)
      }
      assert.deepEqual(await read(selection, [rival]), busy)
      assert.deepEqual(await read(b('/runs'), submitted), data)
      assert.deepEqual(await read(b('/run-receipt'), submitted), data)
      const final = await read(b('/runtime'))
      assert.deepEqual(final.runs, history.runs)
      assert.deepEqual(final.current_outputs, history.current_outputs)
      assert.deepEqual((await read(b())).document, changed.document)
      await verifyCalls(counts, [...passive, ...media])
      await verifyTrial()
    }
  }
}
