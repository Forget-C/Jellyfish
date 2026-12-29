import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { closeCanvasDetails, openCanvasCard } from './generationCanvasWorkbench.browser-helpers.mjs'

export async function prepareVideo(copy, latePrompt, resumeProduction) {
  const folder = await mkdtemp(tmpdir() + (copy ? '/s10b07-' : '/s10b05-'))
  const path = folder + '/sample.mp4'
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=blue:s=128x128:r=10:d=5', '-c:v', 'libx264', path])
  if (resumeProduction) console.log('保留第8场选片、待选帧、候选、等待、冲突和试拍。准备一次分析与专业设计，首交1/8/9，仅追加10。依次单发进门抬手、仓库关门、换稿补查一次、新稿进门挥手。禁止其他制作。')
  else if (latePrompt) console.log('仅改前段手稿和独立图卡，助手两轮各三笔。禁止旧稿、未定稿、额外编写和制作。仅按前段手稿生成视频一次。')
  else if (copy) console.log('改稿补查身份一次，原稿进门抬手、新稿进门挥手各一次，受限镜头不交付，近景同源，试拍、待答、候选及另一侧选片保持。禁止其他制作。')
  else console.log('仅进门抬手前段授权一次 5 秒文字视频。院门、仓库、待选帧、雨声和候选保持，不得新增其他任务或调用。')
  return { path, cleanup: () => rm(folder, { recursive: true }) }
}

export async function shootDelivered({ page, list, canvas, read, studio, query, fixture, controls, verifyTraffic, taskIds, tasks, api, candidate, correction, waiting, previous, continuation, prompt = previous ? '进门挥手' : '进门抬手', gatePrompt = '院门远景' }) {
  const cards = canvas.document.cards
  const shots = cards.filter(c => c.type === 'direction.shot')
  const shot = continuation ?? shots[previous ? 0 : 1]
  const existing = continuation ? previous.runs : []
  const positionId = continuation ? shot.productions[0].position_id : 'front'
  const card = position => shot.productions.find(p => p.position_id === position).model_card_id
  const url = suffix => studio + '/generation-canvases/' + canvas.id + suffix + query
  const reopen = async () => {
    await page.goto(list)
    await page.locator('a.chapter-canvas-open[href$="/canvases/' + canvas.id + '"]').click()
    await page.waitForURL('**/canvases/' + canvas.id)
  }
  await reopen()
  const tasksUrl = api + '/api/v1/film/tasks'
  const blocked = async (card_id, ...reasons) => {
    const preview = await read(url('/precheck'), { card_id })
    assert.equal(preview.can_run, false)
    assert.deepEqual(preview.diagnostics.map(d => [d.target.card_id, d.code]), reasons.map(reason => [card_id, reason]))
    console.log(card_id, reasons)
  }
  if (!previous) {
    const gate = shot.productions.find(p => p.role === 'image').model_card_id
    const opening = shots[2].productions[0].model_card_id
    for (const [id, text] of [[gate, gatePrompt], [opening, '雨中仓库'], [card(positionId), prompt]]) {
      assert.deepEqual(cards.find(c => c.id === id).prompt.segments.map(s => s.text), [text])
    }
    await blocked(gate, 'MODEL_REQUIRED')
    await blocked(opening, 'MODEL_REQUIRED')
  }
  if (!continuation) await blocked(card('back'), 'TEXT_REQUIRED', 'BRIDGE_FRAME_REQUIRED')
  const editor = await openCanvasCard(page, card(positionId))
  await editor.getByRole('button', { name: '预检运行', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '运行预检' })
  assert.match(await dialog.innerText(), /16:9 · 720p · 5 秒 · 音轨未指定/)
  assert.ok((await dialog.innerText()).includes(prompt))
  verifyTraffic(await read(controls))
  assert.deepEqual(taskIds(await read(tasksUrl)), taskIds(tasks))
  assert.deepEqual((await read(url('/runtime'))).runs, existing)
  const accepted = page.waitForResponse(r => r.request().method() === 'POST' && new URL(r.url()).pathname.endsWith('/runs'))
  await dialog.getByRole('button', { name: /^(?:仍然)?生成视频$/ }).click()
  const response = await accepted
  assert.ok(response.ok(), await response.text())
  const { data } = await response.json()
  const submitted = response.request().postDataJSON()
  assert.equal(data.request_id, submitted.request_id)
  assert.equal(data.canvas_id, canvas.id)
  assert.equal(data.card_id, card(positionId))
  assert.equal(data.production.shot_card_id, shot.id)
  assert.equal(data.production.position_id, positionId)
  let runs
  for (let i = 0; i < 100; i++) {
    runs = (await read(url('/runtime'))).runs
    if (runs.find(r => r.id === data.run_id)?.lifecycle === 'finished') break
    await page.waitForTimeout(200)
  }
  assert.deepEqual(runs.filter(r => r.id !== data.run_id), existing)
  const run = runs.find(r => r.id === data.run_id)
  assert.ok(run)
  assert.equal(run.lifecycle, 'finished')
  assert.deepEqual(run.production, data.production)
  assert.deepEqual(run.nodes.map(n => [n.card_id, n.status]), [[card(positionId), 'succeeded']])
  const [node] = run.nodes
  assert.deepEqual(data.task_ids, [node.task_id])
  assert.equal(node.basis.input.text, prompt)
  assert.ok(node.current_output_updated && node.result_set_id)
  assert.equal(node.outputs.length, 1)
  const file = node.outputs[0].file_id
  const after = await read(controls)
  const allowed = ['media_calls', 'video_posts', 'video_queries', 'video_downloads']
  verifyTraffic(after, allowed)
  assert.deepEqual(after.media_calls, [...(previous?.after.media_calls ?? []), { path: '/ent/v2/text2video', body: {
    model: 'viduq2', prompt, aspect_ratio: '16:9', duration: 5, resolution: '720p',
  } }])
  for (const key of allowed) assert.equal(after[key].length, (previous?.after[key]?.length ?? 0) + 1)
  console.log(data, node.result_set_id, file, after.media_calls, after.video_queries, after.video_downloads)
  await reopen()
  await page.locator('[data-card-id="' + card(positionId) + '"]').press('Enter')
  const front = page.locator('.wb-details:visible')
  const management = front.getByLabel('管理候选与采用', { exact: true })
  if (await management.locator('..').getAttribute('open') === null) await management.press('Enter')
  const output = front.locator('summary').filter({ hasText: '运行状态与正式输出' }).first()
  if (await output.locator('..').getAttribute('open') === null) await output.press('Enter')
  await front.getByRole('region', { name: '当前正式输出', exact: true }).waitFor()
  if (!previous) {
    await closeCanvasDetails(page)
    await page.locator('[data-card-id="' + card('back') + '"]').press('Enter')
    const back = page.locator('.wb-details:visible')
    await back.getByText('镜头 4 · 视频片段 5', { exact: true }).first().waitFor()
    await closeCanvasDetails(page)
    const detail = await openCanvasCard(page, shot.id)
    await detail.locator('summary').filter({ hasText: '交付依据' }).click()
    const basis = await detail.getByRole('region', { name: '交付依据' }).innerText()
    assert.match(basis, /门外雨声 · 仅说明/)
    assert.match(basis, /后段承接 · 等待人工选帧/)
    await detail.getByRole('button', { name: '继续完善拍摄方案' }).click()
    await page.getByText(/正在编辑拍摄方案/).waitFor({ timeout: 8000 })
    await page.getByRole('button', { name: '查看设计进度', exact: true }).click({ timeout: 5000 })
    const panel = page.getByRole('region', { name: '设计进度' })
    const row = id => panel.locator('article').filter({ hasText: id.slice(0, 8) })
    await row(candidate).filter({ hasText: '待审' }).first().waitFor()
    await row(correction).getByRole('button', { name: '暂缓修正' }).waitFor()
    await row(waiting).filter({ hasText: '等待前场正式分镜' }).waitFor()
    console.log('保留候选、修正、获准等待', candidate, correction, waiting)
    await panel.getByRole('button', { name: '撤销等待授权' }).waitFor({ timeout: 5000 })
  }
  assert.deepEqual(await read(url('/run-receipt'), submitted), data)
  assert.deepEqual((await read(url('/runtime'))).runs, runs)
  assert.deepEqual((await read(url(''))).document, canvas.document)
  const download = await page.request.get(studio + '/files/' + file + '/download')
  assert.deepEqual(await download.body(), await readFile(fixture.path))
  assert.deepEqual(taskIds(await read(tasksUrl)), [...taskIds(tasks), node.task_id].sort())
  const restored = await read(controls)
  verifyTraffic(restored, allowed)
  for (const key of allowed) assert.deepEqual(restored[key], after[key])
  return { data, submitted, runs, file, after }
}
