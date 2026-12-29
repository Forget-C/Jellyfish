import assert from 'node:assert/strict'

export async function verifySelection({ page, first, b, list, save, read, click, calls, controls, studio, trialPick, a, original, history }) {
  console.log('第一场前两镜默认选两段一图，第三镜多尝试、外部满足、备选不选。取消不发。仅提交第一镜视频和三图卡各一次，保留独立试拍，不选片不重做。')
  const initial = await read(controls)
  await calls()
  const { document } = await save(b, doc => {
    const [one, two, three] = first.added.map(row => doc.cards.find(c => c.id === row.card_id))
    const [link] = three.productions
    doc.cards.push({ ...doc.cards.find(c => c.id === link.model_card_id), id: 'extra' })
    three.productions.push({ ...link, model_card_id: 'extra' })
    const image = { id: 'sun', type: 'model.image', model_id: 'story-image-model',
      prompt: { segments: [{ kind: 'text', id: 'day', text: '晴空' }] },
      config: { count: 3, target_ratio: '1:1', resolution_profile: 'standard' } }
    one.production_positions.push({ position_id: 'key', purpose: 'key_frame' })
    one.productions.push({ model_card_id: 'sun', position_id: 'key', role: 'image' })
    two.alternatives = [{ alternative_id: 'rain', replaces: 'whole', production_positions: [{ position_id: 'alt', purpose: 'key_frame' }] }]
    two.productions.push({ model_card_id: 'cloud', position_id: 'alt', role: 'image' })
    three.production_positions.push({ position_id: 'fixed', purpose: 'video',
      external_sources: [{ card_id: 'outside', file_id: trialPick.file_id }] })
    three.productions.push({ ...link, position_id: 'fixed', model_card_id: 'late' })
    doc.cards.push(image, { ...image, id: 'cloud' }, { id: 'outside', type: 'content.video', file_id: trialPick.file_id },
      { ...doc.cards.find(c => c.id === link.model_card_id), id: 'late' })
    for (const id of ['front', 'rear']) {
      two.alternatives[0].production_positions.push({ position_id: id, purpose: 'video' })
      two.productions.push({ model_card_id: id, role: 'segment', position_id: id })
      doc.cards.push({ id, type: 'model.video', model_id: 'story-video-model', prompt: image.prompt,
        input_bindings: [{ id: 'frame', input_port: 'first_frame',
          source: { canvas_id: first.canvas_id, card_id: 'sun', port_id: 'image', position: 0 } }] })
      doc.input_order = { ...doc.input_order, [id]: { first_frame: [id + '-edge'] } }
      doc.edges.push({ id: id + '-edge', source_card: 'sun', source_port: 'image', target_card: id, target_port: 'first_frame' })
    }
    doc.display_titles = { ...doc.display_titles, 'card:sun': '日光', 'card:cloud': '云层备选', 'card:late': '外部另试' }
  })
  const video = document.cards.find(c => c.id === first.added[0].card_id).productions[0].model_card_id
  const ids = [video, 'sun'].sort()
  const checks = []
  const writes = []
  page.on('request', request => {
    if (request.url().includes('/precheck?')) checks.push(request.postDataJSON().card_id)
    if (request.url().includes('/run-selection?')) writes.push(request.postDataJSON().map(item => item.card_id).sort())
  })
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(list)
  await page.getByRole('region', { name: '已有画布' }).getByRole('link', { name: '分批准备', exact: true }).click()
  await click('生成控制')
  const check = name => page.getByRole('checkbox', { name, exact: true })
  const scene = check('选择第 1 场')
  const count = (n, hidden = 0) => page.getByText('已选 ' + n + ' 张，筛选外 ' + hidden + ' 张').waitFor({ timeout: 4000 })
  await scene.check({ timeout: 8000 })
  await count(3)
  await check('选择镜头 2').uncheck()
  assert.equal(await scene.getAttribute('aria-checked'), 'mixed')
  const panel = page.getByRole('complementary', { name: '生成控制' })
  const expand = async name => {
    const button = panel.getByRole('button', { name, exact: true })
    if (await button.getAttribute('aria-expanded') === 'false') await button.click()
  }
  await expand('镜头 1')
  await check('选择日光').uncheck({ timeout: 4000 })
  await count(1)
  await check('选择关键图 2').check()
  await count(2)
  await check('选择日光').uncheck()
  const filter = page.getByLabel('筛选生成卡')
  await filter.selectOption({ label: '等待素材' })
  await expand('镜头 2')
  assert.equal(await panel.getByRole('button', { name: '加入前置卡' }).count(), 2)
  await panel.getByRole('button', { name: '加入前置卡' }).first().click()
  await count(2, 2)
  assert.equal(await panel.getByRole('button', { name: '已加入前置卡' }).count(), 2)
  await filter.selectOption({ label: '图片' })
  await check('选择日光').uncheck()
  await count(1, 1)
  await check('选择未生成项').check()
  await count(2, 1)
  await click('核对本次生成')
  await click('取消核对')
  assert.deepEqual(checks.sort(), ids)
  assert.deepEqual(writes, [])
  assert.deepEqual((await read(b('/runtime'))).runs, [])
  await calls()
  await expand('镜头 2')
  await check('选择云层备选').check()
  await filter.selectOption({ label: '视频' })
  await expand('镜头 3')
  await check('选择外部另试').check()
  await count(4, 2)
  await click('核对本次生成')
  await check('本次提交 云层备选').uncheck()
  await check('本次提交 外部另试').uncheck()
  assert.match(await panel.innerText(), /全部安排 · 3 镜头 · 4 位置 · 4 张卡/)
  assert.match(await panel.innerText(), /可提交 · 1 镜头 · 2 位置 · 2 张卡/)
  const pending = page.waitForResponse(r => r.url().includes('/run-selection?'))
  await click('确认生成就绪项')
  const receipts = (await (await pending).json()).data
  console.log(receipts)
  assert.deepEqual(receipts.map(item => item.status), ['accepted', 'accepted'])
  assert.deepEqual(writes, [ids])
  assert.deepEqual(checks.sort(), [...ids, ...ids, 'cloud', 'late'].sort())
  for (let i = 0; i < 120; i++) {
    const { runs } = await read(b('/runtime'))
    if (runs.length === 2 && runs.every(r => r.lifecycle === 'finished')) {
      assert.deepEqual(runs.map(r => r.id).sort(), receipts.map(item => item.receipt.run_id).sort())
      const nodes = runs.flatMap(r => r.nodes)
      assert.deepEqual(nodes.map(n => n.card_id).sort(), ids)
      for (const node of nodes) {
        assert.equal(node.status, 'succeeded')
        const { receipt } = receipts.find(item => item.card_id === node.card_id)
        assert.deepEqual(receipt.task_ids, [node.task_id])
        assert.equal(receipt.production.shot_card_id, first.added[0].card_id)
        assert.equal(receipt.production.position_id, node.card_id === video ? 'segment0' : 'key')
        const files = node.outputs.map(item => item.file_id)
        console.log(node.card_id, node.task_id, node.result_set_id, files)
        assert.equal(files.length, node.card_id === video ? 1 : 3)
        assert.equal(new Set(files).size, files.length)
        for (const file of files) assert.ok((await page.request.get(studio + '/files/' + file + '/download')).ok())
      }
      break
    }
    await page.waitForTimeout(200)
    if (i === 119) assert.fail('运行未完成')
  }
  await page.reload()
  await page.locator('article[data-card-id="' + video + '"]').waitFor({ state: 'attached', timeout: 10000 })
  if (!await panel.isVisible()) await click('生成控制')
  console.log('重开', await filter.inputValue({ timeout: 5000 }), await panel.innerText())
  await filter.selectOption({ label: '全部' })
  await count(0)
  await scene.check({ timeout: 8000 })
  await count(1)
  assert.ok(await check('选择镜头 2').isChecked())
  const after = await read(b())
  for (const row of first.added) {
    const shot = doc => doc.cards.find(c => c.id === row.card_id)
    assert.deepEqual(shot(after.document).production_positions, shot(document).production_positions)
  }
  assert.equal((await read(b('/runtime'))).runs.length, 2)
  assert.deepEqual(await read(a()), original)
  assert.deepEqual((await read(a('/runtime'))).runs, history.runs)
  const state = await read(controls)
  console.log(state.media_calls)
  for (const key of ['analysis_calls', 'direction_calls', 'calls', 'check_calls', 'video_cancellations'])
    assert.deepEqual(state[key], initial[key])
  assert.deepEqual(state.media_calls.map(row => row.body.prompt).sort(), ['雨夜', '晴空', '天亮'].sort())
  assert.equal(state.media_calls.find(row => row.body.prompt === '晴空').body.n, 3)
  for (const key of ['video_posts', 'video_queries', 'video_downloads']) assert.equal(state[key].length, 2)
  assert.deepEqual(writes, [ids])
}
