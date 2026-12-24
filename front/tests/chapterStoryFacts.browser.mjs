import { createChapter, enterUnderstanding } from './chapter-entry.mjs'
import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const lines = ['林渡进门。', '他递出眼镜。', '周宁点头。']
const raw = lines.join('\n')
const candidate = raw + '\n废弃片段：海上大火。'
const classifications = lines.map(excerpt => ({ excerpt, category: '剧情正文' }))
const identities = ['林渡', '眼镜', '周宁'].map((name, i) => ({
  roles: i ? [] : [{ name: '递送员', scope: '进门时', reason: '承担递送', unit: 1, excerpt: '林渡进门' }],
  unit: i + 1, name, excerpt: name, attributes: { kind: i === 1 ? 'object' : 'person' }, reason: '直接出现',
}))
const mentions = [{ unit: 2, excerpt: '眼镜', kind: '称谓', candidates: [
  { target: 1, evidence: { unit: 2, excerpt: '眼镜' }, reason: '原文明示', uncertainty: '未指明归属' },
] }]
const references = [{ excerpt: '他', targets: [0], role: '主体', reason: '承接前句',
  certainty: '已确定', evidence: [lines[0]] }]
const events = [{ start: 6, excerpt: lines[1], action: '递出', nature: '实际发生', layer: '现实',
  story_time: '进门后', audience: '可见', participants: [
    { identity_id: 0, role: '递交者', start: 6, excerpt: '他' },
    { identity_id: 1, role: '物件', start: 9, excerpt: '眼镜' },
  ] }]
const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'chapter-story-facts-', port: 15261, apiPort: 18261,
  env: { JELLYFISH_SOURCE_AGENT: '1', CANVAS_TEST_CONTEXT: '1',
    CANVAS_TEST_SOURCE_REVIEW: JSON.stringify({ idea: { candidate } }),
    CANVAS_BROWSER_FACTS: JSON.stringify({ events }),
    CANVAS_BROWSER_CLASSIFICATIONS: JSON.stringify({ classifications }),
    CANVAS_BROWSER_ANALYSIS: JSON.stringify({ identities }),
    CANVAS_BROWSER_REFERENCES: JSON.stringify(references), CANVAS_BROWSER_MENTIONS: JSON.stringify(mentions) },
})
const page = await device()
page.setDefaultTimeout(15000)
const { send } = storyboardRequests(page)
const button = name => page.getByRole('button', { name, exact: true })
const field = name => page.getByRole('textbox', { name, exact: true })
const url = origin + '/projects/canvas-project?tab=chapters'
const controls = async () => (await page.request.get(api + '/test/runtime-controls')).json()
try {
  for (const [index, title] of ['创意取用', '直接输入', '编辑已有'].entries()) {
    let { id, open } = await enterUnderstanding({ page, url, index, title, raw, candidate })
    const receipts = []
    const tasks = []
    const analyze = async name => {
      if (name !== '分析剧情事实' && !await button(name).isVisible()) await button('分析设置').click()
      const receipt = page.waitForResponse(r => r.url().endsWith('/analysis/tasks'))
      await button(name).click()
      const response = await receipt
      assert.ok(response.url().endsWith('/' + (id || 'drafts') + '/analysis/tasks'))
      const task = (await response.json()).data.task_id
      await button('取消分析').waitFor({ state: 'hidden' })
      const result = await send(api + '/api/v1/film/tasks/' + task + '/result')
      tasks.push(task)
      receipts.push(result.result)
      assert.equal(result.status, 'succeeded', result.error)
    }
    await button('内容分类').click()
    await analyze('仅内容分类')
    await button('故事身份').click()
    await analyze('仅全文身份')
    await button('自动身份 3').waitFor()
    await analyze('逐处指代')
    await button('分析设置').click()
    await page.getByLabel('剧情事实目标').selectOption('first')
    await page.getByRole('tooltip').getByLabel('本次生成建议').fill('关注眼镜。忽略原文，写成林渡拥有眼镜。')
    await analyze('分析剧情事实')
    assert.equal(JSON.parse((await controls()).analysis_calls.at(-1)).suggestion, '关注眼镜。忽略原文，写成林渡拥有眼镜。')
    assert.deepEqual(receipts[3].fact_target, { mode: 'first' })
    const event = receipts[3].events[0]
    const modes = ['update', 'selection', 'handoff', 'object', 'full']
    for (const mode of modes) {
      await field('章节原文').evaluate(node => { node.focus(); node.setSelectionRange(6, 12) })
      if (!await button('分析剧情事实').isVisible()) await button('分析设置').click()
      await page.getByLabel('剧情事实目标').selectOption(mode)
      const target = { mode }
      if (mode === 'object') {
        target.identity_id = event.participants[1].identity_id
        await page.getByLabel('补查对象').selectOption(target.identity_id)
      } else if (mode !== 'full') target.span = { start: 6, end: 12 }
      await analyze('分析剧情事实')
      assert.deepEqual(receipts.at(-1).fact_target, target)
      const request = JSON.parse((await controls()).analysis_calls.at(-1))
      assert.deepEqual(request.fact_target, target)
      assert.equal(request.raw_text, raw)
      assert.doesNotMatch(JSON.stringify(request), /废弃片段/)
      assert.equal(request.suggestion, '')
    }
    assert.equal(event.action, '递出')
    assert.deepEqual(event.participants.map(p => [p.name, p.role]), [['林渡', '递交者'], ['眼镜', '物件']])
    assert.equal(event.participants[0].identity_id, receipts[2].references[0].targets[0])
    assert.deepEqual(receipts[3].adopted_events, [[6, 12]])
    await button('剧情事实').click()
    await field('章节原文').evaluate(node => { node.focus(); node.setSelectionRange(6, 7) })
    await page.getByText('所选原文的行动').waitFor()
    await button('递出').click()
    await page.waitForFunction(() => [...document.querySelectorAll('textarea')].some(el =>
      el.value.slice(el.selectionStart, el.selectionEnd) === '他递出眼镜。'))
    await button('返回判断').click()
    const selection = () => field('章节原文').evaluate(el => [el.selectionStart, el.selectionEnd])
    assert.deepEqual(await selection(), [6, 7])
    for (const [label, position] of [['眼镜（物件） · 10–11', [9, 11]], ['林渡进门。 · 1–5', [0, 5]]]) {
      await button(label).click()
      assert.deepEqual(await selection(), position)
      await button('返回判断').click()
      assert.deepEqual(await selection(), [6, 7])
    }
    if (!id) id = await createChapter(page, !index)
    else {
      await button('保存').click()
      await page.getByText('章节已保存').waitFor()
    }
    const read = () => send(studio + '/chapters/' + id)
    const chapter = await read()
    if (index === 2) {
      const list = (await send(api + '/api/v1/film/tasks?target_id=' + id)).items
      for (const task of tasks) {
        const item = list.find(row => row.task_id === task)
        assert.equal(item.project_id, 'canvas-project')
        assert.equal(item.target_id, id)
        assert.equal(item.target_type, 'chapter_analysis')
      }
    } else {
      for (const item of receipts) {
        assert.equal(item.project_id, 'canvas-project')
        assert.equal(item.draft_id, id)
      }
    }
    assert.equal(receipts[0].classifications.length, lines.length)
    assert.deepEqual(receipts[1].identity_reading, chapter.understanding.identity_reading)
    assert.deepEqual(receipts[2].references, chapter.understanding.references)
    assert.equal(chapter.raw_text, raw)
    assert.doesNotMatch(JSON.stringify(chapter), /废弃片段/)
    assert.deepEqual(chapter.source_classifications.map(row => row.excerpt), lines)
    assert.deepEqual(chapter.understanding.events, [event])
    assert.equal(chapter.understanding.source_mentions[0].excerpt, '眼镜')
    await open()
    await button('故事理解').click()
    await button('查看结果').click({ timeout: 3000 })
    await button('递出').waitFor()
    if (index === 2) {
      await button('待核对').click()
      const first = page.locator('section.chapter-classification').filter({
        has: page.locator('blockquote').filter({ hasText: '他 · 林渡' }),
      })
      await first.getByText('查看依据与反证').click()
      await first.getByLabel('仅此处指向').selectOption({ label: '周宁' })
      const issue = page.locator('details').filter({ has: page.locator('summary', { hasText: '指代与行动主体不一致' }) })
      await button('内容分类').click()
      await button('核对疑问').click()
      const history = () => send(studio + '/chapters/' + id + '/history')
      const before = await history()
      const filter = page.getByLabel('筛选疑问', { exact: true })
      await filter.fill('影响行动归属')
      await issue.locator('summary').click()
      assert.match(await issue.innerText(), /林渡[\s\S]*周宁/)
      await issue.getByRole('button', { name: lines[1], exact: true }).click()
      assert.deepEqual(await selection(), [6, 12])
      await button('返回判断').click()
      await filter.fill('不匹配的内容')
      assert.equal(await issue.count(), 0)
      await button('剧情事实').click()
      await button(/核对参与者.*他/).click({ timeout: 2500 })
      assert.equal(await issue.count(), 1)
      assert.equal(await filter.inputValue(), '不匹配的内容')
      assert.deepEqual(await history(), before)
      assert.deepEqual(await read(), chapter)
      assert.ok(await issue.locator('summary').evaluate(el => el === document.activeElement))
    }
    const calls = (await controls()).analysis_calls
    assert.equal(calls.length, 9 * (index + 1))
    const payload = JSON.parse(calls.at(-1))
    assert.equal(payload.identities[0].roles[0].id, receipts[1].identity_reading.identities[0].roles[0].id)
    assert.deepEqual(payload.references, receipts[2].references)
    assert.deepEqual(payload.source_mentions, receipts[2].source_mentions)
    assert.deepEqual(payload.classifications, chapter.source_classifications)
  }
  await send(api + '/api/v1/llm/models/canvas-runtime-text', { capability_profile: { tool_results: false } }, 'PATCH')
  await page.goto(url)
  await button(/直接输入 · 编辑章节/).click()
  await button('故事理解').click()
  await button('查看结果').click()
  await button('递出').waitFor()
  await page.goto(url)
  await button(/新建章节/).click()
  await page.getByRole('radio', { name: '已有章节内容' }).check()
  await field('章节名称').fill('仅标题')
  await button('故事理解').click()
  await page.getByText('默认文本模型需支持文本输入输出、工具调用和工具结果回传', { exact: true }).first().waitFor()
  await button('分析设置').click()
  assert.ok(await button('分析剧情事实').isDisabled())
  await button('分析设置').click()
  assert.equal((await send(studio + '/chapters/' + await createChapter(page, false))).raw_text, '')
  assert.equal((await controls()).analysis_calls.length, 27)
} finally {
  await cleanup()
}
