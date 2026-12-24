import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
import { enterUnderstanding } from './chapter-entry.mjs'

for (const scenario of ['关键缺失', '有意留白', '次要', '中断']) await checkOutline(scenario)

async function checkOutline(scenario) {
  const critical = scenario === '关键缺失'
  const interrupted = scenario === '中断'
  const first = critical ? '阿旧遇到林渡' : '陌生人推门'
  const second = critical ? '他拿走手机，胜负已分' : scenario === '有意留白' ? '来者身份暂不揭晓' : '那把椅子的颜色待查'
  const raw = first + '。' + second + '。'
  const start = first.length + 1
  const event = { start: 0, excerpt: first, action: critical ? '遇到' : '推门', nature: '实际发生',
    layer: '现实', story_time: '待定', audience: '可见', participants: [] }
  const identities = (critical ? ['阿旧', '林渡'] : ['陌生人']).map(name => ({
    unit: 1, name, excerpt: name, reason: '原文出现', attributes: { kind: 'person' },
  }))
  const waits = [{ start, excerpt: second, need: critical ? '行动' : '状态',
    anchor: { start, excerpt: second[0] },
    ...(critical && { clue: { candidates: [0, 1], reason: '行动者不明', impact: '换人改变结局' } }) }]
  const summary = first + '。'
  const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
    prefix: 'chapter-outline-', port: 25626, apiPort: 28626,
    env: { CHAPTER_IDENTITY_TEST: '1', JELLYFISH_SOURCE_AGENT: '1', CANVAS_TEST_CONTEXT: '1',
      CANVAS_BROWSER_CLASSIFICATIONS: JSON.stringify({ classifications: [{ excerpt: raw, category: '剧情正文' }] }),
      CANVAS_BROWSER_ANALYSIS: JSON.stringify({ identities }),
      CANVAS_BROWSER_FACTS: JSON.stringify({ events: [event], waits }),
      CANVAS_BROWSER_OUTLINE: interrupted ? '{' : JSON.stringify({ summary, events: [1],
        assessments: critical ? [] : [{ start, impact: scenario, reason: scenario === '次要' ? '陈设颜色不影响行动' : '原文未揭晓身份' }] }) },
  })
  try {
    const page = await device()
    const controls = api + '/test/runtime-controls'
    const { send } = storyboardRequests(page, controls)
    const button = name => page.getByRole('button', { name, exact: true })
    const url = origin + '/projects/canvas-project?tab=chapters'
    const { id } = await enterUnderstanding({ page, url, index: 2, title: '匿名来访', raw })
    const analyze = async name => {
      if (!await button(name).isVisible()) await button('分析设置').click()
      const receipt = page.waitForResponse(r => r.url().endsWith('/analysis/tasks'))
      await button(name).click()
      const response = await receipt
      assert.ok(response.ok(), await response.text())
      const task = (await response.json()).data.task_id
      await button('取消分析').waitFor({ state: 'hidden' })
      const result = await send(api + '/api/v1/film/tasks/' + task + '/result')
      if (name === '生成大纲' && (critical || interrupted)) {
        assert.equal(result.status, 'failed', JSON.stringify(result))
        if (critical) assert.match(result.error, /他拿走手机/)
        return
      }
      assert.equal(result.status, 'succeeded', JSON.stringify(result))
      return result.result
    }
    await analyze('仅内容分类')
    await button('故事身份').click()
    if (!await button('生成大纲').isVisible()) await button('分析设置').click()
    const rejected = page.waitForResponse(r => r.url().endsWith('/analysis/tasks'))
    await button('生成大纲').click()
    assert.equal((await rejected).status(), 422)
    assert.match(await (await rejected).text(), /全文身份/)
    await analyze('仅全文身份')
    const facts = await analyze('分析剧情事实')
    await button('剧情事实').click()
    await button('故事身份').click()
    assert.equal((await send(controls)).analysis_calls.length, 3)
    await button('分析设置').click()
    assert.ok(await button('生成大纲').isVisible())
    const result = await analyze('生成大纲')
    const after = (await send(studio + '/chapters/' + id)).understanding
    assert.deepEqual(after.events, facts.events)
    assert.deepEqual(after.fact_waits, facts.fact_waits)
    if (critical || interrupted) assert.ok(!after.outline)
    else {
      assert.equal(result.outline.summary, summary)
      assert.deepEqual(after.outline, result.outline)
    }
    const calls = (await send(controls)).analysis_calls
    assert.equal(calls.length, 4)
    const payload = JSON.parse(calls.at(-1))
    assert.deepEqual(payload.events, facts.events)
    assert.equal(payload.questions[0].waits.length, 1)
    if (critical) assert.equal(payload.questions[0].waits[0].clue.candidates.length, 2)
    console.log(scenario, 'passed')
  } finally {
    await cleanup()
  }
}
