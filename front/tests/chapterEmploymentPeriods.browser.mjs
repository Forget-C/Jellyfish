import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
import { enterUnderstanding } from './chapter-entry.mjs'

const sourceRace = process.argv.includes('--source-race')
const withdrawal = sourceRace || process.argv.includes('--withdrawal')
const renewal = '2024年1月7日林渡重新担任甲厂顾问，至2024年1月9日离职。'
const uncertain = '另有未注明基准的记录，三天后林渡任甲厂讲师。'
const first = '回到2024年1月1日，林渡开始担任甲厂顾问，连续任职至首次离职。'
const end = '首次离职日期为2024年1月4日。'
const list = '独立签发的甲厂顾问名单列明林渡在任，日期为2024年1月1日。'
const repeat = '旁白只复述上述名单。'
const lines = [renewal, uncertain, first, end, list, repeat]
const raw = lines.join('\n')
const quote = excerpt => ({ start: raw.indexOf(excerpt), excerpt })
const identities = ['林渡', '甲厂'].map((name, i) => ({
  name, excerpt: name, unit: 1, reason: '具名', attributes: { kind: i ? 'group' : 'person' },
}))
const references = identities.flatMap(({ name }, i) => lines.filter(line => line.includes(name)).map((line, j) => ({
  excerpt: name, occurrence: j + 1, role: '提及', targets: [i], certainty: '已确定',
  reason: '具名', evidence: [line],
})))
const job = (excerpt, period, position = '顾问') => ({
  ...quote(excerpt), source: 0, target: 1, code: 'employed', qualifiers: { position }, scope: '现实', period,
})
const observed = { change: 'observed', when: '2024年1月1日' }
const relations = [
  job(renewal, { change: 'started', when: '2024年1月7日', until: '2024年1月9日' }),
  job(uncertain, { change: 'observed', when: '三天后' }, '讲师'),
  { ...job(first, { change: 'started', when: '2024年1月1日', until: '2024年1月4日' }), joint_sources: [quote(end)] },
  job(first, observed), job(list, observed),
]
const summary = '林渡在甲厂两度担任顾问，1月4日离职，7日复任，9日再次离职。'
const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'chapter-periods-', port: sourceRace ? 35953 : withdrawal ? 35832 : 31615, apiPort: sourceRace ? 38953 : withdrawal ? 38832 : 32615,
  env: { CANVAS_TEST_EMPTY_PROJECT: '1', JELLYFISH_SOURCE_AGENT: '1', CANVAS_BROWSER_EXPECT_SOURCE: raw,
    CANVAS_BROWSER_ANALYSIS: JSON.stringify({ identities }),
    CANVAS_BROWSER_CLASSIFICATIONS: JSON.stringify({ classifications: lines.map(excerpt => ({ excerpt, category: '剧情正文' })) }),
    CANVAS_BROWSER_REFERENCES: JSON.stringify(references), CANVAS_BROWSER_FACTS: JSON.stringify({ events: [], relations }),
    CANVAS_BROWSER_OUTLINE: JSON.stringify({ summary, relations: [3, 1],
      assessments: [{ start: raw.indexOf(repeat), impact: '无新增', reason: '旁白只复述名单' }] }) },
})
async function verify() {
  let page = await device()
  const controls = api + '/test/runtime-controls'
  const { send, track } = storyboardRequests(page, controls)
  const project = await send(studio + '/projects', { id: 'periods', name: '分期证据', style: '真人都市' })
  const url = origin + '/projects/' + project.id + '?tab=chapters'
  const { id } = await enterUnderstanding({ page, url, index: 2, title: '任职记录', raw })
  const chapter = studio + '/chapters/' + id
  const button = name => page.getByRole('button', { name, exact: true })
  const analyze = async name => {
    if (!await button(name).isVisible()) await button('分析设置').click()
    const receipt = page.waitForResponse(r => r.url().endsWith('/analysis/tasks'))
    await button(name).click()
    const task = (await (await receipt).json()).data.task_id
    await button('取消分析').waitFor({ state: 'hidden' })
    const result = await send(api + '/api/v1/film/tasks/' + task + '/result')
    assert.equal(result.status, 'succeeded', JSON.stringify(result))
    return result.result
  }
  await button('内容分类').click()
  await analyze('仅内容分类')
  await button('故事身份').click()
  const people = (await analyze('仅全文身份')).identity_reading.identities
  assert.equal((await analyze('逐处指代')).reference_progress.verified.length, 8)
  const facts = await analyze('分析剧情事实')
  assert.equal(facts.events?.length ?? 0, 0)
  assert.equal(facts.relations.length, 5)
  assert.ok(facts.relations.every(row => row.source === people[0].id && row.target === people[1].id))
  assert.deepEqual(facts.relations.map(r => [r.excerpt, r.on_date, r.until_date]), [
    [renewal, '2024-01-07', '2024-01-09'], [uncertain, null, null],
    [first, '2024-01-01', '2024-01-04'], [first, '2024-01-01', null], [list, '2024-01-01', null],
  ])
  const outline = (await analyze('生成大纲')).outline
  assert.equal(outline.summary, summary)
  assert.deepEqual(outline.relations.map(r => r.excerpt), [first, renewal])
  await button('保存').click()
  await page.getByText('章节已保存').waitFor()
  if (withdrawal) {
    const { checkEmployment } = await import('./chapterScopeWithdrawal.mjs')
    return checkEmployment({ page, origin, send, studio, chapter, raw, end, first, renewal })
  }
  let text = raw
  for (const removed of [null, repeat, list, end]) {
    if (removed) {
      text = text.replace('\n' + removed, '')
      await send(chapter, { raw_text: text }, 'PATCH')
    }
    await page.context().close()
    page = await device()
    track(page)
    await page.goto(url)
    await button(/任职记录 · 编辑章节/).click()
    await button('故事理解').click()
    const saved = await send(chapter)
    assert.equal(saved.raw_text, text)
    const state = saved.understanding
    assert.deepEqual(state, (await send(chapter + '/history'))[0].understanding)
    const lost = removed === end
    assert.deepEqual(state.relations.map(r => !!r.needs_review), [false, false, lost, false, !text.includes(list)], removed)
    assert.equal(!!state.outline.needs_review, lost)
    assert.equal(saved.summary, lost ? '' : summary)
    if (!removed) {
      const field = page.getByRole('textbox', { name: '章节原文', exact: true })
      const section = page.locator('section').filter({ has: button('编辑大纲') }).last()
      for (const excerpt of [first, end, renewal]) {
        await section.getByRole('button', { name: excerpt, exact: true }).click()
        assert.equal(await field.evaluate(el => el.value.slice(el.selectionStart, el.selectionEnd)), excerpt)
        await button('返回判断').click()
      }
    }
    await button('剧情事实').click()
    const group = page.getByRole('region', { name: '对象关系' })
    await group.getByText('时间不确定').waitFor()
    if (lost) await group.getByText(/合读依据待核对/).waitFor()
    for (const day of [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]) {
      await group.getByLabel('剧情日期').fill('2024-01-' + String(day).padStart(2, '0'))
      const active = day === 1 || (!lost && day < 4) || day === 7 || day === 8
      assert.equal(await group.getByText('当日无已证实的关系').count(), Number(!active), String(day))
      assert.equal(await group.getByText('现实 · 顾问', { exact: true }).count(), Number(active) + Number(day === 1 && !lost))
      assert.equal(await group.getByText('现实 · 讲师', { exact: true }).count(), 0)
    }
    console.log(id, removed ?? '原稿')
  }
  const calls = (await send(controls)).analysis_calls.map(value => JSON.parse(value))
  assert.equal(calls.length, 5)
  assert.equal(calls[0].raw_text, raw)
  assert.deepEqual(calls[1].units.map(row => row.text), lines)
  assert.deepEqual(calls[4].relations.map(r => r.excerpt), [renewal, uncertain, first, first, list])
}
try {
  await verify()
} finally {
  await cleanup()
}
