import { execFileSync } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { openCanvasCard, closeCanvasDetails } from './generationCanvasWorkbench.browser-helpers.mjs'

export async function produceStuntSegments({ receipts, page, studio, query, read, controls, canvas, shot, videoOwners, stuntFile, sameContent, detail, receipt, texts, image, distinct, renameReferences, expectedDocument, effectiveSettings, send, fixture, omissions }) {
  const endpoint = suffix => studio + '/generation-canvases/' + canvas.id + suffix + query
  const revisions = omissions ?? (effectiveSettings && await (await import('./effectiveSettings.mjs')).reviseVideos({
    page, endpoint, read, send, videoOwners, controls, stuntFile,
  }))
  const ready = await read(endpoint(''))
  const original = await page.request.get(studio + '/files/' + stuntFile.id + '/download')
  assert.ok(original.ok())
  const bytes = await original.body()
  assert.equal(bytes.equals(sameContent), !!texts && !distinct)
  const initial = texts ? 0 : 1
  const trials = receipts ? 1 : 0
  const png = buffer => 'data:image/png;base64,' + buffer.toString('base64')
  const before = await read(controls)
  const positions = shot.production_positions.filter(p => p.purpose === 'segment')
  console.log('分段', positions, stuntFile.id)
  const response = suffix => page.waitForResponse(r => r.request().method() === 'POST' && new URL(r.url()).pathname.endsWith(suffix))
  for (const [i, owner] of videoOwners.entries()) {
    const card = owner.model_card_id
    const prompt = texts ? texts[i] : i ? '转身翻窗[@1]' : '敲三声后停住'
    await closeCanvasDetails(page)
    const editor = await openCanvasCard(page, card)
    const preview = response('/precheck')
    await editor.getByRole('button', { name: '预检运行', exact: true }).click()
    const { data: check } = await (await preview).json()
    console.log('视频预检', card, check.input.text, check.model, check.diagnostics)
    assert.ok(check.can_run)
    if (revisions) {
      assert.deepEqual(check.model, revisions[i].model)
      assert.deepEqual(check.input, { ...revisions[i].input, revision: ready.revision })
    }
    assert.equal(check.input.text, prompt)
    if (texts) {
      const { subjects = [], reference_images = [] } = check.input.video_media
      assert.deepEqual(subjects.map(g => [g.name, g.media.map(m => m.file_id)]),
        i ? [] : [['player0', [image]], ['player1', [image]]])
      const references = renameReferences ? [image, stuntFile.id] : [stuntFile.id, image]
      assert.deepEqual(reference_images.map(m => m.file_id), i ? (omissions ? [image] : references) : [])
    } else assert.deepEqual(check.input.media.map(m => m.file_id), i ? [stuntFile.id] : [])
    assert.equal((await read(controls)).media_calls.length, i + initial + trials)
    const dialog = page.getByRole('dialog', { name: '运行预检' })
    assert.ok((await dialog.innerText()).includes(prompt))
    if (omissions) {
      assert.deepEqual(check.diagnostics, omissions[i].diagnostics)
      assert.ok((await dialog.innerText()).includes('本次跳过'))
      const confirm = dialog.getByRole('button', { name: '仍然生成视频' })
      if (await confirm.isDisabled()) await dialog.getByLabel('提交影响').press('End')
    }
    if (receipts && i) execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i',
      'color=orange:s=128x128:r=10:d=5', '-c:v', 'libx264', fixture + '/sample.mp4'])
    const submitted = response('/runs')
    await dialog.getByRole('button', { name: /^(?:仍然)?生成视频$/ }).click()
    const accepted = await submitted
    assert.ok(accepted.ok(), await accepted.text())
    const command = accepted.request().postDataJSON()
    const { data } = await accepted.json()
    receipts?.push({ command, receipt: data })
    assert.equal(command.preview_token, check.preview_token)
    assert.equal(data.card_id, card)
    assert.equal(data.canvas_id, canvas.id)
    assert.equal(data.production.shot_card_id, shot.id)
    assert.equal(data.production.position_id, positions[i].position_id)
    assert.equal(data.production.role, 'segment')
    let run
    for (let attempt = 0; attempt < 100; attempt++) {
      run = (await read(endpoint('/runtime'))).runs.find(r => r.id === data.run_id)
      if (run?.lifecycle === 'finished') break
      await page.waitForTimeout(200)
    }
    const [node] = run.nodes
    assert.equal(node.status, 'succeeded', node.error_message)
    assert.deepEqual(data.task_ids, [node.task_id])
    assert.equal(node.basis.input.text, prompt)
    if (texts) assert.deepEqual(node.basis.input.video_media, check.input.video_media)
    assert.equal(node.outputs.length, 1)
    assert.ok(node.current_output_updated && node.result_set_id)
    if (receipts || effectiveSettings || omissions) {
      const output = await page.request.get(studio + '/files/' + node.outputs[0].file_id + '/download')
      assert.ok(output.ok())
      assert.deepEqual(await output.body(), await readFile(fixture + '/sample.mp4'))
    }
    const calls = await read(controls)
    const { path, body } = calls.media_calls.at(-1)
    const { images, subjects, ...params } = body
    console.log('视频实收', data, path, params, images?.length, node.result_set_id, node.outputs[0].file_id)
    assert.equal(path, i || texts ? '/ent/v2/reference2video' : '/ent/v2/text2video')
    const model = omissions ? ['viduq3-turbo', 'viduq3-mix'][i] : i ? 'viduq3-turbo' : texts ? 'viduq3' : 'viduq2'
    assert.deepEqual(params, effectiveSettings && !i
      ? { model: 'viduq3-turbo', prompt, aspect_ratio: '9:16', duration: 6, resolution: '1080p', seed: 376 }
      : { model, prompt, aspect_ratio: omissions && !i ? '9:16' : '16:9', duration: i ? 5 : 8, resolution: '720p' })
    assert.deepEqual(subjects?.map(g => [g.name, g.images.length]), texts && !i ? [['player0', 1], ['player1', 1]] : undefined)
    if (subjects) assert.ok(subjects.every(g => g.images[0] === png(sameContent) && !g.videos))
    assert.equal(images?.length, i ? (texts && !omissions ? 2 : 1) : undefined)
    if (i && omissions) assert.ok(images[0] === png(sameContent))
    else if (i && renameReferences) assert.ok(images[0] === png(sameContent) && images[1] === png(bytes))
    else if (i) assert.ok(images[0] === png(bytes) && (!texts || images[1] === png(sameContent)))
    for (const key of ['video_posts', 'video_queries', 'video_downloads']) assert.equal(calls[key].length, i + 1 + trials)
    assert.deepEqual(await read(endpoint('/run-receipt'), command), data)
    await page.reload()
    // 正式输出嵌在候选管理内，按层级用键盘展开。
    await page.locator(`[data-card-id="${card}"]`).press('Enter')
    const reopened = page.locator('.wb-details:visible')
    for (const summary of [reopened.getByLabel('管理候选与采用', { exact: true }),
      reopened.locator('summary').filter({ hasText: '运行状态与正式输出' })]) {
      await summary.waitFor()
      if (await summary.locator('..').getAttribute('open') === null) await summary.press('Enter')
    }
    await reopened.getByRole('region', { name: '当前正式输出', exact: true }).waitFor()
    const runtime = await read(endpoint('/runtime'))
    assert.equal(runtime.runs.length, i + 1 + initial)
    assert.equal(runtime.current_outputs[card][0].result_set_id, node.result_set_id)
  }
  assert.deepEqual((await read(detail)).first_delivery, receipt)
  assert.deepEqual((await read(endpoint(''))).document, expectedDocument ?? ready.document)
  const after = await read(controls)
  assert.equal(after.media_calls.length, 2 + initial + trials)
  for (const key of ['calls', 'check_calls', 'analysis_calls', 'direction_calls']) assert.deepEqual(after[key], before[key])
}
