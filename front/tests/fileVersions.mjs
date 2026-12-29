import assert from 'node:assert/strict'

export async function verifyFileVersions({ detail: planUrl, page, versions, path, ffmpeg, generate, b, read, runtime, precheck, download, controls, studio, image, check }) {
  const [first, second, third] = versions
  const drawer = page.getByRole('complementary', { name: '画布成果' })
  const open = async () => {
    await page.reload()
    await page.getByRole('button', { name: '画布成果', exact: true }).click()
    await drawer.getByRole('button', { name: '镜头选片' }).click()
  }
  const preview = item => drawer.getByRole('button', { name: '试看 · ' + item.file_id.slice(0, 8), exact: true })
  await open()
  await preview(first).click()
  const video = drawer.locator('video[data-preview-file-id="' + first.file_id + '"]')
  await video.evaluate(v => v.play())
  const source = await video.evaluate(v => v.currentSrc)
  assert.deepEqual(await (await page.request.get(source)).body(), await download(first.file_id))
  await preview(second).locator('xpath=..').getByRole('button', { name: /^选用 / }).click()
  await page.getByRole('status', { name: '画布保存状态' }).filter({ hasText: '已保存' }).waitFor()

  const { document, id } = await read(b())
  const shot = document.cards.find(c => c.productions?.some(p => p.model_card_id === first.card_id))
  const front = shot.productions.find(p => p.model_card_id === first.card_id)
  const selected = doc => doc.cards.find(c => c.id === shot.id).production_positions.find(p => p.position_id === front.position_id).selection
  assert.deepEqual(selected(document), second)
  ffmpeg('-y', '-f', 'lavfi', '-i', 'color=yellow:s=160x160:r=10:d=8', '-c:v', 'libx264', path)
  const run = await generate(first.card_id)
  const fourth = { ...first, run_id: run.id, file_id: run.nodes[0].outputs[0].file_id }
  const calls = await read(controls)
  const current = await runtime()
  const expected = [
    [first, [], null],
    [second, [['selection', shot.id]], /正式选片/],
    [third, [], null],
    [fourth, [['current_output', first.card_id]], /当前输出/],
  ]
  assert.equal(new Set(expected.map(([item]) => item.file_id)).size, 4)
  assert.equal(current.runs.length, 4)
  assert.equal(current.current_outputs[first.card_id][0].file_id, fourth.file_id)
  await open()
  const files = await page.context().browser().newPage({ locale: 'zh-CN' })
  await files.context().addInitScript(() => { window.__ENV = { BACKEND_URL: window.location.origin } })
  for (const [item, locations, label] of expected) {
    await preview(item).click()
    const entry = current.runs.find(row => row.id === item.run_id)
    assert.equal(entry.production.position_id, front.position_id)
    assert.equal(entry.nodes[0].outputs[0].file_id, item.file_id)
    const url = studio + '/files/' + item.file_id
    const detail = await read(url)
    console.log('版本', item, detail.usage_status, detail.usage_count, detail.canvas_locations)
    assert.deepEqual(detail.canvas_locations.map(row => [row.kind, row.card_id]), locations)
    assert.equal(detail.usage_count, locations.length)
    assert.equal(detail.usage_status, label ? 'in_use' : 'history')
    assert.equal(detail.generation_task_id, entry.nodes[0].task_id)
    await files.goto(new URL('/files?file=' + item.file_id, page.url()).href)
    await files.getByRole('dialog').getByText('#' + entry.nodes[0].task_id).first().waitFor()
    if (!label) continue
    assert.equal(detail.can_request_deletion, false)
    assert.equal((await page.request.delete(url + '?project_id=' + document.project_id)).status(), 409)
    const popup = files.waitForEvent('popup')
    await files.getByRole('dialog').getByRole('link', { name: label }).press('Enter')
    const target = await popup
    await target.waitForURL('**/canvases/' + id + '?card=' + locations[0][1])
    await target.locator('[data-card-id="' + locations[0][1] + '"]').waitFor()
    await target.close()
  }
  const reopened = (await read(b())).document
  assert.deepEqual(selected(reopened), second)
  const fixed = check.input.video_media.frames.first.file_id
  assert.equal(reopened.cards.find(c => c.file_id === fixed).frame_origin.source_file_id, third.file_id)
  assert.equal((await precheck()).input.video_media.frames.first.file_id, fixed)
  assert.deepEqual(await download(fixed), image)
  assert.deepEqual((await runtime()).runs, current.runs)
  if (process.argv.includes('--file-race')) {
    const { raceSelections } = await import('./raceSelections.mjs')
    await raceSelections({ page, files, studio, url: b(), planUrl, first, shot, front, selected, download })
  }
  await files.close()
  const after = await read(controls)
  for (const key of ['calls', 'analysis_calls', 'direction_calls', 'check_calls', 'video_cancellations',
    'media_calls', 'video_posts', 'video_queries', 'video_downloads']) assert.deepEqual(after[key], calls[key], key)
  console.log('四版重读', id, fixed, calls.video_posts.length, after.video_posts.length)
}
