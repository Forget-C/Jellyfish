import { execFileSync } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'

export async function verifyQueue({ page, first, b, list, save, read, send, click, calls, controls, a, original, history, studio, reader, api, movie }) {
  console.log('保留雨夜。三镜等晴空，不自动发。核对后改关门，仅天亮、开门各一次，同图单槽接续，无补发。')
  await calls()
  const initial = await read(controls)
  const names = ['天亮', '开门', '关门']
  const ids = []
  await save(b, doc => {
    doc.cards.push({ id: 'sun', type: 'model.image', model_id: 'story-image-model',
      prompt: { segments: [{ kind: 'text', id: 'day', text: '晴空' }] },
      config: { count: 1, target_ratio: '1:1', resolution_profile: 'standard' } })
    doc.display_titles = { ...doc.display_titles, 'card:sun': '日光' }
    for (const [i, row] of first.added.entries()) {
      const shot = doc.cards.find(c => c.id === row.card_id)
      const target = shot.productions[0].model_card_id
      ids.push(target)
      if (!i) {
        shot.production_positions.push({ position_id: 'key', purpose: 'key_frame' })
        shot.productions.push({ model_card_id: 'sun', position_id: 'key', role: 'image' })
      }
      doc.display_titles['card:' + target] = names[i]
      doc.cards.find(c => c.id === target).input_bindings = [{ id: 'frame' + i, input_port: 'first_frame',
        source: { canvas_id: first.canvas_id, card_id: 'sun', port_id: 'image', position: 0 } }]
      doc.input_order = { ...doc.input_order, [target]: { first_frame: ['edge' + i] } }
      doc.edges.push({ id: 'edge' + i, source_card: 'sun', source_port: 'image', target_card: target, target_port: 'first_frame' })
    }
    const second = doc.cards.find(c => c.id === first.added[1].card_id)
    second.production_positions.push({ position_id: 'after', purpose: 'segment', start: '开门' })
    second.productions.push({ model_card_id: 'follow', position_id: 'after', role: 'segment' })
    doc.cards.push({ id: 'tail', type: 'processor.last_frame' },
      { ...doc.cards.find(c => c.id === ids[1]), id: 'follow',
        prompt: { segments: [{ kind: 'text', id: 'f', text: '入院' }] },
        input_bindings: [{ id: 'dynamic', input_port: 'first_frame',
          source: { canvas_id: first.canvas_id, card_id: 'tail', port_id: 'image', position: 0 } }] })
    doc.edges.push({ id: 'clip', source_card: ids[1], source_port: 'video', target_card: 'tail', target_port: 'video' },
      { id: 'dynamic', source_card: 'tail', source_port: 'image', target_card: 'follow', target_port: 'first_frame' })
    doc.input_order.tail = { video: ['clip'] }
    doc.input_order.follow = { first_frame: ['dynamic'] }
    doc.display_titles['card:follow'] = '入院'
  })
  const writes = []
  page.on('request', request => {
    if (request.url().includes('/run-selection?')) writes.push(request.postDataJSON().map(item => item.card_id))
  })
  const runs = async () => (await read(b('/runtime'))).runs
  const wait = async fn => {
    for (let i = 0; i < 120; i++) {
      if (await fn()) return
      await page.waitForTimeout(200)
    }
    assert.fail(String(fn))
  }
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
  const check = name => panel.getByRole('checkbox', { name: '选择' + name, exact: true })
  const row = name => panel.getByRole('article').filter({ has: page.getByRole('checkbox', { name: '选择' + name, exact: true }) })
  await expand()
  for (const name of names) assert.match(await row(name).innerText(), /等待素材/)
  assert.deepEqual(await runs(), [])
  const { preview_token } = await send(b('/precheck'), { card_id: 'sun' })
  const prepare = { request_id: crypto.randomUUID(), preview_token }
  const sun = await send(b('/runs'), prepare)
  await wait(async () => (await runs())[0].lifecycle === 'finished')
  await page.reload()
  await expand()
  assert.match(await row('入院').innerText(), /等待素材/)
  for (const name of [...names, '入院']) await check(name).check()
  await click('核对本次生成')
  await panel.getByText('费用未知', { exact: true }).waitFor({ timeout: 5000 })
  console.log(await panel.innerText())
  assert.match(await panel.innerText(), /可提交.*3 次.*3 个视频.*24 秒/)
  assert.deepEqual(writes, [])
  assert.deepEqual((await runs()).map(run => run.id), [sun.run_id])
  const changed = await save(b, doc => {
    doc.cards.find(c => c.id === ids[2]).prompt.segments[0].text = '关门改稿'
  })
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'color=green:s=128x128:r=10:d=8', '-c:v', 'libx264', movie])
  // The fixture assigns distinct remote task IDs when cancellation responses are configured.
  await send(controls, { media_hold: true, media_cancel_reply: 'accepted' })
  const pending = page.waitForResponse(response => response.url().includes('/run-selection?'))
  await click('确认生成就绪项')
  const response = await pending
  const commands = response.request().postDataJSON()
  const receipts = (await response.json()).data
  console.log(receipts)
  assert.deepEqual(writes, [ids])
  assert.deepEqual(receipts.map(item => item.status), ['accepted', 'accepted', 'stale'])
  await wait(async () => (await read(controls)).media_calls.length === 3)
  await page.reload()
  await expand()
  assert.match(await row('天亮').innerText(), /运行中/)
  assert.match(await row('开门').innerText(), /排队中/)
  assert.match(await row('关门').innerText(), /尚未生成/)
  assert.match(await row('入院').innerText(), /等待素材/)
  const accepted = receipts.slice(0, 2).map(r => r.receipt)
  const expectedRuns = [sun, ...accepted].map(r => r.run_id).sort()
  assert.deepEqual((await runs()).map(r => r.id).sort(), expectedRuns)
  for (const [i, receipt] of accepted.entries()) {
    assert.equal(receipt.card_id, ids[i])
    assert.equal(receipt.production.position_id, 'segment' + i)
    assert.equal(receipt.production.shot_card_id, first.added[i].card_id)
    assert.ok((await panel.innerText()).includes(receipt.task_ids[0]))
  }
  await click('任务中心')
  const center = page.getByRole('dialog', { name: '任务中心' })
  await center.getByText(/排队/).first().waitFor({ timeout: 5000 })
  console.log(await center.innerText())
  for (const name of ['运行中', '排队中'])
    assert.equal(await center.getByText(name, { exact: true }).count(), 1)
  const held = await read(controls)
  assert.deepEqual(held.media_calls.map(c => c.body.prompt), ['雨夜', '晴空', '天亮'])
  for (const key of ['video_queries', 'video_downloads']) assert.deepEqual(held[key], initial[key])
  await send(controls, { media_hold: false })
  await wait(async () => (await runs()).every(run => run.lifecycle === 'finished'))
  await page.reload()
  await expand()
  assert.match(await panel.innerText(), /已选 0 张/)
  for (const name of names.slice(0, 2)) assert.match(await row(name).innerText(), /1 项成果/)
  assert.match(await row('入院').innerText(), /动态末帧 · [a-f0-9]+/)
  assert.match(await row('入院').innerText(), /尚未生成/)
  const { request_id, preview_token: staleToken } = commands[2]
  const rejected = await reader.request.post(b('/run-receipt'), { data: { request_id, preview_token: staleToken } })
  assert.equal(rejected.status(), 409)
  const { data } = await rejected.json()
  assert.equal(data.code, 'PREVIEW_STALE')
  assert.equal(data.target.rejected_card, ids[2])
  const finished = await runs()
  assert.deepEqual(finished.map(r => r.id).sort(), expectedRuns)
  const download = async id => {
    const response = await reader.request.get(studio + '/files/' + id + '/download')
    assert.ok(response.ok())
    return response.body()
  }
  let image
  for (const [i, receipt] of [sun, ...accepted].entries()) {
    const { request_id, preview_token } = i ? commands[i - 1] : prepare
    assert.deepEqual(await read(b('/run-receipt'), { request_id, preview_token }), receipt)
    const { nodes } = finished.find(r => r.id === receipt.run_id)
    assert.deepEqual(nodes.map(n => [n.status, n.card_id, n.task_id]), [['succeeded', receipt.card_id, receipt.task_ids[0]]])
    const [node] = nodes
    assert.equal(node.basis.input.text, i ? names[i - 1] : '晴空')
    const task = await read(api + '/api/v1/film/tasks/' + node.task_id + '/result')
    assert.equal(node.outputs.length, 1)
    const file = node.outputs[0].file_id
    assert.deepEqual(task.outputs.map(o => o.file_id), [file])
    console.log(receipt.card_id, request_id, receipt.run_id, node.task_id, node.result_set_id, file)
    if (i) assert.deepEqual(await download(file), await readFile(movie))
    else image = await download(file)
  }
  const state = await read(controls)
  console.log(state.media_calls.map(({ path, body }) => [path, Object.keys(body), body.prompt]))
  assert.deepEqual(state.media_calls.map(row => row.body.prompt), ['雨夜', '晴空', '天亮', '开门'])
  for (const [i, { path, body }] of state.media_calls.slice(2).entries()) {
    assert.equal(path, '/ent/v2/img2video')
    const { images, ...params } = body
    assert.deepEqual(params, { model: 'viduq2', prompt: names[i], aspect_ratio: '16:9', duration: 8, resolution: '720p' })
    assert.equal(images.length, 1)
    assert.deepEqual(Buffer.from(images[0].split(',')[1], 'base64'), image)
  }
  for (const key of ['video_posts', 'video_queries', 'video_downloads']) assert.equal(state[key].length, 3)
  console.log(state.video_queries, state.video_downloads, first.revision, changed.revision)
  assert.equal(new Set(state.video_queries).size, 3)
  assert.deepEqual(writes, [ids])
  assert.deepEqual((await read(b())).document, changed.document)
  assert.deepEqual(await read(a()), original)
  assert.deepEqual((await read(a('/runtime'))).runs, history.runs)
  for (const key of ['analysis_calls', 'direction_calls', 'calls', 'check_calls', 'video_cancellations'])
    assert.deepEqual(state[key], initial[key])
}
