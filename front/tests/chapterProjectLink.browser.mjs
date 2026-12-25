import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const { studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'chapter-project-link-', port: 35814, apiPort: 38814,
})
try {
  const page = await device()
  page.setDefaultTimeout(9000)
  const { send } = storyboardRequests(page)
  const project_id = 'canvas-project'
  const story = '/projects/' + project_id
  const people = studio + story + '/story-identities'
  const chapters = studio + '/chapters'
  const write = (url, identification, person) => send(url, {
    request_id: crypto.randomUUID(), expected_revision: person?.revision ?? 0, identity_id: person?.id,
    attributes: { display_name: person ? '林渡' : '林先生', kind: 'person', identification },
  })
  const engineer = await write(people, '车间工程师')
  await write(people, '急诊医生')
  const project = await device()
  await project.goto(origin + story + '?tab=story')
  await project.getByText(/车间工程师/).first().waitFor()
  await project.getByText(/急诊医生/).first().waitFor()
  const initial = await send(people)
  const button = name => page.getByRole('button', { name, exact: true })
  const dialog = page.getByRole('dialog', { name: '确认本章' })
  async function open(title, name) {
    await page.goto(origin + story + '?tab=chapters')
    await button(new RegExp(title + ' · 编辑章节')).click()
    await button('故事理解').click()
    await button('故事身份').click()
    await button('确认本章').click()
    const card = dialog.getByRole('article').filter({ has: page.getByRole('checkbox', { name: new RegExp('身份.*' + name) }) })
    await card.getByText('查看明细').click()
    return card
  }
  async function choose(card) {
    await card.getByRole('button', { name: '查找项目身份' }).click()
    await card.getByText(/急诊医生/).first().waitFor()
    await card.getByRole('radio', { name: /车间工程师/ }).check()
    await card.getByRole('button', { name: '确认关联到草稿' }).click()
  }
  const rows = []
  for (const [index, name] of ['林先生', '林工'].entries()) {
    const title = index ? '晚班' : '早班'
    const raw_text = name + '遇到路人。'
    const source_identities = [name, '路人'].map((excerpt, i) => ({
      name: excerpt, id: 'local-' + i, source: 'manual', mentioned_only: false,
      start: raw_text.indexOf(excerpt), end: raw_text.indexOf(excerpt) + excerpt.length, excerpt,
    }))
    const id = crypto.randomUUID()
    await send(chapters, { id, project_id, index: index + 1, title, raw_text, source_identities })
    const path = chapters + '/' + id
    const card = await open(title, name)
    await card.getByText(/未关联/).first().waitFor()
    await choose(card)
    await button('撤销待保存关联').waitFor()
    assert.ok(!(await send(path)).understanding.project_matches)
    await button('保存').click()
    await page.getByText('章节已保存').waitFor()
    const saved = await send(path)
    assert.equal(saved.raw_text, raw_text)
    assert.deepEqual(saved.understanding.project_matches.map(r => [r.owner, r.project_identity_id, r.excerpt]),
      [['local-0', engineer.id, name]])
    assert.ok(!saved.understanding.confirmations?.length)
    rows.push({ name, title, path })
  }
  assert.deepEqual(await send(people), initial)
  const { path, title } = rows[0]
  const local = await open(title, '路人')
  await local.getByRole('checkbox', { name: /身份.*路人/ }).check()
  await button('确认所选到草稿').click()
  await button('保存').click()
  await page.getByText('章节已保存').waitFor()
  const confirmed = (await send(path)).understanding
  assert.deepEqual(confirmed.confirmations.map(r => r.owner), ['local-1'])
  assert.deepEqual(confirmed.project_matches.map(r => r.owner), ['local-0'])
  const independent = await open(title, '路人')
  await independent.getByText(/项目更新.*未关联/).waitFor()
  await choose(independent)
  await dialog.getByText(/请先核对是否应合并/).waitFor()
  const other = crypto.randomUUID()
  await send(studio + '/projects', { id: other, name: '另一项目', style: '真人都市' })
  const foreign = await write(studio + '/projects/' + other + '/story-identities', '异地工程师')
  const preview = role_changes => send(path + '/identity-preview', { role_changes: { edits: {}, ...role_changes } })
  const [linked, free] = (await preview({ selections: [] })).evidence
  await assert.rejects(preview({ project_matches: { [free.key]: foreign.id } }), /404/)
  await assert.rejects(preview({ project_matches: { [linked.key]: engineer.id } }), /422/)
  await assert.rejects(send(path, { project_id: other, role_changes: { edits: {}, project_matches: { [free.key]: foreign.id } } }, 'PATCH'), /422/)
  await write(people, '车间工程师', engineer)
  await project.reload()
  await project.getByText('林渡', { exact: true }).first().waitFor()
  for (const item of rows) {
    const detail = await open(item.title, item.name)
    await detail.getByRole('button', { name: '查看关联身份' }).click()
    await detail.getByText(/林渡/).first().waitFor()
    await detail.getByText(new RegExp('「' + item.name + '」')).first().waitFor()
    const current = await send(item.path)
    assert.equal(current.project_id, project_id)
    assert.deepEqual(current.understanding.project_matches.map(m => m.project_identity_id), [engineer.id])
  }
  console.log(rows)
} finally { await cleanup() }
