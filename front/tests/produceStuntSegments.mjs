import assert from 'node:assert/strict'
import { openCanvasCard, closeCanvasDetails } from './generationCanvasWorkbench.browser-helpers.mjs'

export async function produceStuntSegments({ page, studio, query, read, controls, canvas, shot, videoOwners, stuntFile, sameContent, detail, receipt }) {
  const endpoint = suffix => studio + '/generation-canvases/' + canvas.id + suffix + query
  const ready = await read(endpoint(''))
  const original = await page.request.get(studio + '/files/' + stuntFile.id + '/download')
  assert.ok(original.ok())
  const bytes = await original.body()
  assert.ok(!bytes.equals(sameContent))
  const before = await read(controls)
  const positions = shot.production_positions.filter(p => p.purpose === 'segment')
  console.log('分段', positions, stuntFile.id)
  const response = suffix => page.waitForResponse(r => r.request().method() === 'POST' && new URL(r.url()).pathname.endsWith(suffix))
  for (const [i, owner] of videoOwners.entries()) {
    const card = owner.model_card_id
    const prompt = i ? '转身翻窗[@1]' : '敲三声后停住'
    await closeCanvasDetails(page)
    const editor = await openCanvasCard(page, card)
    const preview = response('/precheck')
    await editor.getByRole('button', { name: '预检运行', exact: true }).click()
    const { data: check } = await (await preview).json()
    console.log('视频预检', card, check.input.text, check.model, check.diagnostics)
    assert.ok(check.can_run)
    assert.equal(check.input.text, prompt)
    assert.deepEqual(check.input.media.map(m => m.file_id), i ? [stuntFile.id] : [])
    assert.equal((await read(controls)).media_calls.length, i + 1)
    const dialog = page.getByRole('dialog', { name: '运行预检' })
    assert.ok((await dialog.innerText()).includes(prompt))
    const submitted = response('/runs')
    await dialog.getByRole('button', { name: /^(?:仍然)?生成视频$/ }).click()
    const accepted = await submitted
    assert.ok(accepted.ok(), await accepted.text())
    const command = accepted.request().postDataJSON()
    const { data } = await accepted.json()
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
    assert.equal(node.outputs.length, 1)
    assert.ok(node.current_output_updated && node.result_set_id)
    const calls = await read(controls)
    const { path, body } = calls.media_calls.at(-1)
    const { images, ...params } = body
    console.log('视频实收', data, path, params, images?.length, node.result_set_id, node.outputs[0].file_id)
    assert.equal(path, i ? '/ent/v2/reference2video' : '/ent/v2/text2video')
    assert.deepEqual(params, { model: i ? 'viduq3-turbo' : 'viduq2', prompt, aspect_ratio: '16:9', duration: i ? 5 : 8, resolution: '720p' })
    assert.ok(i ? images.length === 1 && images[0] === 'data:image/png;base64,' + bytes.toString('base64') : images === undefined)
    for (const key of ['video_posts', 'video_queries', 'video_downloads']) assert.equal(calls[key].length, i + 1)
    assert.deepEqual(await read(endpoint('/run-receipt'), command), data)
    await page.reload()
    const reopened = await openCanvasCard(page, card)
    await reopened.getByRole('region', { name: '当前正式输出', exact: true }).waitFor()
    const runtime = await read(endpoint('/runtime'))
    assert.equal(runtime.runs.length, i + 2)
    assert.equal(runtime.current_outputs[card][0].result_set_id, node.result_set_id)
  }
  assert.deepEqual((await read(detail)).first_delivery, receipt)
  assert.deepEqual((await read(endpoint(''))).document, ready.document)
  const after = await read(controls)
  assert.equal(after.media_calls.length, 3)
  for (const key of ['calls', 'check_calls', 'analysis_calls', 'direction_calls']) assert.deepEqual(after[key], before[key])
}
