import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { openCanvasCard } from './generationCanvasWorkbench.browser-helpers.mjs'

export async function verifyVersions({ page, versions, path, ffmpeg, pixel, generate, b, read, save, runtime, precheck, rear,
  download, controls, after, image, check, position, api }) {
  const judgment = process.argv.includes('--judgment-check')
  const history = process.argv.includes('--history-check')
  const segments = process.argv.includes('--segment-check')
  const [first, second, third] = versions
  const draft = await read(b())
  const { cards, input_order, edges } = draft.document
  cards.push({ id: 'check', type: 'review.check', check_model_id: 'view', enabled_categories: ['requirements'],
    acceptance_requirements: judgment ? [
      '第三次落手前保持背身', '遮脸时核对面部表情', '第三声敲击结束前不得转身', '核对两帧之间的眨眼', '递出眼镜能否证明所有权及人物认知',
    ].map((content, index) => ({ id: 'judgment-' + index, content, stage: 'post' })) : [{ id: 'light', ...(segments || history ? { content: '确认画面光线' } : { content: '确认黄色画面', scope: '首帧' }), stage: 'post' }] })
  edges.push({ id: 'check-video', source_card: first.card_id, source_port: 'check_basis', target_card: 'check', target_port: 'check_basis' })
  input_order.check = { check_basis: ['check-video'] }
  await save(b, draft)
  const publish = async (color, id = first.card_id) => {
    ffmpeg('-y', '-f', 'lavfi', '-i', 'color=' + color + ':s=160x160:r=10:d=' + (id === rear ? 5 : 8), '-c:v', 'libx264', path)
    const run = await generate(id)
    if (id === rear) assert.equal(run.production.position_id, position)
    else versions.push({ ...first, run_id: run.id, file_id: run.nodes[0].outputs[0].file_id })
  }
  if (process.argv.includes('--derived-media')) {
    const { verifyDerivedMedia } = await import('./derivedMedia.mjs')
    return verifyDerivedMedia({ page, b, read, save, runtime, precheck, download, controls, api, third, publish, image, check })
  }
  await publish('yellow')
  if (history) {
    const { verifyHistoryCheck } = await import('./historyCheck.mjs')
    return verifyHistoryCheck({ page, publish, versions, b, read, save, runtime, download, controls, api, precheck, check })
  }
  await page.reload()
  await openCanvasCard(page, 'check')
  await page.getByRole('tab', { name: '产物验收' }).click()
  await page.getByRole('button', { name: '检查所选产物' }).click({ timeout: 6000 })
  const reports = () => read(b('/checks/check/reports'))
  for (let i = 0; i < 100 && !(await reports())[0]?.results.length; i++) await page.waitForTimeout(150)
  const [report] = await reports()
  console.log('验收', report?.id, report?.product, report?.executions, report?.omitted)
  if (judgment) {
    const [turn, face, blink, glasses] = report.results
    assert.deepEqual(report.results.map(r => r.outcome), ['nonconforming', ...Array(3).fill('indeterminate')])
    assert.equal(report.omitted.length, 1)
    assert.equal(report.omitted[0].item_id, report.items.find(i => i.field_id === 'judgment-2').id)
    assert.equal(report.omitted[0].status, 'unavailable')
    assert.match(report.omitted[0].reason, /音轨未核验/)
    assert.deepEqual(report.repairs ?? [], [])
    assert.match(turn.message, /落手前已经转身/)
    assert.match(turn.suggestion, /^可能原因.*转身提示/)
    assert.deepEqual(turn.observed_media[0].evidence_range, { start_ms: 1000, end_ms: 3000 })
    assert.match(face.message, /遮挡，无法判断/)
    assert.match(blink.message, /未取得.*多个采样时刻/)
    assert.equal(blink.observed_media[0].evidence_range ?? null, null)
    assert.match(glasses.observed_media[0].description, /递出眼镜/)
    assert.match(glasses.message, /无法判断归属和认知/)
    assert.match(glasses.boundary, /不能证明物品所有权或人物内心信念/)
    for (const result of report.results) assert.equal(result.observed_media[0].file_id, versions[3].file_id)
  } else {
    assert.deepEqual(report.results.map(r => r.outcome), ['risk'])
    assert.deepEqual(report.omitted, [])
  }
  const received = (await read(controls)).check_calls
  console.log('验收实收', received.map(call => call.pixels))
  assert.equal(received.length, 1)
  if (judgment) assert.deepEqual(received[0].requirements.map(r => r.field_id), ['judgment-0', 'judgment-1', 'judgment-3', 'judgment-4'])
  if (segments || judgment) {
    assert.deepEqual(received[0].audio, [false])
    assert.equal(received[0].duration_ms, 8000)
    assert.deepEqual(report.results[0].observed_media[0].video_range, { start_ms: 0, end_ms: 8000, sampling_fps: 2 })
  }
  assert.ok(received[0].pixels.length)
  for (const [r, g, b] of received[0].pixels) assert.ok(r > 230 && g > 230 && b < 20)
  assert.equal(report.product.file_id, versions[3].file_id)
  assert.equal(report.product.run_id, versions[3].run_id)
  const markers = ['100', '000', '010', '110', '101']
  const drawer = page.getByRole('complementary', { name: '画布成果' })
  const preview = item => drawer.getByRole('button', { name: '试看 · ' + item.file_id.slice(0, 8), exact: true })
  const choice = judgment ? versions[3] : second
  const inspect = async select => {
    await page.reload()
    await page.getByRole('button', { name: '画布成果', exact: true }).click()
    await drawer.getByRole('button', { name: '镜头选片' }).click()
    // 重开后逐份取原件解码首帧，按 RGB 通道识别版本，避免只核文件身份。
    for (const [index, item] of versions.entries()) {
      await preview(item).waitFor()
      const rgb = pixel(await download(item.file_id))
      assert.equal(Array.from(rgb, level => level > 230 ? '1' : level < 20 ? '0' : '?').join(''), markers[index])
    }
    if (select) {
      await preview(choice).locator('xpath=..').getByRole('button', { name: /^选用 / }).click()
      await page.getByRole('status', { name: '画布保存状态' }).filter({ hasText: '已保存' }).waitFor()
    }
    await preview(versions[3]).click()
    await drawer.getByText('原输入与依据', { exact: true }).click()
    const details = drawer.locator('[data-report-id="' + report.id + '"]')
    await details.waitFor()
    if (judgment) {
      const text = await details.innerText()
      for (const result of report.results) assert.ok(text.includes(result.message))
      assert.ok(text.includes(report.results[0].suggestion))
      assert.match(text, /1000–3000 毫秒/)
      assert.match(text, /不能证明物品所有权或人物内心信念/)
      assert.match(text, /第三声敲击结束前不得转身.*音轨未核验/)
    }
    await preview(first).click()
    const video = drawer.locator('video[data-preview-file-id="' + first.file_id + '"]')
    await video.evaluate(v => v.play())
    const source = await video.evaluate(v => v.currentSrc)
    assert.deepEqual(await (await page.request.get(source)).body(), await download(first.file_id))
    await drawer.getByText('原输入与依据', { exact: true }).click()
    await drawer.locator('details').filter({ hasText: '暂无匹配报告' }).first().waitFor()
    const { document } = await read(b())
    const shot = document.cards.find(c => c.productions?.some(p => p.model_card_id === first.card_id))
    const front = shot.productions.find(p => p.model_card_id === first.card_id)
    assert.deepEqual(shot.production_positions.find(p => p.position_id === front.position_id).selection, choice)
    const fixed = check.input.video_media.frames.first.file_id
    assert.equal(document.cards.find(c => c.file_id === fixed).frame_origin.source_file_id, third.file_id)
    assert.equal((await precheck()).input.video_media.frames.first.file_id, fixed)
    assert.deepEqual(await download(fixed), image)
    assert.equal((await runtime()).current_outputs[first.card_id][0].file_id, versions.at(-1).file_id)
    assert.deepEqual(await reports(), [report])
    console.log('重读', versions.map(v => v.file_id), '选用', choice.file_id, '固定', fixed)
  }
  if (process.argv.includes('--redo-check')) {
    // 读完建议直接离开，重开仍保留原状。选用未通过的版本另行操作。
    const unchanged = (await read(b())).document
    const taskIds = async () => (await read(api + '/api/v1/film/tasks')).items.map(t => t.task_id).sort()
    const initial = await taskIds()
    await page.reload()
    await page.getByRole('button', { name: '画布成果', exact: true }).click()
    await drawer.getByRole('button', { name: '镜头选片' }).click()
    await preview(choice).click()
    await drawer.getByText('原输入与依据', { exact: true }).click()
    const evidence = drawer.locator('[data-report-id="' + report.id + '"]')
    await evidence.waitFor()
    assert.ok((await evidence.innerText()).includes(report.results[0].suggestion))
    await page.keyboard.press('Escape')
    await drawer.waitFor({ state: 'hidden', timeout: 5000 })
    await page.reload()
    assert.deepEqual((await read(b())).document, unchanged)
    assert.deepEqual(await reports(), [report])
    assert.deepEqual(await taskIds(), initial)
    assert.deepEqual((await read(controls)).check_calls, received)
    await inspect(true)
    assert.deepEqual(await taskIds(), initial)
    console.log('忽略建议、保留原状、选用未通过版本', choice.file_id, initial)
  } else await inspect(true)
  await publish('magenta')
  await inspect(false)
  await publish('white', rear)
  await inspect(false)
  if (judgment) {
    await page.reload()
    const click = name => page.getByRole('button', { name, exact: true }).click({ timeout: 6000 })
    await click('画布成果')
    await click('原件交接')
    await click('核对原件')
    const review = page.getByRole('region', { name: '核对原件' })
    const pending = page.waitForEvent('download', { timeout: 8000 })
    await review.getByRole('button', { name: '下载原件' }).click()
    assert.deepEqual(await readFile(await (await pending).path()), await download(choice.file_id))
    assert.deepEqual(await reports(), [report])
  }
  if (process.argv.includes('--optimize-check')) {
    const { verifyOptimization } = await import('./optimizeCheck.mjs')
    await verifyOptimization({ page, b, read, reports, report, target: first.card_id })
  }
  const calls = await read(controls)
  for (const key of ['video_posts', 'video_queries', 'video_downloads', 'media_calls']) assert.equal(calls[key].length, 7)
  for (const call of calls.media_calls.slice(2, 6)) assert.deepEqual(call, after.media_calls.at(-1))
  const { path: route, body } = calls.media_calls.at(-1)
  assert.equal(route, '/ent/v2/img2video')
  assert.equal(body.model, 'viduq3-turbo')
  assert.equal(body.prompt, '保持跟拍，转身')
  assert.equal(body.duration, 5)
  assert.equal(body.images.length, 1)
  assert.deepEqual(Buffer.from(body.images[0].split(',')[1], 'base64'), image)
  assert.deepEqual(calls.check_calls, received)

  const tasks = (await read(api + '/api/v1/film/tasks')).items
  if (judgment) {
    assert.equal(tasks.length, 9) // 准备 1、试拍 1、正式制作 6、验收 1
    assert.ok(tasks.every(task => task.status === 'succeeded'))
  }
  console.log('任务', tasks.map(t => [t.task_id, t.status]))
  assert.equal((await runtime()).runs.length, 6)
  if (process.argv.includes('--redo-check')) {
    const { verifyRedo } = await import('./redoCheck.mjs')
    await verifyRedo({ page, b, read, save, runtime, controls, calls, front: first.card_id, rear, report, reports, path, ffmpeg, download })
  }
  if (segments) {
    const { verifySegmentCheck } = await import('./segmentCheck.mjs')
    await verifySegmentCheck({ page, b, read, save, runtime, controls, calls, front: first.card_id, rear, report, reports })
  }
}
