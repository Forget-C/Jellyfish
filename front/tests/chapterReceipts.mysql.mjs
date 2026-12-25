import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
import { singleEnv, raw, outline } from './chapter-single-fixture.mjs'

assert.match(process.env.CANVAS_BROWSER_DATABASE_URL ?? '', /^mysql\+aiomysql:\/\/[^/?#]+\/jellyfish_check_\w+$/)
const continuous = process.argv.includes('--continuous')
const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'chapter-replay-', port: continuous ? 35635 : 35625, apiPort: continuous ? 38635 : 38625, env: singleEnv,
})
try {
  const page = await device()
  const remote = await device()
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(remote, controls)
  const chapters = studio + '/chapters'
  const id = crypto.randomUUID()
  const path = chapters + '/' + id
  const tasks = api + '/api/v1/film/tasks'
  const calls = async () => (await send(controls)).analysis_calls.length
  const history = () => send(path + '/history')
  const button = name => page.getByRole('button', { name, exact: true })
  await send(chapters, { id, project_id: 'canvas-project', index: 1, title: '车间', raw_text: raw })
  const original = await history()
  await page.goto(origin + '/projects/canvas-project?tab=chapters&edit=' + id)
  await button('故事理解').click()
  const click = async name => {
    if (!await button(name).isVisible()) await button('分析设置').click()
    await button(name).click()
  }
  const endpoint = path + '/analysis/tasks'
  const analyze = async name => {
    const accepted = page.waitForResponse(r => r.url().endsWith('/analysis/tasks'))
    await click(name)
    const response = await accepted
    assert.ok(response.ok(), await response.text())
    const task = (await response.json()).data.task_id
    await button('取消分析').waitFor({ state: 'hidden' })
    const result = await send(tasks + '/' + task + '/result')
    assert.equal(result.status, 'succeeded')
    assert.equal(result.result.budget.task.used.requests, name === '分析剧情事实' ? 2 : 1)
    console.log(name, task, result.result.budget.task.used.requests, result.usage)
    return result.result
  }
  await analyze('仅内容分类')
  await analyze(/^(仅|更新|重新分析)全文身份$/)
  await analyze('逐处指代')
  const recover = async () => {
    const prior = await send(path)
    await send(controls, { pause_worker: true })
    let input, task
    for (const submit of [false, true]) {
      await page.route('**/' + id + '/analysis/tasks', async route => {
        const body = route.request().postDataJSON()
        if (input) assert.deepEqual(body, input)
        input = body
        if (submit) {
          const response = await route.fetch()
          assert.ok(response.ok(), await response.text())
          task = (await response.json()).data.task_id
        }
        await route.abort()
      }, { times: 1 })
      const lost = page.waitForEvent('requestfailed', r => r.url().endsWith('/analysis/tasks'))
      await click('分析剧情事实')
      await lost
      assert.equal((await send(tasks)).items.length, submit ? 4 : 3)
      assert.equal(await calls(), 3)
      assert.deepEqual(await send(path), prior)
    }
    const reused = await send(endpoint, input)
    assert.equal(reused.task_id, task)
    assert.equal(reused.reused, true)
    const changed = await remote.request.post(endpoint, { data: { ...input, suggestion: '重查末句' } })
    assert.equal(changed.status(), 409, await changed.text())
    const accepted = page.waitForResponse(r => r.url().endsWith('/analysis/tasks'))
    await click('分析剧情事实')
    assert.equal((await (await accepted).json()).data.task_id, task)
    const resultPath = tasks + '/' + task + '/result'
    const dropped = page.waitForEvent('requestfailed', r => r.url().endsWith(task + '/result'))
    await page.route('**/' + task + '/result', async route => {
      const response = await route.fetch()
      assert.equal((await response.json()).data.result.applied, true)
      await route.abort()
    }, { times: 1 })
    await send(controls, { pause_worker: false })
    await dropped
    const adopted = await send(path)
    const { result: facts, usage } = await send(resultPath)
    assert.equal(facts.budget.task.used.requests, 2)
    assert.equal(facts.events.length, 6)
    assert.equal(facts.relations.length, 1)
    assert.deepEqual(adopted.understanding.events, facts.events)
    assert.deepEqual(adopted.understanding.relations, facts.relations)
    assert.deepEqual(await history(), original)
    assert.equal((await send(endpoint, input)).task_id, task)
    assert.deepEqual(await send(path), adopted)
    assert.equal(await calls(), 5)
    console.log('采用', id, task, usage)
    await page.reload()
    await button('故事理解').click()
    await button('剧情事实').click()
    await button('眼镜 · 林渡结束持有 · 阿旧开始持有').waitFor()
    return facts
  }
  const facts = continuous ? await analyze('分析剧情事实') : await recover()
  await analyze('生成大纲')
  assert.equal((await send(path)).understanding.outline.summary, outline.summary)
  assert.equal(await calls(), 6)
  const save = async (summary, before) => {
    if (continuous) {
      const saved = page.waitForResponse(r => r.request().method() === 'PATCH' && r.url().endsWith('/' + id))
      await button('保存').click()
      const response = await saved
      assert.ok(response.ok(), await response.text())
      assert.equal((await send(path)).summary, summary)
      assert.deepEqual((await history()).slice(1), before)
      return
    }
    const writes = []
    await page.route('**/chapters/' + id, async route => {
      if (route.request().method() !== 'PATCH') return route.continue()
      writes.push(route.request().postDataJSON())
      if (writes.length === 2) {
        const response = await route.fetch()
        assert.ok(response.ok(), await response.text())
      }
      await route.abort()
    })
    for (const committed of [false, true]) {
      const failed = page.waitForEvent('requestfailed', r => r.method() === 'PATCH')
      await button('保存').click()
      await failed
      const data = writes.at(-1)
      const receipt = path + '/receipts/' + data.request_id
      await button('核实保存结果').waitFor()
      await page.route('**/receipts/' + data.request_id, route => route.abort(), { times: 1 })
      const unknown = page.waitForEvent('requestfailed', r => r.url().endsWith(data.request_id))
      await button('核实保存结果').click()
      await unknown
      await button('核实保存结果').click({ trial: true })
      assert.equal(await page.getByRole('textbox', { name: '章节原文', exact: true }).inputValue(), raw)
      assert.equal(writes.length, committed ? 2 : 1)
      const verify = page.waitForResponse(r => r.url().endsWith(data.request_id))
      await button('核实保存结果').click()
      const result = (await (await verify).json()).data
      assert.deepEqual(result, await send(receipt))
      if (!committed) {
        assert.equal(result, null)
        assert.deepEqual(await history(), before)
        await page.getByText('未查到保存回执，请重新保存。').first().waitFor()
        continue
      }
      assert.equal(result.summary, summary)
      assert.deepEqual(await send(path, data, 'PATCH'), result)
      const conflict = await remote.request.patch(path, { data: { ...data, title: '另一份决定' } })
      assert.equal(conflict.status(), 409, await conflict.text())
      assert.deepEqual(await send(path), { ...result, canvas_count: 0 })
      const after = await history()
      assert.deepEqual(after.slice(1), before)
      assert.equal((await send(chapters + '?project_id=canvas-project&q=' + encodeURIComponent('随即'))).pagination.total, Number(!!summary))
      assert.equal(await calls(), 6)
      assert.equal((await send(tasks)).items.length, 5)
      console.log('保存', data.request_id, result.basis_version, after.map(r => r.id))
    }
    await page.unroute('**/chapters/' + id)
  }
  await save(outline.summary, original)
  const saved = await history()
  assert.equal(saved.length, 2)
  assert.deepEqual(saved[0].understanding.events, facts.events)
  await button('版本历史').click()
  await button(/比较记录 #/).last().click()
  await button('整条恢复到草稿').click()
  await page.getByRole('dialog', { name: '历史版本' }).waitFor({ state: 'hidden' })
  await save('', saved)
  assert.equal((await history())[0].restored_from, original[0].id)
  assert.equal((await history()).length, 3)
  assert.equal(await calls(), 6)
  assert.equal((await send(tasks)).items.length, 5)
  console.log('正式理解', JSON.stringify((await history()).map(r => [r.raw_text, r.understanding, r.manual_decisions])))
} finally {
  await cleanup()
}
