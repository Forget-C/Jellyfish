import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

// T07、T14、T17。两位同名者在两场做同一动作，第二场的两处支持之间有未引用文字。
const title = '场一 🎬 e\u0301'
const action = '他坐下。'
const table = '镜号\t人物\n02\t他坐下。'
const raw = [title, '甲组林渡。', action, '窗外下雨。\n'.repeat(60) + title, '乙组林渡。', '隔行', table, '甲乙两组分场入座。'].join('\n')
const offset = index => Array.from(raw.slice(0, index)).length
const identities = [2, 65].map(unit => ({
  unit, name: '林渡', excerpt: '林渡', reason: unit === 2 ? '甲组' : '乙组', attributes: { kind: 'person' },
}))
const references = [1, 2].map(occurrence => ({
  excerpt: '他', occurrence, targets: [occurrence - 1], role: '主体', reason: '承接本场人物', certainty: '已确定',
  evidence: [occurrence === 1 ? '甲组林渡。' : '乙组林渡。', { excerpt: title, occurrence }, '甲乙两组分场入座。'],
}))
const events = [raw.indexOf(action), raw.lastIndexOf(action)].map((index, identity_id) => ({
  start: identity_id ? offset(raw.indexOf(table)) : offset(index), excerpt: identity_id ? table : action,
  action: '坐下', nature: '实际发生', layer: '现实', story_time: '开场', audience: '可见',
  participants: [{ identity_id, role: '主体', start: offset(index), excerpt: '他' }],
}))
const { api, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'chapter-citations-', port: 15307, apiPort: 18377,
  env: { JELLYFISH_SOURCE_AGENT: '1', CANVAS_BROWSER_FACTS: JSON.stringify({ events }),
    CANVAS_BROWSER_CLASSIFICATIONS: JSON.stringify({ classifications: [{ excerpt: raw, category: '剧情正文' }] }),
    CANVAS_BROWSER_ANALYSIS: JSON.stringify({ identities }), CANVAS_BROWSER_REFERENCES: JSON.stringify(references) },
})
const page = await device({ permissions: ['clipboard-read', 'clipboard-write'] })
const { send } = storyboardRequests(page)
const button = name => page.getByRole('button', { name, exact: true })
const input = page.getByRole('textbox', { name: '章节原文', exact: true })
const selected = () => input.evaluate(el => [el.selectionStart, el.value.slice(el.selectionStart, el.selectionEnd)])
const choose = (start, length) => input.evaluate((el, [at, size]) => {
  el.focus()
  el.setSelectionRange(at, at + size)
}, [start, length])
try {
  await page.goto(origin + '/projects/canvas-project?tab=chapters')
  await button(/新建章节/).click()
  await page.getByRole('radio', { name: '已有章节内容' }).check()
  await page.getByRole('textbox', { name: '章节名称', exact: true }).fill('重复场镜')
  await input.fill(raw)
  await button('故事理解').click()
  for (const name of ['仅内容分类', '仅全文身份', '逐处指代', '分析剧情事实']) {
    if (name === '仅全文身份') await button('故事身份').click()
    if (!await button(name).isVisible()) await button('分析设置').click()
    const receipt = page.waitForResponse(r => r.url().endsWith('/analysis/tasks'))
    await button(name).click()
    const task = (await (await receipt).json()).data.task_id
    await button('取消分析').waitFor({ state: 'hidden' })
    const result = await send(api + '/api/v1/film/tasks/' + task + '/result')
    assert.equal(result.status, 'succeeded', JSON.stringify(result))
  }
  await button('剧情事实').click()
  await choose(raw.indexOf('甲乙'), 2)
  await page.getByText('所选原文的行动').waitFor()
  assert.equal(await button('坐下').count(), 2)
  assert.equal(await page.getByText('模型推断 · 间接支持 · 承接本场人物', { exact: true }).count(), 2)
  await choose(raw.indexOf('窗外'), 2)
  await page.getByText('暂无对应行动').waitFor()
  await choose(raw.lastIndexOf(title), title.length)
  await button('坐下').first().waitFor()
  await button('分析设置').click()
  const opinion = page.getByRole('tooltip').getByLabel('本次生成建议')
  await opinion.fill('未提交的意见')
  await button('分析设置').click()
  assert.equal(await button('坐下').count(), 1)
  for (const width of [1440, 375]) {
    await page.setViewportSize({ width, height: 800 })
    if (width === 375) await button('原文').click()
    await input.evaluate(el => { el.scrollTop = 180 })
    for (const [label, excerpt] of [['坐下', table], [/林渡（主体）/, '他'], [/乙组林渡。 · /, '乙组林渡。'], [/^场一 🎬/, title]]) {
      const top = await input.evaluate(el => el.scrollTop)
      if (width === 375) await button('结果').click()
      await button(label).click()
      assert.deepEqual(await selected(), [raw.lastIndexOf(excerpt), excerpt])
      await button('返回判断').click()
      await button(label).waitFor()
      if (width === 375) await button('原文').click()
      assert.deepEqual(await selected(), [raw.lastIndexOf(title), title])
      assert.equal(await input.evaluate(el => el.scrollTop), top, width + ' ' + label)
    }
  }
  await button('分析设置').click()
  assert.equal(await opinion.inputValue(), '未提交的意见')
  await button('分析设置').click()
  await choose(0, raw.length)
  await input.press('ControlOrMeta+c')
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), raw)
  // 两处同词，选区只允许写入第一处。受控提供方仍提交两处，不能借机扩大写入。
  await choose(raw.indexOf(action), action.length)
  await button('分析设置').click()
  await page.getByLabel('剧情事实目标').selectOption('selection')
  const receipt = page.waitForResponse(r => r.url().endsWith('/analysis/tasks'))
  await button('分析剧情事实').click()
  const task = (await (await receipt).json()).data.task_id
  await button('取消分析').waitFor({ state: 'hidden' })
  assert.equal((await send(api + '/api/v1/film/tasks/' + task + '/result')).status, 'failed')
  const controls = await (await page.request.get(api + '/test/runtime-controls')).json()
  assert.deepEqual(JSON.parse(controls.analysis_calls.at(-1)).fact_target, {
    mode: 'selection', span: { start: events[0].start, end: events[0].start + 4 },
  })
  await button('结果').click()
  await button('坐下').click()
  assert.deepEqual(await selected(), [raw.indexOf(action), action])
  await input.fill(raw.replace(action, '他离开。'))
  await button('结果').click()
  assert.equal(await button('坐下').count(), 0)
} finally {
  await cleanup()
}
