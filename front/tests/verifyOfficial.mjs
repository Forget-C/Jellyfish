import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { openSummaryMenu, openCanvasCard, closeCanvasDetails } from './generationCanvasWorkbench.browser-helpers.mjs'

export async function verifyOfficial({ page, read, send, list, url, canvas, shot, primary, alt, pairRange,
  receipt, detail, controls, prepared, api, baseline, fixture, studio, query }) {
  const endpoint = suffix => studio + '/generation-canvases/' + receipt.canvas_id + suffix + query
  const tasks = api + '/api/v1/film/tasks'
  const runs = async () => (await read(endpoint('/runtime'))).runs
  const ids = rows => rows.map(row => row.position.position_id)
  const range = pairRange ? ids(primary).slice(0, 2) : 'whole'
  const plan = shot.alternatives[0]
  assert.equal(!!plan.is_official, false)
  assert.deepEqual(plan.replaces, range)
  assert.deepEqual(shot.production_positions.map(p => p.position_id), ids(primary))
  assert.deepEqual(plan.production_positions.map(p => p.position_id), ids(alt.positions))
  assert.deepEqual((await read(detail)).first_delivery, receipt)
  assert.deepEqual(await runs(), [])
  assert.deepEqual(await read(tasks), baseline)
  const counts = ['calls', 'analysis_calls', 'check_calls', 'direction_calls', 'media_calls', 'video_posts', 'video_queries', 'video_downloads', 'video_cancellations']
  for (const key of counts) assert.deepEqual((await read(controls))[key], prepared[key])
  const positions = [...ids(primary), ...ids(alt.positions)]
  console.log('准备分析', prepared.analysis_calls.length, '范围', range, '每位置一次，仅首段再做一次', positions)
  await page.goto(list)
  const { revision, document } = structuredClone(canvas)
  const cards = positions.map(id => shot.productions.find(p => p.position_id === id).model_card_id)
  for (const [i, id] of cards.entries()) {
    document.cards.find(c => c.id === id).prompt = { segments: [{ kind: 'text', id: crypto.randomUUID(), text: '码头上摇' + i }] }
  }
  await send(url, { request_id: crypto.randomUUID(), expected_revision: revision, document }, 'PUT')
  const picks = []
  for (const [i, card_id] of [...cards, cards[0]].entries()) {
    const color = ['red', 'blue', 'yellow', 'green', 'white', 'black'][i]
    execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'color=' + color + ':s=128x128:r=10:d=8', '-c:v', 'libx264', fixture + '/sample.mp4'])
    const { preview_token } = await send(endpoint('/precheck'), { card_id })
    const data = await send(endpoint('/runs'), { request_id: crypto.randomUUID(), preview_token })
    const index = i % cards.length
    assert.equal(data.production.position_id, positions[index])
    for (let n = 0; n < 120; n++) {
      const run = (await runs()).find(r => r.id === data.run_id)
      if (run?.lifecycle === 'finished') {
        const [node] = run.nodes
        assert.equal(node.status, 'succeeded')
        assert.deepEqual(data.task_ids, [node.task_id])
        const file_id = node.outputs[0].file_id
        console.log(color, data.run_id, node.task_id, file_id)
        const bytes = await readFile(fixture + '/sample.mp4')
        picks.push({ file_id, bytes, run_id: run.id, card_id })
        break
      }
      await page.waitForTimeout(200)
    }
    assert.equal(picks.length, i + 1)
  }
  const history = await runs()
  const jobs = await read(tasks)
  const observed = await read(controls)
  assert.equal(history.length, picks.length)
  for (const key of ['video_posts', 'video_queries', 'video_downloads']) assert.equal(observed[key].length, picks.length)
  assert.deepEqual(observed.media_calls.map(c => c.body.prompt), [...cards, cards[0]].map((_, i) => '码头上摇' + i % cards.length))
  assert.equal(jobs.items.length, baseline.items.length + picks.length)
  console.log('实收', observed.media_calls, '任务', jobs.items.map(t => [t.task_id, t.status]))
  const button = name => page.getByRole('button', { name, exact: true })
  const click = name => button(name).click({ timeout: 6000 })
  const saved = () => page.getByRole('status', { name: '画布保存状态' }).filter({ hasText: '已保存' }).waitFor()
  const open = async () => {
    await page.goto(list)
    await page.getByRole('region', { name: '已有画布' }).getByRole('link', { name: '打开画布', exact: true }).click()
    await page.waitForURL('**/canvases/' + receipt.canvas_id)
  }
  await open()
  if (pairRange) {
    await openCanvasCard(page, shot.id)
    await click('添加备选拍法')
    await click('替代片段 2')
    await click('替代片段 3')
    await click('确认范围')
    await page.getByText(/请先整理拍法/).waitFor()
    await click('放弃添加')
    await closeCanvasDetails(page)
  }
  await click('画布成果')
  await click('镜头选片')
  const preview = pick => button('试看 · ' + pick.file_id.slice(0, 8))
  for (const pick of picks.slice(0, -1)) {
    await preview(pick).locator('xpath=..').getByRole('button', { name: /^选用 / }).click()
    await saved()
  }
  const verifyFiles = process.argv.includes('--file-picks')
  const backup = picks[primary.length]
  const file = pick => studio + '/files/' + pick.file_id
  const verify = async (pick, count) => {
    const record = await read(file(pick))
    assert.equal(record.usage_count, count, JSON.stringify(record))
    assert.equal(record.can_request_deletion, false)
    const index = picks.indexOf(pick)
    const locations = record.canvas_locations.filter(row => row.kind === 'selection')
    assert.deepEqual(locations.map(row => [row.card_id, row.position_id, row.alternative_id]),
      [[shot.id, positions[index], index < primary.length ? undefined : plan.alternative_id]])
    assert.equal((await page.request.delete(file(pick) + '?project_id=' + document.project_id)).status(), 409)
  }
  if (verifyFiles) {
    for (const [i, pick] of picks.slice(0, -1).entries()) await verify(pick, i ? 2 : 1)
    await open()
    const card = page.locator('[data-card-id="' + backup.card_id + '"]')
    await openSummaryMenu(card)
    await card.getByRole('button', { name: '删除卡片', exact: true }).press('Enter')
    const save = page.waitForResponse(r => r.request().method() === 'PUT' && new URL(r.url()).pathname === new URL(url).pathname)
    await page.getByRole('button', { name: '确认删除', exact: true }).click()
    assert.ok((await save).ok())
    await card.waitFor({ state: 'detached' })
    await verify(backup, 1)
    await open()
    await click('画布成果')
    await click('镜头选片')
  }
  const check = async official => {
    const current = (await read(url)).document.cards.find(c => c.id === shot.id)
    assert.equal(current.alternatives.length, 1)
    const [chosen] = current.alternatives
    assert.equal(!!chosen.is_official, official)
    assert.deepEqual(chosen.replaces, range)
    const all = [...current.production_positions, ...chosen.production_positions]
    assert.deepEqual(all.map(p => p.position_id), positions)
    assert.deepEqual(all.map(p => p.selection), picks.slice(0, -1).map(({ file_id, card_id, run_id }) =>
      ({ file_id, card_id, run_id, position: 0, modality: 'video' })))
  }
  for (const official of [true, false]) {
    await check(!official)
    const target = picks[official ? primary.length : 0]
    await preview(target).click()
    await page.getByRole('complementary', { name: '画布成果' }).locator('video[data-preview-file-id="' + target.file_id + '"]').evaluate(v => v.play())
    await check(!official)
    await click('结束试看')
    await click(official ? '切换为备选 1' : '切回原拍法')
    const review = await page.getByRole('region', { name: '核对切换' }).innerText()
    assert.ok(review.includes(pairRange ? '片段 1–2' : '整镜') && review.includes('汽笛将响，镜头上摇'), review)
    const original = picks.slice(0, primary.length)
    const alternative = [...picks.slice(primary.length, -1), ...original.slice(2)]
    const [before, after] = review.split('切换后')
    const order = official ? alternative : original
    for (const [text, expected] of [[before, official ? original : alternative], [after, order]]) {
      assert.deepEqual(text.match(/(?<=· )[a-f0-9]{8}\b/g), expected.map(p => p.file_id.slice(0, 8)), review)
    }
    await click('确认切换')
    await saved()
    await open()
    await check(official)
    if (verifyFiles) await verify(backup, 1)
    await click('画布成果')
    await click('设计预览')
    await click('全画布')
    await click('正式连播')
    const player = page.getByRole('region', { name: '实际成果' })
    const playing = pick => page.waitForFunction(file => {
      const video = document.querySelector('[aria-label="实际成果"] video')
      return video?.src.includes(file) && video.readyState >= 2
    }, pick.file_id, { timeout: 5000 })
    // 单镜会恢复上次播放位置。局部切回后第三段仍在正式队列中，先核实续播，再逐段回到开头。
    if (pairRange && !official) {
      for (const pick of [order[2], order[1]]) {
        await playing(pick)
        await player.getByRole('button', { name: '上一段', exact: true }).click()
      }
    }
    for (const [i, pick] of order.entries()) {
      if (i) await player.getByRole('button', { name: '下一段', exact: true }).click()
      await playing(pick)
    }
    assert.ok(await player.getByRole('button', { name: '下一段', exact: true }).isDisabled())
    console.log('正式连播', order.map(p => p.file_id))
    await open()
    await click('画布成果')
    await click('镜头选片')
  }
  await check(false)
  if (verifyFiles) {
    // 同一张卡已有更新结果，原件缺失时不能自动改播新版本。
    await send(controls, { selection_mp4: picks[0].file_id })
    try {
      await open()
      await click('画布成果')
      await click('设计预览')
      await click('全画布')
      await click('正式连播')
      const player = page.getByRole('region', { name: '实际成果' })
      if (pairRange) {
        for (let i = 0; i < 2; i++) await player.getByRole('button', { name: '上一段', exact: true }).click()
      }
      await player.getByText('选片原件读取失败').waitFor({ timeout: 8000 })
      assert.equal(await player.locator('video').count(), 0)
      await check(false)
    } finally {
      await send(controls, { selection_mp4: picks[0].file_id, restore: true })
    }
    const update = async change => {
      const latest = await read(url)
      change(latest.document.cards.find(card => card.id === shot.id))
      await send(url, { request_id: crypto.randomUUID(), expected_revision: latest.revision, document: latest.document }, 'PUT')
    }
    await update(card => card.alternatives[0].production_positions.reverse())
    await verify(backup, 1)
    const files = await page.context().browser().newPage({ locale: 'zh-CN' })
    await files.context().addInitScript(() => { window.__ENV = { BACKEND_URL: window.location.origin } })
    await files.goto(new URL('/files?file=' + backup.file_id, page.url()).href)
    const link = files.getByRole('dialog').getByRole('link', { name: /正式选片/ })
    const label = await link.innerText()
    for (const key of [plan.alternative_id, positions[primary.length]]) assert.ok(label.includes(key), label)
    const popup = files.waitForEvent('popup')
    await link.press('Enter')
    const target = await popup
    await target.waitForURL('**/canvases/' + document.id + '?card=' + shot.id)
    await target.locator('[data-card-id="' + shot.id + '"]').waitFor()
    await target.close()
    await files.close()
    await update(card => { delete card.production_positions[0].selection })
    const released = await read(file(picks[0]))
    assert.equal(released.usage_count, 0)
    assert.equal(released.usage_status, 'history')
    await verify(backup, 1)
    console.log('仅备选', document.id, shot.id, label, backup.file_id, '仅历史', picks[0].file_id)
  }
  assert.deepEqual(await runs(), history)
  assert.deepEqual(await read(tasks), jobs)
  for (const key of counts) assert.deepEqual((await read(controls))[key], observed[key])
  for (const pick of picks) assert.deepEqual(await (await page.request.get(studio + '/files/' + pick.file_id + '/download')).body(), pick.bytes)
}
