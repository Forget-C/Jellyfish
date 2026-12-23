import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const raw = '林渡拥有铜表。'
const identities = ['林渡', '铜表'].map((name, i) => ({
  unit: 1, name, excerpt: name, attributes: { kind: i ? 'object' : 'person' }, reason: '原文明确',
}))
const mentions = identities.map(({ name }, target) => ({
  unit: 1, excerpt: name, kind: target ? '称谓' : '姓名', candidates: [
    { target, evidence: { unit: 1, excerpt: name }, reason: '直接出现', uncertainty: '无' },
  ],
}))
const link = { start: 0, excerpt: raw, code: 'owns', source: 0, target: 1, scope: '开场', restriction: '不展示表面' }
const relations = [link, { ...link, source: 1, target: 0, reverse: true }]
const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'chapter-relations-', port: 15262, apiPort: 18262,
  env: { JELLYFISH_SOURCE_AGENT: '1', CANVAS_TEST_CONTEXT: '1',
    CANVAS_BROWSER_FACTS: JSON.stringify({ events: [], relations }),
    CANVAS_BROWSER_CLASSIFICATIONS: JSON.stringify({ classifications: [{ excerpt: raw, category: '剧情正文' }] }),
    CANVAS_BROWSER_ANALYSIS: JSON.stringify({ identities }),
    CANVAS_BROWSER_REFERENCES: '[]', CANVAS_BROWSER_MENTIONS: JSON.stringify(mentions) },
})
try {
  const page = await device()
  const { send } = storyboardRequests(page)
  const button = name => page.getByRole('button', { name, exact: true })
  const field = name => page.getByRole('textbox', { name, exact: true })
  const url = origin + '/projects/canvas-project?tab=chapters'
  await page.goto(url)
  await button(/新建章节/).click()
  await page.getByRole('radio', { name: '已有章节内容' }).check()
  await field('章节名称').fill('归属')
  await field('章节原文').fill(raw)
  const created = page.waitForResponse(r => r.url().endsWith('/chapters') && r.request().method() === 'POST')
  await button('创建并继续').click()
  const id = (await (await created).json()).data.id
  const read = () => send(studio + '/chapters/' + id)
  const open = async () => {
    await page.goto(url)
    await button(/归属 · 编辑章节/).click()
    await button('故事理解').click()
  }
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
  await open()
  await button('内容分类').click()
  await analyze('仅内容分类')
  await button('故事身份').click()
  const people = (await analyze('仅全文身份')).identity_reading.identities
  await button('自动身份 2').waitFor()
  const refs = await analyze('逐处指代')
  assert.equal(refs.source_mentions.length, 2)
  const facts = await analyze('分析剧情事实')
  assert.equal(facts.events?.length ?? 0, 0)
  assert.equal(facts.relations.length, 1)
  const [record] = facts.relations
  assert.deepEqual([record.source, record.target], people.map(item => item.id))
  assert.deepEqual((await read()).understanding.relations, [record])
  assert.deepEqual((await analyze('分析剧情事实')).relations, [record])
  await button('保存').click()
  await page.getByText('章节已保存').waitFor()
  await open()
  await button('故事身份').click()
  assert.deepEqual((await read()).understanding.relations, [record])
  const group = page.getByRole('region', { name: '对象关系' })
  await group.getByText('待语义复核').waitFor()
  for (const [name, description] of [['林渡', '林渡 · 拥有 · 铜表'], ['铜表', '铜表 · 归…所有 · 林渡']]) {
    await group.getByRole('button', { name, exact: true }).click()
    await group.getByText(description, { exact: true }).waitFor()
    await group.getByText('开场 · 不展示表面').waitFor()
    await group.getByRole('button', { name: raw }).click()
    assert.deepEqual(await field('章节原文').evaluate(el => [el.selectionStart, el.selectionEnd]), [0, raw.length])
  }
  const chapter = await read()
  assert.deepEqual(chapter.understanding.relations, [record])
  assert.equal(chapter.understanding.events?.length ?? 0, 0)
} finally {
  await cleanup()
}
