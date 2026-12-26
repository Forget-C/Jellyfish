import assert from 'node:assert/strict'
import { once } from 'node:events'
import { request } from 'node:http'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  env: { CHAPTER_IDENTITY_TEST: '1' }, prefix: 'chapter-access-', port: 35855, apiPort: 38855,
})
try {
  const controls = api + '/test/runtime-controls'
  const page = await device()
  const { send } = storyboardRequests(page, controls)
  const { send: manage } = storyboardRequests(await device(), controls)
  const project_id = 'canvas-project'
  const chapters = studio + '/chapters'
  const story = '/projects/' + project_id
  const admin = ['default', 'admin']
  const adjust = policy => manage(controls, { subject: admin, ...policy })
  const id = crypto.randomUUID()
  const raw_text = '林先生上班。工友叫他老林。经理叫他小林。'
  const aliases = ['老林', '小林'].map(excerpt => ({
    excerpt, start: raw_text.indexOf(excerpt), end: raw_text.indexOf(excerpt) + 2, conditions: '今年',
  }))
  await send(chapters, { id, project_id, index: 1, title: '内部车间', raw_text,
    source_identities: [{ id: 'worker', source: 'manual', name: '林先生', start: 0, end: 3,
      excerpt: '林先生', mentioned_only: false, aliases }] })
  const path = chapters + '/' + id
  await send(chapters, { id: crypto.randomUUID(), project_id, index: 2, title: '公开车间', raw_text: '林先生上班。' })
  await adjust({ denied_chapter: id })
  const list = chapters + '?project_id=' + project_id + '&page_size=1&q='
  const visible = await send(list + '车间')
  assert.equal(visible.pagination.total, 1)
  assert.deepEqual(visible.items.map(row => row.title), ['公开车间'])
  assert.equal((await send(list + '内部')).pagination.total, 0)
  await page.goto(origin + story + '?tab=chapters')
  await page.getByRole('button', { name: /公开车间 · 编辑章节/ }).waitFor()
  assert.equal(await page.getByRole('button', { name: /内部车间 · 编辑章节/ }).count(), 0)
  assert.equal((await page.request.get(path)).status(), 403)
  await adjust({})
  const people = studio + story + '/story-identities'
  const person = (url, identification) => send(url, {
    request_id: crypto.randomUUID(), expected_revision: 0,
    attributes: { display_name: '林先生', kind: 'person', identification },
  })
  const engineer = await person(people, '工程师')
  const preview = changes => send(path + '/identity-preview', { role_changes: { edits: {}, ...changes } })
  const [local] = (await preview({ selections: [] })).evidence
  const changes = { edits: {}, project_matches: { [local.key]: engineer.id } }
  const { confirmation } = await preview(changes)
  await send(path, { role_changes: { ...changes, confirmation } }, 'PATCH')
  const publish = path + '/project-updates'
  const suffix = '?project_id=' + project_id
  const expected_basis_version = (await send(path)).basis_version
  const choose = async value => {
    const row = (await send(path + '/project-differences')).find(item => item.value === value)
    return { request_id: crypto.randomUUID(), groups: [{
      token: row.token, expected_basis_version, action: '采用称谓', reason: '工友称呼',
    }] }
  }
  const original = await choose('老林')
  const receipt = await send(publish + suffix, original)
  assert.equal(receipt.results[0].applied, true)
  const lookup = publish + '/' + original.request_id + suffix
  const pending = await choose('小林')
  const history = await send(path + '/history')
  const report = studio + story + '/story-evidence/identity/' + engineer.id
  const supported = await send(report)
  assert.match(JSON.stringify(supported.citations), /工友叫他老林/)
  // 服务器已确认收到旧请求头，但另一连接先改变授权，随后才递交正文。
  const revoke = async (url, data, policy, method = 'POST') => {
    const req = request(url, { method, agent: false, headers: {
      Expect: '100-continue', 'Content-Type': 'application/json',
    } })
    const ack = once(req, 'continue')
    const done = once(req, 'response')
    req.flushHeaders()
    await ack
    await adjust(policy)
    req.end(JSON.stringify(data))
    const [response] = await done
    let body = ''
    for await (const chunk of response) body += chunk
    assert.equal(response.statusCode, 403, body)
    assert.doesNotMatch(body, /林先生|工友|工程师|老林|小林/)
    await adjust({})
  }
  await revoke(publish + suffix, pending, { denied_projects: [project_id] })
  await revoke(publish + suffix, pending, { denied_chapter: id })
  await revoke(path, { expected_basis_version, restore_record_id: history.at(-1).id }, { read_only: true }, 'PATCH')
  await adjust({ subject: ['default', 'other'] })
  assert.equal((await page.request.get(lookup)).status(), 404)
  assert.equal((await page.request.post(publish + suffix, { data: original })).status(), 409)
  await adjust({ denied_chapter: id })
  for (const url of [lookup, path, path + '/history', path + '/project-differences', path + '/outline-changes' + suffix]) {
    const denied = await page.request.get(url)
    assert.equal(denied.status(), 403, url)
    assert.doesNotMatch(await denied.text(), /林先生|工友|工程师|老林|小林/)
  }
  assert.deepEqual(await send(chapters + '/project-suggestions' + suffix), [])
  assert.deepEqual((await send(report)).citations, {})
  await adjust({})
  const { send: read } = storyboardRequests(await device(), controls)
  assert.deepEqual(await read(report), supported)
  assert.deepEqual(await read(lookup), receipt)
  assert.deepEqual(await read(path + '/history'), history)
  assert.equal((await read(controls)).analysis_calls?.length ?? 0, 0)
  const relations = studio + story + '/story-relations'
  const middle = await person(people, '师兄')
  const pupil = await person(people, '学员')
  for (const [from, to] of [[engineer, middle], [middle, pupil]]) {
    await send(relations, {
      request_id: crypto.randomUUID(), expected_revision: 0, source_id: from.id, target_id: to.id,
      semantic: 'mentor', scope: '入职时', confirmed_setting: true, evidence: '车间拜师',
    })
  }
  const pair = { identity: engineer.id, peer: pupil.id }
  const routes = await send(relations + '/paths', pair)
  assert.equal(routes.paths.length, 1)
  assert.equal(routes.paths[0][0].relation.target_id, middle.id)
  const search = people + '/search'
  const query = { queries: [{ name: '林先生' }], limit: 1 }
  const [first] = (await send(search, query)).pages
  assert.ok(first.next_cursor)
  const next = { queries: [{ name: '林先生', cursor: first.next_cursor }], limit: 1 }
  assert.equal((await send(search, next)).pages[0].items.length, 1)
  for (const [url, data] of [[search, query], [search, next], [relations + '/paths', pair]]) {
    await revoke(url, data, { denied_projects: [project_id] })
  }
  await adjust({ denied_projects: [project_id] })
  for (const url of [lookup, report, path, people + '/' + middle.id]) {
    assert.equal((await page.request.get(url)).status(), 403)
  }
  await adjust({})
  for (const [foreign, label] of [['different', '旁组'], ['neighbor', '邻租户']]) {
    if (foreign === 'neighbor') await adjust({ subject: ['other', 'admin'] })
    await send(studio + '/projects', { id: foreign, name: label, style: '真人都市' })
    const outside = people.replace(project_id, foreign)
    const peer = await person(outside, label)
    await send(chapters, { id: crypto.randomUUID(), project_id: foreign, index: 1,
      title: '内部车间', raw_text: '林先生上班。工友叫他老林。' + label })
    const [hits] = (await send(outside + '/search', query)).pages
    assert.deepEqual(hits.items.map(row => row.id), [peer.id])
    assert.equal(hits.status, 'complete')
    assert.equal(hits.next_cursor, null)
    const oldPage = await page.request.post(outside + '/search', { data: next })
    assert.equal(oldPage.status(), 409)
    const oldRoute = await page.request.post(relations.replace(project_id, foreign) + '/paths', { data: pair })
    assert.equal(oldRoute.status(), 404)
    const oldReceipt = await page.request.get(lookup.replace(project_id, foreign))
    assert.equal(oldReceipt.status(), foreign === 'neighbor' ? 404 : 403)
    for (const error of [oldPage, oldRoute, oldReceipt]) {
      const text = await error.text()
      assert.doesNotMatch(text, /工程师|车间拜师|林先生|师兄/)
      assert.ok(!text.includes(middle.id))
    }
    if (foreign === 'neighbor') {
      for (const url of [lookup, report, path]) assert.equal((await page.request.get(url)).status(), 404)
      await page.goto(origin + story + '?tab=chapters')
      await page.getByText('项目不存在', { exact: true }).waitFor()
    }
    await adjust({})
    const fresh = await device()
    const check = storyboardRequests(fresh).send
    assert.deepEqual(await check(relations + '/paths', pair), routes)
    const [matches] = (await check(search, { queries: query.queries })).pages
    assert.deepEqual(matches.items.map(row => row.id).sort(), [engineer.id, middle.id, pupil.id].sort())
    assert.deepEqual(await check(report), supported)
    assert.deepEqual(await check(lookup), receipt)
    await fresh.context().close()
  }
} finally { await cleanup() }
