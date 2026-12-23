import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const raw = '2024年1月1日阿旧误认林渡拥有眼镜。'
const identities = ['林渡', '眼镜', '阿旧'].map((name, index) => ({
  unit: 1, name, excerpt: ['林渡拥有','拥有眼镜','阿旧误认'][index], attributes: { kind: index === 1 ? 'object' : 'person' }, reason: '直接出现',
}))
const references = identities.map(({ name }, index) => ({
  excerpt: name, occurrence: 1, role: '行动者', targets: [index], certainty: '已确定', reason: '原名', evidence: [identities[index].excerpt],
}))
const quote = excerpt => ({ start: raw.indexOf(excerpt), excerpt })
const when = '2024年1月1日'
const events = [{
  ...quote(raw), action: '误认', nature: '实际发生', layer: '现实', story_time: when, audience: '可见',
  participants: identities.map(({ name }, identity_id) => ({
    ...quote(name), identity_id, role: ['认知中的物主', '认知中的物件', '认知者'][identity_id],
  })),
  cognition: { ...quote('林渡拥有眼镜'), stance: '误认', when, scope: '现实', basis: quote('误认') },
}]
const relations = [{ ...quote(raw), source: 0, target: 1, code: 'owns', scope: '现实', period: { change: 'observed', when } }]
const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'chapter-ownership-', port: 15332, apiPort: 18332,
  env: { JELLYFISH_SOURCE_AGENT: '1', CANVAS_BROWSER_ANALYSIS: JSON.stringify({ identities }),
    CANVAS_BROWSER_CLASSIFICATIONS: JSON.stringify({ classifications: [{ excerpt: raw, category: '剧情正文' }] }),
    CANVAS_BROWSER_REFERENCES: JSON.stringify(references), CANVAS_BROWSER_FACTS: JSON.stringify({ events }),
    CANVAS_BROWSER_RECHECK_FACTS: JSON.stringify({ relations }),
  },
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
  await button('自动身份 ' + identities.length).waitFor()
  await analyze('逐处指代')
  const thought = await analyze('分析剧情事实')
  assert.equal(thought.goal.complete, false)
  assert.equal(thought.stages[0].questions[0].need, '核实真实归属')
  assert.equal((await read()).understanding.relations?.length ?? 0, 0)
  const facts = await analyze('分析剧情事实')
  assert.equal(facts.goal.complete, false)
  const [record] = facts.relations
  assert.deepEqual([record.source, record.target], people.slice(0, 2).map(item => item.id))
  assert.deepEqual((await read()).understanding.relations, facts.relations)
  assert.deepEqual((await analyze('分析剧情事实')).relations, facts.relations)
  await button('保存').and(page.locator(':enabled')).click()
  await page.getByText('章节已保存').waitFor()
  await open()
  await button('故事身份').click()
  assert.deepEqual((await read()).understanding.relations, facts.relations)
  const group = page.getByRole('region', { name: '对象关系' })
  const { understanding } = await read()
  assert.equal(understanding.events[0].cognition.truth, false)
  assert.equal(understanding.relations.length, 1)
  assert.equal(record.pending_review, true)
  assert.equal(record.review_reason, 'mistaken_ownership')
  await group.getByText('与误认冲突').waitFor()
  await group.getByRole('button', { name: '林渡拥有眼镜', exact: true }).click()
  assert.deepEqual(await field('章节原文').evaluate(el => [el.selectionStart, el.selectionEnd]), [13, 19])
} finally {
  await cleanup()
}
