import assert from 'node:assert/strict'
import { chapterBrowser } from './chapterBrowser.mjs'

await chapterBrowser(async ({ origin, context }) => {
  const page = await context.newPage()
  const button = name => page.getByRole('button', { name, exact: true })
  try {
    await page.goto(origin + '/projects/project?tab=chapters')
    const read = async path => (await (await page.request.get(origin + path)).json()).data
    await button(/章节 · 编辑章节/).click()
    const submit = async (action = '仅内容分类') => {
      if (action === '全章重新分析') await button('更新分析').click()
      else if (!await button('仅内容分类').isVisible()) await button('分析设置').click()
      await page.getByText('以下各项均独立分析，会新增消耗，费用未知。', {exact: true}).first().waitFor()
      const received = page.waitForResponse(r => r.url().endsWith('/chapter/analysis/tasks'))
      await button(action).click()
      return received
    }
    const result = async id => {
      const path = '/api/v1/film/tasks/' + id
      const end = Date.now() + 20000
      while (!['failed', 'succeeded'].includes((await read(path + '/status')).status)) {
        assert.ok(Date.now() < end)
        await page.waitForTimeout(100)
      }
      return read(path + '/result')
    }
    const first = await submit()
    const id = (await first.json()).data.task_id
    const pending = process.argv[4] === 'pending'
    if (pending || process.argv[4] === 'full') {
      assert.equal((await result(id)).status, 'succeeded')
      await page.reload()
      await page.getByRole('textbox', {name:'章节原文', exact:true}).waitFor()
      const response = await submit('全章重新分析')
      assert.equal(response.status(), 201)
      const body = response.request().postDataJSON()
      assert.equal(body.scope, 'full')
      assert.deepEqual(body.followup, {intent:'reanalyze_with_new_budget', task_id:id})
      const redo = await result((await response.json()).data.task_id)
      assert.equal(redo.result.budget.operation.used.requests, 1)
      assert.equal(redo.result.goal.complete, !pending)
      if (pending) {
        assert.deepEqual(redo.result.goal.adopted_events, [[4, 8]])
        assert.deepEqual(redo.result.goal.remaining, [[0, 4]])
        await page.reload()
        await button('故事理解').click()
        await button('更新分析').click()
        const gaps = page.getByRole('dialog', { name: '选择分析范围' }).getByRole('checkbox')
        await gaps.first().waitFor()
        assert.equal(await gaps.count(), 1)
        assert.ok(await page.getByRole('checkbox', { name: /1–4 · 雨停了。/ }).isChecked())
        await button('暂不分析').click()
        const chapter = await read('/api/v1/studio/chapters/chapter')
        assert.deepEqual(chapter.understanding.events, redo.result.events)
        assert.equal(chapter.source_classifications[0].question, '是否为实景？')
        assert.deepEqual(await result(redo.task_id), redo)
      }
      console.log(id, redo.task_id, redo.result.goal)
    } else {
      const failed = await result(id)
      assert.equal(failed.error_code, 'chapter_request_unknown')
      await page.reload()
      await page.getByRole('textbox', {name:'章节原文', exact:true}).waitFor()
      for (const accept of [false, true]) {
        const refused = await submit()
        assert.equal(refused.status(), 409)
        const body = refused.request().postDataJSON()
        assert.deepEqual(body.followup, {intent:'reanalyze_with_new_budget', task_id:id})
        assert.equal((await refused.json()).data.code, 'CONFIRM_DUPLICATE_CHARGE')
        const dialog = page.locator('.ant-modal-confirm')
        if (!accept) {
          await dialog.getByText(/取[ ]*消$/).click()
          await dialog.waitFor({state:'hidden'})
          continue
        }
        const received = page.waitForResponse(r => r.url().endsWith('/chapter/analysis/tasks'))
        await dialog.getByText('确认重试').click()
        const approved = await received
        assert.equal(approved.status(), 201)
        assert.deepEqual(approved.request().postDataJSON().followup, {...body.followup, accept_duplicate_charge:true})
        const redo = await result((await approved.json()).data.task_id)
        assert.equal(redo.status, 'succeeded')
        assert.equal(redo.result.budget.operation.used.requests, 1)
        assert.deepEqual(await result(id), failed)
        console.log(id, redo.task_id, redo.result.goal)
      }
    }
  } catch (error) {
    console.error(await page.locator('body').innerText())
    throw error
  }
})
