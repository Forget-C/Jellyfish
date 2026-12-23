import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const lines = ['青年林渡跨过时间之门。', '老年林渡拄着手杖迎接年轻的自己。', '林渡转身。', '阿青从20到21岁，换职业、换装、短暂受伤，更换演员。']
const raw = lines.join('\n')
const identities = [{
  unit: 1, excerpt: '青年林渡', name: '林渡', attributes: { kind: 'person' }, reason: '同一人跨时相见',
  roles: [
    { name: '青年', scope: '穿越时', reason: '来自过去', unit: 1, excerpt: lines[0] },
    { name: '老年', scope: '迎接时', reason: '未来的自己', unit: 2, excerpt: lines[1], traits: ['手杖'] },
  ],
  role_questions: [{ unit: 3, excerpt: lines[2], reason: '转身者阶段不明' }],
}, { unit: 4, excerpt: '阿青', name: '阿青', attributes: { kind: 'person' }, reason: '连续经历' }]
const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'chapter-roles-', port: 15116, apiPort: 18116,
  env: { JELLYFISH_SOURCE_AGENT: '1', CANVAS_BROWSER_ANALYSIS: JSON.stringify({ identities }) },
})
try {
  const page = await device()
  const { send } = storyboardRequests(page)
  const resources = () => Promise.all(['actor', 'character', 'scene', 'prop', 'costume'].map(kind =>
    send(studio + '/entities/' + kind + '?project_id=canvas-project')))
  const before = await resources()
  const button = name => page.getByRole('button', { name, exact: true })
  await page.goto(origin + '/projects/canvas-project?tab=chapters')
  await button(/新建章节/).click()
  await page.getByRole('radio', { name: '已有章节内容' }).check()
  await page.getByRole('textbox', { name: '章节名称', exact: true }).fill('初判短章')
  await page.getByRole('textbox', { name: '章节原文', exact: true }).fill(raw)
  await button('分析设置').click()
  await button('仅全文身份').click({ timeout: 5000 })
  await button('自动身份 2').click({ timeout: 12000 })
  await page.getByText(/青年.*穿越时.*青年林渡跨过.*来自过去/).first().waitFor({ timeout: 3000 })
  await page.getByText(/老年.*迎接时.*手杖.*老年林渡.*未来的自己/).waitFor()
  await page.getByText(/林渡转身.*转身者阶段不明/).waitFor()
  assert.equal(await page.locator('article').filter({ hasText: '阿青' }).locator('section').count(), 0)
  await button('关闭清单').click()
  const controls = await (await page.request.get(api + '/test/runtime-controls')).json()
  assert.equal(controls.analysis_calls.length, 1)
  assert.deepEqual(JSON.parse(controls.analysis_calls[0]).units.map(row => row.text), raw.split('\n'))
  const created = page.waitForResponse(r => r.url().endsWith('/chapters') && r.request().method() === 'POST')
  await button('创建并继续').click()
  const response = await (await created).json()
  assert.ok(response.data, JSON.stringify(response))
  const chapter = response.data
  const saved = await send(studio + '/chapters/' + chapter.id)
  assert.equal(saved.understanding.identity_reading.identities[0].source, 'automatic')
  const [lin, qing] = saved.understanding.identity_reading.identities
  assert.equal(new Set(lin.roles.map(role => role.id)).size, 2)
  assert.deepEqual(lin.roles.map(role => role.traits), [[], ['手杖']])
  assert.equal(lin.role_questions[0].start, Array.from(raw.slice(0, raw.indexOf(lines[2]))).length)
  assert.equal(qing.roles.length, 0)
  assert.equal(saved.source_identities.length, 0)
  await page.goto(origin + '/projects/canvas-project?tab=chapters')
  await button(/初判短章 · 编辑章节/).click()
  await button('自动身份 2').click({ timeout: 5000 })
  await page.getByText(/老年.*迎接时.*手杖.*老年林渡.*未来的自己/).waitFor()
  assert.deepEqual(await resources(), before)
} finally {
  await cleanup()
}
