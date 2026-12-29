import { openCanvasCard, openSummaryMenu } from './generationCanvasWorkbench.browser-helpers.mjs'
import assert from 'node:assert/strict'

// 保留前段选片、固定帧与手记。仅主动提交后段一次，重开不得恢复临时勾选或播放。
export async function reopenProduction({ page, device, read, send, b, save, controls, made, rear, wait,
  runtime, download, original, image, after, api, precheck, position }) {
  const draft = await read(b())
  const { cards } = draft.document
  const shot = cards.find(c => c.productions?.some(p => p.model_card_id === rear))
  shot.production_positions.find(p => p.purpose === 'segment').selection = made
  draft.document.material_notes = { [made.file_id]: '保留原声' }
  draft.document.continuity_notes = { [shot.id]: { [made.file_id]: { observation: '走廊穿灰衣', decision: '接受差异' } } }
  cards.push({ id: 'note', type: 'content.text', type_version: 1, text: '正式记录' })
  await save(b, draft)
  const check = await precheck()
  const fixed = check.input.video_media.frames.first.file_id
  await send(controls, { pause_worker: true })
  const command = { request_id: crypto.randomUUID(), preview_token: check.preview_token }
  const receipt = await read(b('/runs'), command)
  const [task] = receipt.task_ids
  console.log('在途', command.request_id, receipt.run_id, task, fixed)
  assert.equal(receipt.production.position_id, position)
  const tasks = api + '/api/v1/film/tasks'
  const pending = () => read(tasks + '/' + task + '/result')
  assert.equal((await pending()).status, 'queued')
  const changed = await read(b())
  assert.deepEqual(changed.document, draft.document)
  changed.document.cards.reverse()
  for (const id of [rear, made.card_id]) changed.document.display_titles['card:' + id] = '同名重拍'
  const empty = { purpose: 'design', source_locator: '', state: 'empty', text: '' }
  changed.document.cards.push({ id: 'extra', type: 'direction.shot', type_version: 1, name: '补镜',
    shot_id: 'extra', source_locator: '', input_bindings: [], visible_result: empty, narrative_role: empty, estimated_duration: empty,
    production_positions: [{ position_id: 'gap', purpose: 'segment', start: '', end: '', handoff: '', intent: '' }] })
  await save(b, changed)
  const saved = await read(b())
  assert.deepEqual(saved.document, changed.document)
  const click = (p, name) => p.getByRole('button', { name, exact: true }).click({ timeout: 6000 })
  await page.reload()
  const open = async p => {
    await click(p, '生成控制')
    const panel = p.getByRole('complementary', { name: '生成控制' })
    const expand = panel.getByRole('button', { name: saved.document.display_titles['card:' + shot.id] || shot.name, exact: true })
    if (await expand.getAttribute('aria-expanded') !== 'true') await expand.click()
    const boxes = panel.getByRole('checkbox', { name: '选择同名重拍' })
    await boxes.first().waitFor()
    assert.equal(await boxes.count(), 2)
    return boxes
  }
  page.setDefaultTimeout(7000)
  await (await open(page)).first().check()
  await click(page, '生成控制')
  const popup = page.waitForEvent('popup')
  await page.evaluate(() => { window.open('about:blank') })
  const same = await popup
  await same.goto(page.url())
  const take = same.getByRole('button', { name: '取得编辑权' })
  await take.click({ timeout: 15000 })
  await take.waitFor({ state: 'hidden', timeout: 10000 })
  await page.getByText('此画布当前只读', { exact: true }).waitFor()
  const other = await device()
  for (const p of [same, other]) {
    p.setDefaultTimeout(7000)
    if (p === other) await p.goto(page.url())
    const boxes = await open(p)
    assert.deepEqual(await boxes.evaluateAll(items => items.map(item => item.checked)), [false, false])
    await click(p, '生成控制')
    await p.getByRole('switch', { name: '高亮问题卡片' }).click()
    await p.locator('[data-card-id="' + rear + '"][data-filter-match=false]').waitFor()
    await click(p, '任务中心')
    await click(p, '本画布运行记录')
    const history = p.getByRole('region', { name: '画布运行历史' })
    await history.locator('[data-history-card="' + rear + '"]').click()
    await history.locator('button[data-history-run="' + receipt.run_id + '"]').click()
    await history.getByText('技术明细').click()
    await history.getByText(task, { exact: true }).waitFor()
    await history.getByRole('button', { name: '定位原卡', exact: true }).click()
    await p.waitForFunction(id => document.activeElement?.closest('[data-card-id]')?.dataset.cardId === id, rear)
    assert.ok(await p.locator('video').evaluateAll(nodes => nodes.every(v => v.paused)))
    assert.deepEqual(await read(b('/run-receipt'), command), receipt)
    assert.deepEqual(await read(b()), saved)
    assert.deepEqual((await read(controls)).media_calls, after.media_calls)
    assert.equal((await pending()).status, 'queued')
    assert.deepEqual((await p.request.get(b()).then(r => r.json())).data.document, saved.document)
    console.log('定位', p === same ? '同机' : '异机', rear)
  }
  await click(other, '画布成果')
  await click(other, '设计预览')
  await click(other, '全画布')
  await click(other, '正式连播')
  const player = other.getByRole('region', { name: '实际成果' })
  await other.waitForFunction(file => {
    const v = document.querySelector('[aria-label="实际成果"] video')
    return v?.currentSrc.includes(file) && !v.paused
  }, made.file_id)
  await player.press('Space')
  await click(other, '下一段')
  await player.locator('strong').filter({ hasText: /未选片/ }).waitFor()
  await click(other, '下一镜')
  await player.locator('strong').filter({ hasText: /补镜.*未选片/ }).waitFor()
  await click(other, '上一镜')
  await other.waitForFunction(file => {
    const v = document.querySelector('[aria-label="实际成果"] video')
    return v?.currentSrc.includes(file) && v.paused
  }, made.file_id)
  await send(controls, { pause_worker: false })
  const run = await wait(async () => (await runtime()).runs.find(r => r.id === receipt.run_id && r.lifecycle === 'finished'))
  assert.equal(run.nodes[0].task_id, task)
  assert.equal(run.nodes[0].status, 'succeeded')
  assert.deepEqual(await download(made.file_id), original)
  assert.deepEqual(await download(fixed), image)
  assert.equal((await runtime()).runs.length, 2)
  assert.deepEqual(await read(b()), saved)
  assert.ok((await read(tasks)).items.some(t => t.task_id === task))
  const now = await read(controls)
  for (const key of ['media_calls', 'video_posts', 'video_queries', 'video_downloads']) assert.equal(now[key].length, after[key].length + 1)
  console.log('完成', run.nodes[0].outputs[0].file_id)
  const { body, path } = now.media_calls.at(-1)
  assert.equal(path, '/ent/v2/img2video')
  assert.equal(body.model, 'viduq3-turbo')
  assert.equal(body.images.length, 1)
  assert.equal(body.prompt, '保持跟拍，转身')
  assert.equal(body.duration, 5)
  assert.deepEqual(Buffer.from(body.images[0].split(',')[1], 'base64'), image)

  // 新设备先提交另一版，旧设备自动保存冲突后重开，只在本机提供恢复。
  const latest = await read(b())
  latest.document.cards.find(c => c.id === 'note').text = '异机正式稿'
  const response = await other.request.put(b(), { data: {
    request_id: crypto.randomUUID(), expected_revision: latest.revision, document: latest.document,
  } })
  assert.ok(response.ok(), await response.text())
  await openCanvasCard(same, 'note')
  await same.getByRole('textbox', { name: '文本内容', exact: true }).fill('本机暂存稿')
  const conflict = same.getByRole('dialog', { name: '核对画布内容' })
  await conflict.waitFor()
  same.once('dialog', prompt => prompt.accept())
  await same.reload()
  await click(same, '恢复本地内容')
  await conflict.waitFor()
  assert.match(await conflict.getByRole('region', { name: '本地内容' }).innerText(), /本机暂存稿/)
  assert.match(await conflict.getByRole('region', { name: '服务器内容' }).innerText(), /异机正式稿/)
  await other.reload()
  await openCanvasCard(other, 'note')
  assert.equal(await other.getByRole('textbox', { name: '文本内容', exact: true }).inputValue(), '异机正式稿')
  assert.equal(await other.getByRole('button', { name: '恢复本地内容' }).count(), 0)
  assert.deepEqual((await read(b())).document, latest.document)
  console.log('暂存隔离', saved.revision, (await read(b())).revision)
  await same.close()

  // 删掉后段卡，历史保留，剩余同名卡不得接收定位。
  const summary = other.locator('[data-card-id="' + rear + '"]')
  await openSummaryMenu(summary)
  await summary.getByRole('button', { name: '删除卡片', exact: true }).press('Enter')
  await click(other, '确认删除')
  await summary.waitFor({ state: 'detached' })
  await wait(async () => !(await read(b())).document.cards.some(c => c.id === rear))
  const target = new URL(page.url())
  target.search = new URLSearchParams({ run: run.id, node: run.nodes[0].id })
  await other.goto(target.href)
  const history = other.getByRole('region', { name: '画布运行历史' })
  await history.getByText('源卡已删除，可返回运行列表').waitFor()
  assert.equal(await history.getByRole('button', { name: '定位原卡' }).count(), 0)
  await click(other, '返回运行列表')
  await history.locator('button[data-history-run="' + run.id + '"]').waitFor()
  await send(controls, { subject: ['default', 'admin'], denied_projects: ['canvas-project'] })
  try {
    assert.equal((await other.request.post(b('/run-receipt'), { data: command })).status(), 403)
    assert.equal((await other.request.get(b())).status(), 403)
    await other.goto(target.href)
    await other.getByText('当前项目不可访问，已保留本机稿。').waitFor()
    assert.equal(await other.locator('[data-card-id]').count(), 0)
    await other.getByRole('link', { name: '返回项目列表' }).click()
    await other.waitForURL(url => url.pathname === '/projects')
  } finally {
    await send(controls, { subject: ['default', 'admin'], denied_projects: [] })
  }
  assert.deepEqual(await read(b('/run-receipt'), command), receipt)
  assert.deepEqual((await read(controls)).media_calls, now.media_calls)
  assert.equal((await runtime()).runs.length, 2)
  console.log('删除和撤权安全返回', saved.id, '媒体实收', now.media_calls.length)
}
