import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
import { createChapter } from './chapter-entry.mjs'
import { factEntryEnv, raw } from './chapter-fact-entry-fixture.mjs'

const claim = '两位林先生是同一人'
const scene = '东站林先生和西站林先生同时握手。'
const text = raw + '\n' + scene
const selected = text.replace('递给', '抛给').replace('设备重启。', '电机报废。')
const variants = { 写买卖: '小陆买下银表。' + claim, 写交接: selected }
const { identities } = JSON.parse(factEntryEnv.CANVAS_BROWSER_ANALYSIS)
for (const excerpt of ['东站林先生', '西站林先生']) identities.push({
  unit: 4, excerpt, name: '林先生', attributes: { kind: 'person' }, reason: '两人同时握手',
})
const { api, studio, origin, device, cleanup, output } = await chapterDeliveryRuntime({
  prefix: 's06f-sources-', port: 26405, apiPort: 29405,
  env: { JELLYFISH_SOURCE_AGENT: '1', CANVAS_TEST_CONTEXT: '1', CANVAS_TEST_EMPTY_PROJECT: '1',
    CANVAS_BROWSER_EXPECT_SOURCE: text, CANVAS_BROWSER_ANALYSIS: JSON.stringify({ identities }),
    CANVAS_BROWSER_EXPLANATION_CONFLICTS: JSON.stringify({
      [claim]: { unit: 4, excerpt: scene, reason: '解释与两人同时握手冲突，请核对' },
    }),
    CANVAS_TEST_SOURCE_REVIEW: JSON.stringify({ idea: { variants } }) },
})
console.log(output)
const url = origin + '/projects/canvas-project?tab=chapters'
const controls = api + '/test/runtime-controls'
let limits
try {
  for (const mode of ['废稿', '建议', '解释']) {
    const page = await device()
    const { send } = storyboardRequests(page, controls)
    const button = name => page.getByRole('button', { name, exact: true })
    const field = name => page.getByRole('textbox', { name, exact: true })
    await page.goto(url)
    await button(/新建章节/).click()
    await page.getByRole('radio', { name: '从创意开始' }).check()
    await field('章节名称').fill('试机')
    await field('最初创意').fill('潮汐车间的意外')
    const source = field('章节原文')
    await source.fill('旧稿。')
    const choices = mode === '废稿' ? Object.keys(variants) : ['写交接']
    for (const [i, choice] of choices.entries()) {
      await field('本次生成建议').fill(choice)
      await button(i ? '再次生成' : '生成候选稿').click()
      assert.equal(await field('候选稿').nth(i).inputValue(), variants[choice])
    }
    await button('核对候选稿').last().click()
    await button('预览整篇替换').click()
    await button('整篇应用').click()
    assert.equal(await source.inputValue(), selected)
    if (mode === '解释') {
      await source.evaluate((node, start) => { node.focus(); node.setSelectionRange(start, node.value.length) }, selected.indexOf(scene))
      await button('选段添加解释').click()
      await field('解释1内容').fill(claim)
      await button('确认此解释').click()
    }
    await source.fill(text)
    const analyze = async confirmed => {
      await button('故事理解').click()
      await button('故事身份').click()
      await button('分析设置').click()
      const suggestion = mode === '建议' ? claim : ''
      if (suggestion) await page.getByRole('tooltip').getByLabel('本次生成建议').fill(suggestion)
      const receipt = page.waitForResponse(r => r.url().endsWith('/analysis/tasks'))
      await button(confirmed ? '更新全文身份' : '仅全文身份').click()
      const response = await receipt
      assert.ok(response.ok(), await response.text())
      const id = (await response.json()).data.task_id
      await button('取消分析').waitFor({ state: 'hidden' })
      const task = await send(api + '/api/v1/film/tasks/' + id + '/result')
      const call = JSON.parse((await send(controls)).analysis_calls.at(-1))
      console.log(mode, id, call.explanations)
      assert.equal(task.status, 'succeeded', JSON.stringify(task))
      assert.equal(call.suggestion || '', suggestion)
      assert.equal(call.explanations.length, confirmed ? 1 : 0)
      assert.equal(JSON.stringify(call).split(claim).length, confirmed || suggestion ? 2 : 1)
      const budget = task.result.budget.task
      limits ??= budget.limits
      assert.deepEqual(budget.limits, limits)
      assert.equal(budget.used.requests, 1)
      assert.equal(budget.used.tools, 0)
      assert.deepEqual(call.units.map(row => row.text), text.split('\n'))
      assert.doesNotMatch(JSON.stringify(call), /银表|抛给|电机报废/)
      const { identities: people, questions } = task.result.identity_reading
      assert.deepEqual(questions.map(row => row.excerpt), confirmed ? [scene] : [])
      for (const row of people) assert.equal(text.slice(row.start, row.end), row.excerpt)
      assert.deepEqual(people.map(row => row.excerpt), identities.map(row => row.excerpt))
      await button('自动身份 7').waitFor()
      return people
    }
    const first = await analyze(false)
    if (mode !== '解释') continue
    const id = await createChapter(page, true)
    const endpoint = studio + '/chapters/' + id
    const original = await send(endpoint)
    assert.equal(original.source_explanations[0].text, claim)
    assert.deepEqual(original.understanding.identity_reading.identities, first)
    await page.goto(url)
    await button(/试机 · 编辑章节/).click()
    await button('编辑解释 1').click()
    await button('确认此解释').click()
    const updated = await analyze(true)
    assert.deepEqual(updated.slice(0, 5), first.slice(0, 5))
    await button('保存').click()
    await page.getByText('章节已保存').waitFor()
    const fresh = await device()
    await fresh.goto(url)
    await fresh.getByRole('button', { name: /试机 · 编辑章节/ }).click()
    const { send: read } = storyboardRequests(fresh, controls)
    const current = await read(endpoint)
    assert.equal(current.raw_text, text)
    assert.deepEqual(current.understanding.identity_reading.identities, updated)
    assert.equal(current.understanding.identity_reading.questions[0].excerpt, scene)
    const received = await read(controls)
    assert.equal(received.analysis_calls.length, 4)
    const note = JSON.parse(received.analysis_calls.at(-1)).explanations[0]
    assert.equal(note.text, claim)
    assert.equal(text.slice(note.start, note.end), scene)
    assert.equal(note.id, current.source_explanations[0].id)
    assert.equal((await read(endpoint + '/history')).length, 2)
    console.log(id, limits)
    await button('确认本章').click()
    const dialog = page.getByRole('dialog', { name: '确认本章' })
    await dialog.getByRole('checkbox', { name: /身份.*林先生/ }).first().check()
    await button('确认所选到草稿').click()
    await button('保存').click()
    await page.getByText('章节已保存').waitFor()
    await page.goto(url)
    await button(/试机 · 编辑章节/).click()
    await button('故事理解').click()
    await button('故事身份').click()
    await button('分析设置').click()
    await page.getByRole('tooltip').getByLabel('本次生成建议').fill(claim)
    await button('重新分析全文身份').click()
    const review = page.getByRole('dialog', { name: '核对建议与人工决定' })
    await review.getByText(/建议只用于查证/).waitFor()
    assert.equal((await read(controls)).analysis_calls.length, 4)
    const accepted = page.waitForResponse(r => r.url().endsWith('/analysis/tasks'))
    await button('保留人工决定并分析').click()
    const response = await accepted
    assert.ok(response.ok(), await response.text())
    const taskId = (await response.json()).data.task_id
    await button('取消分析').waitFor({ state: 'hidden' })
    const result = await read(api + '/api/v1/film/tasks/' + taskId + '/result')
    assert.equal(result.status, 'succeeded', JSON.stringify(result))
    assert.deepEqual(result.result.budget.task.limits, limits)
    const calls = (await read(controls)).analysis_calls
    assert.equal(calls.length, 5)
    const again = JSON.parse(calls.at(-1))
    console.log(taskId, again.previous[5])
    assert.equal(again.suggestion, claim)
    assert.equal(again.previous[5].confirmed[0].kind, 'identity')
    const formal = await read(endpoint)
    assert.equal(formal.understanding.confirmations[0].owner, updated[5].id)
    assert.deepEqual(formal.understanding.identity_reading.identities, updated)
  }
} finally { await cleanup() }
