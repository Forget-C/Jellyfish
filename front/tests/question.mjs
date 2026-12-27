import { sizes } from './chapterOutlineLayouts.mjs'
import assert from 'node:assert/strict'
import { chapterBrowser } from './chapterBrowser.mjs'

await chapterBrowser(async ({ origin, context }) => {
  let page = await context.newPage()
  const button = name => page.getByRole('button', { name, exact: true })
  try {
    await page.goto(origin + '/projects/project?tab=chapters')
    const chapter = '/api/v1/studio/chapters/chapter'
    const read = async path => (await (await page.request.get(origin + path)).json()).data
    await button(/章节 · 编辑章节/).click()
    const accepted = page.waitForResponse(response => response.url().endsWith('/chapter/analysis/tasks'))
    await button('分析原文').click()
    const response = await accepted
    const body = response.request().postDataJSON()
    assert.equal(body.scope ?? 'first', 'first')
    assert.equal(response.status(), 201)
    const task = (await response.json()).data.task_id
    console.log(JSON.stringify({task, body}))
    assert.equal(body.interactive, true)
    const result = () => read('/api/v1/film/tasks/' + task + '/result')
    const question = async () => {
      await button('待答').click()
      await page.getByText('此处指谁？', { exact: true }).waitFor()
      await page.getByText('林渡', { exact: true }).first().waitFor()
    }
    async function failSubmission() {
      let fail
      const network = new Promise(resolve => { fail = resolve })
      await page.route('**/chapter/analysis/tasks', async route => {
        await network
        await route.abort('failed')
      }, { times: 1 })
      const sending = page.waitForRequest(response.url())
      await button('提交答复').click()
      await sending
      await page.keyboard.press('Escape')
      fail()
      await page.getByText('提交失败，请重新核对待答事项和额度').waitFor()
      assert.equal(await page.getByRole('dialog', { name: '分析原文' }).count(), 1)
    }
    if (process.argv[4] === 'extend') {
      for (const theme of ['mist', 'solid']) {
        for (const language of ['en-US', 'zh-CN']) {
          await page.evaluate(({ theme, language }) => {
            localStorage.setItem('jellyfish_appearance', theme)
            localStorage.setItem('jellyfish_language', language)
          }, { theme, language })
          await page.reload()
          await page.locator('.app-shell[data-appearance="' + theme + '"]').waitFor()
          const en = language === 'en-US'
          const entry = button(en ? 'Awaiting reply' : '待答')
          await entry.focus()
          await page.keyboard.press('Enter')
          const dialog = page.getByRole('dialog', { name: en ? 'Analyze source' : '分析原文' })
          await dialog.getByText(en ? 'An increase allows additional usage. Cost unknown.' : '追加会新增消耗，费用未知。').waitFor()
          for (const label of en ? ['This task · Requests +1', 'This operation · Requests +1'] : ['本次任务 · 请求次数 +1', '本次操作 · 请求次数 +1']) {
            await dialog.getByText(label, { exact: true }).waitFor()
          }
          await page.keyboard.press('Tab')
          assert.ok(await dialog.evaluate(el => el.contains(document.activeElement)))
          for (const [width, height] of sizes) {
            await page.setViewportSize({ width, height })
            const submit = button(en ? 'Submit reply' : '提交答复')
            await submit.scrollIntoViewIfNeeded()
            assert.ok(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1))
            const box = await submit.boundingBox()
            assert.ok(box.x >= 0 && box.x + box.width <= width + 1 && box.y >= 0 && box.y + box.height <= height + 1)
          }
          await page.keyboard.press('Escape')
          await dialog.waitFor({ state: 'hidden' })
          await page.waitForFunction(el => document.activeElement === el, await entry.elementHandle(), { timeout: 3000 })
          console.log('approval', theme, language, sizes.length)
        }
      }
      await page.setViewportSize({ width: 375, height: 768 })
      await button('待答').click()
      const grant = page.getByRole('radio', { name: '批准追加' })
      await grant.check()
      await failSubmission()
      assert.ok(await grant.isChecked())
      const waiting = await result()
      assert.equal(waiting.result.pending.increments.length, 2)
      const sent = page.waitForResponse(response.url())
      await button('提交答复').click()
      const approved = await sent
      assert.equal(approved.status(), 201)
      assert.deepEqual(approved.request().postDataJSON().decision.increments, waiting.result.pending.increments)
      await page.getByText(/待核对 \d+/).first().waitFor()
      const done = await result()
      assert.equal(done.status, 'succeeded')
      assert.equal(done.result.decisions.length, 1)
      for (const layer of ['task', 'operation']) assert.equal(done.result.budget[layer].used.requests, 2)
      return
    }
    await question()
    const waiting = await result()
    assert.equal(waiting.stage, 'awaiting_source_answer')
    assert.deepEqual(waiting.result.pending.events, [1])
    const url = page.url()
    await page.close()
    page = await context.newPage()
    const before = await read(chapter)
    if (process.argv[4] === 'resolved') {
      const identities = JSON.parse(process.argv[5])
      const saved = await page.request.patch(origin + chapter, { data: {
        source_identities: identities, expected_basis_version: before.basis_version,
      } })
      assert.ok(saved.ok())
      assert.deepEqual((await read(chapter)).source_identities, identities)
      const stale = await page.request.post(response.url(), {data: {request_id: 'late',
        decision: {task_id: task, question_id: waiting.result.pending.id, action: 'deny'}}})
      assert.equal(stale.status(), 409)
      await page.goto(url)
      await button('分析原文').waitFor()
      const closed = await result()
      assert.equal(closed.error_code, 'source_invalidated')
      assert.ok(!closed.result.pending)
      assert.equal(await button('待答').count(), 0)
      console.log(task, closed.error_code, closed.result.verified.length)
    } else {
      await page.goto(url)
      await question()
      assert.deepEqual((await result()).result, waiting.result)
      await page.getByRole('textbox', { name: '答复内容' }).fill('林渡本人')
      await failSubmission()
      assert.equal(await page.getByRole('textbox', { name: '答复内容' }).inputValue(), '林渡本人')
      await button('提交答复').click()
      await page.getByText(/待核对 \d+/).first().waitFor()
      const done = await result()
      assert.equal(done.status, 'succeeded')
      assert.deepEqual(done.result.events, waiting.result.verified)
      assert.equal(done.result.decisions.length, 1)
      await page.reload()
      await page.getByText(/待核对 \d+/).first().waitFor()
      assert.equal(await button('待答').count(), 0)
      assert.deepEqual(await result(), done)
      console.log(task, done.result.decisions)
    }
  } catch (error) {
    console.error(await page.locator('body').innerText())
    throw error
  }
})
