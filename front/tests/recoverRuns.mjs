import assert from 'node:assert/strict'

export async function recoverRuns({ page, first, b, list, save, read, click, calls, controls,
  studio, blue, a, original, history }) {
  console.log('保留独立试拍。三镜提交前改第三镜，前两镜各发一次，查回不重发，仅主动重提第三镜。')
  await calls()
  const initial = await read(controls)
  const delivered = await read(b())
  const ids = first.added.map(row => delivered.document.cards.find(c => c.id === row.card_id).productions[0].model_card_id)
  assert.equal(ids.length, 3)
  await page.setViewportSize({ width: 1440, height: 900 })
  page.setDefaultTimeout(8000)
  await page.goto(list)
  await page.getByRole('region', { name: '已有画布' }).getByRole('link', { name: '分批准备', exact: true }).click()
  const panel = page.getByRole('complementary', { name: '生成控制' })
  const open = async () => {
    if (!await panel.isVisible()) await click('生成控制')
    await panel.getByText(/已选 0 张/).waitFor()
  }
  const writes = [], queries = []
  page.on('request', r => {
    if (r.method() !== 'POST') return
    if (/\/(runs|run-selection)$/.test(new URL(r.url()).pathname)) writes.push(r.postDataJSON())
    if (r.url().includes('/run-receipt?')) queries.push(r.postDataJSON())
  })
  await open()
  await panel.getByRole('checkbox', { name: '选择第 1 场', exact: true }).check()
  await click('核对本次生成')
  await panel.getByText('费用未知', { exact: true }).waitFor()
  let partial, changed
  await page.route('**/run-selection?*', async route => {
    changed = await save(b, doc => {
      doc.cards.find(c => c.id === ids[2]).prompt.segments[0].text = '轻轻关门'
    })
    partial = (await (await route.fetch()).json()).data
    await route.abort()
  }, { times: 1 })
  const lost = page.waitForEvent('requestfailed', r => r.url().includes('/run-selection?'))
  await click('确认生成就绪项')
  await lost
  console.log('断线', partial)
  assert.deepEqual(partial.map(i => i.card_id), ids)
  assert.deepEqual(partial.map(i => i.status), ['accepted', 'accepted', 'stale'])
  const command = ({ request_id, preview_token }) => ({ request_id, preview_token })
  const commands = writes[0].map(command)
  await page.reload()
  await open()
  const count = name => panel.locator('strong').filter({ hasText: name }).count()
  assert.equal(await count('待核实'), 3)
  await page.route('**/run-receipt?*', route => route.abort(), { times: 1 })
  await click('核实运行请求')
  await panel.locator('strong').filter({ hasText: '输入过期' }).waitFor()
  assert.equal(await count('待核实'), 1)
  assert.equal(await count('已受理'), 1)
  assert.deepEqual(queries, commands)
  assert.ok(await panel.getByRole('button', { name: '核对本次生成' }).isDisabled())
  const rejected = await page.request.post(b('/run-receipt'), { data: commands[2] })
  assert.equal(rejected.status(), 409)
  assert.equal((await rejected.json()).data.target.rejected_card, ids[2])
  console.log('拒绝', commands[2].request_id, delivered.revision, changed.revision)
  assert.deepEqual((await read(b('/runtime'))).runs.map(r => r.id).sort(),
    partial.slice(0, 2).map(item => item.receipt.run_id).sort())
  // 切到另一张画布，只勾选，不授权。返回 B 后不能沿用 A 的勾选。
  const switchCanvas = async name => {
    await page.goto(list)
    await page.getByRole('region', { name: '已有画布' }).getByRole('link', { name, exact: true }).click()
    await open()
  }
  await switchCanvas('独立试拍')
  assert.equal(await count('待核实'), 0)
  await panel.getByRole('article').getByRole('checkbox').first().check()
  await panel.getByText(/已选 1 张/).waitFor()
  await switchCanvas('分批准备')
  assert.equal(await count('待核实'), 1)
  await click('核实运行请求')
  await panel.getByRole('button', { name: '核实运行请求' }).waitFor({ state: 'hidden' })
  assert.equal(await count('已受理'), 2)
  assert.deepEqual(queries, [...commands, commands[0]])
  assert.equal(writes.length, 1)
  await panel.getByRole('checkbox', { name: '选择镜头 3', exact: true }).check()
  await click('核对本次生成')
  await panel.getByText('费用未知', { exact: true }).waitFor()
  const retry = page.waitForResponse(r => r.url().includes('/run-selection?'))
  await click('确认生成就绪项')
  const [last] = (await (await retry).json()).data
  assert.equal(last.status, 'accepted')
  assert.notEqual(writes[1][0].request_id, commands[2].request_id)
  const receipts = [partial[0].receipt, partial[1].receipt, last.receipt]
  const accepted = [commands[0], commands[1], command(writes[1][0])]
  const texts = ['天亮', '开门', '轻轻关门']
  for (let i = 0; i < 120; i++) {
    if ((await read(b('/runtime'))).runs.filter(r => r.lifecycle === 'finished').length === 3) break
    await page.waitForTimeout(200)
  }
  await page.reload()
  const runtime = await read(b('/runtime'))
  assert.equal(runtime.runs.length, 3)
  const records = page.getByRole('region', { name: '画布运行历史' })
  for (const [i, receipt] of receipts.entries()) {
    assert.deepEqual(await read(b('/run-receipt'), accepted[i]), receipt)
    assert.equal(receipt.request_id, accepted[i].request_id)
    assert.equal(receipt.canvas_id, first.canvas_id)
    assert.equal(receipt.card_id, ids[i])
    assert.equal(receipt.production.shot_card_id, first.added[i].card_id)
    assert.equal(receipt.production.position_id, 'segment' + i)
    const run = runtime.runs.find(r => r.id === receipt.run_id)
    const [node] = run.nodes
    assert.deepEqual(receipt.task_ids, [node.task_id])
    assert.equal(node.status, 'succeeded')
    assert.equal(node.basis.input.text, texts[i])
    assert.equal(node.outputs.length, 1)
    assert.equal(runtime.current_outputs[ids[i]][0].result_set_id, node.result_set_id)
    const file = node.outputs[0].file_id
    assert.deepEqual(await (await page.request.get(studio + '/files/' + file + '/download')).body(), blue)
    console.log(receipt, node.result_set_id, file)
    await click('任务中心')
    await click('本画布运行记录')
    await records.locator('[data-history-card="' + ids[i] + '"]').click()
    await records.locator('button[data-history-run="' + run.id + '"]').click()
    const detail = records.locator('[data-history-node="' + node.id + '"]')
    await detail.getByText('技术明细').click()
    await detail.getByText(node.task_id, { exact: true }).waitFor()
    await records.getByRole('button', { name: '定位原卡', exact: true }).click()
    await page.waitForFunction(id => document.activeElement?.closest('[data-card-id]')?.dataset.cardId === id, ids[i])
    await click('返回运行记录')
    await detail.getByText(node.task_id, { exact: true }).waitFor()
    await page.keyboard.press('Escape')
    await records.waitFor({ state: 'hidden' })
  }
  await page.goto(list)
  await click('任务中心')
  await page.locator('.app-task-card').first().getByRole('button', { name: /查看/ }).click()
  const latest = runtime.runs.find(r => r.id === last.receipt.run_id)
  await page.waitForURL(url => url.pathname.endsWith('/canvases/' + first.canvas_id) &&
    url.searchParams.get('run') === latest.id && url.searchParams.get('node') === latest.nodes[0].id)
  await records.locator('[data-history-node="' + latest.nodes[0].id + '"]').waitFor()
  assert.deepEqual(writes.map(batch => batch.map(item => item.card_id)), [ids, [ids[2]]])
  assert.deepEqual((await read(b())).document, changed.document)
  assert.deepEqual((await read(b('/runtime'))).runs, runtime.runs)
  assert.deepEqual(await read(a()), original)
  assert.deepEqual((await read(a('/runtime'))).runs, history.runs)
  const after = await read(controls)
  for (const key of ['analysis_calls', 'direction_calls', 'calls', 'check_calls', 'video_cancellations'])
    assert.deepEqual(after[key], initial[key])
  for (const key of ['video_posts', 'video_queries', 'video_downloads'])
    assert.equal(after[key].length, initial[key].length + 3)
  const sorted = rows => rows.toSorted((a, b) => a.body.prompt.localeCompare(b.body.prompt))
  assert.deepEqual(sorted(after.media_calls.slice(1)), sorted(texts.map(prompt => ({ path: '/ent/v2/text2video',
    body: { model: 'viduq2', prompt, aspect_ratio: '16:9', duration: 8, resolution: '720p' } }))))
}
