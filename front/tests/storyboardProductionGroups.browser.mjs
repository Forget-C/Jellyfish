import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-production-groups-', port: 49247, apiPort: 49248, env: { CANVAS_TEST_CONTEXT: '1' },
})
try {
  const page = await device()
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const chapter = studio + '/chapters/visit'
  const raw = '来客到。兄长走。'
  const source = { id: 'a', name: '林渡', start: 0, end: 2, excerpt: '来客', mentioned_only: false,
    source: 'manual', aliases: [{ start: 4, end: 6, excerpt: '兄长' }] }
  const identities = [source, { id: 'b', name: '路人甲', start: 2, end: 3, excerpt: '到', mentioned_only: true, source: 'manual' }]
  await send(studio + '/chapters', { id: 'visit', project_id: 'canvas-project', index: 0, title: '访客',
    raw_text: raw, source_identities: identities })
  const path = chapter + '/storyboard-drafts/' + randomUUID()
  const query = '?project_id=canvas-project'
  const scenes = [0, 4].map(start => ({ id: 's' + start, title: '场景' + start, selected: true,
    span: { start, end: start + 4 } }))
  let draft = await send(path + query, { name: '访客方案', revision: 0, stage: 'configure', scenes,
    source_version: createHash('sha256').update(raw).digest('hex') }, 'PUT')
  for (const [scene, name, linked] of [['s0', '来客', true], ['s4', '兄长', true], ['s4', '来客', false]]) {
    const key = randomUUID()
    draft = await send(path + '/context' + query, { revision: draft.revision, scene_id: scene, scope: 'object',
      object_id: key, object_action: 'add', object_name: name, object_kind: 'character',
      object_span: linked ? { start: 0, end: 2 } : null,
      choices: { [key]: null }, story_ids: { [key]: key } }, 'PUT')
  }
  const { contexts } = await send(path + query)
  const [first] = contexts.s0.objects
  const [second, original] = contexts.s4.objects
  assert.equal(second.story_id || second.id, first.story_id || first.id)
  assert.notEqual(original.story_id || original.id, first.story_id || first.id)
  assert.equal(original.excerpt, '')
  assert.equal(original.asset_id, null)
  assert.equal(first.source_identity_id, 'a')
  assert.equal(second.source_identity_id, 'a')
  assert.ok(!original.source_identity_id)
  // 第二份方案逐场提取，不借用第一份方案的分组或人工称呼。
  const other = chapter + '/storyboard-drafts/' + randomUUID()
  await send(other + query, { name: '另一方案', revision: 0, stage: 'configure', scenes,
    source_version: draft.source_version }, 'PUT')
  const actor = name => [{ name, kind: 'character', excerpt: name, description: '旅人' }]
  await send(controls, { organization_sources: { '来客到。': actor('来客'), '兄长走。': actor('兄长') } })
  for (const scene of scenes) {
    const url = other + '/objects' + query + '&scene_id=' + scene.id
    await send(url + '&request_id=' + randomUUID(), undefined, 'POST')
    for (let attempt = 0; attempt < 100; attempt++) {
      const result = await send(url)
      if (result.status === 'succeeded') break
      assert.notEqual(result.status, 'failed', result.error)
      await page.waitForTimeout(100)
    }
  }
  const review = other + '/cross-scene-objects' + query
  const { items } = await send(review)
  assert.equal(items.length, 2)
  assert.ok(items[0].story_id && items[0].story_id === items[1].story_id)
  assert.notEqual(items[0].story_id, first.story_id)
  // 同一已知身份和形象没有制作差异，重新整理也不需要模型重复判定。
  const waitForReport = async (url, prior) => {
    for (let attempt = 0; attempt < 120; attempt++) {
      const state = await send(url)
      if (state.report && state.report.id !== prior) return state
      await page.waitForTimeout(150)
    }
    assert.fail('等待整理报告超时')
  }
  const previous = (await waitForReport(review)).report.id
  const count = async () => (await send(controls)).organization_calls?.length ?? 0
  const before = await count()
  await send(other + '/object-organization' + query, {
    request_id: randomUUID(), revision: (await send(other + query)).revision, scope: 'all',
    members: Object.fromEntries(items.map(item => [item.candidate.id, item.task_id])),
  })
  await waitForReport(review, previous)
  assert.equal(await count(), before)
  const decisions = Object.fromEntries(items.map(row => [row.candidate.id,
    { story_id: row.story_id, task_id: row.task_id }]))
  await send(review, { revision: (await send(other + query)).revision, decisions })
  assert.equal((await send(other + query)).contexts.s4.objects[0].source_identity_id, 'a')
  assert.ok((await send(review)).items.every(row => row.adopted))
  await send(path + '/story-names/' + first.story_id + query, { revision: draft.revision, name: '访客造型' }, 'PATCH')
  assert.equal((await send(path + query)).story_names[first.story_id], '访客造型')
  assert.notEqual((await send(other + query)).story_names[items[0].story_id], '访客造型')
  assert.deepEqual((await send(chapter + query)).source_identities, identities)
  // 原文可确定是林渡，但另一个场次的同段少年、老年不能替本场决定形象。
  const mirror = chapter + '/storyboard-drafts/' + randomUUID()
  await send(mirror + query, { name: '同框方案', revision: 0, stage: 'configure', scenes,
    source_version: draft.source_version }, 'PUT')
  const extract = mirror + '/objects' + query + '&scene_id=s4'
  await send(extract + '&request_id=' + randomUUID(), undefined, 'POST')
  for (let attempt = 0; attempt < 100; attempt++) {
    if ((await send(extract)).status === 'succeeded') break
    await page.waitForTimeout(100)
  }
  let state = await send(mirror + query)
  for (const age of ['少年', '老年']) {
    state = await send(mirror + '/context' + query, { revision: state.revision, scene_id: 's0', scope: 'object',
      object_id: 'lin', object_action: 'add', object_name: age + '林渡', object_kind: 'character',
      object_span: { start: 0, end: 2 }, appearance_name: age, choices: { lin: null } }, 'PUT')
  }
  const pair = state.contexts.s0.objects
  assert.equal(pair.length, 2)
  assert.equal(pair[0].story_id, pair[1].story_id)
  assert.notEqual(pair[0].appearance_id, pair[1].appearance_id)
  const unresolved = (await send(mirror + '/cross-scene-objects' + query)).items.find(item => item.scene_id === 's4')
  assert.equal(unresolved.story_id, pair[0].story_id)
  assert.equal(unresolved.reason_code, 'match_required')
  assert.deepEqual(unresolved.match_ids, pair.map(item => item.id))
  const bypass = await page.request.put(mirror + '/context' + query, { data: {
    revision: state.revision, scene_id: 's4', scope: 'object', object_action: 'adopt',
    object_id: unresolved.candidate.id, object_task: unresolved.task_id, choices: { [unresolved.candidate.id]: null },
  } })
  assert.equal(bypass.status(), 409, await bypass.text())
  assert.match((await bypass.json()).message, /匹配已有形象/)
  await send(mirror + '/candidate-edits' + query, { revision: state.revision, changes: { s4: {
    task_id: unresolved.task_id, items: { [unresolved.candidate.id]: {
      story_id: pair[0].story_id, appearance_id: pair[1].appearance_id,
    } },
  } } }, 'PUT')
  const resolved = (await send(mirror + '/cross-scene-objects' + query)).items.find(item => item.scene_id === 's4')
  assert.deepEqual(resolved.match_ids, [])
  assert.equal(resolved.appearance_id, pair[1].appearance_id)
  const adopted = await send(mirror + '/context' + query, {
    revision: (await send(mirror + query)).revision, scene_id: 's4', scope: 'object', object_action: 'adopt',
    object_id: resolved.candidate.id, object_task: resolved.task_id, choices: { [resolved.candidate.id]: null },
  }, 'PUT')
  assert.deepEqual(adopted.contexts.s4.manual_memberships, [resolved.candidate.id])
  assert.equal(adopted.contexts.s4.objects[0].story_id, pair[0].story_id)
  assert.equal(adopted.contexts.s4.objects[0].appearance_id, pair[1].appearance_id)
  assert.equal(adopted.contexts.s4.objects[0].source_identity_id, 'a')
  const projection = { relation: 'projection', identity_ids: ['a'] }
  const add = { revision: (await send(path + query)).revision, scene_id: 's0', scope: 'object',
    object_id: 'shadow', object_action: 'add', object_kind: 'character', object_name: '来客投影',
    object_span: { start: 0, end: 2 }, production_mapping: projection, choices: { shadow: null } }
  await send(path + '/context' + query, add, 'PUT')
  const [person, shadow] = (await send(path + query)).contexts.s0.objects
  assert.deepEqual(shadow.production_mapping, projection)
  assert.notEqual(shadow.story_id || shadow.id, person.story_id)
  assert.equal(person.source_identity_id, 'a')
  const mapMember = async production_mapping => ({ revision: (await send(path + query)).revision,
    scene_id: 's4', scope: 'object', object_action: 'refresh', object_id: original.id,
    choices: { [original.id]: null }, production_mapping })
  const group = { relation: 'group', identity_ids: ['a', 'b'], important_ids: ['a'] }
  for (const invalid of [group, { ...group, identity_ids: ['a', 'a'] }, { ...projection, identity_ids: ['missing'] }]) {
    const response = await page.request.put(path + '/context' + query, { data: await mapMember(invalid) })
    assert.equal(response.status(), 422)
  }
  const adapted = { ...group, adaptation: true }
  for (const mapping of [adapted, { ...group, important_ids: [] }, null]) {
    await send(path + '/context' + query, await mapMember(mapping), 'PUT')
    const reopened = (await send(path + query)).contexts.s4.objects.find(obj => obj.id === original.id)
    assert.deepEqual(reopened.production_mapping ?? null, mapping)
  }
  const editSecond = async production_mapping => send(path + '/context' + query, {
    ...await mapMember(production_mapping), object_id: second.id, choices: { [second.id]: null },
  }, 'PUT')
  const detached = await editSecond(projection)
  assert.notEqual(detached.contexts.s4.objects[0].story_id, first.story_id)
  await editSecond(null)
  assert.equal((await send(path + query)).contexts.s4.objects[0].story_id, first.story_id)
  assert.deepEqual((await send(chapter + query)).source_identities, identities)
  assert.ok(!(await send(other + query)).contexts.s4.objects[0].production_mapping)
  // 两个不同的章节身份共享外观特征，模型错误归组时按方案保护。
  const texts = ['哥哥左眉有疤。', '弟弟左眉有疤。']
  const twins = texts.join('')
  const people = texts.map((excerpt, i) => ({
    id: 't' + i, name: excerpt.slice(0, 2), source: 'manual', mentioned_only: false,
    start: twins.indexOf(excerpt), end: twins.indexOf(excerpt) + excerpt.length, excerpt,
  }))
  await send(studio + '/chapters', { id: 'twins', project_id: 'canvas-project', index: 1, title: '兄弟',
    raw_text: twins, source_identities: people })
  const plan = studio + '/chapters/twins/storyboard-drafts/' + randomUUID()
  const initial = await send(plan + query, { revision: 0, stage: 'configure',
    scenes: people.map(({ id, name, start, end }) => ({ id, title: name, span: { start, end } })),
    source_version: createHash('sha256').update(twins).digest('hex') }, 'PUT')
  await send(controls, { report_mode: 'pairs', organization_sources: Object.fromEntries(people.map(
    ({ name, excerpt }) => [excerpt, [{ name, kind: 'character', excerpt, description: '左眉有疤' }]])) })
  await send(plan + '/object-batch' + query, { revision: initial.revision, request_id: randomUUID(),
    targets: { t0: null, t1: null } })
  const result = await waitForReport(plan + '/cross-scene-objects' + query)
  assert.equal(result.items.length, 2)
  assert.notEqual(result.items[0].story_id, result.items[1].story_id)
  assert.deepEqual(result.report.preview.map(item => item.reason), ['protected', 'protected'])
  assert.deepEqual((await send(studio + '/chapters/twins' + query)).source_identities, people)
  // 仅同场存在同一身份的两处候选，仍需核对重复，合并后保留原始出处。
  const same = '船长挥手。老周登船。海浪翻涌。'
  await send(studio + '/chapters', { id: 'port', project_id: 'canvas-project', index: 2, title: '码头',
    raw_text: same, source_identities: [{ id: 'zhou', name: '老周', mentioned_only: false, source: 'manual',
      start: 0, end: 5, excerpt: '船长挥手。', aliases: [{ start: 5, end: 10, excerpt: '老周登船。' }] }] })
  const port = studio + '/chapters/port/storyboard-drafts/' + randomUUID()
  const portDraft = await send(port + query, { revision: 0, stage: 'configure',
    scenes: [{ id: 'd', title: '登船', span: { start: 0, end: 10 } },
      { id: 'e', title: '起航', span: { start: 10, end: 15 } }],
    source_version: createHash('sha256').update(same).digest('hex') }, 'PUT')
  await send(controls, { report_mode: 'automatic_duplicates', organization_sources: {
    '船长挥手。老周登船。': ['船长挥手。', '老周登船。'].map(excerpt => ({
      kind: 'character', name: excerpt.slice(0, 2), excerpt, description: '白帽',
    })), '海浪翻涌。': [],
  } })
  await send(port + '/object-batch' + query, { revision: portDraft.revision, request_id: randomUUID(),
    targets: { d: null, e: null } })
  const boarding = await waitForReport(port + '/cross-scene-objects' + query)
  assert.equal(boarding.items.length, 1)
  const kept = boarding.items[0].candidate
  assert.equal(kept.excerpt, '船长挥手。')
  assert.deepEqual((await send(port + query)).contexts.d.merged_sources[kept.id], ['老周登船。'])
  const button = name => page.getByRole('button', { name, exact: true })
  await page.goto(origin + '/projects/canvas-project?tab=chapters')
  await button('画布').first().click()
  await page.getByRole('button', { name: /^访客方案/ }).click()
  await button('查看来客详情').click()
  await page.getByText('故事身份 · 林渡', { exact: true }).waitFor()
  await button('返回对象列表').click()
  await button('查看来客投影详情').click()
  assert.equal(await page.getByRole('radio', { name: '投影' }).isChecked(), true)
  await page.getByRole('radio', { name: '部件' }).check()
  await button('保存修改').click()
  await button('查看来客投影详情').click()
  assert.equal(await page.getByRole('radio', { name: '部件' }).isChecked(), true)
} finally {
  await cleanup()
}
