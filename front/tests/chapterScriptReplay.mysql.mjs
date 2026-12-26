import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
import { enterUnderstanding, analyzeChapter } from './chapter-entry.mjs'

assert.match(process.env.CANVAS_BROWSER_DATABASE_URL ?? '', /^mysql\+aiomysql:\/\/[^/?#]+\/jellyfish_check_\w+$/)
const raw = '第1场 车间 夜\n动作：林渡转身。\n林渡：走。'
const identities = [{ name: '林渡', unit: 2, excerpt: '林渡转身', attributes: { kind: 'person' }, reason: '动作主体' }]
const references = [1, 2].map(occurrence => ({
  occurrence, excerpt: '林渡', targets: [0], certainty: '已确定', role: '提及', reason: '同一人', evidence: ['林渡转身'],
}))
const { api, studio, origin, device, cleanup, output } = await chapterDeliveryRuntime({
  prefix: 's07-51-', port: 16751, apiPort: 17751,
  env: { JELLYFISH_SOURCE_AGENT: '1', CANVAS_BROWSER_ANALYSIS: JSON.stringify({ identities }),
    CANVAS_BROWSER_REFERENCES: JSON.stringify(references),
    CANVAS_BROWSER_REWRITE: JSON.stringify({ '': { changes: [{ index: 0, text: '林渡回身。' }] } }) },
})
console.log(output)
try {
  const page = await device()
  const remote = await device()
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(remote, controls)
  const url = origin + '/projects/canvas-project?tab=chapters'
  const button = name => page.getByRole('button', { name, exact: true })
  const field = name => page.getByRole('textbox', { name, exact: true })
  const { id, open } = await enterUnderstanding({ page, url, index: 2, title: '车间', raw })
  const path = studio + '/chapters/' + id
  const history = () => send(path + '/history')
  const tasks = api + '/api/v1/film/tasks'
  const calls = async () => (await send(controls)).analysis_calls.length
  await button('剧本').click()
  await button('生成剧本').click()
  for (const label of ['授权补查全文身份', '授权补查指代']) {
    await analyzeChapter(page, { id, api, send }, label)
  }
  const save = page.waitForResponse(r => r.request().method() === 'PATCH')
  await button('保存').click()
  assert.ok((await save).ok())
  await open()
  if (!await button('生成剧本').isVisible()) await button('剧本').click()
  await button('生成剧本').click()
  const result = await analyzeChapter(page, { id, api, send }, '按原稿生成候选')
  await button('应用到本机稿').click()
  await button('保存').click()
  await page.getByText('当前正式剧本', { exact: true }).waitFor()
  const original = (await history())[0]
  assert.deepEqual(original.structured_script.conversion, result.script_candidate.conversion)
  const count = await calls()
  const prior = (await send(tasks)).items.length
  await button('局部重做').click()
  const pane = page.getByRole('region', { name: '按现稿调整' })
  await pane.getByLabel(/林渡转身/).check()
  const endpoint = path + '/analysis/tasks'
  let input, task
  await send(controls, { pause_worker: true })
  for (const accepted of [false, true]) {
    await page.route('**/' + id + '/analysis/tasks', async route => {
      const data = route.request().postDataJSON()
      if (input) assert.deepEqual(data, input)
      input = data
      if (accepted) {
        const response = await route.fetch()
        assert.ok(response.ok(), await response.text())
        task = (await response.json()).data.task_id
      }
      await route.abort()
    }, { times: 1 })
    const lost = page.waitForEvent('requestfailed', r => r.url().endsWith('/analysis/tasks'))
    await button('按现稿生成候选').click()
    await lost
    assert.equal((await send(tasks)).items.length, prior + Number(accepted))
    assert.equal(await calls(), count)
  }
  const replay = await send(endpoint, input)
  assert.equal(replay.task_id, task)
  assert.ok(replay.reused)
  const different = await remote.request.post(endpoint, { data: { ...input, suggestion: '另一稿' } })
  assert.equal(different.status(), 409, await different.text())
  const response = page.waitForResponse(r => r.url().endsWith('/analysis/tasks'))
  await button('按现稿生成候选').click()
  assert.equal((await (await response).json()).data.task_id, task)
  const resultPath = tasks + '/' + task + '/result'
  const interrupted = () => page.waitForEvent('requestfailed', r => r.url().endsWith(task + '/result'))
  const dropped = interrupted()
  await page.route('**/' + task + '/result', async route => {
    const fetched = await route.fetch()
    assert.equal((await fetched.json()).data.status, 'succeeded')
    await route.abort()
  }, { times: 1 })
  await send(controls, { pause_worker: false })
  await dropped
  const completed = await send(resultPath)
  assert.equal(completed.result.budget.task.used.requests, 1)
  assert.equal(await calls(), count + 1)
  console.log('候选', id, task, completed.usage)
  const taskUrl = url + '&edit=' + id + '&sourceTask=' + task
  const offline = interrupted()
  await page.route('**/' + task + '/result', route => route.abort(), { times: 1 })
  await page.goto(taskUrl)
  await offline
  assert.deepEqual((await send(path)).structured_script, original.structured_script)
  assert.equal(await calls(), count + 1)
  await page.reload()
  await button('采用此项').click({ timeout: 6000 })
  await button('预览所选修改').click()
  await button('应用所选到本机稿').click()
  assert.equal(await field('动作').inputValue(), '林渡回身。')

  // 截断发送和丢失成功回执分别核实。查询本身失败时不得主动重发写入。
  const verifySave = async (text, restoring) => {
    const before = await history()
    const priorScript = (await send(path)).structured_script
    const body = field('动作')
    const edits = restoring ? field('章节名称') : body
    const continued = restoring ? '恢复后续写' : '待确认的手改。'
    const writes = []
    const pattern = '**/chapters/' + id
    await page.route(pattern, async route => {
      if (route.request().method() !== 'PATCH') return route.continue()
      writes.push(route.request().postDataJSON())
      if (writes.length === 2) {
        const saved = await route.fetch()
        assert.ok(saved.ok(), await saved.text())
        await edits.fill(continued)
      }
      await route.abort()
    })
    for (const committed of [false, true]) {
      const lost = page.waitForEvent('requestfailed', r => r.method() === 'PATCH')
      await button('保存').click()
      await lost
      const data = writes.at(-1)
      const receipt = path + '/receipts/' + data.request_id
      await page.route('**/receipts/' + data.request_id, route => route.abort(), { times: 1 })
      const unknown = page.waitForEvent('requestfailed', r => r.url().endsWith(data.request_id))
      await button('核实保存结果').click()
      await unknown
      await button('核实保存结果').click({ trial: true })
      assert.equal(writes.length, committed ? 2 : 1)
      assert.equal(await body.inputValue(), committed && !restoring ? continued : text)
      const verify = page.waitForResponse(r => r.url().endsWith(data.request_id))
      await button('核实保存结果').click()
      const result = (await (await verify).json()).data
      assert.deepEqual(result, await send(receipt))
      if (!committed) {
        assert.equal(result, null)
        assert.deepEqual(await history(), before)
        assert.deepEqual((await send(path)).structured_script, priorScript)
        await page.getByText('未查到保存回执，请重新保存。').first().waitFor()
        continue
      }
      assert.deepEqual(await send(path, data, 'PATCH'), result)
      const changed = structuredClone(data)
      if (restoring) changed.restore_record_id = before[0].id
      else changed.structured_script.scenes[0].items[0].text = '新的手改。'
      const refused = await remote.request.patch(path, { data: changed })
      assert.equal(refused.status(), 409, await refused.text())
      const current = (await send(path)).structured_script
      assert.deepEqual(current, result.structured_script)
      assert.equal(current.scenes[0].items[0].text, text)
      assert.deepEqual(current.conversion, original.structured_script.conversion)
      assert.deepEqual(current.scenes[0].participants, original.structured_script.scenes[0].participants)
      const [latest, ...previous] = await history()
      assert.deepEqual(previous, before)
      assert.deepEqual(latest.structured_script, current)
      if (restoring) assert.equal(latest.restored_from, original.id)
      assert.equal(await edits.inputValue(), continued)
      assert.equal(writes.length, 2)
      console.log('核实', data.request_id, latest.id, latest.restored_from, text)
    }
    await page.unroute(pattern)
    await page.reload()
    assert.equal(await edits.inputValue(), continued)
  }
  await verifySave('林渡回身。', false)
  await button('版本历史').click()
  await button(new RegExp('比较记录 #' + original.id + ' ·')).click()
  await button('放弃修改并恢复到草稿').click()
  await page.getByRole('dialog', { name: '历史版本' }).waitFor({ state: 'hidden' })
  await verifySave('林渡转身。', true)
  await page.goto(taskUrl)
  await pane.getByText(/林渡回身。/).waitFor()
  assert.equal(await field('动作').inputValue(), '林渡转身。')
  assert.equal(await field('章节名称').inputValue(), '恢复后续写')
  assert.deepEqual((await send(resultPath)).usage, completed.usage)
  assert.deepEqual((await send(path)).structured_script, original.structured_script)
  assert.equal((await send(tasks)).items.length, prior + 1)
  assert.equal(await calls(), count + 1)
} finally {
  await cleanup()
}
