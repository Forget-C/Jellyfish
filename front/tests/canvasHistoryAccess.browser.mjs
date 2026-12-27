import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 's10a-history-access-', port: 29355, apiPort: 28355, env: { CANVAS_BROWSER_SCENE_STORYBOARD: '1', CHAPTER_IDENTITY_TEST: '1', CANVAS_BROWSER_STORYBOARD_VIDEO_FIXTURE: '1' },
})
try {
  if (!process.argv.includes('--charge')) await verifyHistory(false)
  await verifyHistory(true)
} finally { await cleanup() }

async function verifyHistory(independent) {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const initial = await send(controls)
  const project = 'canvas-project'
  const query = independent ? '' : '?project_id=' + project
  const chapter = studio + '/chapters/retained'
  if (!independent) await send(studio + '/chapters', { id: 'retained', project_id: project, title: '旧雨', index: 1, raw_text: '月下雨停。' })
  const { id, document } = independent
    ? await send(studio + '/generation-canvases', { name: '独立画布删除核对' })
    : await send(chapter + '/canvases' + query + '&request_id=' + crypto.randomUUID(), undefined, 'POST')
  const path = studio + '/generation-canvases/' + id + query
  const endpoint = suffix => studio + '/generation-canvases/' + id + suffix + query
  for (const key of ['removed', 'unknown', 'active', 'cancel']) {
    document.cards.push({ id: key, type: 'model.video', model_id: 'story-video-model',
      prompt: { segments: [{ kind: 'text', id: 'day', text: key }] },
      config: { seconds: 8, resolution: '720p', ratio: '16:9' } })
  }
  if (process.argv.includes('--charge')) document.display_titles = { 'card:unknown': '待核实项', 'card:active': '常规项' }
  await send(path, { document, request_id: crypto.randomUUID(), expected_revision: 0 }, 'PUT')
  const start = async card_id => {
    const preview = await send(endpoint('/precheck'), { card_id })
    assert.ok(preview.can_run, JSON.stringify(preview.diagnostics))
    const { run_id } = await send(endpoint('/runs'), { request_id: crypto.randomUUID(), preview_token: preview.preview_token })
    return run_id
  }
  const wait = async (run, state) => {
    let node
    for (let i = 0; i < 100; i++) {
      node = (await send(endpoint('/runtime'))).runs.find(item => item.id === run)?.nodes[0]
      if (node && [node.status, node.stage].includes(state)) return node
      await new Promise(resolve => setTimeout(resolve, 100))
    }
    assert.fail(JSON.stringify([state, node?.status, node?.stage, node?.error_message]))
  }
  const failed = []
  for (let i = 0; i < 2; i++) {
    await send(controls, { media_fail_next: true })
    failed.push(await wait(await start('removed'), 'failed'))
  }
  const saved = await send(path)
  saved.document.cards = saved.document.cards.filter(card => card.id !== 'removed')
  await send(path, { document: saved.document, request_id: crypto.randomUUID(), expected_revision: saved.revision }, 'PUT')
  const deletion = revision => independent ? path + '?expected_revision=' + revision
    : chapter + '/canvases/' + id + query + '&expected_revision=' + revision
  const blocked = async (revision, reason) => {
    const response = await page.request.delete(deletion(revision))
    const body = await response.text()
    assert.equal(response.status(), 409, body)
    assert.match(body, reason)
  }
  await blocked(saved.revision, /DELETE_REVISION_CHANGED/)
  const reviewed = (await send(path)).revision
  await send(controls, { media_submit_reply: 'lost' })
  const unknown = await wait(await start('unknown'), 'submission_unknown')
  if (process.argv.includes('--charge')) {
    await send(endpoint('/runs/' + unknown.run_id + '/cancel'), undefined, 'POST')
    await wait(unknown.run_id, 'tracking_stopped')
    await send(controls, { media_hold: true })
    await page.goto(origin + '/canvases/' + id)
    const drawer = page.getByRole('complementary', { name: '生成控制' })
    const button = name => page.getByRole('button', { name, exact: true })
    await button('生成控制').click()
    for (const name of ['待核实项', '常规项']) await drawer.getByRole('checkbox', { name: '选择' + name }).check()
    await button('核对本次生成').click()
    await drawer.getByText('费用未知', { exact: true }).waitFor({ timeout: 5000 })
    assert.match(await drawer.innerText(), /可提交.*1 次.*1 个视频.*8 秒/)
    await drawer.locator('summary').filter({ hasText: '待核实项' }).click()
    await drawer.getByText(/原请求可能已收费/).first().waitFor({ timeout: 3000 })
    const submitted = page.waitForRequest(req => req.url().includes('/run-selection'))
    await button('确认生成就绪项').click()
    assert.deepEqual((await submitted).postDataJSON().map(item => item.card_id), ['active'])
    for (const status of ['已受理', '未提交']) await drawer.getByText(status, { exact: true }).first().waitFor()
    await send(controls, { media_hold: false })
    console.log('Charge risk excluded')
    return
  }
  await blocked(reviewed, /RUN_SCOPE_BUSY|CANVAS_TASK_BUSY/)
  await send(controls, { media_hold: true })
  const active = await wait(await start('active'), 'running')
  const queued = await wait(await start('cancel'), 'queued')
  await send(endpoint('/runs/' + queued.run_id + '/nodes/' + queued.id + '/cancel'), undefined, 'POST')
  const cancelled = await wait(queued.run_id, 'cancelled')
  await page.goto(independent ? origin + '/canvases/' + id : origin + '/projects/canvas-project/chapters/retained/canvases/' + id)
  page.setDefaultTimeout(5000)
  const button = name => page.getByRole('button', { name, exact: true })
  const history = page.getByRole('region', { name: '画布运行历史' })
  for (const node of [...failed, unknown, cancelled, active]) {
    assert.equal(node.outputs.length, 0)
    await button('任务中心').click()
    await button('本画布运行记录').click()
    const card = history.locator('[data-history-card="' + node.card_id + '"]')
    await card.waitFor()
    if (failed.includes(node)) assert.match(await card.innerText(), /2 次运行 · 源卡已删除/)
    await card.click()
    if (node === active) await history.getByText('进行中', { exact: true }).click()
    await history.locator('button[data-history-run="' + node.run_id + '"]').click()
    const detail = history.locator('[data-history-node="' + node.id + '"]')
    await detail.getByText('技术明细').click()
    await detail.getByText(node.task_id, { exact: true }).waitFor()
    await detail.getByText('本次输入').click()
    await detail.getByLabel('历史实际输入').getByText(node.card_id, { exact: true }).waitFor()
    if (node === unknown) await detail.getByRole('status').filter({ hasText: /^待核实/ }).waitFor()
    const locate = history.getByRole('button', { name: '定位原卡', exact: true })
    if (failed.includes(node)) {
      assert.equal(await locate.count(), 0)
      await history.getByText('源卡已删除，可返回运行列表').waitFor()
    } else {
      const world = page.locator('.generation-world')
      const before = await world.evaluate(el => el.style.transform)
      await locate.click()
      await history.waitFor({ state: 'hidden' })
      await page.waitForFunction(id => document.activeElement?.closest('[data-card-id]')?.dataset.cardId === id, node.card_id)
      await button('返回运行记录').click()
      await detail.getByText(node.task_id, { exact: true }).waitFor()
      await page.waitForFunction(() => document.activeElement?.textContent === '定位原卡')
      assert.equal(await world.evaluate(el => el.style.transform), before)
    }
    await page.keyboard.press('Escape')
    await history.waitFor({ state: 'hidden' })
  }
  assert.equal((await send(endpoint('/runtime'))).runs.length, 5)
  assert.equal((await send(controls)).media_calls.length - initial.media_calls.length, 4)
  await button('更多操作').click()
  assert.equal(await button('运行历史').count(), 0)
  await page.keyboard.press('Escape')
  await button('任务中心').focus()
  await send(endpoint('/runs/' + unknown.run_id + '/cancel'), undefined, 'POST')
  await wait(unknown.run_id, 'tracking_stopped')
  await blocked(reviewed, /RUN_SCOPE_BUSY|CANVAS_TASK_BUSY/)
  await send(endpoint('/runs/' + active.run_id + '/cancel'), undefined, 'POST')
  await send(controls, { media_hold: false })
  await wait(active.run_id, 'cancelled')
  const updates = page.getByRole('status').filter({ hasText: '2 条运行有更新' })
  await updates.waitFor()
  assert.ok(await button('任务中心').evaluate(el => document.activeElement === el))
  await updates.getByRole('button', { name: '查看更新' }).click()
  await history.locator('[data-history-card="unknown"]').waitFor()
  await page.keyboard.press('Escape')
  await updates.waitFor({ state: 'hidden' })
  const task = node => send(api + '/api/v1/film/tasks/' + node.task_id + '/status')
  const nodes = [...failed, unknown, active, cancelled]
  const before = await Promise.all(nodes.map(task))
  if (independent) {
    await page.reload()
    await button('更多操作').click()
    await button('删除画布').click()
    const dialog = page.getByRole('dialog', { name: '删除画布' })
    await dialog.getByText(/独立画布删除核对.*整张画布及其运行历史.*文件及其他使用关系会保留/).waitFor()
    const removed = page.waitForResponse(r => r.request().method() === 'DELETE' && r.url().includes(id))
    await dialog.getByRole('button', { name: '确认删除' }).click()
    assert.equal((await removed).status(), 200)
  } else {
    await send(deletion(reviewed), undefined, 'DELETE')
  }
  assert.equal((await page.request.get(path)).status(), 404)
  assert.equal((await page.request.get(endpoint('/runtime'))).status(), 404)
  for (const [i, node] of nodes.entries()) {
    if (!independent) {
      assert.equal((await page.request.get(api + '/api/v1/film/tasks/' + node.task_id + '/status')).status(), 404)
      continue
    }
    const after = await task(node)
    assert.equal(after.status, before[i].status)
    assert.ok(after.status)
  }
  const traffic = await send(controls)
  assert.equal(traffic.media_calls.length - initial.media_calls.length, 4)
  assert.equal(traffic.video_queries?.length ?? 0, 0)
  assert.equal(traffic.video_downloads?.length ?? 0, 0)
  assert.deepEqual(traffic.video_cancellations.slice(initial.video_cancellations?.length ?? 0), ['storyboard-video'])
  await page.close()
  console.log('PASS deleted failed versions, unknown, cancelled, active, five runs and four submissions', id)
}
