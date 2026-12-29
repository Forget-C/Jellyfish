import assert from 'node:assert/strict'

export async function verifySubset({ readyBeforeConfirm, page, first, b, list, save, read, send, click, calls, controls, a, original, history }) {
  console.log('独立雨夜保留。B 先单发前置图，缺稿、未建卡、等待首帧、占用均不发，确认只发天亮一次，前置完成不补发。')
  await calls()
  const initial = await read(controls)
  const { document } = await save(b, doc => {
    const [one, two, three] = first.added.map(row => doc.cards.find(c => c.id === row.card_id))
    const target = three.productions[0].model_card_id
    one.production_positions.push({ position_id: 'key', purpose: 'key_frame' })
    one.productions.push({ model_card_id: 'sun', position_id: 'key', role: 'image' })
    two.production_positions.push({ position_id: 'empty', purpose: 'key_frame', intent: '院门远景' })
    doc.cards.push({ id: 'sun', type: 'model.image', model_id: 'story-image-model',
      prompt: { segments: [{ kind: 'text', id: 'day', text: '晴空' }] },
      config: { count: 1, target_ratio: '1:1', resolution_profile: 'standard' } })
    doc.cards.find(c => c.id === target).input_bindings = [{ id: 'frame', input_port: 'first_frame',
      source: { canvas_id: first.canvas_id, card_id: 'sun', port_id: 'image', position: 0 } }]
    doc.input_order = { ...doc.input_order, [target]: { first_frame: ['edge'] } }
    doc.edges.push({ id: 'edge', source_card: 'sun', source_port: 'image', target_card: target, target_port: 'first_frame' })
    doc.display_titles = { ...doc.display_titles, 'card:sun': '日光' }
    for (const [i, shot] of [one, two, three].entries())
      doc.display_titles['card:' + shot.productions[0].model_card_id] = ['天亮', '缺稿', '关门'][i]
  })
  const ids = first.added.map(row => document.cards.find(c => c.id === row.card_id).productions[0].model_card_id)
  await send(controls, { media_hold: true })
  const { preview_token } = await send(b('/precheck'), { card_id: 'sun' })
  const upstream = await send(b('/runs'), { request_id: crypto.randomUUID(), preview_token })
  console.log(upstream)
  const writes = []
  page.on('request', request => {
    if (request.url().includes('/run-selection?')) writes.push(request.postDataJSON().map(item => item.card_id))
  })
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(list)
  await page.getByRole('region', { name: '已有画布' }).getByRole('link', { name: '分批准备', exact: true }).click()
  const panel = page.getByRole('complementary', { name: '生成控制' })
  const expand = async () => {
    if (!await panel.isVisible()) await click('生成控制')
    for (const name of ['镜头 1', '镜头 2', '镜头 3']) {
      const button = panel.getByRole('button', { name, exact: true })
      if (await button.getAttribute('aria-expanded', { timeout: 5000 }) === 'false') await button.click()
    }
    console.log(await panel.innerText())
  }
  await expand()
  const row = name => panel.getByRole('article').filter({ has: page.getByRole('checkbox', { name: '选择' + name, exact: true }) })
  assert.match(await row('缺稿').innerText(), /未填写正文/)
  assert.match(await row('关门').innerText(), /等待素材/)
  assert.equal(await panel.getByRole('button', { name: '定位镜头' }).count(), 1)
  assert.match(await panel.innerText(), /院门远景\s*尚未建卡/)
  assert.match(await row('日光').innerText(), /运行中|排队/)
  for (const name of ['天亮', '缺稿', '关门', '日光'])
    await panel.getByRole('checkbox', { name: '选择' + name, exact: true }).check()
  await click('核对本次生成')
  await panel.getByText('费用未知', { exact: true }).waitFor({ timeout: 5000 })
  console.log(await panel.innerText())
  assert.match(await panel.innerText(), /可提交.*1 次.*1 个视频.*8 秒/)
  assert.deepEqual(writes, [])
  assert.deepEqual((await read(b('/runtime'))).runs.map(run => run.id), [upstream.run_id])
  assert.deepEqual((await read(controls)).media_calls.map(item => item.body.prompt), ['雨夜', '晴空'])
  if (readyBeforeConfirm) {
    await send(controls, { media_hold: false })
    await panel.getByText('已产出，勾选将重做，可能再次计费').waitFor({ timeout: 15000 })
    assert.match(await panel.innerText(), /可提交.*1 次.*1 个视频.*8 秒/)
    assert.equal(await panel.getByRole('checkbox', { name: '本次提交 日光' }).isDisabled(), true)
    assert.equal(await panel.getByRole('checkbox', { name: '本次提交 关门' }).isDisabled(), true)
  }
  const pending = page.waitForResponse(response => response.url().includes('/run-selection?'))
  await click('确认生成就绪项')
  const receipts = (await (await pending).json()).data
  console.log(receipts)
  assert.deepEqual(writes, [[ids[0]]])
  assert.deepEqual(receipts.map(item => item.status), ['accepted'])
  const accepted = receipts[0].receipt
  assert.equal(accepted.production.shot_card_id, first.added[0].card_id)
  assert.equal(accepted.production.position_id, 'segment0')
  if (!readyBeforeConfirm) {
    await page.reload()
    await expand()
    assert.match(await row('天亮').innerText(), /排队中/)
    assert.match(await row('关门').innerText(), /等待素材/)
    await row('关门').getByRole('button', { name: '定位前置' }).click()
    await page.locator('[data-card-id="sun"]:focus').waitFor({ timeout: 4000 })
    await send(controls, { media_hold: false })
  }
  for (let i = 0; i < 120; i++) {
    const { runs } = await read(b('/runtime'))
    assert.deepEqual(runs.map(run => run.id).sort(), [upstream.run_id, accepted.run_id].sort())
    if (runs.every(run => run.lifecycle === 'finished')) {
      for (const receipt of [upstream, accepted]) {
        const { nodes } = runs.find(run => run.id === receipt.run_id)
        assert.deepEqual(nodes.map(n => n.task_id), receipt.task_ids)
        assert.equal(nodes[0].status, 'succeeded')
        assert.equal(nodes[0].card_id, receipt.card_id)
        assert.ok(nodes[0].outputs[0].file_id)
        console.log(receipt.card_id, nodes[0].result_set_id, nodes[0].outputs[0].file_id)
      }
      break
    }
    await page.waitForTimeout(200)
    if (i === 119) assert.fail('运行未完成')
  }
  await page.reload()
  await expand()
  assert.match(await row('天亮').innerText(), /1 项成果/)
  assert.match(await row('缺稿').innerText(), /未填写正文/)
  assert.doesNotMatch(await row('关门').innerText(), /等待素材/)
  assert.match(await panel.innerText(), /已选 0 张/)
  const next = await send(b('/precheck'), { card_id: ids[2] })
  console.log(next.can_run, next.diagnostics)
  assert.equal(next.can_run, true)
  const locate = page.getByRole('button', { name: '定位镜头', exact: true })
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 })
    await locate.scrollIntoViewIfNeeded()
    const box = await locate.boundingBox()
    assert.ok(box.x >= 0 && box.x + box.width <= width)
    if (process.env.JELLYFISH_BROWSER_OUTPUT)
      await locate.locator('..').screenshot({ path: process.env.JELLYFISH_BROWSER_OUTPUT + '/missing-' + width + '.png' })
  }
  await locate.click()
  await page.getByRole('button', { name: '继续完善拍摄方案' }).waitFor({ timeout: 5000 })
  assert.deepEqual((await read(b())).document, document)
  assert.deepEqual(await read(a()), original)
  assert.deepEqual((await read(a('/runtime'))).runs, history.runs)
  const state = await read(controls)
  console.log(state.media_calls)
  for (const key of ['analysis_calls', 'direction_calls', 'calls', 'check_calls', 'video_cancellations'])
    assert.deepEqual(state[key], initial[key])
  assert.deepEqual(state.media_calls.map(row => row.body.prompt), ['雨夜', '晴空', '天亮'])
  assert.deepEqual(writes, [[ids[0]]])
  assert.equal((await read(b('/runtime'))).runs.length, 2)
}
