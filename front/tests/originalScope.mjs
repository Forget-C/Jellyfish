import assert from 'node:assert/strict'
import { join } from 'node:path'
import { readFile, rename, writeFile } from 'node:fs/promises'

export async function checkOriginalScope({ page, studio, read, list, fixture, controls, api, taskIds, tasks, canvas, query },
  { originalSheet, originalClaim, output, send, receipt, canvasPath, made }) {
  const { document, revision } = await read(canvasPath)
  const [, mixed, complete] = receipt.added.map(row => document.cards.find(c => c.id === row.card_id))
  const upload = async color => {
    const buffer = Buffer.from(await page.evaluate(color => {
      const canvas = document.createElement('canvas')
      const ctx = canvas.getContext('2d')
      ctx.fillStyle = color
      ctx.fillRect(0, 0, 300, 150)
      return canvas.toDataURL().split(',')[1]
    }, color), 'base64')
    const res = await page.request.post(studio + '/files/upload', { multipart: {
      project_id: 'canvas-project', usage_kind: 'generation_upload', file: { name: 'still.png', mimeType: 'image/png', buffer },
    } })
    assert.ok(res.ok(), await res.text())
    const file_id = (await res.json()).data.id
    document.cards.push({ id: color, type: 'content.image', file_id })
    return { buffer, source: { card_id: color, file_id } }
  }
  const one = await upload('red')
  const two = await upload('green')
  const choose = (pos, { source }) => Object.assign(pos, { external_sources: [...(pos.external_sources ?? []), source],
    selection: { ...source, modality: 'image' } })
  const position = purpose => mixed.production_positions.find(p => p.purpose === purpose)
  choose(position('image'), one)
  choose(complete.production_positions[0], two)
  complete.alternatives = [{ alternative_id: 'also', replaces: 'whole',
    production_positions: [choose({ position_id: 'other', purpose: 'image' }, one)] }]
  mixed.production_positions.find(p => p.position_id === 'front').selection = {
    file_id: made.file, card_id: made.data.card_id, run_id: made.data.run_id, modality: 'video', position: 0,
  }
  const sound = '对白,"别动"与雨声'
  if (originalSheet) mixed.sound = { text: sound }
  await send(canvasPath, { document, expected_revision: revision, request_id: crypto.randomUUID() }, 'PUT')
  const saved = await read(canvasPath)
  const click = name => page.getByRole('button', { name, exact: true }).click({ timeout: 6000 })
  await page.goto(list)
  await page.locator('a.chapter-canvas-open[href$="/canvases/' + canvas.id + '"]').click()
  const grants = []
  page.on('request', req => {
    if (new URL(req.url()).pathname.endsWith('/files/export')) grants.push(req.postDataJSON())
  })
  await click('画布成果')
  await click('原件交接')
  const panel = page.getByRole('region', { name: '原件交接' })
  const box = name => panel.getByRole('checkbox', { name, exact: typeof name === 'string' })
  await box('全部正式原件').uncheck()
  await box('第 8 场').check({ timeout: 4000 })
  assert.equal(await box('镜头 4').isChecked(), true)
  assert.equal(await box('第 9 场').isChecked(), false)
  await box('镜头 5').check()
  await box(/纯声音 3/).uncheck()
  await box(/独立图片 2/).uncheck()
  await box(/视频片段 5/).uncheck()
  await box(/视频片段 5/).check()
  const alt = panel.getByRole('checkbox', { name: /备选 1/ })
  assert.equal(await alt.isChecked(), false)
  await alt.check()
  await click('核对原件')
  const review = page.getByRole('region', { name: '核对原件' })
  console.log(await review.innerText())
  const rows = await review.getByRole('article').allInnerTexts()
  assert.deepEqual(rows.map(row => row.split('\n')[0]), [
    '第 8 场 · 002 · 镜头 4 · 正式 · 独立图片 1',
    '第 8 场 · 002 · 镜头 4 · 正式 · 视频片段 4',
    '第 8 场 · 002 · 镜头 4 · 正式 · 视频片段 5',
    '第 9 场 · 003 · 镜头 5 · 正式 · 起始图 1',
    '第 9 场 · 003 · 镜头 5 · 备选 · 备选 1 · 独立图片 1',
  ])
  assert.match(rows[2], /缺项/)
  assert.equal(await review.getByText('重名', { exact: true }).count(), 3)
  assert.equal(await review.getByText('重复使用', { exact: true }).count(), 2)
  assert.deepEqual(grants, [])
  const received = []
  page.on('download', file => received.push(file.suggestedFilename()))
  const names = new Set()
  const expected = [one, { source: { file_id: made.file }, buffer: await readFile(fixture.path) }, two, one]
  const downloads = review.getByRole('button', { name: '下载原件' })
  assert.equal(await downloads.count(), expected.length)
  const downloadAll = async () => {
    const offset = grants.length
    for (const [i, { buffer, source }] of expected.entries()) {
      const pending = page.waitForEvent('download', { timeout: 8000 })
      await downloads.nth(i).click()
      const file = await pending
      names.add(file.suggestedFilename())
      assert.deepEqual(await readFile(await file.path()), buffer)
      assert.equal(grants.length, offset + i + 1)
      assert.deepEqual(grants[offset + i], { file_ids: [source.file_id] })
    }
    assert.equal(names.size, 4)
  }
  if (originalClaim) {
    await page.setViewportSize({ width: 375, height: 768 })
    const claim = url => url.pathname.includes('/files/export/')
    const first = review.getByRole('article').first()
    await page.route(claim, async route => {
      const result = await route.fetch()
      assert.equal(result.status(), 200)
      assert.deepEqual(await result.body(), one.buffer)
      await route.abort()
    }, { times: 1 })
    await downloads.first().click()
    await first.getByRole('alert').waitFor({ timeout: 5000 })
    assert.match(await first.innerText(), /下载中断.*重试/)
    assert.deepEqual(received, [])
    assert.deepEqual(grants, [{ file_ids: [one.source.file_id] }])
    assert.equal(await downloads.count(), 4)
    const [retry] = await Promise.all([page.waitForEvent('download'), downloads.first().click()])
    assert.deepEqual(await readFile(await retry.path()), one.buffer)
    assert.equal(await first.getByRole('alert').count(), 0)
    const green = join(output, 'media', two.source.file_id + '.png')
    assert.deepEqual(await readFile(green), two.buffer)
    const row = review.getByRole('article').nth(3)
    for (const change of ['replace', 'remove']) {
      await page.route(claim, async route => {
        if (change === 'replace') await writeFile(green, one.buffer)
        else await rename(green, green + '.missing')
        await route.continue()
      }, { times: 1 })
      const [result] = await Promise.all([
        page.waitForResponse(r => claim(new URL(r.url()))),
        row.getByRole('button', { name: '下载原件' }).click(),
      ])
      assert.equal(result.status(), 404)
      await row.getByRole('alert').waitFor()
      assert.match(await row.innerText(), /原件不可用或下载已失效.*重新核对/)
      assert.deepEqual(received, [retry.suggestedFilename()])
      if (change === 'replace') await writeFile(green, two.buffer)
      else await rename(green + '.missing', green)
      await click('返回选择')
      await click('核对原件')
      await downloads.nth(3).waitFor()
    }
    // Restore access before the global project recheck so the row remains visible.
    const deny = async route => {
      await send(controls, { subject: ['default', 'admin'], denied_projects: ['canvas-project'] })
      const denied = await route.fetch()
      assert.equal(denied.status(), 403)
      assert.equal((await page.request.get(route.request().url())).status(), 403)
      await send(controls, { subject: ['default', 'admin'], denied_projects: [] })
      await route.fulfill({ response: denied })
    }
    await page.route(claim, deny, { times: 1 })
    await downloads.nth(1).click()
    const video = review.getByRole('article').nth(1)
    await video.getByRole('alert').waitFor({ timeout: 5000 })
    assert.match(await video.innerText(), /无权下载.*重新核对/)
    assert.ok(await panel.evaluate(node => node.scrollWidth <= node.clientWidth + 1))
    assert.deepEqual(received, [retry.suggestedFilename()])
    await click('附制作说明')
    const [report] = await Promise.all([page.waitForEvent('download'), click('下载制作说明 CSV')])
    const csv = await readFile(await report.path(), 'utf8')
    assert.match(csv, /视频片段 4[^\r\n]*无权下载/)
    assert.deepEqual(grants, [one.source.file_id, one.source.file_id, two.source.file_id, two.source.file_id, made.file]
      .map(id => ({ file_ids: [id] })))
    for (const partial of [false, true]) {
      await click('返回选择')
      await click('核对原件')
      await downloads.nth(3).waitFor()
      if (partial) {
        const [file] = await Promise.all([page.waitForEvent('download'), downloads.first().click()])
        assert.deepEqual(await readFile(await file.path()), one.buffer)
      }
      await page.route(claim, deny, { times: 1 })
      await downloads.nth(partial ? 3 : 0).click()
      await review.getByRole('alert').first().waitFor()
      const [sheet] = await Promise.all([page.waitForEvent('download'), click('下载制作说明 CSV')])
      const rows = (await readFile(await sheet.path(), 'utf8')).split('\r\n')
      assert.match(rows[1], partial ? /已领取/ : /无权下载/)
      assert.match(rows[5], /无权下载/)
      assert.match(rows[2], /未领取/)
    }
    await click('返回选择')
    await click('核对原件')
    await downloads.nth(3).waitFor()
  }
  await downloadAll()
  if (originalSheet) {
    assert.deepEqual(received, [...names])
    await click('附制作说明')
    const notes = review.getByRole('textbox', { name: '后期备注' })
    const note = '保留,"前景"\n' + '调整光线'.repeat(500)
    await notes.first().fill(note)
    await notes.last().fill('=另作转场')
    await downloadAll()
    const desktop = page.viewportSize()
    for (const viewport of [desktop, { width: 390, height: 844 }]) {
      await page.setViewportSize(viewport)
      await notes.first().scrollIntoViewIfNeeded()
      assert.ok(await panel.evaluate(node => node.scrollWidth <= node.clientWidth + 1))
    }
    await page.setViewportSize(desktop)
    const [file] = await Promise.all([page.waitForEvent('download'), click('下载制作说明 CSV')])
    const csv = await readFile(await file.path(), 'utf8')
    assert.deepEqual(received, [...names, ...names, '制作说明.csv'])
    assert.equal(grants.length, 8)
    const [red, video, green, again] = names
    const expectedRows = [
      ['镜号', '类别', '用途及顺序', '文件名', '预计使用秒数', '原件实长（秒）', '对白与声音', '交接', '后期备注', '状态', '场次'],
      ['002', '正式', '独立图片 1', red, '', '', sound, '', note, '已领取', '第 8 场'],
      ['002', '正式', '视频片段 4', video, '2', '5', sound, '保持姿势', '', '已领取', '第 8 场'],
      ['002', '正式', '视频片段 5', '', '2', '', sound, '', '', '缺项', '第 8 场'],
      ['003', '正式', '起始图 1', green, '', '', '', '', '', '已领取', '第 9 场'],
      ['003', '备选', '备选 1 · 独立图片 1', again, '', '', '', '', "'=另作转场", '已领取', '第 9 场'],
    ]
    assert.equal(csv, '\uFEFF' + expectedRows.map(row => row.map(value => '"' + value.replaceAll('"', '""') + '"').join(',')).join('\r\n'))
  }
  await click('返回选择')
  await click('原件交接')
  assert.deepEqual(await read(canvasPath), saved)
  assert.deepEqual((await read(studio + '/generation-canvases/' + canvas.id + '/runtime' + query)).runs, made.runs)
  assert.deepEqual(taskIds(await read(api + '/api/v1/film/tasks')), [...taskIds(tasks), ...made.data.task_ids].sort())
  const after = await read(controls)
  for (const key of ['analysis_calls', 'direction_calls', 'calls', 'check_calls', 'media_calls', 'video_posts', 'video_queries', 'video_downloads']) {
    assert.deepEqual(after[key], made.after[key])
  }
  console.log('原件核对', saved.revision, names, grants)
}
