import assert from 'node:assert/strict'
import { createServer } from 'vite'
import { chromium } from 'playwright'

const api = process.argv[2]
assert.match(api, /^http:\/\/127\.0\.0\.1:\d+$/)
const server = await createServer({
  cacheDir: process.argv[3],
  server: { host: '127.0.0.1', port: 0, proxy: { '/api': api } },
})
let browser
try {
  await server.listen()
  const origin = 'http://127.0.0.1:' + server.httpServer.address().port
  browser = await chromium.launch({ headless: true, channel: 'chrome' })
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  const page = await context.newPage()
  context.setDefaultTimeout(35000)
  await context.addInitScript(() => { window.__ENV = { BACKEND_URL: window.location.origin } })
  const button = name => page.getByRole('button', { name, exact: true })
  try {
    await page.goto(origin + '/projects/project?tab=chapters')
    const read = async path => (await (await page.request.get(origin + path)).json()).data
    await button(/章节 · 编辑章节/).click()
    const result = async id => {
      const path = '/api/v1/film/tasks/' + id
      const end = Date.now() + 20000
      while (!['failed', 'succeeded'].includes((await read(path + '/status')).status)) {
        assert.ok(Date.now() < end)
        await page.waitForTimeout(100)
      }
      return read(path + '/result')
    }

    const chapter = '/api/v1/studio/chapters/chapter'
    const raw = page.getByRole('textbox', { name: '章节原文', exact: true })
    let previous
    for (const [scope, label] of [['classification', '仅内容分类'], ['identity_reading', '仅全文身份'],
        ['references', '逐处指代'], ['story_facts', '分析剧情事实'], ['outline', '生成大纲']]) {
      await button('分析设置').click()
      const sent = page.waitForResponse(r => r.url().endsWith('/chapter/analysis/tasks'))
      await button(label).click({timeout: 5000})
      const response = await sent
      assert.equal(response.status(), 201, await response.text())
      const body = response.request().postDataJSON()
      assert.equal(body.scope, scope)
      if (previous) assert.deepEqual(body.followup, {task_id: previous, intent: 'reanalyze_with_new_budget'})
      previous = (await response.json()).data.task_id
      const task = await result(previous)
      console.log(scope, previous, task.result?.goal, task.result?.budget?.task.remaining)
      assert.equal(task.status, 'succeeded', task.error)
      assert.equal(task.result.applied, true)
      for (const layer of ['task', 'operation']) {
        const used = task.result.budget[layer].used
        assert.equal(used.requests, scope === 'classification' ? 2 : 1)
        assert.equal(used.tools, scope === 'classification' ? 1 : 0)
      }
      await page.reload()
      await raw.waitFor()
      const current = await read(chapter)
      assert.equal(current.understanding_unsaved, true)
      if (scope === 'outline') {
        assert.ok(!current.summary)
        assert.deepEqual(current.understanding.outline, task.result.outline)
        assert.deepEqual(current.understanding.outline.events, [current.understanding.events[1]])
      }
      if (scope === 'story_facts') {
        await button('故事理解').click()
        await button('待核对').click()
        const queue = page.getByRole('region', { name: '当前疑问' })
        await queue.waitFor()
        assert.equal(await queue.locator('summary').count(), 4)
        assert.equal(task.result.goal.complete, false)
        assert.equal(task.result.stages[0].candidates.relations, 1)
        assert.deepEqual(task.result.stages[0].validated_transfers, [8])
        assert.ok(!current.understanding.relations?.length)
        const relation = queue.locator('summary').filter({hasText: '关系 · 无法判断'})
        await relation.click()
        assert.match(await relation.locator('..').innerText(), /仍可使用 · 递给 · 眼镜 · 林渡结束持有 · 阿旧开始持有/)
        await queue.getByRole('button', { name: '核对此处指代', exact: true }).click()
        assert.deepEqual(await raw.evaluate(el => [el.selectionStart, el.selectionEnd]), [11, 14])
        await page.reload()
      }
    }
    const saved = page.waitForResponse(r => r.request().method() === 'PATCH' && r.url().endsWith(chapter))
    await button('保存').click()
    assert.ok((await saved).ok())
    await page.reload()
    await button('故事理解').click()
    await button('故事身份').click()
    const after = await read(chapter)
    assert.equal(after.summary, '林渡递给阿旧一副眼镜。')
    assert.equal(after.understanding_unsaved, false)
    assert.deepEqual(after.understanding.outline.events, [after.understanding.events[1]])
    await page.getByText(after.summary, {exact: true}).first().waitFor({timeout: 4000})
    const history = await read(chapter + '/history')
    assert.deepEqual(history[0].understanding.outline, after.understanding.outline)
    const patch = async changes => {
      const response = await page.request.patch(origin + chapter, { data: {
        expected_basis_version: (await read(chapter)).basis_version, ...changes,
      } })
      assert.ok(response.ok(), await response.text())
      return read(chapter)
    }
    const decision = { subject: 'event', action: '暂缓', reason: '转身动作待查', evidence: [after.understanding.events[2]] }
    const held = await patch({relation_decisions: [decision]})
    assert.equal(held.manual_decisions[0].action, '暂缓')
    const follow = async (scope, task_id, intent) => page.request.post(origin + chapter + '/analysis/tasks', {
      data: { request_id: crypto.randomUUID(), basis_version: (await read(chapter)).basis_version, scope, followup: {task_id, intent} },
    })
    const renewed = await follow('classification', previous, 'reanalyze_with_new_budget')
    assert.equal(renewed.status(), 201, await renewed.text())
    const classification = (await renewed.json()).data.task_id
    assert.equal((await result(classification)).status, 'succeeded')
    const renewedChapter = await read(chapter)
    assert.deepEqual(renewedChapter.manual_decisions, held.manual_decisions)
    assert.equal(renewedChapter.summary, after.summary)
    const changed = await patch({raw_text: after.raw_text.replace('递给', '展示给')})
    assert.equal(changed.summary, '')
    const state = changed.understanding
    assert.equal(state.outline.needs_review, true)
    assert.deepEqual(state.events.map(e => !!e.needs_review), [false, true, true, false])
    assert.equal(state.references[1].needs_review, true)
    assert.equal(state.events[3].start, 27)
    const blocked = await follow('outline', classification, 'reanalyze_with_new_budget')
    assert.equal(blocked.status(), 422, await blocked.text())
    assert.match(await blocked.text(), /原文第 9 至 23 字/)
    const continued = await follow('classification', classification, 'revise')
    assert.equal(continued.status(), 201, await continued.text())
    const revision = await result((await continued.json()).data.task_id)
    assert.equal(revision.status, 'succeeded', revision.error)
    assert.equal(revision.result.budget.operation.used.requests, 2)
    assert.deepEqual(revision.result.goal.target, [[8, 23]])
    const updated = await read(chapter)
    assert.ok(!updated.summary && updated.understanding.outline.needs_review)
    assert.deepEqual(updated.understanding.events, state.events)
    assert.deepEqual(updated.manual_decisions, changed.manual_decisions)
    const restored = await patch({restore_record_id: history[0].id})
    assert.equal(restored.summary, after.summary)
    assert.deepEqual(restored.understanding.outline, after.understanding.outline)
    await page.reload()
    await button('故事理解').click()
    await button('故事身份').click()
    await page.getByText(after.summary, {exact: true}).first().waitFor()
    await button('递给').first().click()
    assert.deepEqual(await raw.evaluate(el => [el.selectionStart, el.selectionEnd]), [8, 22])
    console.log(revision.task_id, revision.result.goal)
  } catch (error) {
    console.error(await page.locator('body').innerText())
    throw error
  }
} finally {
  await browser?.close()
  await server.close()
}
