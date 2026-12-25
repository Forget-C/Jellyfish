import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
import { enterUnderstanding } from './chapter-entry.mjs'

const first = '门卫点头。他站在屋外。林渡坐着。黑衣人开门。'
const old = '黑衣人就是林渡'
const ending = '黑衣人是林渡的哥哥'
const middle = '夜色渐深。'
const raw = [first, middle, old].join('\n')
const edited = [first, middle, ending].join('\n')
const person = name => ({ unit: 1, excerpt: name, name, attributes: { kind: 'person' }, reason: '独立行动' })
const stable = [person('门卫'), person('林渡')]
const original = [stable[0], { ...stable[1], aliases: [{ unit: 1, excerpt: '黑衣人' }],
  evidence: [{ unit: 3, excerpt: old, reason: '结尾揭明' }] }]
const brother = { ...person('黑衣人'), name: '哥哥', evidence: [{ unit: 3, excerpt: ending, reason: '结尾揭明' }] }
const classifications = [first, middle, old].map(excerpt => ({ excerpt, category: '剧情正文' }))
const events = [{ start: 0, excerpt: '门卫点头', action: '点头', nature: '实际发生', layer: '现实', story_time: '待定', audience: '可见',
  participants: [{ identity_id: 0, role: '点头者', excerpt: '门卫', start: 0 }] }]
const references = [{ excerpt: '他', occurrence: 1, targets: [0], role: '主体', certainty: '已确定', reason: '门卫点头', evidence: ['门卫点头'] }]
const { api, studio, origin, device, cleanup, output } = await chapterDeliveryRuntime({
  prefix: 'ending-', port: 31609, apiPort: 32609,
  env: { CANVAS_TEST_EMPTY_PROJECT: '1', JELLYFISH_SOURCE_AGENT: '1', CANVAS_BROWSER_EXPECT_SOURCE: raw,
    CANVAS_BROWSER_CLASSIFICATIONS: JSON.stringify({ classifications }),
    CANVAS_BROWSER_ANALYSIS: JSON.stringify({ identities: original }),
    CANVAS_BROWSER_REFERENCES: JSON.stringify(references), CANVAS_BROWSER_FACTS: JSON.stringify({ events }),
    CANVAS_BROWSER_REVISION: JSON.stringify({ text: edited, selection: first, edited: {
      ANALYSIS: { identities: [...stable, brother], questions: [{ unit: 3, excerpt: ending, reason: '与原黑衣人归属冲突' }] },
    } }) },
})
console.log(output)
try {
  const page = await device()
  page.setDefaultTimeout(6500)
  const controls = api + '/test/runtime-controls'
  const { send, track } = storyboardRequests(page, controls)
  const url = origin + '/projects/canvas-project?tab=chapters'
  const button = name => page.getByRole('button', { name, exact: true })
  const { id, open } = await enterUnderstanding({ page, url, index: 2, title: '末句', raw })
  const path = studio + '/chapters/' + id
  const analyze = async name => {
    console.log(name)
    if (!await button(name).isVisible()) await button('分析设置').click()
    const receipt = page.waitForResponse(r => r.url().endsWith('/analysis/tasks'))
    await button(name).click()
    const response = await receipt
    assert.ok(response.ok(), await response.text())
    const task = (await response.json()).data.task_id
    await button('取消分析').waitFor({ state: 'hidden' })
    const result = await send(api + '/api/v1/film/tasks/' + task + '/result')
    console.log(task, result.status)
    assert.equal(result.status, 'succeeded', JSON.stringify(result))
    return JSON.parse((await send(controls)).analysis_calls.at(-1))
  }
  await analyze('仅内容分类')
  await button('故事身份').click()
  await analyze('仅全文身份')
  await analyze('逐处指代')
  await analyze('分析剧情事实')
  await button('确认本章').click()
  await page.getByRole('dialog', { name: '确认本章' }).getByRole('checkbox', { name: /身份.*林渡/ }).first().check()
  await button('确认所选到草稿').click()
  const save = async () => {
    await button('保存').click()
    await page.getByText('章节已保存').waitFor()
    return send(path)
  }
  const initial = await save()
  await open()
  const field = page.getByRole('textbox', { name: '章节原文', exact: true })
  await field.fill(edited)
  await field.evaluate((node, end) => { node.focus(); node.setSelectionRange(0, end) }, first.length)
  await button('故事理解').click()
  await button('更新分析').click()
  const local = await analyze('重新分析选段')
  assert.equal(local.raw_text, first)
  assert.ok(!JSON.stringify(local).includes(ending))
  const partial = await save()
  const [guard, lin] = initial.understanding.identity_reading.identities
  assert.equal(initial.understanding.confirmations[0].owner, lin.id)
  assert.deepEqual(initial.understanding.references[0].targets, [guard.id])
  assert.equal(initial.understanding.events[0].participants[0].identity_id, guard.id)
  const checkIndependent = ({ understanding }) => {
    assert.deepEqual(understanding.events, initial.understanding.events)
    assert.deepEqual(understanding.references, initial.understanding.references)
    assert.deepEqual(understanding.identity_reading.identities[0], guard)
    assert.equal(understanding.confirmations[0].owner, lin.id)
    assert.equal(understanding.confirmations[0].needs_review, true)
    assert.equal(understanding.identity_reading.complete, false)
  }
  checkIndependent(partial)
  assert.deepEqual(partial.understanding.identity_reading.identities.map(row => row.id), [guard.id, lin.id])
  // 相邻句定位依赖结尾，改稿即待复核，局部补查不能替它解除。
  assert.deepEqual(partial.source_classifications[1], { ...initial.source_classifications[1], needs_review: true })
  assert.equal(partial.source_classifications[2].needs_review, true)
  await open()
  await button('故事理解').click()
  await button('故事身份').click()
  const full = await analyze('更新全文身份')
  assert.deepEqual(full.units.map(row => row.text), [first, middle, ending])
  assert.deepEqual(full.previous.map(row => row.name), [guard.name])
  const saved = await save()
  checkIndependent(saved)
  assert.deepEqual(saved.source_classifications, partial.source_classifications)
  const reading = saved.understanding.identity_reading
  assert.deepEqual(reading.identities.filter(row => !row.needs_review).map(row => row.name), ['门卫', '林渡', '哥哥'])
  assert.equal(reading.identities.find(row => row.name === '哥哥').evidence[0].excerpt, ending)
  assert.equal(reading.identities.find(row => row.id === lin.id).needs_review, true)
  assert.deepEqual(reading.questions.map(row => row.excerpt), [ending, '林渡'])
  const fresh = await device()
  track(fresh)
  await fresh.goto(url)
  await fresh.getByRole('button', { name: /末句 · 编辑章节/ }).click()
  assert.deepEqual((await send(path)).understanding, saved.understanding)
  await fresh.getByRole('button', { name: '故事理解', exact: true }).click()
  await fresh.getByRole('button', { name: '内容分类', exact: true }).click()
  await fresh.getByRole('textbox', { name: '分类疑问' }).first().fill('人工保留门卫出处')
  await fresh.getByRole('combobox', { name: '排除用途', exact: true }).first().click()
  await fresh.locator('.ant-select-dropdown:visible').getByText('分镜设计', { exact: true }).last().click()
  await fresh.keyboard.press('Escape')
  await fresh.getByRole('textbox', { name: '章节原文', exact: true }).fill(raw)
  await fresh.getByRole('button', { name: '保存', exact: true }).click()
  await fresh.getByText('章节已保存').waitFor()
  const restored = await send(path)
  assert.equal(restored.raw_text, raw)
  assert.deepEqual(restored.source_classifications[0].exclude, ['分镜设计'])
  assert.equal(restored.source_classifications[0].question, '人工保留门卫出处')
  assert.equal(restored.understanding.identity_reading.questions[0].needs_review, true)
  assert.equal(restored.understanding.confirmations[0].needs_review, true)
  assert.equal((await send(controls)).analysis_calls.length, 6)
  console.log(id)
} finally { await cleanup() }
