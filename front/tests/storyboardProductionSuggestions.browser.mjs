import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-production-suggestions-', port: 49551, apiPort: 49552, env: { CANVAS_TEST_CONTEXT: '1' },
})
try {
  const page = await device()
  const controls = api + '/test/runtime-controls'
  const { send, headers } = storyboardRequests(page, controls)
  const chapter = studio + '/chapters/visit'
  const raw = '来客到。兄长走。'
  const source = { id: 'a', name: '林渡', start: 0, end: 2, excerpt: '来客', mentioned_only: false,
    source: 'manual', aliases: [{ start: 4, end: 6, excerpt: '兄长' }] }
  const identities = [source, { id: 'b', name: '路人甲', start: 2, end: 3, excerpt: '到', mentioned_only: true, source: 'manual' }]
  await send(studio + '/chapters', { id: 'visit', project_id: 'canvas-project', index: 0, title: '访客',
    raw_text: raw, source_identities: identities,
    source_classifications: [{ id: 'text', category: '剧情正文', start: 0, end: 8, excerpt: raw }] })
  const path = chapter + '/storyboard-drafts/' + randomUUID()
  const query = '?project_id=canvas-project'
  const scenes = [0, 4].map(start => ({ id: 's' + start, title: '场景' + start, selected: true,
    span: { start, end: start + 4 } }))
  const draft = await send(path + query, { name: '访客方案', revision: 0, stage: 'configure', scenes,
    source_version: createHash('sha256').update(raw).digest('hex') }, 'PUT')
  assert.deepEqual(draft.object_review_states, {})
  assert.deepEqual((await send(path + query)).object_clue_scope, [])
  const actor = name => ({ name, kind: 'character', excerpt: name, description: '旅人' })
  await send(controls, { organization_sources: { '来客到。': [actor('来客'), actor('到')] } })
  const button = name => page.getByRole('button', { name, exact: true })
  await page.goto(origin + '/projects/canvas-project?tab=chapters')
  await button('画布').click()
  await page.getByRole('button', { name: /^访客方案/ }).click()
  await button('制作对象建议').click({ timeout: 6000 })
  const dialog = page.getByRole('dialog', { name: '制作对象建议' })
  await dialog.getByText(/路人甲.*仅被谈论/).waitFor()
  await dialog.getByText(/林渡.*来客/).waitFor()
  await dialog.getByRole('button', { name: /取\s*消/ }).click()
  await button('查看场次 · 场景4').click()
  await button('制作对象建议').click()
  await dialog.getByText(/林渡.*兄长/).waitFor()
  assert.equal(await dialog.getByText(/路人甲/).count(), 0)
  await dialog.getByRole('button', { name: /取\s*消/ }).click()
  assert.deepEqual((await send(path + query)).object_task_ids, {})
  const wrongScene = await page.request.post(path + '/object-batch' + query, { headers: headers(), data: {
    revision: draft.revision, request_id: randomUUID(), targets: { s0: null },
    suggestion_ids: { s0: [draft.production_suggestions.s4[0].id] },
  } })
  assert.equal(wrongScene.status(), 422, await wrongScene.text())
  await button('查看场次 · 场景0').click()
  await button('制作对象建议').click()
  await dialog.getByRole('checkbox', { name: /林渡/ }).check()
  await button('准备所选对象').click()
  await button('查看来客详情').waitFor()
  assert.deepEqual((await send(controls)).clue_calls ?? [], [])
  const { items } = await send(path + '/cross-scene-objects' + query)
  assert.deepEqual(items.map(row => [row.scene_id, row.candidate.name, row.adopted]), [['s0', '来客', false]])
  const card = page.getByRole('article', { name: /^来客/ })
  await card.getByRole('button', { name: '确认', exact: true }).click()
  await page.getByRole('article', { name: '来客 · 已确认' }).waitFor()
  assert.equal((await send(path + query)).contexts.s0.objects[0].source_identity_id, 'a')
  await button('查看场次 · 场景4').click()
  await page.setViewportSize({ width: 390, height: 844 })
  await button('制作对象建议').click()
  await dialog.getByText(/林渡.*可复用.*来客/).waitFor()
  assert.ok(await dialog.evaluate(node => node.scrollWidth <= node.clientWidth))
  await dialog.getByRole('button', { name: /取\s*消/ }).click()
  await send(controls, { organization_sources: { '兄长走。': [actor('兄长')] } })
  await button('提取对象').click()
  await button('查看兄长详情').waitFor()
  const received = await send(controls)
  assert.equal(received.clue_calls?.length ?? 0, 0)
  assert.deepEqual(received.note_objects.map(row => row.script_text), ['来客到。', '兄长走。'])
  assert.equal(received.note_objects[1].known_mentions[0].identity_id, 'a')
} finally {
  await cleanup()
}
