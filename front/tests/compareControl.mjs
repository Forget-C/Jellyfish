import assert from 'node:assert/strict'
import { closeCanvasDetails } from './generationCanvasWorkbench.browser-helpers.mjs'

// 同一位置主动重做一次。仅允许一次额外媒体调用，旧回执和结果仍可独立读取。
export async function compareControl({ page, read, endpoint, studio, controls, shot, canvas, single, command, preview, before }) {
  await page.setViewportSize({ width: 1440, height: 1000 })
  const id = single.card_id
  const title = canvas.document.display_titles['card:' + id] || id
  const shotName = canvas.document.display_titles['card:' + shot.id] || shot.name
  const runtime = () => read(endpoint('/runtime'))
  const original = await runtime()
  assert.deepEqual(original.runs.map(r => r.id), [single.run_id])
  assert.equal(preview.can_run, true)
  assert.equal(preview.card_id, id)
  assert.equal(preview.preview_token, command.preview_token)
  console.log('单卡与集中入口核对同一位置，历史保留，预检和定位不生成，重做仅加一次', id,
    preview.revision, preview.input.text, preview.input.media.map(item => item.file_id))
  const button = name => page.getByRole('button', { name, exact: true })
  const drawer = page.getByRole('complementary', { name: '生成控制' }).or(page.getByRole('dialog', { name: '生成控制' }))
  const post = path => page.waitForResponse(r => r.request().method() === 'POST' && r.url().includes('/' + path + '?'))
  const review = async () => {
    await closeCanvasDetails(page)
    await button('生成控制').click()
    await drawer.waitFor()
    const expand = drawer.getByRole('button', { name: shotName, exact: true })
    if (await expand.getAttribute('aria-expanded') !== 'true') await expand.click()
    const row = drawer.getByRole('article').filter({ hasText: '已产出，勾选将重做' })
    await row.getByRole('checkbox').check()
    const checked = post('precheck')
    await button('核对本次生成').click()
    const check = (await (await checked).json()).data
    assert.equal(check.card_id, id)
    assert.equal(check.can_run, true)
    assert.equal(check.revision, preview.revision)
    assert.deepEqual(check.execution_nodes, [id])
    assert.deepEqual(check.execution_nodes, preview.execution_nodes)
    assert.deepEqual(check.model, preview.model)
    assert.deepEqual(check.input, preview.input)
    await drawer.locator('summary').filter({ hasText: title }).click()
    const reviewText = await drawer.innerText()
    assert.match(reviewText, /可提交.*1 次.*重做 1/)
    assert.ok(reviewText.includes(preview.input.text), reviewText)
    assert.deepEqual((await runtime()).runs, original.runs)
    assert.deepEqual((await read(controls)).media_calls, before.media_calls)
    return check
  }
  await review()
  await drawer.getByRole('button', { name: '定位原卡', exact: true }).click()
  await page.locator('article[data-card-id="' + id + '"][data-selected="true"]').waitFor()
  await page.locator('.generation-card-editor:visible').waitFor()
  await page.reload()
  const check = await review()
  const accepted = post('run-selection')
  await button('确认生成就绪项').click()
  const response = await accepted
  const items = (await response.json()).data
  assert.deepEqual(items.map(i => [i.card_id, i.status]), [[id, 'accepted']])
  const [{ receipt }] = items
  const [submitted] = response.request().postDataJSON()
  assert.equal(submitted.card_id, id)
  assert.equal(receipt.canvas_id, single.canvas_id)
  assert.equal(receipt.card_id, id)
  assert.equal(receipt.task_ids.length, 1)
  assert.notEqual(receipt.task_ids[0], single.task_ids[0])
  assert.equal(submitted.preview_token, check.preview_token)
  assert.equal(receipt.request_id, submitted.request_id)
  assert.notEqual(receipt.request_id, single.request_id)
  assert.notEqual(receipt.run_id, single.run_id)
  assert.deepEqual(receipt.production, single.production)
  console.log('集中回执', receipt)
  let state
  for (let i = 0; i < 120; i++) {
    state = await runtime()
    if (state.runs.find(r => r.id === receipt.run_id)?.lifecycle === 'finished') break
    await page.waitForTimeout(200)
  }
  assert.equal(state.runs.length, 2)
  const after = await read(controls)
  assert.deepEqual(after.media_calls, [...before.media_calls, before.media_calls.at(-1)])
  for (const key of ['calls', 'analysis_calls', 'direction_calls', 'check_calls', 'video_cancellations']) {
    assert.deepEqual(after[key], before[key])
  }
  for (const key of ['video_posts', 'video_queries', 'video_downloads']) {
    if (single.production.role === 'segment') assert.equal(after[key].length, before[key].length + 1)
    else assert.deepEqual(after[key], before[key])
  }
  await page.reload()
  const reopened = await runtime()
  const results = new Set()
  const history = page.getByRole('region', { name: '画布运行历史' })
  let firstBytes
  for (const [attempt, request] of [[single, command], [receipt, submitted]]) {
    const { request_id, preview_token } = request
    assert.deepEqual(await read(endpoint('/run-receipt'), { request_id, preview_token }), attempt)
    const run = reopened.runs.find(r => r.id === attempt.run_id)
    assert.deepEqual(run.production, single.production)
    assert.deepEqual(run.nodes.map(n => [n.card_id, n.status, n.task_id]), [[id, 'succeeded', attempt.task_ids[0]]])
    const [node] = run.nodes
    assert.ok(node.result_set_id)
    assert.equal(node.basis.input.text, preview.input.text)
    results.add(node.result_set_id)
    assert.equal(node.outputs.length, 1)
    console.log('重读', run.id, node.result_set_id, node.outputs[0].file_id)
    const download = await page.request.get(studio + '/files/' + node.outputs[0].file_id + '/download')
    assert.ok(download.ok())
    if (attempt === single) firstBytes = await download.body()
    else {
      assert.deepEqual(await download.body(), firstBytes)
      assert.equal(reopened.current_outputs[id][0].result_set_id, node.result_set_id)
    }
    await button('任务中心').click()
    await button('本画布运行记录').click()
    await history.locator('[data-history-card="' + id + '"]').click()
    await history.locator('button[data-history-run="' + run.id + '"]').click()
    const detail = history.locator('[data-history-node="' + node.id + '"]')
    await detail.getByText('技术明细').click()
    await detail.getByText(node.task_id, { exact: true }).waitFor()
    await history.getByRole('button', { name: '定位原卡', exact: true }).click()
    await page.waitForFunction(id => document.activeElement?.closest('[data-card-id]')?.dataset.cardId === id, id)
    await button('返回运行记录').click()
    await detail.getByText(node.task_id, { exact: true }).waitFor()
    await page.keyboard.press('Escape')
    await history.waitFor({ state: 'hidden' })
  }
  assert.equal(results.size, 2)
  assert.equal(reopened.runs.length, 2)
  assert.deepEqual((await runtime()).runs, reopened.runs)
  assert.deepEqual((await read(controls)).media_calls, after.media_calls)
  assert.deepEqual((await read(endpoint(''))).document, canvas.document)
}
