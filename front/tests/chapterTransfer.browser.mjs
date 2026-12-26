import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
import { analyzeChapter, enterUnderstanding } from './chapter-entry.mjs'
import { scriptPlan, verifyScript } from './script-facts.mjs'

const lines = ['林渡把工程师的眼镜递给阿旧，阿旧接住了。', '阿旧听见澄清，但没听懂。', '阿旧又听见澄清，这回听懂了，却不相信眼镜属于工程师。', '阿旧终于听清并接受了眼镜属于工程师。']
const raw = lines.join('')
const identities = ['林渡', '工程师', '眼镜', '阿旧'].map((name, i) => ({
  unit: 1, name, excerpt: ['林渡把', '工程师的', '的眼镜', '给阿旧'][i], attributes: { kind: i === 2 ? 'object' : 'person' }, reason: '直接出现',
}))
const references = identities.flatMap(({ name }, i) => Array.from(raw.matchAll(new RegExp(name, 'g')), (_, n) => ({
  excerpt: name, occurrence: n + 1, targets: [i], certainty: '已确定', role: '提及', reason: '原名', evidence: [identities[i].excerpt],
})))
const at = (i, excerpt) => ({ start: raw.indexOf(excerpt, raw.indexOf(lines[i])), excerpt })
const event = (i, action, role) => ({
  ...at(i, lines[i]), action, nature: '实际发生', layer: '现实', story_time: '待定', audience: '可见',
  participants: [{ ...at(i, '阿旧'), identity_id: 3, role }],
})
const events = [{
  ...event(0, '递给', '接收方'),
  transfer: { giver: 0, item: 7, recipient: 11 }, outcome: at(0, '阿旧接住了'),
  participants: identities.map(({ name }, identity_id) => ({
    ...at(0, name), identity_id, role: ['递交者', '仅关联', '被递交物', '接收方'][identity_id],
  })),
}]
for (const [i, action] of [[1, '听见'], [2, '听懂'], [3, '听清']]) {
  events.push({ ...event(i, action, '听者'), reception: {
    ...at(i, i === 3 ? '眼镜属于工程师' : '澄清'), channel: '直接', basis: at(i, i === 2 ? '听见' : action),
    ...(i === 2 && { understanding: at(i, '听懂') }),
  } })
  if (i > 1) events.push({ ...event(i, i === 2 ? '不相信' : '接受', '认知者'), cognition: {
    ...at(i, '眼镜属于工程师'), scope: '现实', stance: i === 2 ? '不相信' : '相信', basis: at(i, i === 2 ? '不相信' : '接受'),
  } })
}
const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 's07-transfer-', port: 16726, apiPort: 19726,
  env: { JELLYFISH_SOURCE_AGENT: '1', CANVAS_BROWSER_ANALYSIS: JSON.stringify({ identities }),
    CANVAS_BROWSER_REFERENCES: JSON.stringify(references), CANVAS_BROWSER_FACTS: JSON.stringify({ events }),
    CANVAS_BROWSER_CLASSIFICATIONS: JSON.stringify({ classifications: lines.map(excerpt => ({ excerpt, category: '剧情正文' })) }),
    CANVAS_BROWSER_NOVEL: JSON.stringify({ [raw]: scriptPlan(raw) }) },
})
try {
  const page = await device()
  const { send } = storyboardRequests(page)
  const button = name => page.getByRole('button', { name, exact: true })
  const url = origin + '/projects/canvas-project?tab=chapters'
  const { id, open } = await enterUnderstanding({ page, url, index: 2, title: '交接', raw })
  const path = studio + '/chapters/' + id
  const analyze = name => analyzeChapter(page, { id, api, send }, name)
  await button('内容分类').click()
  await analyze('仅内容分类')
  await button('故事身份').click()
  await analyze('仅全文身份')
  await analyze('逐处指代')
  const result = await analyze('分析剧情事实')
  assert.ok(result.stages[0].questions.some(q => q.need === '归属限定'))
  assert.deepEqual(result.events.map(e => e.cognition?.stance ?? e.action), ['递给', '听见', '听懂', '不相信', '听清', '相信'])
  assert.equal(result.events[1].reception.understanding, undefined)
  assert.equal(result.events[2].reception.understanding.excerpt, '听懂')
  await button('保存').click()
  await page.getByText('章节已保存').waitFor()
  await open()
  await button('剧本').click()
  await button('生成剧本').click()
  await verifyScript(page, api, path, await send(path), send)
  const { conversion } = (await send(path)).structured_script
  assert.deepEqual(conversion.relations, [])
  assert.ok(conversion.fact_waits.some(row => row.fact.need === '归属限定'))
} finally {
  await cleanup()
}
