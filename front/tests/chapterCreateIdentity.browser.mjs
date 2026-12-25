import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'chapter-identity-create-', port: 35825, apiPort: 38825,
})
try {
  const page = await device()
  page.setDefaultTimeout(7000)
  const { send } = storyboardRequests(page, api + '/test/runtime-controls')
  const project_id = 'canvas-project'
  const story = '/projects/' + project_id
  const people = studio + story + '/story-identities'
  const chapters = studio + '/chapters'
  const id = crypto.randomUUID()
  const path = chapters + '/' + id
  const raw_text = '林先生遇到路人。大家叫他老林。'
  const source_identities = ['林先生', '路人'].map((excerpt, index) => ({
    name: excerpt, id: 'local-' + index, source: 'manual', mentioned_only: false,
    start: raw_text.indexOf(excerpt), end: raw_text.indexOf(excerpt) + excerpt.length, excerpt,
  }))
  const start = raw_text.indexOf('老林')
  source_identities[0].aliases = [{ start, end: start + 2, excerpt: '老林', conditions: '晚班' }]
  source_identities[0].attributes = { kind: 'person', origin: '宁波', occupations: ['司机', '教师'] }
  await send(chapters, { id, project_id, index: 1, title: '车间', raw_text, source_identities })
  const before = await send(path)
  const button = name => page.getByRole('button', { name, exact: true })
  await page.goto(origin + story + '?tab=chapters')
  await button(/车间 · 编辑章节/).click()
  await button('故事理解').click()
  await button('新建项目身份').click()
  const proposals = path + '/identity-proposals'
  const post = data => page.request.post(proposals + '?project_id=' + project_id, { data })
  const [first] = await send(proposals)
  assert.equal((await post({ token: first.token, selected: [1, 1] })).status(), 422)
  assert.equal((await post({ token: first.token, selected: [-1] })).status(), 422)
  const dialog = page.getByRole('dialog', { name: '新建项目身份' })
  const expand = () => dialog.getByRole('button', { name: '查看明细' }).click()
  await page.setViewportSize({ width: 390, height: 700 })
  const step = dialog.getByRole('button', { name: '逐项核对' })
  await step.press('Enter')
  await dialog.getByRole('checkbox', { name: /新建身份/ }).first().check()
  await dialog.getByRole('button', { name: '下一项' }).press('Enter')
  await dialog.getByRole('button', { name: '返回总览' }).press('Enter')
  assert.ok(await step.evaluate(el => document.activeElement === el))
  await expand()
  assert.equal(await dialog.getByRole('checkbox', { checked: true }).count(), 1)
  await page.setViewportSize({ width: 1280, height: 800 })
  await dialog.getByText(/林先生.*人物/).first().waitFor()
  const personChoice = dialog.getByRole('checkbox', { name: /新建身份 · 林先生/ })
  await personChoice.check()
  await dialog.getByRole('checkbox', { name: /老林.*晚班/ }).check()
  await personChoice.uncheck()
  await personChoice.check()
  assert.ok(!await dialog.getByRole('checkbox', { name: /老林.*晚班/ }).isChecked())
  await dialog.getByRole('checkbox', { name: /老林.*晚班/ }).check()
  await dialog.getByRole('checkbox', { name: /宁波/ }).check()
  await dialog.getByRole('checkbox', { name: /司机/ }).check()
  assert.equal((await send(people)).items.length, 0)
  await dialog.getByRole('button', { name: '确认新建并关联' }).click()
  await dialog.getByText(/已新建并关联/).waitFor()
  const [created] = (await send(people)).items
  assert.equal((await send(people)).items.length, 1)
  assert.deepEqual(created.attributes, { display_name: '林先生', kind: 'person', aliases: ['老林'], origin: '宁波', occupations: ['司机'] })
  const saved = await send(path)
  assert.deepEqual(saved.source_identities, before.source_identities)
  assert.deepEqual(saved.source_mentions, before.source_mentions)
  assert.equal(saved.raw_text, raw_text)
  assert.deepEqual(saved.understanding.project_matches.map(row => [row.owner, row.project_identity_id]), [['local-0', created.id]])
  const report = await send(studio + story + '/story-evidence/identity/' + created.id)
  assert.ok(report.items.every(row => row.origin === 'chapter'))
  assert.equal(Object.keys(report.citations).length, report.items.length)
  await page.goto(origin + story + '?tab=story')
  await button(/林先生/).first().click()
  await page.getByText('身份事实依据', { exact: true }).click()
  await page.getByLabel('核对事实').selectOption(report.items.find(f => f.field === 'aliases').id)
  await page.locator('.story-evidence summary.story-source').first().click()
  await page.getByText(/第 1 章.*大家叫他老林/).waitFor()
  assert.equal((await post({ token: first.token, selected: [] })).status(), 409)
  const secondId = crypto.randomUUID()
  const second = chapters + '/' + secondId
  const other = { ...source_identities[0], aliases: [], attributes: { kind: 'person', origin: '杭州', occupations: ['教师', '记者'] } }
  await send(chapters, { id: secondId, project_id, index: 2, title: '学校', raw_text, source_identities: [other] })
  const preview = changes => send(second + '/identity-preview', { role_changes: { edits: {}, ...changes } })
  const [owner] = (await preview({ selections: [] })).evidence
  const changes = { edits: {}, project_matches: { [owner.key]: created.id } }
  const { confirmation } = await preview(changes)
  await send(second, { role_changes: { ...changes, confirmation } }, 'PATCH')
  const diffs = await send(second + '/project-differences')
  const adopt = token => page.request.post(second + '/suggestion-decisions?project_id=' + project_id,
    { data: { token, action: '采用属性', reason: '核对第二章' } })
  assert.equal((await adopt(diffs.find(row => row.value === '杭州').token)).status(), 409)
  await page.goto(origin + story + '?tab=chapters')
  await button(/学校 · 编辑章节/).click()
  await button('故事理解').click()
  await button('查看差异 · 3').click()
  const review = page.getByRole('dialog', { name: '项目资料核对' })
  await review.getByRole('button', { name: '查看明细' }).click()
  await review.getByRole('button', { name: '采用属性' }).first().click()
  const decide = page.getByRole('dialog', { name: '采用属性' })
  await decide.getByRole('textbox').fill('第二章任教')
  await decide.getByRole('button', { name: '确认决定' }).click()
  await decide.waitFor({ state: 'hidden' })
  const [updated] = (await send(people)).items
  assert.equal(updated.attributes.origin, '宁波')
  assert.deepEqual(updated.attributes.occupations, ['司机', '教师'])
  const thirdId = crypto.randomUUID()
  const third = chapters + '/' + thirdId
  await send(chapters, { id: thirdId, project_id, index: 3, title: '同名', raw_text, source_identities: [
    { ...other, attributes: { kind: null } },
  ] })
  const [unknown] = await send(third + '/identity-proposals')
  assert.equal(unknown.kind, null)
  const target = await send(third + '/identity-proposals?project_id=' + project_id, { token: unknown.token, selected: [] })
  assert.notEqual(target, created.id)
  assert.equal((await send(third)).understanding.project_matches[0].project_identity_id, target)
  const both = (await send(people)).items
  assert.equal(both.length, 2)
  assert.ok(both.every(row => row.attributes.display_name === '林先生'))
  assert.equal(both.find(row => row.id === target).attributes.kind, null)
  other.attributes.occupations = ['记者']
  const update = { source_identities: [other] }
  const impact = await send(second + '/source-preview', update)
  assert.deepEqual(impact.items.map(row => row.value), ['教师'])
  await send(second, { ...update, source_choice: { token: impact.token, settings: [] } }, 'PATCH')
  const revised = await send(studio + story + '/story-evidence/identity/' + created.id)
  assert.deepEqual(revised.items.filter(row => row.pending).map(row => row.value), ['教师'])
} finally {
  await cleanup()
}
