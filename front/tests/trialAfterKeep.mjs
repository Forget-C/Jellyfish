import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

export async function trialAfterKeep({ page, click, id, kept, latest, manual, canvasUrl, detail,
  read, send, list, result, receipt, api, baseline, controls, prepared, endpoint, fixture, fileUrl, studio }) {
  const post = path => page.waitForResponse(r => r.url().includes(path) && r.request().method() === 'POST')
  const saved = async response => {
    const res = await response
    assert.ok(res.ok(), await res.text())
    return (await res.json()).data
  }
  assert.deepEqual(kept.kept.previous, { seconds: '8', ratio: '16:9' })
  assert.deepEqual(kept.kept.actual, { seconds: '6', ratio: '16:9' })
  assert.deepEqual(kept.kept.proposed, { seconds: '5', ratio: '9:16' })
  await click('查看设计差异')
  const row = page.getByRole('article').filter({ hasText: id })
  await row.getByRole('button', { name: '保留当前全文' }).click()
  const prompt = post('/replace-prompts?')
  await click('确认选中正文')
  const batch = await saved(prompt)
  assert.deepEqual(batch.applied, [])
  assert.deepEqual(batch.kept, [id])
  assert.deepEqual(await read(canvasUrl), manual)
  await click('收起设计差异')
  await click('编辑摄影方向')
  await page.getByLabel('摄影场次').selectOption('mill')
  await page.getByLabel('本场摄影方向').fill('从侧面跟拍')
  const put = page.waitForResponse(r => r.url().endsWith(result.id) && r.request().method() === 'PUT')
  await click('采用摄影方向')
  const plan = await saved(put)
  assert.deepEqual(plan.position_prompts, latest.position_prompts)
  await click('查看设计差异')
  await page.getByRole('checkbox', { name: /摄影与拍法/ }).check({ timeout: 6000 })
  const update = post('/apply-design')
  await click('更新画布')
  const design = await saved(update)
  assert.deepEqual(design.applied, { [receipt.card_id]: ['camera'] })
  const expected = structuredClone(manual.document)
  expected.cards.find(c => c.id === receipt.card_id).design_requirements.cinematography = '从侧面跟拍\n连续跟拍'
  assert.deepEqual((await read(canvasUrl)).document, expected)
  console.log('保留正文、应用摄影', batch, design)
  await click('收起设计差异')
  await click('返回画布列表')
  const entry = page.getByRole('link', { name: result.name, exact: true })
  await entry.click()
  await page.waitForURL('**/canvases/' + receipt.canvas_id)
  await page.reload()
  const tasks = api + '/api/v1/film/tasks'
  assert.deepEqual(await read(tasks), baseline)
  const initial = await read(controls)
  for (const key of ['calls', 'analysis_calls', 'direction_calls', 'check_calls', 'media_calls', 'video_posts', 'video_queries', 'video_downloads']) {
    assert.deepEqual(initial[key], prepared[key])
  }
  const passive = ['calls', 'analysis_calls', 'direction_calls', 'check_calls', 'video_cancellations']
  const active = ['media_calls', 'video_posts', 'video_queries', 'video_downloads']
  const preview = await send(endpoint('/precheck'), { card_id: id })
  console.log('预检', preview.input.text, preview.diagnostics)
  assert.ok(preview.can_run)
  const text = '手持追拍，不改正文[@1]'
  assert.equal(preview.input.text, text)
  const command = { request_id: crypto.randomUUID(), preview_token: preview.preview_token }
  const run = await send(endpoint('/runs'), command)
  let runs
  for (let i = 0; i < 120; i++) {
    runs = (await read(endpoint('/runtime'))).runs
    if (runs[0]?.lifecycle === 'finished') break
    await page.waitForTimeout(200)
  }
  assert.deepEqual(runs.map(r => r.id), [run.run_id])
  const [node] = runs[0].nodes
  assert.equal(node.status, 'succeeded', node.error_message)
  assert.deepEqual(run.task_ids, [node.task_id])
  assert.equal(node.card_id, id)
  assert.equal(node.basis.input.text, text)
  const calls = await read(controls)
  for (const key of passive) assert.deepEqual(calls[key], prepared[key])
  for (const key of active) assert.equal(calls[key].length, prepared[key].length + 1, key)
  assert.equal(calls.media_calls.at(-1).path, '/ent/v2/reference2video')
  assert.equal(node.outputs.length, 1)
  assert.ok(node.current_output_updated && node.result_set_id)
  assert.equal(run.production.position_id, kept.kept.position_id)
  const task = await read(tasks + '/' + node.task_id + '/result')
  assert.equal(task.status, 'succeeded')
  assert.deepEqual(task.outputs.map(o => o.file_id), [node.outputs[0].file_id])
  console.log('准备与制作', baseline.items?.length ?? baseline.length, Object.fromEntries([...passive, ...active].map(key => [key, [prepared[key].length, calls[key].length]])), node.result_set_id)
  const { images, ...params } = calls.media_calls.at(-1).body
  console.log('实收', params, run.run_id, node.task_id, node.outputs[0].file_id)
  assert.deepEqual(params, { prompt: text, model: 'viduq3-turbo', aspect_ratio: '16:9', duration: 6, resolution: '720p', seed: 37 })
  const file = await page.request.get(fileUrl + '/download')
  assert.ok(file.ok())
  assert.ok(images.length === 1 && images[0] === 'data:image/png;base64,' + (await file.body()).toString('base64'))
  const download = await page.request.get(studio + '/files/' + node.outputs[0].file_id + '/download')
  assert.ok(download.ok())
  assert.deepEqual(await download.body(), await readFile(fixture + '/sample.mp4'))
  await page.goto(list)
  await page.getByRole('listitem').filter({ has: entry }).getByRole('button', { name: '拍摄设计' }).click()
  await click('查看设计差异')
  await row.getByText('已保留画布', { exact: true }).waitFor({ timeout: 6000 })
  await page.getByText('已保留当前配置', { exact: false }).first().waitFor({ timeout: 6000 })
  await click('收起设计差异')
  const current = await read(canvasUrl)
  assert.deepEqual(current.document, expected)
  const verify = async () => {
    const after = await read(controls)
    for (const key of [...passive, ...active]) assert.deepEqual(after[key], calls[key])
    assert.deepEqual((await read(endpoint('/runtime'))).runs, runs)
    assert.deepEqual((await read(detail)).position_prompts, latest.position_prompts)
  }
  return { current, verify }
}
