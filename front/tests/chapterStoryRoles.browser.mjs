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
  prefix: 'chapter-roles-', port: 15117, apiPort: 18117,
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
  await button('关闭清单').click()
  await button('故事角色').click({ timeout: 3000 })
  const dialog = page.getByRole('dialog', { name: '故事角色', exact: true })
  const field = name => dialog.getByRole('textbox', { name, exact: true })
  await button('编辑青年').click()
  await field('角色名称').fill('青年时的林渡')
  await button('预览影响').click()
  await dialog.getByText(/林渡转身.*待核对/).waitFor({ timeout: 4000 })
  await button('取消预览').click()
  await button('编辑青年').click()
  await field('角色名称').fill('青年时的林渡')
  await button('预览影响').click()
  await button('确认到草稿').click()
  await button('细化阿青').click()
  await field('角色名称').fill('初入行')
  await field('阶段描述').fill('初次工作')
  await field('适用剧情范围').fill('换职业前')
  await field('阶段特征').fill('20')
  await button('预览影响').click()
  await dialog.getByText(/特征.*出处/).waitFor({ timeout: 3000 })
  await field('角色出处').fill('阿青从20到21岁')
  await button('新增阶段').click()
  await field('角色名称').last().fill('转行后')
  await field('阶段描述').last().fill('已转行')
  await field('适用剧情范围').last().fill('换职业后')
  await field('角色出处').last().fill('换职业')
  await button('预览影响').click()
  await dialog.getByText(/阿青.*初入行/).first().waitFor({ timeout: 4000 })
  await button('确认到草稿').click()
  await button('关闭角色').click()
  await button('保存').click()
  await page.getByText('章节已保存').waitFor({ timeout: 5000 })
  const updated = await send(studio + '/chapters/' + chapter.id)
  assert.deepEqual(updated.understanding.identity_reading, saved.understanding.identity_reading)
  assert.equal(updated.raw_text, raw)
  assert.deepEqual(updated.manual_decisions, saved.manual_decisions)
  const overrides = updated.understanding.story_roles
  assert.equal(overrides[lin.id].roles[0].id, lin.roles[0].id)
  assert.equal(overrides[lin.id].roles[0].name, '青年时的林渡')
  assert.deepEqual(overrides[qing.id].roles.map(r => r.traits), [['20'], []])
  assert.equal(overrides[qing.id].links[0].role_id, overrides[qing.id].roles[0].id)
  await page.goto(origin + '/projects/canvas-project?tab=chapters')
  await button(/初判短章 · 编辑章节/).click()
  await button('故事角色').click()
  await button('编辑青年时的林渡').waitFor()
  await button('编辑转行后').waitFor()
  assert.equal((await (await page.request.get(api + '/test/runtime-controls')).json()).analysis_calls.length, 1)
  assert.deepEqual(await resources(), before)
} finally {
  await cleanup()
}
