import assert from 'node:assert/strict'
import { assignActor } from './lookConfirmations.mjs'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const impact = process.argv.includes('--impact')
const { studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'chapter-project-link-', port: impact ? 35841 : 35816, apiPort: impact ? 38841 : 38816,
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
  const doctor = await write(people, '急诊医生')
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
  for (const [index, name] of ['林先生', '年轻的林工'].entries()) {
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
  const renamed = await write(people, '车间工程师', engineer)
  await project.reload()
  await project.getByText('林渡', { exact: true }).first().waitFor()
  for (const item of rows) {
    const detail = await open(item.title, item.name)
    await detail.getByRole('button', { name: '查看关联身份' }).click()
    await detail.getByText(/林渡/).first().waitFor()
    await detail.getByText('隐含默认角色').waitFor()
    await detail.getByText(new RegExp('「' + item.name + '」')).first().waitFor()
    const current = await send(item.path)
    assert.equal(current.project_id, project_id)
    assert.deepEqual(current.understanding.project_matches.map(m => m.project_identity_id), [engineer.id])
  }
  const addRole = (person, stage, traits) => send(people, {
    identity_id: person.id, expected_revision: person.revision, request_id: crypto.randomUUID(),
    attributes: person.attributes, role: { name: stage, stage, traits, plot_scope: '回忆',
      evidence: '林家手稿', confirmation: 'confirmed' },
  })
  const young = await addRole(renamed, '青年', ['短发'])
  const both = await addRole(young, '老年', ['白须'])
  const otherYoung = await addRole(doctor, '青年', [])
  const late = rows[1]
  const inspect = role_changes => send(late.path + '/identity-preview', { role_changes })
  const edits = { 'local-0': [{ id: 'young', name: '青年', scope: '初遇', reason: '年轻的林工',
    start: 0, end: late.name.length, excerpt: late.name }] }
  const plan = await inspect({ edits })
  await send(late.path, { role_changes: { edits, confirmation: plan.confirmation } }, 'PATCH')
  const role = (await inspect({ edits: {}, selections: [] })).evidence.find(row => row.kind === 'role')
  const match = id => inspect({ edits: {}, project_matches: { [role.key]: id } })
  await assert.rejects(match(otherYoung.roles[0].id), /422/)
  const selected = await match(young.roles[0].id)
  assert.equal(selected.evidence[0].project_role_id, young.roles[0].id)
  assert.equal(both.roles.length, 2)
  const stages = await open(title, '林先生')
  await stages.getByRole('button', { name: '查看关联身份' }).click()
  await stages.getByText('阶段未定').waitFor()
  assert.equal(await stages.getByText('隐含默认角色').count(), 0)
  const viewRole = async () => {
    await open(late.title, late.name)
    const item = dialog.getByRole('article').filter({ has: page.getByRole('checkbox', { name: /角色.*青年/ }) })
    await item.getByText('查看明细').click()
    await item.getByRole('button', { name: '查看关联身份' }).click()
    return item
  }
  const stage = await viewRole()
  await stage.getByRole('radio', { name: /老年.*白须/ }).waitFor()
  await stage.getByRole('radio', { name: /青年.*短发/ }).check()
  await stage.getByRole('button', { name: '确认角色关联到草稿' }).click()
  await button('撤销待保存关联').waitFor()
  assert.ok(!(await send(late.path)).understanding.project_matches[0].role_matches)
  await button('保存').click()
  await page.getByText('章节已保存').waitFor()
  const create = (kind, name) => send(studio + '/entities/' + kind, {
    id: crypto.randomUUID(), name, project_id,
  })
  const actor = await create('actor', '林凯')
  const portrait = { name: 'cast.png', mimeType: 'image/png', buffer: await project.screenshot() }
  const upload = await page.request.post(studio + '/files/upload', { multipart: { file: portrait } })
  assert.ok(upload.ok(), await upload.text())
  const file_id = (await upload.json()).data.id
  const photo = await send(studio + '/entities/actor/' + actor.id + '/images', { file_id, view_angle: 'FRONT' })
  for (const name of ['青年林渡', '老年林渡']) {
    const character = await create('character', name)
    const url = studio + '/entities/character/' + character.id
    await assignActor(send, url, actor.id)
    await send(url, { expected_references: [], references: [{ role: 'identity', source_kind: 'actor',
      source_id: actor.id, source_image_id: photo.id, file_id, view_angle: 'FRONT' }] }, 'PATCH')
    assert.equal((await send(url)).default_actor_id, actor.id)
  }
  const reopened = await viewRole()
  await reopened.getByText(/已关联故事角色.*青年.*短发/).waitFor()
  assert.equal(await reopened.getByText(/白须/).count(), 0)
  const identity = await open(late.title, late.name)
  await identity.getByRole('button', { name: '查看关联身份' }).click()
  await identity.getByText('请分别查看本章故事角色').waitFor()
  const link = (await send(late.path)).understanding.project_matches[0].role_matches[0]
  assert.deepEqual([link.project_role_id, link.excerpt, link.scope], [young.roles[0].id, late.name, '初遇'])
  await assert.rejects(match(both.roles[1].id), /422/)
  assert.deepEqual(await send(people + '/' + engineer.id), both)
  if (impact) {
    const canvas = await send(late.path + '/canvases?project_id=' + project_id + '&request_id=' + crypto.randomUUID(), undefined, 'POST')
    const impacts = chapters + '/project-impacts?project_id='
    assert.deepEqual(await send(impacts + project_id), [])
    await send(people, {
      identity_id: both.id, expected_revision: both.revision, request_id: crypto.randomUUID(),
      attributes: both.attributes, role: { id: link.project_role_id, name: '青年', stage: '青年', traits: ['长发'],
        plot_scope: '初遇', evidence: '林家手稿修订', confirmation: 'confirmed' },
    })
    const changes = await send(impacts + project_id)
    assert.deepEqual(changes.map(row => [row.title, row.name, row.adopted]), [
      [late.title, '青年', true], [title, '林先生', false],
    ])
    assert.match(changes[0].current, /林家手稿修订/)
    assert.equal(changes[0].owner, link.role_id)
    assert.equal(changes[1].target, link.project_role_id)
    assert.ok(changes.every(row => row.project_identity_id === both.id))
    assert.equal(changes[0].original, '初遇')
    assert.deepEqual(await send(impacts + other), [])
    assert.deepEqual((await send(late.path)).understanding.project_matches[0].role_matches[0], link)
    const reopenedCanvas = await send(studio + '/generation-canvases/' + canvas.id + '?project_id=' + project_id)
    assert.deepEqual(reopenedCanvas.document, canvas.document)
  }
  console.log(rows)
} finally { await cleanup() }
