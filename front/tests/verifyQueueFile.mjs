import { execFileSync } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'

export async function verifyQueueFile({ queueRace, takeoverFile, archiveFile, cancelFile, recovery, targetExit, page, first, b, list, save, read, send, click, calls, controls, a, original, history, studio, reader, api, movie }) {
  console.log('保留雨夜，天亮占槽，开门仅用红图，关门取消勾选。撤去两图后只保护红图，不补发。')
  if (targetExit) console.log('开门停止后才收编号，天亮重做待核实时收编号再取消，关门撤镜并确认取消后移除生成卡。旧结果不发布、不改选片。')
  await calls()
  const initial = await read(controls)
  const { document } = await read(b())
  const names = ['天亮', '开门', '关门']
  const files = studio + '/files/'
  const project_id = 'canvas-project'
  const upload = async color => {
    const buffer = execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=' + color + ':s=128x128', '-frames:v', '1', '-f', 'image2pipe', '-c:v', 'png', 'pipe:1'])
    const result = await reader.request.post(files + 'upload', { multipart: { project_id,
      file: { name: color + '.png', mimeType: 'image/png', buffer } } })
    assert.ok(result.ok(), await result.text())
    const { id } = (await result.json()).data
    assert.equal((await read(files + id)).deletion_project_id, project_id)
    return { id, buffer, color }
  }
  const red = await upload('red')
  const blue = await upload('blue')
  const batch = process.argv.includes('--batch-input')
  const confirmed = async ({ id }) => {
    const url = files + id + '?project_id=' + project_id
    if (!batch) return url
    const detail = await read(files + id)
    assert.ok(detail.batch_revision)
    return url + '&batch_revision=' + detail.batch_revision
  }
  const redDelete = await confirmed(red)
  const blueDelete = await confirmed(blue)
  if (batch) {
    const { verifyImageChanges } = await import('./batchChanges.mjs')
    await verifyImageChanges({ studio, read, send, upload, confirmed, reader, project_id, b, save })
  }
  const ids = []
  const prepared = await save(b, doc => {
    for (const [i, row] of first.added.entries()) {
      const target = doc.cards.find(c => c.id === row.card_id).productions[0].model_card_id
      ids.push(target)
      doc.display_titles = { ...doc.display_titles, ['card:' + target]: names[i] }
      if (!i) continue
      const { id, color } = i === 1 ? red : blue
      doc.cards.push({ id: color, type: 'content.image', file_id: id })
      doc.cards.find(c => c.id === target).input_bindings = [{ id: 'frame' + i, input_port: 'first_frame',
        source: { canvas_id: first.canvas_id, card_id: color, port_id: 'image', position: 0 } }]
      doc.input_order = { ...doc.input_order, [target]: { first_frame: ['edge' + i] } }
      doc.edges.push({ id: 'edge' + i, source_card: color, source_port: 'image', target_card: target, target_port: 'first_frame' })
    }
  })
  const runs = async () => (await read(b('/runtime'))).runs
  const wait = async fn => {
    for (let i = 0; i < 150; i++) {
      if (await fn()) return
      await page.waitForTimeout(200)
    }
    assert.fail(String(fn))
  }
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(list)
  await page.getByRole('region', { name: '已有画布' }).getByRole('link', { name: '分批准备', exact: true }).click()
  const panel = page.getByRole('complementary', { name: '生成控制' })
  if (!await panel.isVisible()) await click('生成控制')
  for (const [i, name] of names.entries()) {
    const button = panel.getByRole('button', { name: '镜头 ' + (i + 1), exact: true })
    if (await button.getAttribute('aria-expanded', { timeout: 5000 }) === 'false') await button.click()
    const check = panel.getByRole('checkbox', { name: '选择' + name, exact: true })
    await check.check({ timeout: 5000 })
    if (i > 0) await check.uncheck()
  }
  await click('核对本次生成')
  await panel.getByText('费用未知', { exact: true }).waitFor({ timeout: 5000 })
  assert.match(await panel.innerText(), /可提交.*1 次.*1 个视频.*8 秒/)
  assert.deepEqual(await runs(), [])
  await calls()
  await send(controls, { media_hold: true, media_hold_prompts: ['开门'], media_cancel_reply: 'accepted' })
  const pending = page.waitForResponse(response => response.url().includes('/run-selection?'))
  await click('确认生成就绪项')
  const response = await pending
  const commands = response.request().postDataJSON()
  const results = (await response.json()).data
  assert.deepEqual(results.map(row => row.status), ['accepted'])
  assert.deepEqual(commands.map(row => row.card_id), [ids[0]])
  // 同秒受理的任务按编号排序，先等天亮占槽再独立确认开门，固定排队次序。
  await wait(async () => (await read(controls)).media_calls.length === 2)
  const { preview_token } = await send(b('/precheck'), { card_id: ids[1] })
  const command = { request_id: crypto.randomUUID(), preview_token }
  const stale = queueRace && await send(b('/precheck'), { card_id: ids[2] })
  const compete = async () => {
    assert.ok(stale.can_run && stale.preview_token)
    const { queuedWrites } = await import('./personLockRace.mjs')
    const [receipt, blocked] = await queuedWrites('file', red.id,
      () => send(b('/runs'), command),
      () => reader.request.delete(redDelete))
    assert.equal(blocked.status(), 409)
    return receipt
  }
  const queued = queueRace ? await compete() : await send(b('/runs'), command)
  commands.push(command)
  const receipts = [results[0].receipt, queued]
  console.log(first.canvas_id, red.id, blue.id, receipts)
  assert.deepEqual(receipts.map(r => r.card_id), ids.slice(0, 2))
  for (const [i, file] of [red, blue].entries()) {
    const detail = await read(files + file.id)
    assert.deepEqual(detail.canvas_locations.map(row => row.card_id).sort(), [file.color, ids[i + 1]].sort())
  }
  const restored = await save(b, doc => Object.assign(doc, document))
  assert.deepEqual(restored.document, document)
  console.log('撤图', restored.revision)
  const inspect = async state => {
    const detail = await read(files + red.id)
    console.log(state, detail.usage_status, detail.usage_count, detail.task_locations, detail.usages.map(u => u.usage_kind))
    const [node] = (await runs()).find(run => run.id === receipts[1].run_id).nodes
    assert.equal(node.task_id, receipts[1].task_ids[0])
    assert.deepEqual(detail.usages.map(u => u.usage_kind).sort(), ['canvas_run', 'upload'])
    assert.equal(detail.usages.find(u => u.usage_kind === 'canvas_run').source_ref, first.canvas_id + ':' + node.id)
    assert.deepEqual(detail.task_locations, [{ task_id: receipts[1].task_ids[0], role: 'input', state }])
    for (const key of ['canvas_locations', 'fixed_locations', 'asset_locations', 'plan_locations', 'unverified_directing_usages'])
      assert.deepEqual(detail[key], [])
    assert.equal(detail.visible_usage_count, state === 'history' ? 0 : 1)
    assert.equal(detail.usage_count, state === 'unknown' ? null : detail.visible_usage_count)
    assert.equal(detail.usage_status, state === 'history' ? 'history' : 'in_use')
    if (archiveFile) assert.equal(detail.history_eligibility, state === 'history' ? 'eligible' : 'retain')
    assert.equal(detail.can_request_deletion, state === 'history')
    assert.equal(detail.deletion_project_id, state === 'history' ? project_id : null)
    const remove = files + red.id + '/projects/' + project_id + '?request_id=' + crypto.randomUUID()
    for (const url of [remove, files + red.id + '?project_id=' + project_id]) {
      assert.equal((await reader.request.delete(url)).status(), 409)
    }
    assert.deepEqual(await (await reader.request.get(files + red.id + '/download')).body(), red.buffer)
    const retained = await read(files + red.id)
    assert.deepEqual(Object.keys(retained.projects), [project_id])
    assert.equal(retained.deletion_status, null)
    const unused = await read(files + blue.id)
    assert.equal(unused.usage_count, 0)
    assert.equal(unused.usage_status, 'unused')
    assert.deepEqual(unused.usages.map(u => u.usage_kind), ['upload'])
    assert.deepEqual(unused.task_locations, [])
    assert.equal(unused.deletion_project_id, project_id)
  }
  // 撤卡后独立重读交付目标，排除首帧仍被保存或选片持有的情况。
  const target = (await read(b())).document
  assert.deepEqual(target, document)
  for (const file of [red, blue]) assert.ok(!JSON.stringify(target).includes(file.id))
  await inspect('queued')
  if (batch) assert.equal((await reader.request.delete(redDelete)).status(), 409)
  assert.deepEqual((await read(controls)).media_calls.map(c => c.body.prompt), ['雨夜', '天亮'])
  if (cancelFile) {
    const status = () => read(api + '/api/v1/film/tasks/' + queued.task_ids[0] + '/status')
    const node = async () => (await runs()).find(r => r.id === queued.run_id).nodes[0]
    await send(controls, { media_hold: false, media_hold_prompts: [], media_submit_reply: 'hold',
      media_cancel_reply: cancelFile, media_poll_reply: 'hold_cancelled' })
    await wait(async () => (await read(controls)).media_calls.length === 3)
    await send(b('/runs/' + queued.run_id + '/cancel'), undefined, 'POST')
    assert.ok((await status()).cancel_requested)
    assert.deepEqual((await read(controls)).video_cancellations, initial.video_cancellations)
    await inspect('running')
    await send(controls, { media_hold: false })
    if (cancelFile === 'accepted') {
      await wait(async () => (await status()).remote_cancellation === 'accepted')
      assert.equal((await node()).stage, 'cancelling')
      await inspect('running')
      await send(controls, { media_poll_reply: 'success' })
    }
    await wait(async () => (await node()).status === 'cancelled')
    console.log(cancelFile, (await status()).remote_cancellation, (await node()).error_message)
    assert.equal((await status()).remote_cancellation, cancelFile === 'accepted' ? 'unconfirmed' : 'confirmed')
    if (cancelFile === 'accepted') assert.match((await node()).error_message, /远端生成已完成/)
  } else if (archiveFile) {
    await send(controls, { media_hold: false })
    await wait(async () => (await read(controls)).video_queries.some(q => q.includes('held-video-3')))
    await wait(async () => (await runs()).find(r => r.id === receipts[0].run_id).lifecycle === 'finished')
    await send(controls, { media_hold_prompts: [], hold_download: true, pause_publication: true })
    await wait(async () => (await read(controls)).video_downloads.length === 3)
    const result = () => read(api + '/api/v1/film/tasks/' + queued.task_ids[0] + '/result')
    const downloading = await result()
    console.log('下载', downloading.stage)
    assert.equal(downloading.stage, 'saving')
    assert.deepEqual(downloading.outputs, [])
    await inspect('pending')
    assert.deepEqual((await result()).outputs, [])
    const inventory = async () => (await read(studio + '/files?project_id=' + project_id)).items.map(row => row.id).sort()
    const before = takeoverFile && await inventory()
    const restartSaving = async count => {
      await send(controls, { restart_worker: true, pause_worker: true })
      await wait(async () => (await read(controls)).restarts === count)
      await send(controls, { pause_worker: false })
    }
    await send(controls, { hold_download: false, fail_media_upload: takeoverFile, media_upload_loss: takeoverFile })
    if (takeoverFile) {
      for (const [i, fault] of ['upload', 'save'].entries()) {
        await wait(async () => (await read(controls)).archive_faults.length > i)
        assert.equal((await read(controls)).archive_faults[i], fault)
        assert.deepEqual((await result()).outputs, [])
        assert.deepEqual(await inventory(), before)
        await inspect('pending')
        await restartSaving(i + 1)
      }
    }
    await wait(async () => (await read(controls)).archive_faults.includes('publish'))
    const saving = await result()
    assert.equal(saving.stage, 'saving')
    assert.equal(saving.outputs.length, 1)
    const file = saving.outputs[0].file_id
    const verify = async state => {
      const detail = await read(files + file)
      console.log(state, file, detail.task_locations, detail.canvas_locations)
      assert.deepEqual(detail.task_locations, [{ task_id: queued.task_ids[0], role: 'output', state }])
      assert.deepEqual(detail.canvas_locations, [])
      assert.equal(detail.usage_status, state === 'pending' ? 'in_use' : 'history')
      assert.equal(detail.history_eligibility, state === 'pending' ? 'retain' : 'eligible')
      assert.equal(detail.can_request_deletion, state === 'history')
      assert.equal((await reader.request.delete(files + file + '?project_id=' + project_id)).status(), 409)
      assert.deepEqual(await (await reader.request.get(files + file + '/download')).body(), await readFile(movie))
    }
    await inspect('pending')
    await verify('pending')
    if (takeoverFile) await restartSaving(3)
    else await send(controls, { pause_worker: false })
    await wait(async () => (await runs()).every(r => r.lifecycle === 'finished'))
    assert.equal((await result()).outputs[0].file_id, file)
    // 开门受理后首帧已撤，结果只进历史。天亮的生成条件未变，成为当前输出。
    assert.equal((await result()).outputs[0].delivery_reason, 'canvas_history')
    await verify('history')
    if (takeoverFile) {
      assert.deepEqual(await inventory(), [...before, file].sort())
      const detail = await read(files + file)
      console.log('接管', before, file, detail.usages, detail.size_bytes)
      assert.equal(detail.size_bytes, (await readFile(movie)).length)
      assert.deepEqual(Object.keys(detail.projects), [project_id])
      assert.deepEqual(detail.usages.map(u => u.usage_kind).sort(), ['canvas_history', 'generated'])
      const run = (await runs()).find(row => row.id === queued.run_id)
      assert.equal(detail.usages.find(u => u.usage_kind === 'canvas_history').source_ref,
        first.canvas_id + ':' + run.nodes[0].id + ':0')
      assert.deepEqual((await read(controls)).archive_faults, ['upload', 'save', 'publish'])
    }
  } else if (recovery) {
    const { verifyRecovery } = await import('./verifyRecovery.mjs')
    await verifyRecovery({ ...recovery, b, studio, reader, read, send, controls, wait, inspect, page, runs,
      receipt: queued, command, document })
  } else if (targetExit) {
    await send(controls, { media_hold: false, media_submit_reply: 'hold' })
    await wait(async () => (await read(controls)).media_calls.length === 3)
    await wait(async () => (await runs()).find(r => r.id === receipts[0].run_id).lifecycle === 'finished')
    await send(controls, { restart_worker: 'takeover_submit' })
    const receipt = receipts[1]
    const node = async () => (await runs()).find(r => r.id === receipt.run_id).nodes[0]
    await wait(async () => (await node()).stage === 'submission_unknown')
    await inspect('unknown')
    await send(b('/runs/' + receipt.run_id + '/cancel'), undefined, 'POST')
    await wait(async () => (await node()).stage === 'tracking_stopped')
    await inspect('unknown')
    await send(controls, { media_hold: false })
    await wait(async () => (await read(controls)).late_worker_done)
    await inspect('unknown')
    assert.equal((await node()).stage, 'tracking_stopped')
    const { verifyTargetExit } = await import('./verifyTargetExit.mjs')
    await verifyTargetExit({ files, project_id, b, read, send, controls, save, ids, first, wait, api, reader, commands, receipts })
  } else {
    await send(controls, { media_hold: false })
    await wait(async () => (await read(controls)).video_queries.some(q => q.includes('held-video-3')))
    await inspect('running')
    await send(controls, { media_hold_prompts: [] })
    await wait(async () => (await runs()).every(r => r.lifecycle === 'finished'))
  }
  await page.reload()
  await inspect(targetExit ? 'unknown' : 'history')
  if (cancelFile === 'confirmed' || targetExit) {
    const preview = page.getByRole('dialog')
    await page.goto(new URL('/files?file=' + blue.id, page.url()).href)
    await preview.getByText('未使用 · 0 处', { exact: true }).waitFor()
    await page.goto(new URL('/files?file=' + red.id, page.url()).href)
    await preview.getByText(targetExit ? '使用中 · 可见位置 1 处，完整使用情况未核清' : '仅历史使用', { exact: true }).waitFor()
    if (targetExit) {
      await preview.getByText(/结果未核清，保留依赖/).waitFor()
    } else {
      await preview.getByRole('button', { name: '查看输入任务' }).click()
      const dialog = page.getByRole('dialog', { name: '任务结果' })
      await dialog.getByText('已取消', { exact: true }).waitFor()
      await dialog.getByText('用量未知 · 费用未知', { exact: true }).waitFor()
      assert.equal(await dialog.getByText(/结果序号/).count(), 0)
    }
    await inspect(targetExit ? 'unknown' : 'history')
  }
  const finished = await runs()
  assert.equal(finished.length, targetExit ? 4 : 2)
  for (const [i, receipt] of receipts.entries()) {
    const { request_id, preview_token } = commands[i]
    assert.deepEqual(await read(b('/run-receipt'), { request_id, preview_token }), receipt)
    const { nodes } = finished.find(run => run.id === receipt.run_id)
    if ((targetExit || cancelFile) && i) {
      const [node] = nodes
      assert.deepEqual([node.status, node.card_id, node.task_id], ['cancelled', receipt.card_id, receipt.task_ids[0]])
      assert.deepEqual(node.outputs, [])
      assert.ok(!node.current_output_updated)
      assert.ok((await read(api + '/api/v1/film/tasks/' + node.task_id + '/status')).cancel_requested)
      continue
    }
    assert.deepEqual(nodes.map(n => [n.status, n.card_id, n.task_id]), [['succeeded', ids[i], receipt.task_ids[0]]])
    const [node] = nodes
    const task = await read(api + '/api/v1/film/tasks/' + node.task_id + '/result')
    const file = node.outputs[0].file_id
    assert.deepEqual(task.outputs.map(o => o.file_id), [file])
    if (archiveFile && !i) {
      assert.equal(node.current_output_updated, true)
      const detail = await read(files + file)
      console.log('正式成果', file, detail.canvas_locations)
      assert.equal(detail.usage_status, 'in_use')
      assert.equal(detail.history_eligibility, 'retain')
      assert.deepEqual(detail.canvas_locations.map(row => [row.canvas_id, row.card_id, row.kind]),
        [[first.canvas_id, receipt.card_id, 'current_output']])
      assert.equal((await reader.request.delete(files + file + '?project_id=' + project_id)).status(), 409)
    }
    assert.deepEqual(await (await reader.request.get(files + file + '/download')).body(), await readFile(movie))
    if (targetExit) {
      const detail = await read(files + file)
      assert.ok(detail.canvas_locations.some(row => row.canvas_id === first.canvas_id &&
        row.card_id === ids[0] && row.kind === 'current_output'))
      assert.equal(detail.can_request_deletion, false)
      assert.equal((await reader.request.delete(files + file + '?project_id=' + project_id)).status(), 409)
      assert.equal((await read(files + file)).deletion_status, null)
      assert.deepEqual(await (await reader.request.get(files + file + '/download')).body(), await readFile(movie))
    }
    console.log(request_id, receipt.run_id, node.task_id, node.result_set_id, file)
  }
  if (queueRace) {
    const { queuedWrites } = await import('./personLockRace.mjs')
    const previous = await runs()
    const [rejected, accepted] = await queuedWrites('canvas', first.canvas_id,
      () => reader.request.post(b('/runs'), { data: { request_id: crypto.randomUUID(), preview_token: stale.preview_token } }),
      () => reader.request.delete(blueDelete))
    console.log('旧预检', rejected.status(), await rejected.text(), '删除', accepted.status())
    assert.equal(accepted.status(), 200)
    assert.equal(rejected.status(), 409)
    assert.equal((await rejected.json()).data.code, 'PREVIEW_STALE')
    assert.deepEqual(await runs(), previous)
    assert.deepEqual((await read(files + blue.id)).task_locations, [])
    assert.equal((await reader.request.get(files + blue.id + '/download')).status(), 410)
  }
  const state = await read(controls)
  console.log(state.video_queries, state.video_downloads)
  assert.deepEqual(state.media_calls.map(c => c.body.prompt), ['雨夜', '天亮', '开门', ...(targetExit ? ['天亮', '关门'] : [])])
  assert.equal(state.media_calls[1].path, '/ent/v2/text2video')
  assert.equal(state.media_calls[2].path, '/ent/v2/img2video')
  const { images } = state.media_calls[2].body
  assert.equal(images.length, 1)
  assert.deepEqual(Buffer.from(images[0].split(',')[1], 'base64'), red.buffer)
  assert.equal(state.video_posts.length, targetExit ? 7 : cancelFile ? 4 : 3)
  assert.equal(state.video_downloads.length, takeoverFile ? 4 : targetExit || cancelFile ? 2 : 3)
  for (const key of ['analysis_calls', 'direction_calls', 'calls', 'check_calls'])
    assert.deepEqual(state[key], initial[key])
  if (targetExit) {
    assert.deepEqual(state.video_cancellations, ['storyboard-video-4', 'storyboard-video-5'])
    assert.deepEqual(state.video_queries, ['', '-2', '-4', '-4', '-5'].map(s => '/ent/v2/tasks/storyboard-video' + s + '/creations'))
  } else {
    assert.deepEqual(state.video_cancellations, cancelFile ? ['storyboard-video-3'] : initial.video_cancellations)
    if (cancelFile) assert.equal(state.video_queries.filter(q => q.includes('storyboard-video-3')).length,
      cancelFile === 'accepted' ? 1 : 0)
    assert.deepEqual((await read(b())).document, document)
  }
  assert.deepEqual(await read(a()), original)
  assert.deepEqual((await read(a('/runtime'))).runs, history.runs)
  if (process.argv.includes('--delete-input')) {
    const { verifyInputDeletion } = await import('./inputDeletion.mjs')
    await verifyInputDeletion({ page, b, read, save, send, api, files, red, blue, ids, queued, prepared, controls, wait, runs, command })
  }
}
