import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
import { createChapter } from './chapter-entry.mjs'

import { raw, lines, classifications, identities, mentions, references, events } from './chapter-reference-manuscript.mjs'
const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'chapter-mixed-', port: 31606, apiPort: 32606,
  env: { CANVAS_TEST_EMPTY_PROJECT: '1', JELLYFISH_SOURCE_AGENT: '1', CANVAS_BROWSER_EXPECT_SOURCE: raw,
    CANVAS_BROWSER_CLASSIFICATIONS: JSON.stringify({ classifications }),
    CANVAS_BROWSER_ANALYSIS: JSON.stringify({ identities, comparisons: [{ unit: 13, left: 1, right: 2, excerpt: '东侧黑衣林渡和西侧白衣林舟都在场', basis: '明确不同', reason: '同时分处东西' }] }),
    CANVAS_BROWSER_MENTIONS: JSON.stringify(mentions), CANVAS_BROWSER_REFERENCES: JSON.stringify(references), CANVAS_BROWSER_FACTS: JSON.stringify({ events }) },
})
try {
  let page = await device()
  page.setDefaultTimeout(10000)
  const controls = api + '/test/runtime-controls'
  const { send, track } = storyboardRequests(page, controls)
  const calls = async () => ((await send(controls)).analysis_calls ?? []).map(value => JSON.parse(value))
  const project = await send(studio + '/projects', { id: 'mixed', name: '补稿测试', style: '真人都市' })
  const url = origin + '/projects/' + project.id + '?tab=chapters'
  const button = name => page.getByRole('button', { name, exact: true })
  const field = name => page.getByRole('textbox', { name, exact: true })
  const editor = () => field('章节原文')
  const selection = () => editor().evaluate(el => [el.selectionStart, el.selectionEnd])
  const open = async () => {
    await page.goto(url)
    await button(/江边 · 编辑章节/).click()
  }
  await page.goto(url)
  await button(/新建章节/).click()
  await page.getByRole('radio', { name: '已有章节内容' }).check()
  await field('章节名称').fill('江边')
  const id = await createChapter(page, false)
  const path = studio + '/chapters/' + id
  await open()
  await editor().fill(raw)
  await button('保存').click()
  await page.getByText('章节已保存').waitFor()
  assert.equal((await send(path)).raw_text, raw)
  assert.deepEqual(await calls(), [])
  await button('故事理解').click()
  const analyze = async name => {
    if (!await button(name).isVisible()) await button('分析设置').click()
    const receipt = page.waitForResponse(r => r.url().endsWith('/' + id + '/analysis/tasks'))
    await button(name).click()
    const response = await receipt
    assert.ok(response.ok(), await response.text())
    const task = (await response.json()).data.task_id
    await button('取消分析').waitFor({ state: 'hidden' })
    const result = await send(api + '/api/v1/film/tasks/' + task + '/result')
    assert.equal(result.status, 'succeeded', JSON.stringify(result))
    return result.result
  }
  await analyze('仅内容分类')
  const [first] = await calls()
  assert.equal(first.raw_text, raw)
  assert.deepEqual(first.structure.map(row => row.marker), ['镜01', '镜07', '镜01'])
  await button('故事身份').click()
  const identity = await analyze('仅全文身份')
  await button('自动身份 5').waitFor()
  const refs = await analyze('逐处指代')
  const facts = await analyze('分析剧情事实')
  const received = await calls()
  assert.equal(received.length, 4)
  assert.deepEqual(received[1].units.map(row => row.text), lines)
  assert.equal(received[3].raw_text, raw)
  assert.deepEqual(received[3].classifications.map(row => row.excerpt), lines)

  assert.equal(facts.events.length, 6)
  await button('保存').click()
  await page.getByText('章节已保存').waitFor()
  console.log('Chapter', id)
  await page.context().close()
  page = await device()
  page.setDefaultTimeout(8000)
  track(page)
  await open()
  assert.equal(await editor().inputValue(), raw)
  const saved = (await send(path)).understanding
  const roster = saved.identity_reading.identities
  assert.deepEqual(saved.identity_reading, identity.identity_reading)
  assert.equal(saved.identity_reading.rounds_used, 0)
  assert.equal(saved.identity_reading.comparisons[0].status, '反证')
  assert.deepEqual(roster.map(row => row.name), ['林渡', '林舟', '门卫', '手机', '木桌'])
  assert.deepEqual(roster.flatMap(row => row.aliases.map(a => [a.start, a.excerpt])), [[147, '林先生'], [154, '林先生']])
  assert.deepEqual(received[3].references, refs.references)
  assert.deepEqual(received[3].source_mentions, refs.source_mentions)
  assert.deepEqual(saved.references, refs.references)
  assert.deepEqual(saved.source_mentions, refs.source_mentions)
  assert.deepEqual(saved.source_mentions.map(item => [item.start, item.question.kind]), [[200, '漏人']])
  assert.deepEqual(saved.events, facts.events)
  assert.deepEqual(saved.events.map(row => [row.action, row.participants.map(p => p.name)]), [
    ['敲门', ['林渡']], ['扶住', ['林渡', '林渡']], ['摆着', ['木桌']],
    ['挥手', ['林渡']], ['拿走', ['林舟', '手机']], ['点头', ['门卫']],
  ])
  const roles = roster[0].roles
  assert.deepEqual(roles.map(role => role.name), ['青年', '老年'])
  assert.notEqual(roles[0].id, roles[1].id)
  assert.deepEqual(saved.events[1].participants.map(p => [p.identity_id, p.role_id, p.role]), [
    [roster[0].id, roles[0].id, '扶人者'], [roster[0].id, roles[1].id, '被扶者'],
  ])
  assert.deepEqual(saved.references.map(ref => [ref.start, ref.targets, ref.role_id ?? null]),
    [14, 55, 110, 116, 147, 154, 168, 175].map(start => [
      start, [roster[start === 154 || start === 175 ? 1 : 0].id],
      start === 110 ? roles[0].id : start === 116 ? roles[1].id : null,
    ]))
  assert.deepEqual((await send(path + '/history'))[0].understanding.events, saved.events)
  await button('故事理解').click()
  await button('故事身份').click()
  await button('自动身份 5').click()
  const dialog = page.getByRole('dialog').last()
  const search = field('搜索姓名或称谓')
  await search.fill('他')
  assert.equal(await dialog.getByRole('article').count(), 0)
  await search.fill('林先生')
  await dialog.getByText('仅供候选，当前位置所指待核对').waitFor()
  const candidates = dialog.getByRole('article')
  assert.equal(await candidates.count(), 2)
  const checkPosition = async (start, end) => {
    await page.waitForFunction(([left, right]) => [...document.querySelectorAll('textarea')].some(el =>
      el.selectionStart === left && el.selectionEnd === right), [start, end], { timeout: 4000 })
    assert.deepEqual(await selection(), [start, end])
    await button('返回判断').click()
  }
  for (const [start, name, word] of [
    [14, '林渡', '他'], [55, '林渡', '他'], [110, '林渡', '林渡'], [116, '林渡', '林渡'],
    [147, '林渡', '林先生'], [154, '林舟', '林先生'], [168, '林渡', '他'], [175, '林舟', '他'],
  ]) {
    const card = candidates.filter({ hasText: new RegExp('^\\s*' + name) })
    const details = card.locator('details').filter({ hasText: '逐处指代' })
    await details.waitFor()
    if (!await details.evaluate(el => el.open)) await details.locator('summary').click()
    await details.getByRole('button', { name: (start + 1) + ' · ' + word, exact: true }).click()
    await checkPosition(start, start + word.length)
  }
  await button('关闭清单').click()
  await button('原文提及 1').click()
  await dialog.getByText(/第三人身份未定/).waitFor()
  await button('第三人与屋内二人不同').click()
  await checkPosition(207, 217)
  await button(/暂 *缓/).click()
  await button('剧情事实').click()
  for (const item of events) {
    await button(item.action).click()
    await checkPosition(item.start, item.start + item.excerpt.length)
    for (const person of item.participants) {
      const end = person.start + person.excerpt.length
      await button(new RegExp(person.role + '） · ' + (person.start + 1) + '–' + end + '$')).click()
      await checkPosition(person.start, end)
    }
  }
  assert.deepEqual(await calls(), received)
} finally {
  await cleanup()
}
