import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { openRunHistoryRecord, toggleRunHistory } from './generationCanvasWorkbench.browser-helpers.mjs'

export async function verifyPartialArchive({ page, node, receipt, read, send, endpoint, api, studio, controls, before, preview, sameContent }) {
  const task = id => read(api + '/api/v1/film/tasks/' + id + '/result')
  const runtime = () => read(endpoint('/runtime'))
  const cardId = receipt.card_id
  assert.equal(node.status, 'failed')
  assert.equal(node.result_set_id, null)
  assert.equal(node.task_id, receipt.task_ids[0])
  assert.equal(node.outputs.length, 1)
  const [output] = node.outputs
  assert.ok(output.available)
  const partial = await task(node.task_id)
  assert.equal(partial.status, 'failed')
  assert.deepEqual(partial.outputs.map(o => [o.ordinal, o.file_id]), [[0, output.file_id]])
  const { media_calls: calls } = await read(controls)
  assert.equal(calls.length, 1)
  const [call] = calls
  assert.equal(call.path, '/v1/images/edits')
  assert.equal(call.body.model, 'gpt-image-1')
  assert.equal(call.body.size, '1024x1024')
  assert.notEqual(call.second_digest, call.digest)
  assert.equal(call.body.n, 2)
  assert.equal(call.body.prompt, '晨光落在厂房image 1')
  assert.equal(call.body.images.length, 1)
  assert.deepEqual(Buffer.from(call.body.images[0].image_url.split(',')[1], 'base64'), sameContent)
  const download = await page.request.get(studio + '/files/' + output.file_id + '/download')
  assert.ok(download.ok())
  assert.equal(createHash('sha256').update(await download.body()).digest('hex'), call.digest)
  console.log('部分归档', node.task_id, output.file_id, node.error_message)

  // 任务失败不抹去已保存项。另存后按真实内容卡核对，失败项不占用该文件。
  const verifyFile = async card => {
    const url = studio + '/files/' + output.file_id
    const detail = await read(url)
    console.log('部分成果', detail.task_locations, detail.canvas_locations, detail.usage_status)
    assert.deepEqual(detail.task_locations, [{ task_id: node.task_id, role: 'output', state: 'history' }])
    assert.deepEqual(detail.canvas_locations.map(row => [row.canvas_id, row.card_id, row.kind]),
      card ? [[receipt.canvas_id, card.id, 'card_content']] : [])
    assert.equal(detail.usage_status, card ? 'in_use' : 'history')
    assert.equal(detail.usage_count, card ? 1 : 0)
    if (card) {
      assert.equal((await page.request.delete(url + '?project_id=canvas-project')).status(), 409)
      const original = await page.request.get(url + '/download')
      assert.equal(createHash('sha256').update(await original.body()).digest('hex'), call.digest)
    }
  }
  await verifyFile()

  // 人工另行授权第二次尝试，整批被拒，仍可从原记录取出第一张。
  await send(controls, { media_fail_next: true })
  const command = { request_id: crypto.randomUUID(), preview_token: (await preview()).preview_token }
  const rejected = await send(endpoint('/runs'), command)
  assert.deepEqual(await read(endpoint('/run-receipt'), command), rejected)
  assert.notEqual(receipt.run_id, rejected.run_id)
  assert.notEqual(node.task_id, rejected.task_ids[0])
  for (let i = 0; i < 100; i++) {
    if ((await runtime()).runs.find(r => r.id === rejected.run_id)?.lifecycle === 'finished') break
    await page.waitForTimeout(200)
  }
  const failed = await task(rejected.task_ids[0])
  assert.equal(failed.status, 'failed')
  assert.deepEqual(failed.outputs, [])
  console.log('整批失败', rejected.run_id, rejected.task_ids)
  await page.reload()
  await toggleRunHistory(page)
  const history = page.getByRole('region', { name: '画布运行历史' })
  const save = record => record.getByRole('button', { name: '另存为图片内容卡', exact: true })
  const empty = await openRunHistoryRecord(history, { cardId, runId: rejected.run_id })
  assert.equal(await save(empty).count(), 0)
  const record = await openRunHistoryRecord(history, { cardId, runId: receipt.run_id })
  await record.getByText('部分成果', { exact: true }).waitFor()
  assert.equal(await record.getByRole('button', { name: '预览输出 2' }).count(), 0)
  await record.getByRole('img', { name: '图片预览', exact: true }).evaluate(img => img.decode())
  await save(record).click()
  await record.getByText(/已另存为独立内容卡/).waitFor()
  await page.getByRole('status', { name: '画布保存状态' }).filter({ hasText: '已保存' }).waitFor()
  await page.reload()
  const copies = (await read(endpoint(''))).document.cards.filter(c => c.file_id === output.file_id)
  assert.equal(copies.length, 1)
  assert.equal(copies[0].type, 'content.image')
  const state = await runtime()
  assert.equal(state.current_outputs[cardId]?.length ?? 0, 0)
  // 同秒结束的运行按原回执匹配，逐项核对任务和文件身份。
  assert.equal(state.runs.length, 2)
  for (const [attempt, files] of [[receipt, [output.file_id]], [rejected, []]]) {
    const run = state.runs.find(r => r.id === attempt.run_id)
    assert.equal(run.lifecycle, 'finished')
    assert.deepEqual(run.nodes.map(n => [n.task_id, n.status, n.result_set_id, n.outputs.map(o => o.file_id)]),
      [[attempt.task_ids[0], 'failed', null, files]])
  }
  await verifyFile(copies[0])
  assert.deepEqual(await task(node.task_id), partial)
  assert.deepEqual(await task(rejected.task_ids[0]), failed)
  const after = await read(controls)
  assert.deepEqual(after.media_calls.map(c => c.body), [call.body, call.body])
  for (const key of ['calls', 'analysis_calls', 'direction_calls', 'check_calls', 'video_posts']) assert.deepEqual(after[key], before[key])
  console.log('原件另存', copies[0].id, after.media_calls.length, before.analysis_calls.length)
}
