import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
import { enterUnderstanding } from './chapter-entry.mjs'

const raw = '阿旧出场。'
const candidate = raw + '未取用的结尾。'
const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'chapter-outline-draft-', port: 25636, apiPort: 28636,
  env: { CHAPTER_IDENTITY_TEST: '1', JELLYFISH_SOURCE_AGENT: '1', CANVAS_TEST_CONTEXT: '1',
    CANVAS_TEST_SOURCE_REVIEW: JSON.stringify({ idea: { candidate } }),
    CANVAS_BROWSER_CLASSIFICATIONS: JSON.stringify({ classifications: [{ excerpt: raw, category: '剧情正文' }] }),
    CANVAS_BROWSER_ANALYSIS: JSON.stringify({ identities: [
      { unit: 1, name: '阿旧', excerpt: '阿旧', reason: '直接出现', attributes: { kind: 'person' } },
    ] }),
    CANVAS_BROWSER_FACTS: JSON.stringify({ events: [{
      start: 0, excerpt: raw, action: '出场', nature: '实际发生', layer: '现实', story_time: '待定', audience: '可见',
      participants: [{ start: 0, excerpt: '阿旧', identity_id: 0, role: '主体' }],
    }] }),
    CANVAS_BROWSER_OUTLINE: JSON.stringify({ summary: '阿旧登场。', events: [1] }) },
})
try {
  const page = await device()
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const button = name => page.getByRole('button', { name, exact: true })
  const field = name => page.getByRole('textbox', { name, exact: true })
  const url = origin + '/projects/canvas-project?tab=chapters'
  const chapters = () => send(studio + '/chapters?project_id=canvas-project')
  const before = await chapters()
  const drafts = new Set()
  const tasks = []
  const regenerate = process.argv.includes('--regenerate')
  for (const index of regenerate ? [1] : [0, 1]) {
    await enterUnderstanding({ page, url, index, title: '登场', raw, candidate })
    const summary = index ? '从正文开始。' : '从创意开始。'
    const reason = index ? '再核对原句' : '再对照候选'
    const resume = async () => {
      await page.goto(url)
      await button(/新建章节/).click()
      await button('续写 · 登场').click()
      await button('故事理解').click()
    }
    for (const name of ['仅内容分类', '仅全文身份', '分析剧情事实', '生成大纲']) {
      if (name === '生成大纲') await send(controls, { pause_worker: true })
      if (!await button(name).isVisible()) await button('分析设置').click()
      const pending = page.waitForResponse(r => r.url().endsWith('/drafts/analysis/tasks'))
      await button(name).click()
      const response = await pending
      assert.ok(response.ok(), await response.text())
      drafts.add(response.request().postDataJSON().draft_id)
      const task = (await response.json()).data.task_id
      if (name === '生成大纲') {
        tasks.push(task)
        await button('取消分析').waitFor()
        await field('章节名称').fill('登场续写')
        await button('返回').click()
        await field('章节原文').waitFor({ state: 'hidden' })
        await page.reload()
        await button(/新建章节/).click()
        await button('续写 · 登场续写').click()
        await button('故事理解').click()
        await button('取消分析').waitFor()
        assert.ok(await button('创建并继续').isDisabled())
        assert.deepEqual(await chapters(), before)
        await field('章节名称').fill('登场')
        await send(controls, { pause_worker: false })
      }
      await button('取消分析').waitFor({ state: 'hidden' })
      const result = await send(api + '/api/v1/film/tasks/' + task + '/result')
      assert.equal(result.status, 'succeeded', result.error)
    }
    await button('编辑大纲').click()
    await field('大纲概述').fill(summary)
    await button('预览大纲').click()
    if (regenerate) {
      if (!await button('生成大纲').isVisible()) await button('分析设置').click()
      const submitted = page.waitForResponse(r => r.url().endsWith('/drafts/analysis/tasks'))
      await button('生成大纲').click()
      const response = await submitted
      assert.ok(response.ok(), await response.text())
      await button('核对大纲更新').waitFor({ timeout: 30000 })
      await page.getByText(summary, { exact: true }).first().waitFor()
      const created = page.waitForResponse(r => r.url().endsWith('/chapters') && r.request().method() === 'POST')
      await button('创建并继续').click()
      const saved = await created
      assert.ok(saved.ok(), await saved.text())
      const chapter = await send(studio + '/chapters/' + (await saved.json()).data.id)
      assert.equal(chapter.summary, summary)
      assert.equal(chapter.understanding.outline.proposal.summary, '阿旧登场。')
      break
    }
    await button('剧情事实').click()
    await page.getByText('处理事件', { exact: true }).click()
    await field('决定理由').fill(reason)
    await button('返回').click()
    await button('暂时离开').click()
    await field('章节原文').waitFor({ state: 'hidden' })
    if (index) {
      await page.goto(url + '&newDraft=' + [...drafts][index] + '&sourceTask=' + tasks[0])
      await page.getByText('任务不可用或不属于当前稿，请返回章节列表').waitFor()
    }
    await resume()
    await page.getByText(summary, { exact: true }).waitFor()
    await button('剧情事实').click()
    await page.getByText('处理事件', { exact: true }).click()
    assert.equal(await field('决定理由').inputValue(), reason)
    await button('放弃草稿').click()
    await button('放弃修改并继续').click()
    await field('章节原文').waitFor({ state: 'hidden' })
    assert.deepEqual(await chapters(), before)
  }
  if (!regenerate) {
    assert.equal(drafts.size, 2)
    for (const [i, draft] of [...drafts].entries()) {
      await page.goto(url + '&newDraft=' + draft + '&sourceTask=' + tasks[i])
      await page.getByText('本机已放弃这份新建稿').waitFor()
      assert.equal((await page.request.get(studio + '/chapters/' + draft)).status(), 404)
    }
    assert.equal((await send(api + '/api/v1/film/tasks?target_type=chapter_draft_analysis')).items.length, 8)
  }
} finally {
  await cleanup()
}
