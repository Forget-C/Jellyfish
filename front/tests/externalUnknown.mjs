import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { openCanvasCard } from './generationCanvasWorkbench.browser-helpers.mjs'

export async function verifyExternal({ page, first, b, read, click, controls, reader, studio, movie }) {
  page.setDefaultTimeout(9000)
  await page.waitForURL('**/canvases/' + first.canvas_id)
  const delivered = await read(b())
  const ids = first.added.map(row => delivered.document.cards.find(c => c.id === row.card_id).productions[0].model_card_id)
  const receipts = []
  const submit = async (index, risk) => {
    await page.reload()
    const editor = await openCanvasCard(page, ids[index])
    await editor.getByRole('button', { name: '预检运行', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: '运行预检' })
    if (risk) {
      assert.match(await dialog.innerText(), /原请求可能已收费/)
      assert.ok((await dialog.innerText()).includes(risk))
    }
    assert.equal((await read(controls)).video_posts.length, receipts.length)
    const pending = page.waitForResponse(r => r.url().includes('/runs?') && r.request().method() === 'POST')
    await dialog.getByRole('button', { name: risk ? '承担重复计费风险并另行生成' : '生成视频', exact: true }).click()
    const response = await pending
    assert.ok(response.ok(), await response.text())
    const receipt = (await response.json()).data
    receipts.push({ receipt, command: response.request().postDataJSON() })
    console.log(receipt.run_id, receipt.task_ids)
    return receipt.task_ids[0]
  }
  const wait = async (id, state) => {
    let node
    for (let i = 0; i < 120; i++) {
      node = (await read(b('/runtime'))).runs.flatMap(r => r.nodes).find(n => n.task_id === id)
      if (node?.stage === state || node?.status === state) return node
      await page.waitForTimeout(200)
    }
    assert.fail(JSON.stringify([node?.stage, node?.status, (await read(controls)).video_queries]))
  }
  const original = await submit(0)
  await wait(original, 'succeeded')
  const unknown = await submit(1)
  assert.equal((await wait(unknown, 'submission_unknown')).status, 'running')
  await page.reload()
  await click('生成控制')
  const panel = page.getByRole('complementary', { name: '生成控制' })
  await panel.getByLabel('取消任务 ' + unknown).check()
  assert.match(await panel.innerText(), /待核实/)
  assert.match(await panel.innerText(), /可能产生费用/)
  assert.match(await panel.innerText(), /停止跟踪无法保证远端取消/)
  await click('取消所选任务（1）')
  await wait(unknown, 'tracking_stopped')
  const preview = await read(b('/precheck'), { card_id: ids[1] })
  assert.equal(preview.duplicate_charge_task_id, unknown)
  const denied = await reader.request.post(b('/runs'), { data: {
    request_id: crypto.randomUUID(), preview_token: preview.preview_token,
  } })
  assert.equal(denied.status(), 409)
  assert.match(await denied.text(), /DUPLICATE_CHARGE_RISK/)
  const replacement = await submit(1, unknown)
  await wait(replacement, 'succeeded')
  assert.equal(receipts[2].command.acknowledge_duplicate_charge_for_task_id, unknown)
  await page.reload()
  const runtime = await read(b('/runtime'))
  assert.equal(runtime.runs.length, 3)
  assert.equal(new Set(receipts.map(r => r.command.request_id)).size, 3)
  const texts = ['天亮', '开门', '开门']
  for (const [i, { receipt, command }] of receipts.entries()) {
    assert.deepEqual(await read(b('/run-receipt'), command), receipt)
    const card = i ? 1 : 0
    assert.equal(receipt.card_id, ids[card])
    assert.equal(receipt.production.shot_card_id, first.added[card].card_id)
    const [node] = runtime.runs.find(r => r.id === receipt.run_id).nodes
    assert.deepEqual(receipt.task_ids, [node.task_id])
    assert.equal(node.basis.input.text, texts[i])
    console.log(receipt.request_id, node.stage, node.result_set_id, node.outputs[0]?.file_id)
    if (i === 1) {
      assert.equal(node.stage, 'tracking_stopped')
      assert.deepEqual(node.outputs, [])
      continue
    }
    assert.equal(node.status, 'succeeded')
    assert.equal(runtime.current_outputs[ids[card]][0].result_set_id, node.result_set_id)
    const response = await reader.request.get(studio + '/files/' + node.outputs[0].file_id + '/download')
    assert.deepEqual(await response.body(), await readFile(movie))
  }
  const state = await read(controls)
  console.log(state.video_posts, state.video_queries, state.video_downloads)
  assert.deepEqual(state.video_posts, Array(3).fill('/omni-video/kling-4.0'))
  assert.deepEqual(state.media_calls.map(c => c.options.external_task_id), [original, unknown, replacement])
  for (const [i, body] of state.media_calls.entries()) {
    assert.deepEqual(body.contents, [{ type: 'prompt', text: texts[i] }])
    assert.deepEqual(body.settings, { duration: 8, resolution: '720p', aspect_ratio: '16:9' })
  }
  assert.deepEqual(state.video_queries, [
    { external_task_ids: original }, { task_ids: 'remote-1' },
    { external_task_ids: unknown }, { task_ids: 'remote-3' },
  ])
  assert.deepEqual(state.video_downloads, ['/remote-1.mp4', '/remote-3.mp4'])
}
