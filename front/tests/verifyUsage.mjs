import assert from 'node:assert/strict'

export async function verifyUsage({ page, first, b, list, save, read, click, calls, controls, make, a, history, api }) {
  console.log('保留独立雨夜。交付无制作。首镜先做一次，再授权首镜重做、第二镜和三图各一次。第三镜不发。每段计划两秒、请求五秒，核准批次十秒，费用未知。')
  await calls()
  const initial = await read(controls)
  const shots = doc => first.added.map(row => doc.cards.find(c => c.id === row.card_id))
  const ids = shots((await read(b())).document).map(shot => shot.productions[0].model_card_id)
  assert.equal(ids.length, 3)
  const prior = await make(b, ids[0], '天亮', 'red', first.added[0])
  const { document } = await save(b, doc => {
    const [one] = shots(doc)
    one.production_positions.push({ position_id: 'key', purpose: 'key_frame' })
    one.productions.push({ model_card_id: 'sun', position_id: 'key', role: 'image' })
    doc.cards.push({ id: 'sun', type: 'model.image', model_id: 'story-image-model',
      prompt: { segments: [{ kind: 'text', id: 'day', text: '晴空' }] },
      config: { count: 3, target_ratio: '1:1', resolution_profile: 'standard' } })
    doc.display_titles = { ...doc.display_titles, ['card:' + ids[0]]: '晨光', ['card:' + ids[2]]: '关门段' }
  })
  await page.setViewportSize({ width: 1366, height: 768 })
  await page.goto(list)
  await page.getByRole('region', { name: '已有画布' }).getByRole('link', { name: '分批准备', exact: true }).click()
  await click('打开画布助手')
  await click('集中制作核对')
  const panel = page.getByRole('complementary', { name: '生成控制' })
  const check = name => panel.getByRole('checkbox', { name, exact: true })
  await check('选择第 1 场').check({ timeout: 8000 })
  const expand = panel.getByRole('button', { name: '镜头 1', exact: true })
  if (await expand.getAttribute('aria-expanded') === 'false') await expand.click()
  assert.ok(!await check('选择晨光').isChecked())
  await check('选择晨光').check()
  await panel.getByLabel('筛选生成卡').selectOption({ label: '图片' })
  await panel.getByText('已选 4 张，筛选外 3 张').waitFor({ timeout: 4000 })
  await click('核对本次生成')
  await check('本次提交 关门段').waitFor()
  assert.match(await panel.innerText(), /本次制作 4 次 · 估算费用未知/)
  await check('本次提交 关门段').uncheck({ timeout: 8000 })
  console.log(await panel.innerText())
  assert.match(await panel.innerText(), /全部安排 · 3 镜头 · 4 位置 · 4 张卡 · 2 个模型 · 4 次 · 3 张图片 · 3 个视频 · 15 秒 · 重做 1/)
  assert.match(await panel.innerText(), /可提交 · 2 镜头 · 3 位置 · 3 张卡 · 2 个模型 · 3 次 · 3 张图片 · 2 个视频 · 10 秒 · 重做 1/)
  assert.match(await panel.innerText(), /本次制作 3 次 · 估算费用未知/)
  assert.match(await panel.innerText(), /已成功制作 1 次 · 已用费用未知/)
  assert.match(await panel.innerText(), /助手推理 0 次 · 验收 0 次/)
  await calls()
  const pending = page.waitForResponse(r => r.url().includes('/run-selection?'))
  await click('确认生成就绪项')
  const receipts = (await (await pending).json()).data
  console.log(receipts)
  for (const { receipt } of receipts) {
    await panel.getByText('运行 ' + receipt.run_id + ' · 实际费用未知', { exact: true }).waitFor({ timeout: 5000 })
    for (const id of receipt.task_ids) await panel.getByText('任务 ' + id, { exact: true }).waitFor()
  }
  const approved = [ids[0], ids[1], 'sun'].sort()
  assert.deepEqual(receipts.map(r => r.card_id).sort(), approved)
  for (let i = 0; i < 120; i++) {
    const { runs } = await read(b('/runtime'))
    if (runs.length === 4 && runs.every(r => r.lifecycle === 'finished')) break
    await page.waitForTimeout(200)
    if (i === 119) assert.fail('运行未完成')
  }
  await page.reload()
  await page.locator('article[data-card-id="sun"]').waitFor({ state: 'attached' })
  const { runs } = await read(b('/runtime'))
  assert.deepEqual(runs.map(r => r.id).sort(), [prior.run_id, ...receipts.map(r => r.receipt.run_id)].sort())
  const state = await read(controls)
  const batch = state.media_calls.slice(initial.media_calls.length + 1)
  assert.equal(batch.length, 3)
  assert.deepEqual(runs.find(r => r.id === prior.run_id).nodes[0].outputs.map(o => o.file_id), [prior.file_id])
  for (const { card_id, status, receipt } of receipts) {
    assert.equal(status, 'accepted')
    const [node] = runs.find(r => r.id === receipt.run_id).nodes
    const task = await read(api + '/api/v1/film/tasks/' + node.task_id + '/result')
    assert.deepEqual(task.outputs.map(o => o.file_id).sort(), node.outputs.map(o => o.file_id).sort())
    console.log(card_id, node.task_id, node.result_set_id, node.outputs.map(o => o.file_id), task.usage, node.provider_receipt, node.basis.model)
    assert.equal(node.card_id, card_id)
    assert.equal(node.status, 'succeeded')
    assert.deepEqual(receipt.task_ids, [node.task_id])
    const image = card_id === 'sun'
    const prompt = image ? '晴空' : card_id === ids[0] ? '天亮' : '开门'
    const model = image ? 'gpt-image-1' : 'viduq2'
    const { params } = node.basis.model
    assert.equal(node.basis.model.name, model)
    assert.equal(node.basis.input.text, prompt)
    assert.equal(receipt.production.position_id, image ? 'key' : 'segment' + ids.indexOf(card_id))
    assert.equal(image ? params.count : params.seconds, image ? 3 : 5)
    assert.equal(new Set(node.outputs.map(o => o.file_id)).size, image ? 3 : 1)
    assert.deepEqual(batch.find(row => row.body.prompt === prompt)?.body, image
      ? { prompt, model, size: '1024x1024', n: 3, response_format: 'url' }
      : { prompt, model, aspect_ratio: '16:9', duration: 5, resolution: '720p' })
  }
  assert.deepEqual(shots((await read(b())).document), shots(document))
  assert.deepEqual((await read(a('/runtime'))).runs, history.runs)
  console.log(state.media_calls)
  for (const key of ['analysis_calls', 'direction_calls', 'calls', 'check_calls', 'video_cancellations'])
    assert.deepEqual(state[key], initial[key])
  for (const key of ['video_posts', 'video_queries', 'video_downloads']) assert.equal(state[key].length, 4)
  assert.equal(state.media_calls[1].body.duration, 5)
}
