import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
import { enterUnderstanding } from './chapter-entry.mjs'

const raw = '林渡把工程师的眼镜递给阿旧。'
const identities = ['林渡', '工程师', '眼镜', '阿旧'].map((name, i) => ({
  unit: 1, name, excerpt: name, attributes: { kind: i === 2 ? 'object' : 'person' }, reason: '直接出现',
}))
const events = [{
  start: 0, excerpt: raw, action: '递给', nature: '实际发生', layer: '现实', story_time: '待定', audience: '可见',
  transfer: { giver: 0, item: 7, recipient: 11 }, outcome: { start: 9, excerpt: '递给阿旧' },
  participants: identities.map(({ name }, identity_id) => ({
    start: raw.indexOf(name), excerpt: name, identity_id, role: ['递交者', '仅关联', '被递交物', '接收方'][identity_id],
  })),
}]
const claim = { start: 0, excerpt: raw, source: 1, target: 2, code: 'owns', scope: '现实' }
const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'chapter-owner-gap-', port: 15415, apiPort: 18415,
  env: { JELLYFISH_SOURCE_AGENT: '1', CANVAS_BROWSER_ANALYSIS: JSON.stringify({ identities }),
    CANVAS_BROWSER_CLASSIFICATIONS: JSON.stringify({ classifications: [{ excerpt: raw, category: '剧情正文' }] }),
    CANVAS_BROWSER_FACTS: JSON.stringify({ events }),
    CANVAS_BROWSER_RECHECK_FACTS: JSON.stringify({ events, relations: [claim] }),
    CANVAS_BROWSER_OWNER_REVIEW: JSON.stringify({ findings: [
      { claim, kind: '客观归属', reason: '原文直接说明工程师的眼镜', counter: [] },
    ] }),
  },
})
try {
  const page = await device()
  const { send } = storyboardRequests(page)
  const button = name => page.getByRole('button', { name, exact: true })
  const url = origin + '/projects/canvas-project?tab=chapters'
  const { id, open } = await enterUnderstanding({ page, url, index: 2, title: '交接', raw })
  const read = async () => (await send(studio + '/chapters/' + id)).understanding
  const analyze = async name => {
    if (!await button(name).isVisible()) await button('分析设置').click()
    const receipt = page.waitForResponse(r => r.url().endsWith('/analysis/tasks'))
    await button(name).click()
    const task = (await (await receipt).json()).data.task_id
    await button('取消分析').waitFor({ state: 'hidden' })
    const result = await send(api + '/api/v1/film/tasks/' + task + '/result')
    assert.equal(result.status, 'succeeded', result.error)
    return result.result
  }
  await button('内容分类').click()
  await analyze('仅内容分类')
  await button('故事身份').click()
  const people = (await analyze('仅全文身份')).identity_reading.identities
  const first = await analyze('分析剧情事实')
  assert.ok(first.stages[0].questions.some(q => q.need === '归属限定'), JSON.stringify(first.stages))
  assert.deepEqual((await read()).relations ?? [], [])
  assert.deepEqual(first.events[0].transfer, { ended: people[0].id, started: people[3].id, item: people[2].id })
  await button('待核对').click()
  const gap = page.getByRole('region', { name: '当前疑问' }).locator('summary').filter({ hasText: '工程师的眼镜 · 归属限定' })
  const status = page.getByLabel('核对状态')
  await status.selectOption({ label: '等待人工决定' })
  assert.equal(await gap.count(), 0)
  await status.selectOption({ label: '可继续补查' })
  await gap.click({ timeout: 5000 })
  assert.match(await gap.locator('..').innerText(), /剧情事实.*正向依据.*交接仍可使用/)
  await status.selectOption({ label: '全部疑问' })
  await analyze('分析剧情事实')
  await button('待核对').click()
  assert.equal(await gap.count(), 0)
  await button('保存').click()
  await page.getByText('章节已保存').waitFor()
  await open()
  await button('故事理解').click()
  await button('待核对').click()
  assert.equal(await gap.count(), 0)
  const saved = await read()
  assert.deepEqual(saved.events, first.events)
  assert.equal(saved.relations.length, 1)
  const [owner] = saved.relations
  assert.deepEqual([owner.source, owner.target, owner.code, !!owner.pending_review], [people[1].id, people[2].id, 'owns', false])
} finally {
  await cleanup()
}
