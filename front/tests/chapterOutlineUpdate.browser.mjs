import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
import { enterUnderstanding } from './chapter-entry.mjs'

const kept = '阿旧出场。灯亮。'
const raw = kept + '门开。'
const events = ['灯亮', '门开'].map(action => ({ start: raw.indexOf(action), excerpt: action, action,
  nature: '实际发生', layer: '现实', story_time: '待定', audience: '可见', participants: [] }))
const assessments = [{ start: 0, impact: '无新增', reason: '仅介绍人物' }]
const items = ['谁开灯？', '谁开门？'].map((text, i) => ({ kind: '未决线索', text, events: [i + 1] }))
const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'chapter-outline-update-', port: 25672, apiPort: 28672,
  env: { CHAPTER_IDENTITY_TEST: '1', JELLYFISH_SOURCE_AGENT: '1', CANVAS_TEST_CONTEXT: '1',
    CANVAS_BROWSER_CLASSIFICATIONS: JSON.stringify({ classifications: [kept, '门开。'].map(excerpt => ({ excerpt, category: '剧情正文' })) }),
    CANVAS_BROWSER_ANALYSIS: JSON.stringify({ identities: [
      { unit: 1, name: '阿旧', excerpt: '阿旧', reason: '原文出现', attributes: { kind: 'person' } },
    ] }),
    CANVAS_BROWSER_FACTS: JSON.stringify({ events, no_additions: [{ start: 0, excerpt: '阿旧出场。', reason: '无新增' }] }),
    CANVAS_BROWSER_OUTLINE: JSON.stringify({ summary: '灯亮了。', events: [1], items, assessments }),
    CANVAS_BROWSER_OUTLINE_UPDATES: JSON.stringify([{ items: [{ ...items[0], text: '灯为何亮起？' }], assessments }]) },
})
try {
  const page = await device()
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const button = name => page.getByRole('button', { name, exact: true })
  const url = origin + '/projects/canvas-project?tab=chapters'
  const { id, open } = await enterUnderstanding({ page, url, index: 2, title: '亮灯', raw })
  const path = studio + '/chapters/' + id
  const analyze = async name => {
    if (!await button(name).isVisible()) await button('分析设置').click()
    const receipt = page.waitForResponse(r => r.url().endsWith('/analysis/tasks'))
    await button(name).click()
    const response = await receipt
    assert.ok(response.ok(), await response.text())
    const task = (await response.json()).data.task_id
    await button('取消分析').waitFor({ state: 'hidden' })
    const result = await send(api + '/api/v1/film/tasks/' + task + '/result')
    assert.equal(result.status, 'succeeded', JSON.stringify(result))
  }
  for (const name of ['仅内容分类', '仅全文身份', '分析剧情事实', '生成大纲']) await analyze(name)
  await button('编辑大纲').click()
  const wording = ['灯光乍现。', '开灯的人呢？', '门外是谁？']
  for (const [i, name] of ['大纲概述', '未决线索 1', '未决线索 2'].entries()) await page.getByLabel(name).fill(wording[i])
  await button('预览大纲').click()
  const saved = page.waitForResponse(r => r.url().endsWith('/chapters/' + id) && r.request().method() === 'PATCH')
  await button('保存').click()
  assert.ok((await saved).ok())
  await page.goto(url)
  const find = () => send(studio + '/chapters?project_id=canvas-project&q=' + encodeURIComponent('灯光乍现'))
  const calls = async () => (await send(controls)).analysis_calls.length
  const before = await calls()
  const changed = await send(path, { raw_text: kept }, 'PATCH')
  assert.ok(changed.understanding.outline.items[1].needs_review)
  assert.equal((await send(path)).summary, wording[0])
  assert.equal((await find()).items[0].id, id)
  assert.equal(await calls(), before)
  await open()
  await button('故事理解').click()
  await page.getByText('依据已变化，待核对', { exact: true }).waitFor()
  assert.equal(await page.getByText('沿用已有依据', { exact: true }).count(), 2)
  await analyze('生成大纲')
  const payload = JSON.parse((await send(controls)).analysis_calls.at(-1))
  assert.deepEqual(payload.update, { summary: false, items: [{ position: 2, kind: '未决线索' }] })
  const { outline } = (await send(path)).understanding
  assert.deepEqual([outline.summary, ...outline.items.map(row => row.text)], wording)
  await page.getByText(/更新建议.*灯为何亮起/).waitFor()
  const after = await calls()
  const input = page.getByRole('textbox', { name: '章节原文', exact: true })
  const revised = '阿旧出场。灯灭。'
  await input.fill(revised)
  await page.getByText(/已暂存到本浏览器/).waitFor()
  assert.equal((await send(path)).raw_text, kept)
  assert.equal((await find()).items[0].summary, wording[0])
  const committed = page.waitForResponse(r => r.url().endsWith('/chapters/' + id) && r.request().method() === 'PATCH')
  await button('保存').click()
  assert.ok((await committed).ok())
  const stale = await send(path)
  assert.equal(stale.raw_text, revised)
  assert.equal(stale.summary, '')
  assert.equal(stale.understanding.outline.summary, wording[0])
  assert.ok(stale.understanding.outline.needs_review)
  assert.equal((await find()).pagination.total, 0)
  const list = await send(studio + '/chapters?project_id=canvas-project')
  assert.equal(list.items.find(row => row.id === id).summary, '')
  assert.equal(await calls(), after)
  console.log('outline update passed')
} finally {
  await cleanup()
}
