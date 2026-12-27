import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 's10a-history-access-', port: 29355, apiPort: 28355, env: { CANVAS_BROWSER_SCENE_STORYBOARD: '1', CHAPTER_IDENTITY_TEST: '1', CANVAS_BROWSER_STORYBOARD_VIDEO_FIXTURE: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const project = 'canvas-project'
  const query = '?project_id=' + project
  const chapter = studio + '/chapters/retained'
  await send(studio + '/chapters', { id: 'retained', project_id: project, title: '旧雨', index: 1, raw_text: '月下雨停。' })
  const { id, document } = await send(chapter + '/canvases' + query + '&request_id=' + crypto.randomUUID(), undefined, 'POST')
  const path = studio + '/generation-canvases/' + id + query
  const endpoint = suffix => studio + '/generation-canvases/' + id + suffix + query
  for (const key of ['removed', 'unknown', 'active', 'cancel']) {
    document.cards.push({ id: key, type: 'model.video', model_id: 'story-video-model',
      prompt: { segments: [{ kind: 'text', id: 'day', text: key }] },
      config: { seconds: 8, resolution: '720p', ratio: '16:9' } })
  }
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
  await send(controls, { media_submit_reply: 'lost' })
  const unknown = await wait(await start('unknown'), 'submission_unknown')
  await send(controls, { media_hold: true })
  const active = await wait(await start('active'), 'running')
  const queued = await wait(await start('cancel'), 'queued')
  await send(endpoint('/runs/' + queued.run_id + '/nodes/' + queued.id + '/cancel'), undefined, 'POST')
  const cancelled = await wait(queued.run_id, 'cancelled')
  await page.goto(origin + '/projects/canvas-project/chapters/retained/canvases/' + id)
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
    await page.keyboard.press('Escape')
    await history.waitFor({ state: 'hidden' })
  }
  assert.equal((await send(endpoint('/runtime'))).runs.length, 5)
  assert.equal((await send(controls)).media_calls.length, 4)
  await button('更多操作').click()
  assert.equal(await button('运行历史').count(), 0)
  console.log('PASS deleted failed versions, unknown, cancelled, active, five runs and four submissions', id)
} finally { await cleanup() }
