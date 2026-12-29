import assert from 'node:assert/strict'
import { openCanvasCard } from './generationCanvasWorkbench.browser-helpers.mjs'

export async function verifyRedo({ page, b, read, save, runtime, controls, calls, front, rear, report, reports, path, ffmpeg, download }) {
  const before = await runtime()
  const rearFile = before.current_outputs[rear][0].file_id
  const previous = (await read(b())).document
  const rearOriginal = await download(rearFile)
  const original = await download(report.product.file_id)
  const preview = await read(b('/precheck'), { card_id: front })
  assert.ok(preview.can_run && preview.preview_token)
  assert.deepEqual((await read(controls)).media_calls, calls.media_calls)
  ffmpeg('-y', '-f', 'lavfi', '-i', 'color=cyan:s=160x160:r=10:d=8', '-c:v', 'libx264', path)
  const make = { request_id: crypto.randomUUID(), preview_token: preview.preview_token }
  const receipt = await read(b('/runs'), make)
  const wait = async find => {
    for (let i = 0; i < 120; i++) {
      const result = await find()
      if (result) return result
      await page.waitForTimeout(200)
    }
    assert.fail('未收到重做或再验结果')
  }
  const run = await wait(async () => (await runtime()).runs.find(r => r.id === receipt.run_id && r.lifecycle === 'finished'))
  assert.equal((await read(b('/runs'), make)).run_id, run.id)
  const files = [run.nodes[0].outputs[0].file_id, rearFile]
  console.log('重做', make.request_id, run.id, run.nodes[0].task_id, files)
  const made = await read(controls)
  assert.deepEqual(made.media_calls, [...calls.media_calls, calls.media_calls[1]])
  assert.deepEqual(made.check_calls, calls.check_calls)
  assert.deepEqual(await reports(), [report])

  const draft = await read(b())
  assert.deepEqual(draft.document, previous)
  const { cards, edges, input_order } = draft.document
  edges.push({ id: 'check-rear', source_card: rear, source_port: 'check_basis', target_card: 'check', target_port: 'check_basis' })
  input_order.check.check_basis.push('check-rear')
  const refs = [front, rear].map(card_id => ({ kind: 'reference', id: card_id, source: { canvas_id: draft.id, card_id, port_id: 'video', position: 0 } }))
  const action = '核对两段画面先后与服装一致性'
  cards.find(c => c.id === 'check').acceptance_requirements.push({ id: 'order', content: action, stage: 'post',
    document: { segments: [...refs, { kind: 'text', id: 'words', text: action }] } })
  await save(b, draft)
  const saved = (await read(b())).document
  await page.reload()
  await openCanvasCard(page, 'check')
  await page.getByRole('tab', { name: '产物验收' }).click()
  const batch = page.waitForResponse(r => r.url().includes('/check/batch?') && r.ok())
  await page.getByRole('switch', { name: '多选材料' }).click()
  const entries = (await (await batch).json()).data
  const group = entries.find(e => e.materials?.length)
  assert.deepEqual(group.materials.map(m => m.file_id), files)
  assert.equal(group.estimated_calls, 1)
  assert.equal(group.check_model_id, 'view')
  const plan = page.locator('.generation-check-editor:visible')
  await plan.getByRole('checkbox', { name: new RegExp(action) }).check()
  await page.getByRole('button', { name: '补齐所需材料' }).click()
  await plan.getByText('已选 2 份 · 预计调用 1 次').waitFor()
  assert.deepEqual((await read(controls)).check_calls, calls.check_calls)
  const accepted = page.waitForResponse(r => r.url().includes('/batch/runs') && r.request().method() === 'POST')
  await plan.getByRole('button', { name: '确认逐份验收' }).click()
  const response = await accepted
  const request = response.request().postDataJSON()
  assert.ok(request.request_id && request.request_id !== make.request_id)
  assert.equal(request.expected_calls, 1)
  assert.deepEqual(request.keys, [group.key])
  const [ack] = (await response.json()).data
  const fresh = await wait(async () => (await reports()).find(r => r.id === ack.id && r.results.length))
  const replay = await page.request.post(response.url(), { data: request })
  assert.deepEqual((await replay.json()).data.map(r => r.id), [fresh.id])
  await page.reload()
  const final = await read(controls)
  const check = final.check_calls[1]
  console.log('再验', request.request_id, fresh.id, fresh.results, check.requirements, check.pixels)
  assert.equal(final.check_calls.length, 2)
  assert.deepEqual(check.pixels.map(rgb => rgb.map(v => Number(v > 230)).join('')), ['011', '111'])
  assert.deepEqual(fresh.materials.map(m => m.file_id), files)
  assert.deepEqual(check.requirements.map(r => r.text), ['@视频1@视频2' + action])
  assert.deepEqual(check.audio, [false, false])
  assert.deepEqual(fresh.results[0].observed_media.map(m => m.file_id), files)
  assert.match(fresh.results[0].boundary, /每秒两帧采样，音轨和声画同步未核验/)
  assert.deepEqual(fresh.results.map(r => r.outcome), ['conforming'])
  assert.equal(fresh.recheck, null)
  assert.deepEqual(await reports(), [fresh, report])
  assert.deepEqual((await read(b())).document, saved)
  assert.deepEqual(await download(report.product.file_id), original)
  assert.deepEqual(await download(rearFile), rearOriginal)
  const restored = await runtime()
  assert.deepEqual([front, rear].map(id => restored.current_outputs[id][0].file_id), files)
  assert.equal(restored.runs.length, 7)
  const tasks = (await read(new URL('/api/v1/film/tasks', b()).href)).items
  assert.deepEqual(tasks.map(t => t.status), Array(11).fill('succeeded'))
  for (const key of ['video_posts', 'video_queries', 'video_downloads', 'media_calls']) assert.equal(final[key].length, 8)
}
