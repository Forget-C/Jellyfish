import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
import { createChapter } from './chapter-entry.mjs'
import { factEntryEnv, raw, outline } from './chapter-fact-entry-fixture.mjs'

const idea = '潮汐车间的意外'
const rejected = '小陆买下银表。'
const selected = raw.replace('递给', '抛给').replace('设备重启。', '电机报废。')
const unused = /潮汐|小陆|银表|抛给|电机报废|另一份正文/
const variants = { 写买卖: rejected, 写交接: selected }
const { api, studio, origin, device, cleanup, output } = await chapterDeliveryRuntime({
  prefix: 's06f-idea-', port: 26302, apiPort: 29302,
  env: { ...factEntryEnv, CANVAS_TEST_EMPTY_PROJECT: '1',
    // 本稿保留任职关系，只有「他走出车间」尚待辨认。
    CANVAS_BROWSER_OUTLINE: JSON.stringify({ ...outline, assessments: [
      { start: raw.indexOf('他走出车间'), impact: '次要', reason: '走出者不影响交接' },
    ] }),
    CANVAS_TEST_SOURCE_REVIEW: JSON.stringify({ idea: { variants } }) },
})
console.log(output)
try {
  const page = await device()
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const url = origin + '/projects/canvas-project?tab=chapters'
  const chapters = studio + '/chapters?project_id=canvas-project'
  const button = name => page.getByRole('button', { name, exact: true })
  const field = name => page.getByRole('textbox', { name, exact: true })
  const start = async () => {
    await page.goto(url)
    await button(/新建章节/).click()
  }
  for (const mode of ['已有章节内容', '从创意开始']) {
    await start()
    await page.getByRole('radio', { name: mode }).check()
    await field('章节名称').fill('试机')
    await field('章节原文').fill(mode === '从创意开始' ? '旧稿。' : '另一份正文')
  }
  await field('最初创意').fill(idea)
  const tasks = []
  for (const suggestion of Object.keys(variants)) {
    await field('本次生成建议').fill(suggestion)
    const receipt = page.waitForResponse(r => r.url().endsWith('/text/idea/tasks') && r.request().method() === 'POST')
    await button(tasks.length ? '再次生成' : '生成候选稿').click()
    tasks.push((await (await receipt).json()).data.task_id)
    assert.equal(await field('候选稿').nth(tasks.length - 1).inputValue(), variants[suggestion])
  }
  await page.goto(url)
  await page.reload()
  await button(/新建章节/).click()
  await button(/续写 · 试机.*旧稿/).click()
  assert.equal(await field('最初创意').inputValue(), idea)
  assert.equal(await field('候选稿').first().inputValue(), rejected)
  assert.equal(await field('候选稿').last().inputValue(), selected)
  assert.equal((await send(chapters)).items.length, 0)
  await button('核对候选稿').last().click()
  await button('预览整篇替换').click()
  await button('整篇应用').click()
  assert.equal(await field('章节原文').inputValue(), selected)
  await field('章节原文').fill(raw)
  await button('故事理解').click()
  const analyze = async name => {
    if (!await button(name).isVisible()) await button('分析设置').click()
    const receipt = page.waitForResponse(r => r.url().endsWith('/analysis/tasks'))
    await button(name).click()
    const response = await receipt
    assert.ok(response.ok(), await response.text())
    const task = (await response.json()).data.task_id
    await button('取消分析').waitFor({ state: 'hidden' })
    const result = await send(api + '/api/v1/film/tasks/' + task + '/result')
    if (name === '生成大纲') console.log(JSON.parse((await send(controls)).analysis_calls.at(-1)).questions)
    assert.equal(result.status, 'succeeded', JSON.stringify(result))
    return result.result
  }
  await analyze('仅内容分类')
  await button('故事身份').click()
  const people = (await analyze('仅全文身份')).identity_reading.identities
  await analyze('逐处指代')
  const facts = await analyze('分析剧情事实')
  const generated = await analyze('生成大纲')
  assert.equal(generated.outline.summary, outline.summary)
  assert.equal((await send(chapters)).items.length, 0)
  const id = await createChapter(page, true)
  console.log(id, tasks)
  const fresh = await device()
  const { send: read } = storyboardRequests(fresh, controls)
  await fresh.goto(url)
  await fresh.getByRole('button', { name: /试机 · 编辑章节/ }).click()
  assert.equal(await fresh.getByRole('textbox', { name: '章节原文', exact: true }).inputValue(), raw)
  assert.equal(await fresh.getByRole('radio', { name: '从创意开始' }).count(), 0)
  assert.deepEqual((await read(chapters)).items.map(row => row.id), [id])
  const chapter = studio + '/chapters/' + id
  const history = await read(chapter + '/history')
  assert.equal(history.length, 1)
  assert.deepEqual(people.map(person => person.name), ['林渡', '工程师', '眼镜', '阿旧', '甲厂'])
  assert.deepEqual(facts.events.map(event => event.action), ['递给', '戴着墨镜', '电池过热', '保护失效', '停机', '设备重启'])
  for (const item of [await read(chapter), ...history]) {
    assert.equal(item.raw_text, raw)
    assert.doesNotMatch(JSON.stringify(item), unused)
    assert.deepEqual(item.understanding.identity_reading.identities, people)
    assert.deepEqual(item.understanding.events, facts.events)
    assert.deepEqual(item.understanding.outline, generated.outline)
  }
  await start()
  await button('续写 · 试机').click()
  assert.equal(await field('章节原文').inputValue(), '另一份正文')
  await page.getByRole('radio', { name: '从创意开始' }).check()
  assert.equal(await field('最初创意').inputValue(), '')
  assert.equal(await field('候选稿').count(), 0)
  for (const [i, task] of tasks.entries()) {
    const result = await read(api + '/api/v1/film/tasks/' + task + '/result')
    assert.equal(result.metadata.draft_id, id)
    assert.equal(result.result.candidate, Object.values(variants)[i])
  }
  const received = await read(controls)
  assert.deepEqual(received.source_calls.map(text => JSON.parse(text)),
    Object.keys(variants).map(suggestion => ({ idea, draft: '旧稿。', suggestion })))
  assert.equal(received.analysis_calls.length, 6)
  assert.doesNotMatch(JSON.stringify(received.analysis_calls), unused)
  const calls = received.analysis_calls.map(text => JSON.parse(text))
  assert.equal(calls[3].raw_text, raw)
  assert.deepEqual(calls.at(-1).events.map(event => event.action), facts.events.map(event => event.action))
} finally { await cleanup() }
