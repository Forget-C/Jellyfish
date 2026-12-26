import assert from 'node:assert/strict'
import { chapterBrowser } from './chapterBrowser.mjs'

await chapterBrowser(async ({ origin, context }) => {
  const page = await context.newPage()
  const draft = process.argv[4] === 'draft'
  const button = name => page.getByRole('button', { name, exact: true })
  const read = async path => (await (await page.request.get(origin + '/api/v1/film/tasks' + path)).json()).data
  await page.goto(origin + '/projects/project?tab=chapters')
  await button(draft ? /新建章节/ : /章节 · 编辑章节/).click()
  if (draft) {
    await page.getByText('已有章节内容').click()
    await page.getByLabel('章节名称', { exact: true }).fill('合成稿')
    const raw = [...'甲乙丙丁'].map(c => c.repeat(6000) + '。').join('')
    await page.getByRole('textbox', { name: '章节原文', exact: true }).fill(raw)
  }
  const response = () => page.waitForResponse(r => r.url().endsWith(draft ? '/drafts/analysis/tasks' : '/chapter/analysis/tasks'))
  for (const cancel of [true, false]) {
    const preview = response()
    await button('分析原文').click()
    assert.equal((await preview).status(), 409)
    await page.getByText(/4 段.*跨段复核.*5 次.*上限 3 次/).waitFor()
    await page.getByText(/第 1 至 18003 字/).waitFor()
    assert.equal((await read('')).items.length, 0)
    if (cancel) await button('返回编辑').click()
  }
  const accepted = response()
  await button('继续分析').click()
  const reply = await accepted
  assert.equal(reply.status(), 201)
  const { data, meta } = await reply.json()
  assert.equal(meta.source_plan.requests, 5)
  const path = '/' + data.task_id
  const end = Date.now() + 35000
  while (true) {
    const state = await read(path + '/status')
    if (state.stage === 'awaiting_source_answer') {
      await button('待答').click()
      await page.getByRole('radio', { name: '拒绝追加' }).check()
      await button('提交答复').click()
      await page.getByRole('dialog', { name: '分析原文' }).waitFor({ state: 'hidden' })
      continue
    }
    if (state.stage === 'finished') break
    assert.ok(Date.now() < end, JSON.stringify(state))
    await page.waitForTimeout(200)
  }
  const { result } = await read(path + '/result')
  console.log('review', result.review_pending, result.unprocessed, result.budget.stop_reason)
  assert.deepEqual(result.budget.accepted.source_plan, meta.source_plan)
  assert.deepEqual(result.unprocessed, [[18003, 24004]])
  assert.ok(result.review_pending)
  console.log(process.argv[4], data.task_id, meta.source_plan)
})
