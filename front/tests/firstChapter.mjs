import { reopenAnalysis } from './reopenAnalysis.mjs'
import assert from 'node:assert/strict'
import { createServer } from 'vite'
import { existsSync, writeFileSync } from 'node:fs'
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
  let page = await context.newPage()
  context.setDefaultTimeout(35000)
  await context.addInitScript(() => { window.__ENV = { BACKEND_URL: window.location.origin } })
  const button = name => page.getByRole('button', { name, exact: true })
  async function run() {
    await page.goto(origin + '/projects/project?tab=chapters')
    const chapter = '/api/v1/studio/chapters/chapter'
    const read = async path => (await (await page.request.get(origin + path)).json()).data
    const history = await read(chapter + '/history')
    await button(/章节 · 编辑章节/).click()
    const retry = process.argv[5] === 'retry'
    if (retry) {
      await button('分析设置').click()
      await page.getByLabel('本次生成建议', { exact: true }).fill('核对降雨')
      await button('分析设置').click()
    }
    const accepted = page.waitForResponse(response => response.url().endsWith('/chapter/analysis/tasks'))
    await button('分析原文').click()
    let response = await accepted
    const body = response.request().postDataJSON()
    assert.equal(body.basis_version, process.argv[4])
    assert.equal(body.scope ?? 'first', 'first')
    assert.equal(response.status(), 201)
    let task = (await response.json()).data.task_id
    console.log(JSON.stringify({task, body}))
    if (retry) {
      const original = task
      const resultPath = '/api/v1/film/tasks/' + task + '/result'
      const again = button('按原输入重试')
      await again.waitFor({ timeout: 12000 })
      const failed = await read(resultPath)
      assert.equal(failed.status, 'failed')
      assert.ok(failed.error)
      assert.deepEqual(await read(chapter + '/history'), history)
      await button('分析设置').click()
      const advice = page.getByLabel('本次生成建议', { exact: true })
      assert.equal(await advice.inputValue(), '核对降雨')
      await advice.fill('')
      assert.ok(await again.isDisabled())
      await advice.fill('核对降雨')
      await button('分析设置').click()
      const next = page.waitForResponse(r => r.url() === response.url())
      await again.click()
      response = await next
      assert.equal(response.status(), 201, await response.text())
      const sent = response.request().postDataJSON()
      assert.equal(sent.suggestion, '核对降雨')
      assert.deepEqual(sent.followup, { task_id: original, intent: 'retry' })
      task = (await response.json()).data.task_id
      assert.notEqual(task, original)
      await page.getByText('待核对 0', { exact: true }).waitFor()
      const child = await read('/api/v1/film/tasks/' + task + '/result')
      assert.equal(child.retry_of_task_id, original)
      assert.deepEqual(await read(resultPath), failed)
      assert.equal(failed.result.budget.operation.used.requests, 1)
      assert.equal(child.result.budget.operation.used.requests, 2)
      console.log('关联重试', original, task, child.result.budget.operation.remaining)
      await page.getByText(new RegExp(original.slice(0, 8) + '.*' + task.slice(0, 8) + '.*新增请求.*1')).waitFor()
    } else if (process.argv[5]) {
      const deadline = Date.now() + 20000
      while (!existsSync(process.argv[5])) {
        assert.ok(Date.now() < deadline)
        await new Promise(resolve => setTimeout(resolve, 50))
      }
      const status = '/api/v1/film/tasks/' + task + '/status'
      assert.equal((await read(status)).status, 'running')
      const replay = await page.request.post(response.url(), { data: body })
      const lookup = (await replay.json()).data
      assert.equal(lookup.task_id, task)
      assert.equal(lookup.reused, true)
      const running = await read(status)
      const url = page.url()
      await page.close()
      page = await context.newPage()
      await page.goto(url)
      await page.getByRole('textbox', { name: '章节原文', exact: true }).waitFor()
      const reopened = await read(status)
      assert.equal(reopened.status, 'running')
      assert.ok(!reopened.cancel_requested)
      assert.equal(reopened.stage, running.stage)
      assert.equal(reopened.progress, running.progress)
      const tasks = await read('/api/v1/film/tasks')
      assert.deepEqual(tasks.items.map(item => item.task_id), [task])
      console.log('查回', reopened)
      assert.deepEqual(await read(chapter + '/history'), history)
      console.log('运行中重开', task, reopened.stage)
      if (process.argv[7] === 'cancel') {
        const cancel = page.waitForResponse(r => r.url().endsWith(task + '/cancel'))
        await button('取消分析').click()
        assert.equal((await (await cancel).json()).data.cancel_requested, true)
        await page.getByText(/正在核实分析停止状态/).first().waitFor()
        assert.deepEqual(await read(chapter + '/history'), history)
        writeFileSync(process.argv[6], '')
        await button('分析原文').waitFor()
        const receipt = await read('/api/v1/film/tasks/' + task + '/result')
        assert.equal(receipt.status, 'cancelled')
        assert.equal(receipt.result.budget.operation.used.requests, 1)
        await page.reload()
        await button('分析原文').waitFor()
        assert.deepEqual(await read(chapter + '/history'), history)
        assert.deepEqual(await read('/api/v1/film/tasks/' + task + '/result'), receipt)
        console.log('停止后重开', task, receipt.status)
        return
      }
      writeFileSync(process.argv[6], '')
    }
    await page.getByText('待核对 0', { exact: true }).waitFor()
    await reopenAnalysis(page, response, task)
    await page.getByText('待核对 0', { exact: true }).waitFor()
    const automatic = await read(chapter)
    assert.equal(automatic.understanding_unsaved, true)
    assert.deepEqual(await read(chapter + '/history'), history)
    const result = (await read('/api/v1/film/tasks/' + task + '/result')).result
    assert.equal(result.applied, true)
    assert.deepEqual(result.events, automatic.understanding.events)
    console.log(JSON.stringify({ stages: result.stages, goal: result.goal, adoption: result.adoption }))
    if (process.argv[7] === 'lost-save') {
      // 服务端已处理保存，浏览器收不到响应。先查原回执，再重放同一请求。
      await page.route(origin + chapter, async route => {
        if (route.request().method() !== 'PATCH') return route.continue()
        await route.fetch()
        await route.abort('failed')
      })
      const lost = page.waitForEvent('requestfailed', req => req.method() === 'PATCH' && req.url().endsWith(chapter))
      await button('保存').click()
      const submitted = (await lost).postDataJSON()
      assert.ok(submitted.request_id)
      const receipt = await read(chapter + '/receipts/' + submitted.request_id)
      // 正式重读另带实时画布和拍摄统计，保存回执不含这两项统计。
      const { canvas_count, has_shooting_plan, ...content } = await read(chapter)
      assert.deepEqual(receipt, { ...content, canvas_count: null, has_shooting_plan: null })
      assert.equal(receipt.understanding_unsaved, false)
      const committed = await read(chapter + '/history')
      const replay = await page.request.patch(origin + chapter, { data: submitted })
      assert.deepEqual((await replay.json()).data, receipt)
      const conflict = await page.request.patch(origin + chapter, { data: { ...submitted, title: '另一份' } })
      assert.equal(conflict.status(), 409)
      await reopenAnalysis(page, response, task)
      assert.deepEqual(await read(chapter), { ...content, canvas_count, has_shooting_plan })
      assert.deepEqual(await read(chapter + '/history'), committed)
      console.log('保存查回', submitted.request_id, receipt.basis_version)
    } else {
      const saved = page.waitForResponse(r => r.request().method() === 'PATCH' && r.url().endsWith(chapter))
      await button('保存').click()
      assert.ok((await saved).ok())
    }
    assert.equal((await read(chapter)).understanding_unsaved, false)
    const after = await read(chapter + '/history')
    assert.equal(after.length, history.length + 1)
    assert.deepEqual(after[0].understanding.events, result.events)
    console.log('保存记录', history.length, after.length)
    if (!retry && process.argv[5]) {
      await page.reload()
      await button('分析设置').click()
      await page.getByText('以下各项均独立分析，会新增消耗，费用未知。', { exact: true }).first().waitFor()
      const next = page.waitForResponse(r => r.url() === response.url())
      await button('仅内容分类').click()
      const switched = await next
      assert.equal(switched.status(), 201, await switched.text())
      const sent = switched.request().postDataJSON()
      assert.equal(sent.scope, 'classification')
      assert.deepEqual(sent.followup, { task_id: task, intent: 'reanalyze_with_new_budget' })
      const id = (await switched.json()).data.task_id
      assert.notEqual(id, task)
      const path = '/api/v1/film/tasks/' + id
      const deadline = Date.now() + 20000
      while (!['succeeded', 'failed'].includes((await read(path + '/status')).status)) {
        assert.ok(Date.now() < deadline)
        await page.waitForTimeout(100)
      }
      const child = await read(path + '/result')
      assert.equal(child.status, 'succeeded')
      assert.equal(child.result.budget.operation.used.requests, 1)
      assert.deepEqual(child.result.goal.target, [[0, 4]])
      assert.deepEqual((await read('/api/v1/film/tasks/' + task + '/result')).result, result)
      assert.equal((await read(chapter)).source_classifications[0].category, '背景设定')
      console.log('独立分类', id, child.result.goal)
      if (process.argv[7] !== 'selection') return
      const edited = await page.request.patch(origin + chapter, { data: {
        expected_basis_version: (await read(chapter)).basis_version, raw_text: '夜深了。\n雨停了。\n灯亮了。',
      } })
      assert.ok(edited.ok(), await edited.text())
      await page.reload()
      const raw = page.getByRole('textbox', { name: '章节原文', exact: true })
      await raw.focus()
      await raw.evaluate(node => node.setSelectionRange(10, 14))
      await button('故事理解').click()
      await button('更新分析').click()
      const firstGap = page.getByRole('checkbox', { name: /1–4 · 夜深了。/ })
      const lastGap = page.getByRole('checkbox', { name: /11–14 · 灯亮了。/ })
      await firstGap.waitFor({ timeout: 4000 })
      await lastGap.waitFor({ timeout: 4000 })
      const acceptedSelection = page.waitForResponse(r => r.url() === response.url())
      await button('重新分析选段').click()
      const selection = await acceptedSelection
      assert.equal(selection.status(), 201, await selection.text())
      const submitted = selection.request().postDataJSON()
      assert.equal(submitted.scope, 'selection')
      assert.deepEqual(submitted.spans, [{ start: 10, end: 14 }])
      const selected = (await selection.json()).data.task_id
      await button('取消分析').waitFor({ state: 'hidden' })
      const local = await read('/api/v1/film/tasks/' + selected + '/result')
      assert.equal(local.status, 'succeeded', local.error)
      assert.deepEqual(local.result.goal, {
        target: [[10, 14]], adopted_events: [[10, 14]], remaining: [], complete: true,
      })
      assert.equal(local.result.applied, true)
      console.log('选段', selected, local.result.goal)
      await page.reload()
      await button('故事理解').click()
      await button('更新分析').click()
      await firstGap.waitFor({ timeout: 4000 })
      assert.equal(await lastGap.count(), 0)
      await button('暂不分析').click()
      const finalSave = page.waitForResponse(r => r.request().method() === 'PATCH' && r.url().endsWith(chapter))
      await button('保存').click()
      assert.ok((await finalSave).ok())
      await page.reload()
      await button('故事理解').click()
      await button('更新分析').click()
      await firstGap.waitFor({ timeout: 4000 })
      assert.equal(await lastGap.count(), 0)
      const stored = await read(chapter)
      assert.equal(stored.understanding_unsaved, false)
      assert.equal(stored.understanding.needs_update, true)
      assert.ok(stored.understanding.events.some(e => e.start === 10 && e.action === '亮灯'))
      assert.deepEqual((await read(chapter + '/history'))[0].understanding.events, stored.understanding.events)
    }
  }
  try {
    await run()
  } catch (error) {
    console.error(await page.locator('body').innerText())
    throw error
  }
} finally {
  await browser?.close()
  await server.close()
}
