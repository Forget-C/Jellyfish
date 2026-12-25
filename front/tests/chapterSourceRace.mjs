import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { request } from 'node:http'
import { storyboardRequests } from './browser-runtime.mjs'

// 独立连接等到服务器明确接收首请求，再让另一客户提交，最后送完首请求。
export async function overlap(url, data, method, competing, expected) {
  const body = Buffer.from(JSON.stringify(data))
  const req = request(url, { method, agent: false, headers: {
    'Content-Type': 'application/json', 'Content-Length': body.length, Expect: '100-continue',
  } })
  try {
    req.flushHeaders()
    await once(req, 'continue', { signal: AbortSignal.timeout(5000) })
    req.write(body.subarray(0, -1))
    await competing()
    const result = once(req, 'response')
    req.end(body.subarray(-1))
    const [res] = await result
    const chunks = []
    for await (const chunk of res) chunks.push(chunk)
    const response = Buffer.concat(chunks)
    assert.ok([expected].flat().includes(res.statusCode), res.statusCode + ' ' + response.toString().slice(0, 500))
    return { status: res.statusCode, contentType: res.headers['content-type'], body: response }
  } finally { req.destroy() }
}

export async function checkSources({ rows, controls, evidence, inbox, chapters, engineer, project_id, send, device }) {
  const peer = storyboardRequests(await device(), controls).send
  const read = storyboardRequests(await device(), controls).send
  const first = rows[0].path
  const template = await send(rows[1].path)
  const create = async (index, title) => {
    const id = crypto.randomUUID()
    const raw_text = template.raw_text.replaceAll('晚班', title)
    await send(chapters, { id, project_id, index, title, raw_text, source_identities: template.source_identities })
    const path = chapters + '/' + id
    const preview = changes => send(path + '/identity-preview', { role_changes: { edits: {}, ...changes } })
    const [local] = (await preview({ selections: [] })).evidence
    const changes = { edits: {}, project_matches: { [local.key]: engineer.id } }
    const { confirmation } = await preview(changes)
    await send(path, { role_changes: { ...changes, confirmation } }, 'PATCH')
    return path
  }
  const submit = path => path + '/suggestion-decisions?project_id=' + project_id
  const append = async (path, value) => {
    const item = (await peer(inbox)).find(row => path.endsWith(row.chapter_id) && row.value === value)
    assert.equal(item.kind, '追加出处')
    await peer(submit(path), { token: item.token, action: '追加出处', reason: '新增独立出处' })
  }
  const fact = async value => (await read(evidence)).items.find(row => row.value === value)
  const extra = await create(5, '中班')
  const old = await send(first + '/deletion-preview')
  const keep = old.items.find(row => row.value === '小林')
  const remove = first + '/deletion'
  const choice = { token: old.token, settings: [keep.id] }
  await overlap(remove, choice, 'POST', () => append(extra, '小林'), 409)
  assert.equal((await read(first)).raw_text, rows[0].raw_text)
  assert.equal((await fact('小林')).groups.length, 2)
  assert.equal((await fact('小林')).withdrawn.length, 0)
  assert.equal((await read(first + '/deletion-preview')).items.find(item => item.id === keep.id).effect, '仍有独立支持')

  const save = async (path, data, competing, expected = 200) => {
    const expected_basis_version = (await send(path)).basis_version
    await overlap(path, { ...data, expected_basis_version }, 'PATCH', competing, expected)
  }
  const change = { raw_text: '中班无新消息。' }
  const history = path => read(path + '/history')
  const original = await history(extra)
  const prior = await read(evidence)
  const access = denied => peer(controls, { denied_story_project: denied ? project_id : null })
  await save(extra, change, () => access(true), 409)
  await access(false)
  assert.deepEqual(await history(extra), original)
  assert.deepEqual(await read(evidence), prior)
  assert.equal((await read(extra)).raw_text, original[0].raw_text)

  // 保存期间本章刚成为老林的新依据，两处称谓的支持均须撤回。
  await save(extra, change, () => append(extra, '老林'))
  assert.equal((await read(extra)).raw_text, change.raw_text)
  for (const name of ['小林', '老林']) {
    const row = await fact(name)
    assert.equal(row.withdrawn.length, 1)
    assert.equal(row.pending, false)
  }

  const other = await create(6, '午班')
  const excerpt = '午班经理叫他小林。'
  const source_version = createHash('sha256').update((await send(other)).raw_text).digest('hex')
  await save(other, { source_explanations: [{
    id: 'ref', excerpt, text: '这里的小林指路人', policy_version: 2, source_version,
  }] }, () => append(other, '小林'))
  assert.equal((await fact('小林')).withdrawn.length, 2)
  assert.equal((await read(other)).source_explanations[0].text, '这里的小林指路人')

  const oldChapter = await create(7, '加班')
  const previous = (await history(oldChapter)).at(-1)
  await save(oldChapter, { restore_record_id: previous.id }, () => append(oldChapter, '老林'))
  assert.equal((await history(oldChapter))[0].restored_from, previous.id)
  assert.equal((await fact('老林')).withdrawn.length, 2)

  const plan = await read(first + '/deletion-preview')
  assert.equal(plan.items.find(row => row.id === keep.id).effect, '失去最后支持')
  const fresh = { ...choice, token: plan.token }
  const baseline = await read(evidence)
  await overlap(remove, fresh, 'POST', () => access(true), 409)
  await access(false)
  assert.deepEqual(await read(evidence), baseline)
  assert.equal((await read(first)).raw_text, rows[0].raw_text)
  await send(remove, fresh)
  await assert.rejects(read(first), /404/)
  const retained = await fact('小林')
  assert.equal(retained.pending, false)
  assert.equal(retained.groups.filter(group => group.sources.some(s => s.kind === 'setting')).length, 1)
  assert.equal((await fact('老林')).pending, false)
  assert.deepEqual(Object.values((await read(evidence)).citations).map(c => c.chapter_index), [2, 2])

  // 两个请求均已获服务器 100 Continue 后同轮放行，不预设数据库锁的先后。
  const concurrent = await create(8, '换班')
  const item = (await peer(inbox)).find(row => concurrent.endsWith(row.chapter_id) && row.value === '老林')
  assert.equal(item.kind, '追加出处')
  const expected_basis_version = (await read(concurrent)).basis_version
  const ready = Promise.withResolvers()
  let arrived = 0
  const release = () => {
    if (++arrived === 2) ready.resolve()
    return ready.promise
  }
  const [receipt] = await Promise.all([
    overlap(submit(concurrent), { token: item.token, action: '追加出处', reason: '换班时称呼' }, 'POST', release, [200, 409]),
    overlap(concurrent, { ...change, expected_basis_version }, 'PATCH', release, 200),
  ])
  const final = await fact('老林')
  assert.equal(final.withdrawn.length, receipt.status === 200 ? 4 : 3)
  assert.equal(final.pending, false)
  assert.equal((await read(concurrent)).raw_text, change.raw_text)
  assert.deepEqual(Object.values((await read(evidence)).citations).map(c => c.chapter_index), [2, 2])
  process.stdout.write('换班同时提交 · 追加 ' + receipt.status + ' · 改稿 200\n')
}
