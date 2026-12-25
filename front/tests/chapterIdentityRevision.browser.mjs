import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
import { enterUnderstanding } from './chapter-entry.mjs'

import { raw, lines, classifications, identities, mentions, references, events } from './chapter-reference-manuscript.mjs'
const people = structuredClone(identities)
for (const excerpt of ['青年林渡', '老年林渡']) people[0].aliases.push({ unit: 12, excerpt, occurrence: 1 })
people[0].roles[1].traits = ['老年']
// 人工指代把林舟和门卫放到实收身份清单前列。仅重报独立行动。
const independent = structuredClone([events[0], events[2], events[4], events[5]])
for (const event of independent) {
  for (const person of event.participants) person.identity_id = [2, 0, 1, 3, 4][person.identity_id]
}
const waits = [
  { start: events[1].start, excerpt: events[1].excerpt, need: '具体阶段', anchor: { start: 116, excerpt: '林渡' } },
  { start: events[3].start, excerpt: events[3].excerpt, need: '行动', anchor: { start: 168, excerpt: '他' } },
]
const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'chapter-revise-', port: 31608, apiPort: 32608,
  env: { CANVAS_TEST_EMPTY_PROJECT: '1', JELLYFISH_SOURCE_AGENT: '1', CANVAS_BROWSER_EXPECT_SOURCE: raw,
    CANVAS_BROWSER_CLASSIFICATIONS: JSON.stringify({ classifications }),
    CANVAS_BROWSER_ANALYSIS: JSON.stringify({ identities: people, comparisons: [{ unit: 13, left: 1, right: 2, excerpt: '东侧黑衣林渡和西侧白衣林舟都在场', basis: '明确不同', reason: '同时分处东西' }] }),
    CANVAS_BROWSER_RECHECK_FACTS: JSON.stringify({ events: independent, waits }),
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
  const { id, open } = await enterUnderstanding({ page, url, index: 2, title: '江边', raw })
  const path = studio + '/chapters/' + id
  const read = async () => (await send(path)).understanding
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
  assert.equal(refs.source_mentions[0].question.kind, '漏人')
  const facts = await analyze('分析剧情事实')
  const received = await calls()
  assert.equal(received.length, 4)
  assert.deepEqual(received[1].units.map(row => row.text), lines)
  assert.equal(received[3].raw_text, raw)
  assert.deepEqual(received[3].classifications.map(row => row.excerpt), lines)

  assert.equal(facts.events.length, 6)
  await button('保存').click()
  await page.getByText('章节已保存').waitFor()
  console.log('chapter', id)
  const edit = async () => {
    await open()
    await button('故事理解').click()
    await button('故事身份').click()
  }
  const save = async () => {
    await button('保存').click()
    await page.getByText('章节已保存').waitFor()
    return read()
  }
  await edit()
  await button('确认本章').click()
  const select = name => page.getByRole('dialog', { name: '确认本章' }).getByRole('checkbox', { name })
  await select(/身份.*林渡/).check()
  assert.equal(await select(/角色/).count(), 2)
  assert.equal(await select(/角色.*老年/).isChecked(), false)
  await select(/角色.*老年/).check()
  await button('确认所选到草稿').click()
  const initial = await save()
  await edit()
  await button('合并身份').click()
  await field('调整理由').fill('尝试按同称谓合并')
  await button('预览影响').click()
  await page.getByText(/明确不同，请核对整组归属/).waitFor()
  assert.ok(await button('确认到草稿').isDisabled())
  await button('取消预览').click()
  assert.deepEqual(await read(), initial)
  assert.equal(initial.confirmations.length, 2)
  await edit()
  await button('待核对').click()
  const row = page.locator('section.chapter-classification').filter({ has: button('第 176–176 字') })
  await row.getByText('查看依据与反证').click()
  await row.getByText(/林舟 · 指向与排除/).click()
  await row.getByRole('checkbox', { name: '排除门卫' }).check()
  const excluded = await save()
  const decision = state => state.identities.flatMap(person => person.references ?? []).find(r => r.start === 175)
  assert.deepEqual(decision(excluded).targets, [identity.identity_reading.identities[1].id])
  assert.deepEqual(decision(excluded).excluded, [identity.identity_reading.identities[2].id])
  await edit()
  await button('拆分身份').click()
  const dialog = page.getByRole('dialog', { name: '拆分身份' })
  await dialog.getByRole('combobox').click()
  await page.getByText(/林渡 · 黑衣人就是林渡/).last().click()
  await page.getByRole('checkbox', { name: /老年林渡/ }).check()
  await field('调整理由').fill('模拟将同场的老年误判为另一人')
  await button('预览影响').click()
  for (const word of ['老年', '人工确认', '待核对', '扶住']) {
    await dialog.getByText(new RegExp(word)).first().waitFor()
  }
  assert.deepEqual(await read(), excluded)
  await button('确认到草稿').click()
  const split = await save()
  const [lin, zhou] = identity.identity_reading.identities
  const [young, old] = lin.roles
  const other = split.identity_reading.identities.at(-1)
  assert.equal(other.name, '老年林渡')
  assert.deepEqual(split.identity_reading.identities[0].roles, [young])
  assert.deepEqual(other.roles, [old])
  assert.deepEqual(split.confirmations.map(c => [c.kind, c.owner, c.confirmed]), [
    ['identity', lin.id, true], ['role', other.id, true],
  ])
  const check = (state, owner, corrected) => {
    assert.deepEqual(decision(state), decision(excluded))
    assert.equal(state.identity_reading.rounds_used, 0)
    assert.equal(state.identity_reading.comparisons[0].status, '反证')
    assert.deepEqual(state.identity_reading.identities.slice(1, 5), initial.identity_reading.identities.slice(1))
    assert.equal(state.source_mentions[0].question.kind, '漏人')
    assert.deepEqual(state.references.map(r => [r.start, r.targets, r.role_id ?? null]), [
      [14, [lin.id], null], [55, [lin.id], null], [110, [lin.id], young.id],
      [116, [owner], corrected ? null : old.id], [147, [lin.id], null],
      [154, [zhou.id], null], [168, [], null],
    ])
    assert.equal(state.references[6].certainty, '未知')
    for (const i of [0, 2, 4, 5]) assert.deepEqual(state.events[i], initial.events[i])
    const [giver, receiver] = state.events[1].participants
    assert.deepEqual(giver, initial.events[1].participants[0])
    assert.equal(receiver.start, 116)
    if (corrected) {
      assert.equal(receiver.reference_issue, '阶段待核对')
      assert.equal(receiver.needs_review, true)
      assert.deepEqual(state.story_roles[lin.id].roles.map(role => [role.id, role.traits]),
        [[young.id, []], [old.id, ['老年']]])
    } else assert.deepEqual([receiver.identity_id, receiver.role_id], [other.id, old.id])
    assert.equal(state.events[3].participants[0].reference_issue, '归属待核对')
  }
  check(split, other.id, false)
  await open()
  await button('故事角色').click()
  await button('编辑老年').click()
  await page.getByRole('combobox', { name: '纠正所属身份' }).click()
  await page.getByText(/改归林渡/).last().click()
  await button('预览影响').click()
  await button('确认到草稿').click()
  await button('关闭角色').click()
  const moved = await save()
  assert.deepEqual(moved.identity_reading, split.identity_reading)
  assert.deepEqual(moved.story_roles[other.id].roles, [])
  check(moved, other.id, true)
  await edit()
  await button('合并身份').click()
  await page.getByRole('dialog', { name: '合并身份' }).getByRole('combobox').first().click()
  await page.getByText(/老年林渡 · 老年林渡/).last().click()
  await field('调整理由').fill('未来的自己明确是同一个人')
  await button('预览影响').click()
  await button('确认到草稿').click()
  const merged = await save()
  check(merged, lin.id, true)
  assert.equal(merged.identity_reading.identities.length, 5)
  assert.deepEqual(merged.confirmations.map(c => [c.kind, c.owner]), [['identity', lin.id]])
  await edit()
  await button('待核对').click()
  const issues = page.getByRole('region', { name: '当前疑问' })
  await issues.getByText(/第三人身份未定/).waitFor()
  await issues.getByText(/169 · 依据失效/).waitFor()
  assert.equal((await calls()).length, 4)
  const later = await analyze('分析剧情事实')
  const delivered = await calls()
  assert.equal(delivered.length, 5)
  assert.deepEqual(delivered[4].identities.map(person => person.name), ['林舟', '门卫', '林渡', '手机', '木桌'])
  assert.deepEqual(later.events.map(e => e.action), ['敲门', '摆着', '拿走', '点头'])
  assert.deepEqual(later.fact_waits.map(w => [w.anchor.start, w.need, w.status]), [
    [116, '具体阶段', '待核对'], [168, '行动', '待核对'],
  ])
  const saved = await save()
  assert.deepEqual(saved.identity_reading, merged.identity_reading)
  assert.deepEqual(saved.fact_waits, later.fact_waits)
  assert.deepEqual(saved.story_roles, merged.story_roles)
  assert.deepEqual(saved.confirmations, merged.confirmations)
  assert.deepEqual(decision(saved), decision(excluded))
  assert.deepEqual(saved.events.map(event => event.action), initial.events.map(event => event.action))
  for (const i of [0, 2, 4, 5]) assert.deepEqual(saved.events[i].participants, initial.events[i].participants)
  await page.context().close()
  page = await device()
  track(page)
  page.setDefaultTimeout(12000)
  await page.goto(url)
  await button(/江边 · 编辑章节/).click()
  assert.equal(await field('章节原文').inputValue(), raw)
  await button('故事理解').click()
  await button('待核对').click()
  const questions = page.getByRole('region', { name: '当前疑问' })
  await questions.getByText(/青年林渡扶住老年林渡 · 具体阶段/).first().waitFor()
  await questions.getByText(/第三人身份未定/).waitFor()
  assert.deepEqual(await read(), saved)
  assert.deepEqual((await send(path + '/history'))[0].understanding.events, saved.events)
  assert.equal((await calls()).length, delivered.length)
} finally {
  await cleanup()
}
