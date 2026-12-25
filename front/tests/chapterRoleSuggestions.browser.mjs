import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'chapter-role-suggestions-', port: 35827, apiPort: 38827,
})
try {
  const page = await device()
  page.setDefaultTimeout(9000)
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const analysis = []
  page.on('request', request => {
    if (request.url().includes('/analysis/tasks')) analysis.push(request.url())
  })
  const project_id = 'canvas-project'
  const story = '/projects/' + project_id
  const people = studio + story + '/story-identities'
  const chapters = studio + '/chapters'
  const engineer = await send(people, {
    request_id: crypto.randomUUID(), expected_revision: 0,
    attributes: { display_name: '林先生', kind: 'person', identification: '车间工程师' },
  })
  const initial = await send(people)
  const button = name => page.getByRole('button', { name, exact: true })
  const rows = []
  for (const [index, name] of ['林先生', '林先生'].entries()) {
    const title = index ? '晚班' : '早班'
    const raw_text = name + '遇到路人。短发青年站在白须手杖老年身前，临时披着雨衣。'
    const source_identities = [name, '路人'].map((excerpt, i) => ({
      name: excerpt, id: 'local-' + i, source: 'manual', mentioned_only: false,
      start: raw_text.indexOf(excerpt), end: raw_text.indexOf(excerpt) + excerpt.length, excerpt,
    }))
    const id = crypto.randomUUID()
    await send(chapters, { id, project_id, index: index + 1, title, raw_text, source_identities })
    const path = chapters + '/' + id
    const preview = changes => send(path + '/identity-preview', { role_changes: { edits: {}, ...changes } })
    const [local] = (await preview({ selections: [] })).evidence
    const changes = { edits: {}, project_matches: { [local.key]: engineer.id } }
    const { confirmation } = await preview(changes)
    await send(path, { role_changes: { ...changes, confirmation } }, 'PATCH')
    rows.push({ name, title, path })
  }
  assert.deepEqual(await send(people), initial)
  const early = await send(rows[0].path)
  const { path } = rows[1]
  const { raw_text } = await send(path)
  const roles = ['短发青年', '白须手杖老年'].map((excerpt, i) => ({
    id: 'stage-' + i, name: excerpt.slice(-2), traits: [excerpt.slice(0, 2)],
    start: raw_text.indexOf(excerpt), end: raw_text.indexOf(excerpt) + excerpt.length,
    excerpt, scope: i ? '重逢' : '初遇', reason: '回忆中的两个阶段',
  }))
  const preview = body => send(path + '/identity-preview', { role_changes: body })
  const save = async changes => {
    const { confirmation } = await preview(changes)
    await send(path, { role_changes: { ...changes, confirmation } }, 'PATCH')
  }
  await save({ edits: { 'local-0': roles } })
  const stages = async () => (await send(path + '/project-differences')).filter(row => row.field === 'role')
  const first = await stages()
  assert.deepEqual(first.map(item => item.value), ['青年', '老年'])
  await page.goto(origin + story + '?tab=chapters')
  await button(/晚班 · 编辑章节/).click()
  await button('故事理解').click()
  await button(/查看差异/).click()
  const review = page.getByRole('dialog', { name: '项目资料核对' })
  await review.getByRole('button', { name: '查看明细' }).click()
  const adopt = async (name, action) => {
    const item = review.getByRole('article').filter({ hasText: name })
    await item.getByRole('button', { name: action }).click()
    const modal = page.getByRole('dialog', { name: action })
    await modal.getByText(/早班.*阶段未定/).waitFor()
    await modal.getByRole('textbox', { name: '决定理由' }).fill('仅使用本章明确阶段')
    await modal.getByRole('button', { name: '确认决定' }).click()
    await modal.waitFor({ state: 'hidden' })
  }
  await adopt('短发青年', '新建故事角色')
  const read = () => send(people + '/' + engineer.id)
  const young = await read()
  assert.equal(young.roles.length, 1)
  assert.deepEqual(young.roles[0].traits, ['短发'])
  assert.equal(young.roles[0].plot_scope, '初遇')
  assert.match(young.roles[0].evidence, /第2章/)
  const decide = (item, action) => send(path + '/suggestion-decisions?project_id=' + project_id,
    { action, token: item.token, reason: '核对' })
  await assert.rejects(decide(first[1], '新建故事角色'), /409/)
  await page.goto(origin + story + '?tab=story')
  await button('章节建议').click()
  await adopt('白须手杖老年', '新建故事角色')
  const both = await read()
  assert.deepEqual(both.roles.map(r => [r.stage, r.traits]), [['青年', ['短发']], ['老年', ['白须']]])
  assert.deepEqual((await send(rows[0].path)).understanding, early.understanding)
  const candidate = (await preview({ edits: {}, selections: [] })).evidence.find(row => row.role_id === 'stage-1')
  const other = await send(people, {
    request_id: crypto.randomUUID(), expected_revision: 0,
    attributes: { display_name: '林先生', kind: 'person', identification: '急诊医生' },
    role: { name: '老年', stage: '老年', plot_scope: '重逢', evidence: '医生家史', confirmation: 'confirmed' },
  })
  const connect = id => ({ edits: {}, project_matches: { [candidate.key]: id } })
  await assert.rejects(preview(connect(other.roles[0].id)), /422/)
  await save(connect(both.roles[1].id))
  await save({ edits: { 'local-0': [{ ...roles[1], traits: ['白须', '手杖'] }] } })
  const pending = (await stages()).find(item => item.value === '老年')
  assert.equal(pending.kind, '补充')
  await assert.rejects(decide(pending, '新建故事角色'), /409/)
  await page.reload()
  await button('章节建议').click()
  await adopt('白须手杖老年', '更新故事角色')
  const updated = await read()
  assert.deepEqual(updated.roles[0], both.roles[0])
  assert.deepEqual(updated.roles[1].traits, ['白须', '手杖'])
  assert.equal(updated.roles[1].id, both.roles[1].id)
  assert.ok(updated.roles[1].evidence.startsWith(both.roles[1].evidence))
  assert.deepEqual((await send(rows[0].path)).understanding, early.understanding)
  assert.deepEqual((await send(path)).raw_text, raw_text)
  assert.deepEqual(await send(people + '/' + other.id), other)
  assert.deepEqual(analysis, [])
  console.log({ path, stages: updated.roles })
} finally { await cleanup() }
