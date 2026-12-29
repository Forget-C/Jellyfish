import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFile } from 'node:fs/promises'

const ffmpeg = (...args) => execFileSync('ffmpeg', ['-v', 'error', ...args])
const pixel = (bytes, time = 0) => execFileSync('ffmpeg', ['-v', 'error', '-i', 'pipe:0', '-ss', String(time),
  '-frames:v', '1', '-vf', 'scale=1:1', '-pix_fmt', 'rgb24', '-f', 'rawvideo', 'pipe:1'], { input: bytes })
const assertColor = (rgb, channel) => {
  assert.equal(rgb.length, 3)
  assert.ok(rgb.every((value, i) => i === channel ? value > 230 : value < 20), rgb.toString('hex'))
}
const duration = input => Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=duration', '-select_streams', 'v:0',
  '-of', 'csv=p=0', 'pipe:0'], { input }))

export async function manualHandoff({ detail, corridor, page, device, frameVersions, send, api, studio, b, read, save, controls, after, rear, node, made, fixture, shotName, position }) {
  await page.setViewportSize({ width: 1440, height: 1000 })
  const button = name => page.getByRole('button', { name, exact: true })
  const download = async file => (await page.request.get(studio + '/files/' + file + '/download')).body()
  const wait = async get => {
    for (let i = 0; i < 120; i++) {
      const result = await get()
      if (result) return result
      await page.waitForTimeout(200)
    }
    assert.fail('未收到选帧或生成结果')
  }
  const path = fixture + '/sample.mp4'
  const runtime = () => read(b('/runtime'))
  const generate = async (id, fail = false) => {
    const { preview_token, diagnostics } = await read(b('/precheck'), { card_id: id })
    assert.ok(preview_token, JSON.stringify(diagnostics))
    const command = { request_id: crypto.randomUUID(), preview_token }
    const receipt = await read(b('/runs'), command)
    if (corridor) {
      assert.deepEqual(await read(b('/run-receipt'), command), receipt)
      assert.equal(receipt.card_id, id)
      corridor.receipts.push({ command, receipt })
    }
    const run = await wait(async () => (await runtime()).runs.find(r => r.id === receipt.run_id && r.lifecycle === 'finished'))
    const [part] = run.nodes
    console.log('制作', id, run.id, part.task_id, part.status, part.outputs.map(o => o.file_id))
    assert.deepEqual(receipt.task_ids, [part.task_id])
    assert.equal(part.status, fail ? 'failed' : 'succeeded', part.error_message)
    if (!fail) assert.deepEqual(await download(part.outputs[0].file_id), await readFile(path))
    return run
  }
  const five = process.argv.includes('--five-versions')
  const versions = [made]
  if (frameVersions) {
    const version = async (color, format = '') => {
      ffmpeg('-y', '-f', 'lavfi', '-i', 'color=' + color + ':s=128x128:r=10:d=8' + format,
        ...(process.argv.includes('--derived-media') ? ['-f', 'lavfi', '-i', 'sine=frequency=440:duration=8', '-movflags', '+faststart'] : []),
        '-vf', 'drawbox=c=blue:t=fill:enable=gte(t\\,7.5)', '-c:v', 'libx264', path)
      return generate(made.card_id)
    }
    // 受控验收端对解码后的青色 (0,128,128) 返回不符合，其他版本沿用原样本。
    const second = corridor || process.argv.includes('--history-check') ? await version('0x007e80', ',format=yuvj420p') : await version('black')
    versions.push({ ...made, run_id: second.id, file_id: second.nodes[0].outputs[0].file_id })
    const third = await version('lime')
    node = third.nodes[0]
    made = { ...made, run_id: third.id, file_id: node.outputs[0].file_id }
    versions.push(made)
    await page.reload()
  }
  const original = await download(made.file_id)
  assert.equal(duration(original), 8)
  assertColor(pixel(original, 7.9), 2)
  const precheck = () => read(b('/precheck'), { card_id: rear })
  if (corridor) {
    const pending = await precheck()
    assert.deepEqual(pending.input.media, [])
    assert.equal(pending.input.text, '转身翻窗')
  } else assert.equal((await precheck()).can_run, false)
  const pick = async (ms, channel) => {
    const touch = process.argv.includes('--narrow-production')
    const viewport = page.viewportSize()
    if (touch) await page.setViewportSize({ width: 390, height: 844 })
    const activate = target => touch ? target.tap() : target.click()
    await activate(button('生成控制'))
    const expand = page.locator('.generation-control').getByRole('button', { name: shotName, exact: true })
    if (await expand.getAttribute('aria-expanded') !== 'true') await activate(expand)
    await activate(button('从前段成果选帧'))
    const slider = page.getByRole('slider', { name: '视频时间位置' })
    await wait(async () => await slider.getAttribute('max') === '7999')
    assert.equal(await slider.inputValue(), '7000')
    const versions = page.getByRole('combobox', { name: '前段视频' })
    if (frameVersions) {
      await versions.selectOption(made.file_id)
      await wait(async () => await slider.getAttribute('max') === '7999' && await slider.inputValue() === '7000')
    }
    assert.equal(await versions.inputValue(), made.file_id)
    if (ms !== 7000) await slider.fill(String(ms))
    assert.equal(await slider.inputValue(), String(ms))
    await activate(button('固定为后段首帧'))
    if (touch) await page.setViewportSize(viewport)
    const frame = await wait(async () => {
      const { cards } = (await read(b())).document
      const binding = cards.find(c => c.id === rear).input_bindings.find(i => i.input_port === 'first_frame')
      return cards.find(c => c.id === binding?.source.card_id)
    })
    const origin = frame.frame_origin
    console.log('固定', frame.file_id, origin)
    assert.equal(origin.source_file_id, made.file_id)
    assert.equal(origin.source_card_id, made.card_id)
    assert.equal(origin.result_set_id, node.result_set_id)
    assert.deepEqual(origin.result, { run_id: made.run_id, node_id: node.id, position: 0 })
    assert.equal(origin.at_ms, ms)
    const image = await download(frame.file_id)
    assertColor(pixel(original, ms / 1000), channel)
    assertColor(pixel(image), channel)
    const check = await precheck()
    assert.ok(check.can_run, JSON.stringify(check.diagnostics))
    assert.equal(check.input.video_media.frames.first.file_id, frame.file_id)
    return { image, check }
  }
  let { image, check } = await pick(7000, 1)
  if (process.argv.includes('--file-versions')) {
    const { verifyFileVersions } = await import('./fileVersions.mjs')
    return verifyFileVersions({ detail, page, versions, path, ffmpeg, generate, b, read, runtime, precheck, download, controls, studio, image, check })
  }
  if (corridor) return corridor.finish({ versions, path, ffmpeg, generate, runtime, precheck, download, image, check })
  if (process.argv.includes('--reopen-production')) {
    const { reopenProduction } = await import('./reopenProduction.mjs')
    ffmpeg('-y', '-f', 'lavfi', '-i', 'color=white:s=128x128:r=10:d=5', '-c:v', 'libx264', path)
    return reopenProduction({ page, device, read, send, b, save, controls, made, rear, wait, runtime,
      download, original, image, after, api, precheck, position })
  }
  if (five) {
    const { verifyVersions } = await import('./fiveVersions.mjs')
    return verifyVersions({ page, versions, path, ffmpeg, pixel, generate, b, read, save, runtime, precheck, rear, download,
      controls, after, image, check, position, api })
  }
  const replacing = process.argv.includes('--replace-frame')
  const initialFrame = { image, check }
  if (replacing) {
    // 模拟用户在外部补边，画布只采用明确上传的成品。
    const fixed = check.input.video_media.frames.first.file_id
    const corrected = execFileSync('ffmpeg', ['-v', 'error', '-i', 'pipe:0', '-vf', 'pad=144:256:8:64:blue',
      '-frames:v', '1', '-c:v', 'png', '-f', 'image2pipe', 'pipe:1'], { input: image })
    const upload = await page.request.post(studio + '/files/upload', { multipart: {
      project_id: 'canvas-project', file: { name: 'corrected.png', mimeType: 'image/png', buffer: corrected },
    } })
    assert.ok(upload.ok())
    const file_id = (await upload.json()).data.id
    const draft = await read(b())
    const { cards, edges, input_order } = draft.document
    const shot = cards.find(c => c.type === 'direction.shot' && c.productions.some(p => p.model_card_id === rear))
    const front = shot.productions.find(p => p.model_card_id === made.card_id)
    shot.production_positions.find(p => p.position_id === front.position_id).selection = made
    await save(b, draft)
    const selected = await read(b())
    const target = cards.find(c => c.id === rear)
    assert.equal(target.config.ratio, '16:9')
    assert.notEqual(target.model_id, cards.find(c => c.id === made.card_id).model_id)
    const [binding] = target.input_bindings
    cards.push({ id: 'corrected', type: 'content.image', file_id })
    for (const port of ['first_frame', 'subject_image']) {
      edges.push({ id: port, source_card: 'corrected', source_port: 'image', target_card: rear, target_port: port })
      input_order[rear][port] ??= []
      input_order[rear][port].push(port)
    }
    const source = { ...binding.source, card_id: 'corrected' }
    target.input_bindings.push({ id: 'actor', input_port: 'subject_image', subject_name: 'actor', source })
    const previous = await precheck()
    await save(b, { ...draft, revision: selected.revision })
    const conflict = await precheck()
    console.log('混用', conflict.can_run, conflict.diagnostics)
    assert.equal(conflict.can_run, false)
    assert.ok(!conflict.preview_token)
    assert.ok(conflict.diagnostics.some(d => d.code === 'VIDEO_REFERENCE_COMBINATION_OMITTED' &&
      d.target.source_card_id === binding.source.card_id))
    assert.ok(conflict.diagnostics.some(d => d.code === 'BRIDGE_FRAME_REQUIRED' && d.blocks.includes('run')))
    const chosen = await read(b())
    assert.deepEqual(chosen.document.cards.find(c => c.id === rear).input_bindings.map(i => i.input_port),
      ['first_frame', 'subject_image'])
    chosen.document.cards.find(c => c.id === rear).input_bindings = [{ ...binding, source }]
    await save(b, chosen)
    await page.reload()
    assert.ok(previous.preview_token)
    const stale = await page.request.post(b('/runs'), { data: {
      request_id: crypto.randomUUID(), preview_token: previous.preview_token,
    } })
    assert.equal(stale.status(), 409)
    check = await precheck()
    assert.equal(check.model.params.ratio, null)
    assert.ok(check.diagnostics.some(d => d.code === 'VIDEO_PARAMETER_OMITTED' && d.target.path.at(-1) === 'ratio'))
    assert.deepEqual(check.input.media.map(m => m.file_id), [file_id])
    console.log('换料', fixed, file_id, target.config, check.diagnostics)
    assert.ok(check.can_run)
    assert.equal(check.input.video_media.frames.first.file_id, file_id)
    image = corrected
  }
  if (frameVersions) {
    const draft = await read(b())
    const { cards, edges, input_order } = draft.document
    const follow = structuredClone(cards.find(c => c.id === rear))
    follow.id = 'follow'
    follow.input_bindings[0].source.card_id = 'tail'
    cards.push({ id: 'tail', type: 'processor.last_frame' }, follow)
    edges.push(
      { id: 'clip', source_card: made.card_id, source_port: 'video', target_card: 'tail', target_port: 'video' },
      { id: 'dynamic', source_card: 'tail', source_port: 'image', target_card: follow.id, target_port: 'first_frame' })
    input_order.tail = { video: ['clip'] }
    input_order.follow = { first_frame: ['dynamic'] }
    await save(b, draft)
    const published = await read(b())
    const dynamic = async previous => wait(async () => {
      const [out] = (await runtime()).current_outputs.tail
      return out.available && out.file_id !== previous && out
    })
    const before = await dynamic()
    const verify = async (out, channel, source) => {
      assert.deepEqual((await read(b())).document, published.document)
      const state = await runtime()
      assert.equal(state.current_outputs[made.card_id][0].file_id, source)
      assert.deepEqual(state.current_outputs.tail[0], out)
      assertColor(pixel(await download(out.file_id)), channel)
      assert.deepEqual((await precheck()).input, { ...check.input, revision: published.revision })
      assert.deepEqual(await download(check.input.video_media.frames.first.file_id), image)
      const preview = await read(b('/precheck'), { card_id: follow.id })
      assert.ok(preview.can_run, JSON.stringify(preview.diagnostics))
      assert.equal(preview.input.video_media.frames.first.file_id, out.file_id)
      console.log('动态', source, out.file_id, out.processing_task_id)
    }
    await verify(before, 2, made.file_id)
    ffmpeg('-y', '-f', 'lavfi', '-i', 'color=white:s=128x128:r=10:d=5', '-c:v', 'libx264', path)
    const accepted = await generate(follow.id)
    await send(controls, { media_fail_next: true })
    await generate(made.card_id, true)
    await verify(before, 2, made.file_id)
    ffmpeg('-y', '-f', 'lavfi', '-i', 'color=red:s=128x128:r=10:d=8', '-c:v', 'libx264', path)
    const next = await generate(made.card_id)
    const latest = await dynamic(before.file_id)
    await page.reload()
    await verify(latest, 0, next.nodes[0].outputs[0].file_id)
    const state = await runtime()
    assert.equal(state.runs.length, 6)
    assert.deepEqual(state.runs.find(r => r.id === accepted.id).nodes[0].basis, accepted.nodes[0].basis)
    const calls = await read(controls)
    assert.equal(calls.media_calls.length, 7)
    assert.deepEqual(Buffer.from(calls.media_calls[4].body.images[0].split(',')[1], 'base64'), await download(before.file_id))
    for (const i of [2, 3, 5, 6]) assert.deepEqual(calls.media_calls[i], after.media_calls.at(-1))
    assert.equal(calls.video_posts.length, 7)
    assert.equal(calls.video_queries.length, 6)
    assert.equal(calls.video_downloads.length, 6)
    const tasks = (await read(api + '/api/v1/film/tasks')).items
    console.log('任务', tasks.map(t => [t.task_id, t.status]))
    assert.equal(tasks.length, 10)
    for (const out of [before, latest]) assert.ok(tasks.some(t => t.task_id === out.processing_task_id))
    if (process.argv.includes('--assistant-handoff')) {
      const { openCanvasCard, closeCanvasDetails } = await import('./generationCanvasWorkbench.browser-helpers.mjs')
      await openCanvasCard(page, rear)
      await closeCanvasDetails(page)
      await button('打开画布助手').click()
      const assistant = page.getByRole('complementary', { name: '画布助手' })
      const pending = suffix => page.waitForResponse(r => r.request().method() === 'POST' && new URL(r.url()).pathname.endsWith(suffix))
      const [response] = await Promise.all([pending('/precheck'), assistant.getByRole('button', { name: '预检选中卡' }).click()])
      const preview = (await response.json()).data
      assert.equal(preview.input.video_media.frames.first.file_id, check.input.video_media.frames.first.file_id)
      const dialog = page.getByRole('dialog', { name: '运行预检' })
      const summary = await dialog.innerText()
      for (const label of ['保持跟拍，转身', '5 秒', '费用未知']) assert.ok(summary.includes(label), summary)
      assert.deepEqual((await read(controls)).media_calls, calls.media_calls)
      ffmpeg('-y', '-f', 'lavfi', '-i', 'color=white:s=128x128:r=10:d=5', '-c:v', 'libx264', path)
      const [submission] = await Promise.all([pending('/runs'), dialog.getByRole('button', { name: /^(?:仍然)?生成视频$/ }).click()])
      const receipt = (await submission.json()).data
      assert.deepEqual(await read(b('/run-receipt'), submission.request().postDataJSON()), receipt)
      const run = await wait(async () => (await runtime()).runs.find(r => r.id === receipt.run_id && r.lifecycle === 'finished'))
      const [output] = run.nodes
      assert.equal(output.status, 'succeeded')
      assert.equal(output.card_id, rear)
      assert.deepEqual(receipt.task_ids, [output.task_id])
      assert.deepEqual(await download(output.outputs[0].file_id), await readFile(path))
      const now = await read(controls)
      assert.equal(now.media_calls.length, 8)
      const body = now.media_calls.at(-1).body
      assert.equal(body.duration, 5)
      assert.equal(body.prompt, '保持跟拍，转身')
      assert.equal(body.images.length, 1)
      assert.deepEqual(Buffer.from(body.images[0].split(',')[1], 'base64'), image)
      assert.deepEqual((await read(b())).document, published.document)
      const history = assistant.getByRole('button', { name: '查看选中卡运行 · ' + run.id })
      await history.waitFor()
      assert.ok((await history.locator('..').innerText()).includes(output.task_id))
      console.log('后段', run.id, output.task_id, output.outputs[0].file_id, '推理、制作、验收', now.calls.length, now.media_calls.length, now.check_calls.length)
    }
    if (process.argv.includes('--sync-selection')) {
      const { syncSelection } = await import('./syncSelection.mjs')
      await syncSelection({ page, studio, b, read, save, made, rear, next, latest, wait, download, original, button, runtime })
      assert.deepEqual((await read(controls)).media_calls, calls.media_calls)
      assert.deepEqual((await read(api + '/api/v1/film/tasks')).items.map(t => t.task_id).sort(), tasks.map(t => t.task_id).sort())
    }
    return
  }
  assert.deepEqual((await read(controls)).media_calls, after.media_calls)
  assert.deepEqual((await read(b('/runtime'))).runs.map(r => r.id), [made.run_id])
  ffmpeg('-y', '-f', 'lavfi', '-i', 'color=white:s=128x128:r=10:d=5', '-c:v', 'libx264', path)
  const command = { request_id: crypto.randomUUID(), preview_token: check.preview_token }
  const receipt = await read(b('/runs'), command)
  assert.equal(receipt.production.position_id, position)
  const run = await wait(async () => (await read(b('/runtime'))).runs.find(r => r.id === receipt.run_id && r.lifecycle === 'finished'))
  const [part] = run.nodes
  assert.equal(part.status, 'succeeded', part.error_message)
  assert.equal(part.card_id, rear)
  assert.deepEqual(receipt.task_ids, [part.task_id])
  const video = await download(part.outputs[0].file_id)
  assert.deepEqual(video, await readFile(path))
  assert.equal(duration(video), 5)
  const calls = await read(controls)
  for (const key of ['media_calls', 'video_posts', 'video_queries', 'video_downloads']) {
    assert.equal(calls[key].length, after[key].length + 1, key)
  }
  const { path: route, body } = calls.media_calls.at(-1)
  assert.equal(route, '/ent/v2/img2video')
  assert.equal(body.model, 'viduq3-turbo')
  assert.equal(body.prompt, '保持跟拍，转身')
  assert.equal(body.duration, 5)
  assert.equal(body.images.length, 1)
  assert.deepEqual(Buffer.from(body.images[0].split(',')[1], 'base64'), image)
  console.log('后段', receipt, part.outputs[0].file_id, route, body.duration)
  if (process.argv.includes('--original-bytes')) {
    const second = { file_id: part.outputs[0].file_id, card_id: rear, run_id: run.id, modality: 'video', position: 0 }
    const picks = [made, second]
    const shot = canvas => canvas.document.cards.find(c => c.id === receipt.production.shot_card_id)
    await page.reload()
    await button('画布成果').click()
    await button('镜头选片').click()
    for (const pick of picks) {
      await button('试看 · ' + pick.file_id.slice(0, 8)).locator('xpath=..').getByRole('button', { name: /^选用 / }).click()
      await wait(async () => shot(await read(b())).production_positions.some(p => p.selection?.file_id === pick.file_id))
    }
    const saved = await read(b())
    assert.deepEqual(shot(saved).production_positions.map(p => p.selection), picks)
    const usage = async () => Promise.all(picks.map(async pick => {
      const file = await read(studio + '/files/' + pick.file_id)
      assert.ok(file.canvas_locations.some(row => row.card_id === pick.card_id))
      return [file.canvas_locations, file.plan_locations]
    }))
    const before = await usage()
    const tasks = api + '/api/v1/film/tasks'
    const baseline = await read(tasks)
    const runs = (await runtime()).runs
    await page.reload()
    await button('画布成果').click()
    const grants = []
    page.on('request', request => {
      if (new URL(request.url()).pathname.endsWith('/files/export')) grants.push(request.postDataJSON())
    })
    await button('原件交接').click()
    await button('核对原件').click()
    const files = button('下载原件')
    await files.first().waitFor()
    assert.equal(await files.count(), 2)
    const receive = async target => {
      const [file] = await Promise.all([page.waitForEvent('download'), target.click()])
      return file
    }
    const names = []
    for (const [i, bytes] of [original, video].entries()) {
      const file = await receive(files.nth(i))
      names.push(file.suggestedFilename())
      const actual = await readFile(await file.path())
      assert.equal(actual.length, bytes.length)
      assert.deepEqual(actual, bytes)
      assert.equal(duration(actual), [8, 5][i])
      console.log('原件', names[i], actual.length, duration(actual))
    }
    await button('附制作说明').click()
    const sheet = await receive(button('下载制作说明 CSV'))
    assert.deepEqual(grants, picks.map(pick => ({ file_ids: [pick.file_id] })))
    const rows = (await readFile(await sheet.path(), 'utf8')).split('\r\n').slice(1)
    assert.deepEqual(rows.map(row => row.split('","').slice(3, 6)), [[names[0], '7', '8'], [names[1], '5', '5']])
    await page.reload()
    assert.deepEqual(await read(b()), saved)
    assert.deepEqual(await usage(), before)
    assert.deepEqual(await download(made.file_id), original)
    assert.deepEqual(await download(second.file_id), video)
    assert.deepEqual((await runtime()).runs, runs)
    assert.deepEqual(await read(tasks), baseline)
    const observed = await read(controls)
    for (const key of ['media_calls', 'video_posts', 'video_queries', 'video_downloads', 'video_cancellations']) {
      assert.deepEqual(observed[key], calls[key])
    }
    return
  }
  const current = await read(b())
  current.document.cards.find(c => c.id === rear).input_bindings = []
  await save(b, current)
  await page.reload()
  await pick(3200, 0)
  assert.deepEqual(await read(b('/run-receipt'), command), receipt)
  assert.deepEqual((await read(controls)).media_calls, calls.media_calls)
  const restored = (await runtime()).runs
  assert.equal(restored.length, 2)
  if (replacing) {
    assert.ok(!('aspect_ratio' in body))
    const history = restored.find(r => r.id === receipt.run_id).nodes[0]
    assert.equal(history.card_id, rear)
    assert.deepEqual(history.basis.input.video_media, check.input.video_media)
    const adopted = check.input.video_media.frames.first.file_id
    assert.deepEqual(history.basis.input.media.map(m => m.file_id), [adopted])
    const { cards } = (await read(b())).document
    assert.equal(cards.find(c => c.id === rear).config.ratio, '16:9')
    const shot = cards.find(c => c.id === receipt.production.shot_card_id)
    assert.deepEqual(shot.production_positions.filter(p => p.selection).map(p => p.selection), [made])
    assert.deepEqual(await download(adopted), image)
    assert.deepEqual(await download(initialFrame.check.input.video_media.frames.first.file_id), initialFrame.image)
    assert.deepEqual(await download(made.file_id), original)
    const tasks = (await read(api + '/api/v1/film/tasks')).items
    console.log('任务', tasks.map(t => [t.task_id, t.status]))
    assert.ok(tasks.some(t => t.task_id === history.task_id))
  }
}
