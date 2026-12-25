import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
import { enterUnderstanding, analyzeChapter } from './chapter-entry.mjs'

const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 's07-rewrite-', port: 16736, apiPort: 17736,
  env: { JELLYFISH_SOURCE_AGENT: '1', CANVAS_BROWSER_ANALYSIS: '{}',
    CANVAS_BROWSER_REWRITE: JSON.stringify({
      '': { changes: [{ index: 0, text: '林渡转过身。' }] },
      '动作简练': { changes: [{ index: 0, text: '林渡止步。' }], expansion: '若移动到下一场，会改变进站时间。' },
      '跨场': { changes: [{ index: 1, text: '车门重新打开。' }] },
    }) },
})
try {
  const page = await device()
  const controls = api + '/test/runtime-controls'
  const { send, headers } = storyboardRequests(page, controls)
  const url = origin + '/projects/canvas-project?tab=chapters'
  const button = name => page.getByRole('button', { name, exact: true })
  const field = name => page.getByRole('textbox', { name, exact: true })
  const { id } = await enterUnderstanding({ page, url, index: 2, title: '转身', raw: '人物设定：林渡，车站值班员。' })
  const read = () => send(studio + '/chapters/' + id)
  await button('剧本').click()
  await button('手动编写').click()
  await button('继续手写').click()
  await button('插入空场').click()
  await field('场头').fill('车站 · 夜')
  await button('添加动作').click()
  await field('动作').fill('林渡回头。')
  await button('保存').click()
  await page.getByText('当前正式剧本', { exact: true }).waitFor()
  const saved = await read()
  await field('动作').fill('林渡转身。')
  await button('局部重做').click({ timeout: 3000 })
  const pane = page.getByRole('region', { name: '按现稿调整' })
  await pane.getByLabel('林渡转身。', { exact: false }).check()
  const result = await analyzeChapter(page, { id, api, send }, '按现稿生成候选')
  assert.equal(result.rewrite_report.changes[0].text, '林渡转过身。')
  assert.equal(result.budget.task.used.requests, 1)
  await pane.getByText(/林渡转过身。/).waitFor()
  assert.equal(await field('动作').inputValue(), '林渡转身。')
  assert.deepEqual(await read(), saved)
  assert.equal(result.applied, false)
  assert.equal(result.rewrite_report.request.neighbors, undefined)
  await button('放弃重做候选').click()
  assert.deepEqual(await read(), saved)
  for (const [heading, text] of [['站台', '林渡停步。'], ['车里', '门关上了。']]) {
    await button('插入空场').click()
    await field('场头').last().fill(heading)
    await button('添加动作').last().click()
    await field('动作').last().fill(text)
  }
  await button('添加动作').nth(1).click()
  await field('动作').nth(2).fill('铃声响起。')
  await button('剧本生成建议').click()
  for (const [index, note] of [[3, '本站不变'], [4, '保持停步'], [5, '铃声轻']]) {
    await field('本次剧本建议').fill(note)
    await page.getByLabel('长期建议范围').selectOption({ index })
    await button('转为长期建议').click()
  }
  await field('本次剧本建议').fill('动作简练')
  await button('选择整章').click()
  assert.equal(await pane.getByRole('checkbox', { checked: true }).count(), 4)
  await button('仅选本场').nth(1).click()
  assert.equal(await pane.getByRole('checkbox', { checked: true }).count(), 2)
  await pane.getByLabel(/铃声响起/).uncheck()
  const prompts = async () => (await send(controls)).analysis_calls.map(line => JSON.parse(line))
  assert.equal((await prompts()).length, 1)
  await pane.getByLabel('允许只读前后场').check()
  await button('下移本场').first().click()
  assert.equal(await pane.getByLabel('允许只读前后场').isChecked(), false)
  await button('上移本场').nth(1).click()
  await pane.getByLabel('允许只读前后场').check()
  const local = await analyzeChapter(page, { id, api, send }, '按现稿生成候选')
  const calls = await prompts()
  assert.equal(calls.length, 2)
  const request = calls[1]
  assert.deepEqual(request.neighbors.map(n => n.scene.heading), ['车站 · 夜', '车里'])
  assert.deepEqual(request.targets.flatMap(row => row.scene.items.map(i => i.text)), ['林渡停步。'])
  assert.deepEqual(request.guidance.map(row => row.text), ['本站不变', '保持停步'])
  assert.equal(request.suggestion, '动作简练')
  assert.doesNotMatch(JSON.stringify(request), /铃声|值班员/)
  assert.equal(local.rewrite_report.changes[0].target, request.targets[0].scene.items[0].id)
  await pane.getByText(/若移动到下一场/).waitFor()
  await button('拒绝扩大范围').click()
  await pane.getByText(/林渡止步/).waitFor()
  assert.equal(await pane.getByLabel('允许只读前后场').isChecked(), false)
  assert.deepEqual(await read(), saved)
  assert.deepEqual(await prompts(), calls)
  for (const neighbors of [[request.targets[0]], [{ ...request.neighbors[0], position: 8 }]]) {
    const response = await page.request.post(studio + '/chapters/' + id + '/analysis/tasks', { headers: headers(), data: {
      request_id: crypto.randomUUID(), scope: 'script', basis_version: saved.basis_version, rewrite: { targets: request.targets, neighbors },
    } })
    assert.equal(response.status(), 422)
  }
  await field('本次剧本建议').fill('跨场')
  await pane.getByLabel('允许只读前后场').check()
  const receipt = page.waitForResponse(r => r.url().endsWith('/' + id + '/analysis/tasks'))
  await button('按现稿生成候选').click()
  const task = (await (await receipt).json()).data.task_id
  await button('取消分析').waitFor({ state: 'hidden' })
  const invalid = await send(api + '/api/v1/film/tasks/' + task + '/result')
  assert.equal(invalid.status, 'failed')
  assert.match(invalid.error, /超出范围/)
  assert.equal((await prompts()).length, 3)
  assert.deepEqual(await read(), saved)
  console.log(id, task, JSON.stringify(calls))
} finally { await cleanup() }
