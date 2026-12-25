import assert from 'node:assert/strict'
import { request } from 'node:http'
import { setTimeout as delay } from 'node:timers/promises'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

// 两个独立 TCP 连接。第二份正文完整发出时，第一份回执的响应头还不能到达。
function submit(url, data, method = 'POST') {
  const receipt = Promise.withResolvers()
  const sent = Promise.withResolvers()
  const req = request(url, { method, agent: false, headers: { 'Content-Type': 'application/json' } }, res => {
    const received = performance.now()
    let body = ''
    res.setEncoding('utf8')
    res.on('data', chunk => { body += chunk })
    res.on('end', () => receipt.resolve({ received, status: res.statusCode, body }))
  })
  req.on('error', error => { sent.reject(error); receipt.reject(error) })
  req.end(JSON.stringify(data), () => sent.resolve(performance.now()))
  return { sent: sent.promise, receipt: receipt.promise }
}

async function overlap(label, first, second, expected = 409) {
  const a = first()
  const start = await a.sent
  await delay(3)
  const b = second()
  const next = await b.sent
  const [left, right] = await Promise.all([a.receipt, b.receipt])
  const ms = (Math.min(left.received, right.received) - next).toFixed(1)
  process.stdout.write(`${label} ${left.status} ${right.status} 间隔 ${(next - start).toFixed(1)} ms，重叠 ${ms} ms\n`)
  assert.ok(next < left.received && next < right.received)
  assert.equal(left.status, 200, left.body)
  assert.equal(right.status, expected, right.body)
  if (expected === 409) assert.match(JSON.parse(right.body).message, /重新核对|重新预览|已处理/)
}

const { studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  env: { STORY_ACCESS_TEST: '1' }, prefix: 'chapter-decision-race-', port: 35852, apiPort: 38852,
})
try {
  const page = await device()
  const project = await device()
  const { send } = storyboardRequests(page)
  const { send: review } = storyboardRequests(project)
  const project_id = 'canvas-project'
  const story = '/projects/' + project_id
  const people = studio + story + '/story-identities'
  const chapters = studio + '/chapters'
  const inbox = chapters + '/project-suggestions?project_id=' + project_id
  const undo = studio + story + '/story-changes/undo'
  const person = identification => send(people, {
    request_id: crypto.randomUUID(), expected_revision: 0,
    attributes: { display_name: '林先生', kind: 'person', identification },
  })
  const engineer = await person('工程师')
  const evidence = studio + story + '/story-evidence/identity/' + engineer.id
  const prepare = async index => {
    const id = crypto.randomUUID()
    const raw_text = '林先生上班。工友叫他老林。经理叫他小林。'
    const aliases = ['老林', '小林'].map(excerpt => ({
      excerpt, start: raw_text.indexOf(excerpt), end: raw_text.indexOf(excerpt) + 2, conditions: '今年',
    }))
    await send(chapters, { id, project_id, index, title: '车间' + index, raw_text,
      source_identities: [{ id: 'worker', source: 'manual', name: '林先生', start: 0, end: 3,
        excerpt: '林先生', mentioned_only: false, aliases }] })
    const path = chapters + '/' + id
    const preview = changes => send(path + '/identity-preview', { role_changes: { edits: {}, ...changes } })
    const [local] = (await preview({ selections: [] })).evidence
    const changes = { edits: {}, project_matches: { [local.key]: engineer.id } }
    const { confirmation } = await preview(changes)
    const expected_basis_version = (await send(path)).basis_version
    return { path, link: () => submit(path, { role_changes: { ...changes, confirmation }, expected_basis_version }, 'PATCH') }
  }
  const { path, link } = await prepare(1)
  assert.equal((await link().receipt).status, 200)
  const decisions = path + '/suggestion-decisions?project_id=' + project_id
  const local = path + '/project-differences'
  await page.goto(origin + story + '?tab=chapters')
  await page.getByRole('button', { name: /车间1 · 编辑章节/ }).click()
  await page.getByRole('button', { name: '故事理解', exact: true }).click()
  await page.getByRole('button', { name: '查看差异 · 2' }).click()
  await project.goto(origin + story + '?tab=story')
  await project.getByRole('button', { name: '章节建议', exact: true }).click()
  for (const [value, winner] of [['老林', '采用称谓'], ['小林', '明确排除']]) {
    const item = rows => rows.find(row => row.value === value && row.chapter_index === 1)
    const chapter = item(await send(local))
    const suggestion = item(await review(inbox))
    assert.equal(chapter.token, suggestion.token)
    const adopt = () => submit(decisions, { token: chapter.token, action: '采用称谓', reason: '工友称呼' })
    const exclude = () => submit(decisions, { token: suggestion.token, action: '明确排除', reason: '仅在本车间使用' })
    if (winner === '采用称谓') await overlap(value, adopt, exclude)
    else await overlap(value, exclude, adopt)
    const fresh = await device()
    const { send: read } = storyboardRequests(fresh)
    for (const url of [local, inbox]) assert.equal(item(await read(url)).decision, winner)
    const report = await read(evidence)
    const facts = report.items.filter(row => row.value === value)
    assert.equal(facts.length, winner === '采用称谓' ? 1 : 0)
    if (facts.length) {
      const [group] = facts[0].groups
      assert.equal(facts[0].groups.length, 1)
      assert.equal(group.sources.length, 1)
      assert.equal(report.citations[group.sources[0].request_id].chapter_index, 1)
    }
    await fresh.context().close()
  }
  assert.deepEqual(await send(undo), [])
  const keep = await person('车间主任')
  const student = await person('徒弟甲')
  const replacement = await person('徒弟乙')
  const other = await person('无关访客')
  const extra = await prepare(2)
  const relations = studio + story + '/story-relations'
  const mentor = {
    source_id: engineer.id, target_id: student.id, semantic: 'mentor', scope: '实习期',
    confirmed_setting: true, evidence: '车间拜师',
  }
  const edge = await send(relations, { ...mentor, request_id: crypto.randomUUID(), expected_revision: 0 })
  const pair = { keep: keep.id, absorb: engineer.id }
  const merge = async () => {
    const plan = await review(people + '/merge/preview', pair)
    assert.deepEqual(plan.blockers, [])
    const command = { ...pair, basis: plan.basis, request_id: crypto.randomUUID(),
      choices: Object.fromEntries(plan.conflicts.map(field => [field, 'keep'])) }
    return () => submit(people + '/merge', command)
  }
  const revise = (revision, target, scope) => () => submit(relations, {
    ...mentor, request_id: crypto.randomUUID(), relation_id: edge.id, expected_revision: revision,
    target_id: target.id, scope,
  })
  const edit = (row, identification) => () => submit(people, {
    identity_id: row.id, expected_revision: row.revision, request_id: crypto.randomUUID(),
    attributes: { ...row.attributes, identification },
    alias_conditions: row.facts.filter(fact => fact.field === 'aliases').map(fact => fact.condition ?? {}),
  })
  for (const [label, write] of [
    ['新增关联', extra.link],
    ['改端点', revise(1, replacement, '实习期')],
    ['改限定', revise(2, replacement, '入职后')],
  ]) {
    await overlap(label, write, await merge())
    const fresh = await device()
    const { send: read } = storyboardRequests(fresh)
    assert.deepEqual(await read(undo), [])
    for (const url of [path, extra.path]) {
      assert.equal((await read(url)).understanding.project_matches[0].project_identity_id, engineer.id)
    }
    assert.equal((await read(people + '/' + engineer.id)).merged_into, null)
    const related = (await read(relations + '/' + engineer.id)).items
    assert.equal(related.length, 1)
    const [relation] = related
    assert.equal(relation.target_id, label === '新增关联' ? student.id : replacement.id)
    assert.equal(relation.scope, label === '改限定' ? '入职后' : '实习期')
    await fresh.context().close()
  }
  await overlap('无关身份', edit(other, '更名后的访客'), await merge(), 200)
  const entries = await send(undo)
  assert.equal(entries.length, 1)
  const [entry] = entries
  const current = await send(people + '/' + keep.id)
  const plan = await review(undo + '/' + entry.change_id)
  assert.equal(plan.items[0].status, 'ready', plan.items[0].reason)
  await overlap('撤销与人工改写', edit(current, '新任车间主任'), () => submit(undo, {
    change_id: entry.change_id, selected: [entry.change_id], basis: plan.basis, request_id: crypto.randomUUID(),
  }))
  const { send: read } = storyboardRequests(await device())
  assert.deepEqual(await read(undo), [entry])
  assert.equal((await read(undo + '/' + entry.change_id)).items[0].status, 'blocked')
  assert.equal((await read(people + '/' + other.id)).attributes.identification, '更名后的访客')
  assert.equal((await read(people + '/' + keep.id)).attributes.identification, '新任车间主任')
  assert.equal((await read(people + '/' + engineer.id)).merged_into, keep.id)
  for (const url of [path, extra.path]) {
    assert.equal((await read(url)).understanding.project_matches[0].project_identity_id, keep.id)
  }
  const links = (await read(relations + '/' + keep.id)).items
  assert.equal(links.length, 1)
  const [moved] = links
  assert.equal(moved.target_id, replacement.id)
  assert.equal(moved.scope, '入职后')
  const report = await read(studio + story + '/story-evidence/identity/' + keep.id)
  const aliases = report.items.filter(row => row.value === '老林')
  assert.equal(aliases.length, 1)
  assert.equal(aliases[0].groups.length, 1)
  const [alias] = aliases
  assert.equal(report.citations[alias.groups[0].sources[0].request_id].chapter_index, 1)
  assert.equal((await read(inbox)).find(row => row.chapter_index === 1 && row.value === '小林').decision, '明确排除')
} finally { await cleanup() }
