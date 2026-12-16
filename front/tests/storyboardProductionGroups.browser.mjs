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
  await send(studio + '/chapters', { id: 'visit', project_id: 'canvas-project', index: 0, title: '访客',
    raw_text: raw, source_identities: [source] })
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
  const decisions = Object.fromEntries(items.map(row => [row.candidate.id,
    { story_id: row.story_id, task_id: row.task_id }]))
  await send(review, { revision: (await send(other + query)).revision, decisions })
  assert.equal((await send(other + query)).contexts.s4.objects[0].source_identity_id, 'a')
  assert.ok((await send(review)).items.every(row => row.adopted))
  await send(path + '/story-names/' + first.story_id + query, { revision: draft.revision, name: '访客造型' }, 'PATCH')
  assert.equal((await send(path + query)).story_names[first.story_id], '访客造型')
  assert.notEqual((await send(other + query)).story_names[items[0].story_id], '访客造型')
  assert.deepEqual((await send(chapter + query)).source_identities, [source])
  const button = name => page.getByRole('button', { name, exact: true })
  await page.goto(origin + '/projects/canvas-project?tab=chapters')
  await button('画布').click()
  await page.getByRole('button', { name: /^访客方案/ }).click()
  await button('查看来客详情').click()
  await page.getByText('故事身份 · 林渡', { exact: true }).waitFor()
} finally {
  await cleanup()
}
