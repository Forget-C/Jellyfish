import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'chapter-project-differences-', port: 35818, apiPort: 38818,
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
  for (const [index, name] of ['林先生', '林工'].entries()) {
    const title = index ? '晚班' : '早班'
    const raw_text = name + '遇到路人。大家都叫他老林。'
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
  for (const [index, { path, title }] of rows.entries()) {
    const items = await send(path + '/project-differences')
    assert.deepEqual(items.filter(row => row.kind !== '一致').map(row => row.value), index ? ['林工'] : [])
    await page.goto(origin + story + '?tab=chapters')
    await button(new RegExp(title + ' · 编辑章节')).click()
    await button('故事理解').click()
    const check = button('查看差异 · 1')
    if (index) {
      await check.click()
      const review = page.getByRole('dialog', { name: '项目资料核对' })
      await review.getByText(/补充/).first().waitFor()
      await review.getByText(/林工/).first().waitFor()
      assert.equal(await review.getByRole('textbox').first().inputValue(), '林先生')
    } else {
      await button('查看一致项').click()
      assert.equal(await check.count(), 0)
      await page.getByRole('dialog', { name: '项目资料核对' }).getByText(/一致/).first().waitFor()
    }
  }
  const path = rows[0].path
  const { source_identities } = await send(path)
  source_identities[0].attributes = { kind: 'person', identification: '车间主任', occupations: ['司机'], origin: '宁波' }
  await send(path, { source_identities }, 'PATCH')
  const differences = () => send(path + '/project-differences')
  const changed = await differences()
  assert.deepEqual(changed.filter(r => r.kind !== '一致').map(r => [r.value, r.kind]).sort(),
    [['司机', '新增'], ['宁波', '新增'], ['车间主任', '修正']])
  await send(path, { title: '早班工人' }, 'PATCH')
  assert.deepEqual(await differences(), changed)
  assert.deepEqual(await send(people), initial)
  const currentPerson = await send(people, {
    request_id: crypto.randomUUID(), expected_revision: engineer.revision, identity_id: engineer.id,
    attributes: { ...engineer.attributes, occupations: ['司机'], origin: '宁波' },
    statements: { occupations: ['denied'] },
  })
  const current = await differences()
  assert.equal(current.find(r => r.value === '司机').kind, '冲突')
  assert.ok(current.find(r => r.value === '司机').against.length)
  assert.equal(current.find(r => r.value === '宁波').kind, '一致')
  await page.goto(origin + story + '?tab=chapters')
  await button(/早班工人 · 编辑章节/).click()
  await button('故事理解').click()
  await button('查看差异 · 2').click()
  const review = page.getByRole('dialog', { name: '项目资料核对' })
  await review.getByRole('button', { name: '逐项核对' }).click()
  await review.getByText(/本章出处/).first().waitFor()
  await review.getByRole('button', { name: '下一项' }).click()
  await review.getByText(/影响/).first().waitFor()
  source_identities[0].aliases = [{ start: 13, end: 15, excerpt: '老林', conditions: '夜班' }]
  await send(path, { source_identities }, 'PATCH')
  const alias = (await differences()).find(r => r.value === '老林')
  assert.equal(alias.conditions.note, '夜班')
  assert.equal(alias.kind, '补充')
  await page.goto(origin + story + '?tab=chapters')
  await button(/早班工人 · 编辑章节/).click()
  await button('故事理解').click()
  await button('查看差异 · 3').click()
  await review.getByRole('button', { name: '查看明细' }).click()
  await review.getByText(/夜班/).first().waitFor()
  await send(people, {
    request_id: crypto.randomUUID(), expected_revision: currentPerson.revision, identity_id: currentPerson.id,
    attributes: { ...currentPerson.attributes, aliases: ['老林'] }, statements: currentPerson.statements,
    alias_conditions: [{ note: '夜班' }],
  })
  assert.equal((await differences()).find(r => r.value === '老林').kind, '追加出处')
  await review.getByRole('button', { name: /Close|关闭/ }).click()
  await button(/查看差异/).click()
  await review.locator('summary').click()
  await review.getByText(/追加出处/).first().waitFor()
  assert.deepEqual(analysis, [])
  assert.deepEqual((await send(controls)).analysis_calls ?? [], [])
} finally { await cleanup() }
