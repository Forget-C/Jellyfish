import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-appearance-delivery-', port: 5136, apiPort: 9136,
  env: { CANVAS_TEST_CONTEXT: '1', CANVAS_BROWSER_STORYBOARD_VIDEO_FIXTURE: 'unused.mp4',
    CANVAS_BROWSER_STORYBOARD_REEXTRACT: '1', CANVAS_BROWSER_STORYBOARD_RECOVERY: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const send = async (url, data, method = data ? 'POST' : 'GET') => {
    const response = await page.request.fetch(url, { method, data })
    assert.ok(response.ok(), await response.text())
    const body = await response.json()
    return url === controls ? body : body.data
  }
  const button = name => page.getByRole('button', { name, exact: true })
  const chapters = studio + '/chapters'
  const base = chapters + '/planning/storyboard-drafts/'
  const query = '?project_id=canvas-project'
  const parts = ['甲组。林渡提灯望向破庙。', '乙组。小渡进庙。']
  const raw = parts.join('')
  await send(chapters, { id: 'planning', project_id: 'canvas-project', title: '多形象交付', index: 0, raw_text: raw,
    source_identities: ['甲组', '乙组'].map((name, i) => ({ id: 'team' + i, name, source: 'manual',
      start: raw.indexOf(name), end: raw.indexOf(name) + 2, excerpt: name, mentioned_only: false })) })
  const path = base + crypto.randomUUID()
  let end = 0
  let draft = await send(path + query, { revision: 0, stage: 'configure', name: '庙前相见',
    source_version: createHash('sha256').update(raw).digest('hex'),
    scenes: parts.map((part, i) => ({ id: 's' + i, title: '场景' + i, span: { start: end, end: end += part.length } })),
  }, 'PUT')
  const add = async (scene_id, object_kind, object_name, object_description, story, profile, span) => {
    draft = await send(path + '/context' + query, { revision: draft.revision, scope: 'object',
      scene_id, object_action: 'add', object_id: 'member', object_kind, object_name,
      object_description, expected_impact: draft.object_impact, choices: { member: null },
      story_ids: story ? { member: story.id } : {}, object_span: span, ...profile,
    }, 'PUT')
    return draft.contexts[scene_id].objects.at(-1)
  }
  const members = []
  for (const [kind, name, alias, young, old, shared, first, second] of [
    ['character', '林渡', '小渡', '少年', '老年', '黑发束起', '穿青衣提灯', '穿青衣进庙'],
    ['scene', '破庙', '古庙', null, '修复', '', '青瓦灰墙', '青瓦灰墙'],
    ['prop', '提灯', '灯笼', '点亮', '熄灭', '红纸灯罩', '灯芯摇曳', '灯芯摇曳'],
  ]) {
    const span = { start: parts[0].indexOf(name), end: parts[0].indexOf(name) + name.length }
    const main = await add('s0', kind, name, first, null, { appearance_name: young || undefined, appearance_description: shared }, span)
    const other = await add('s0', kind, name, '另一种' + name, main, { appearance_name: old }, span)
    const later = await add('s1', kind, alias, second, main, { appearance_id: main.appearance_id })
    members.push({ main, other, later, name, alias, young, old, shared, first, second })
  }
  const extra = await add('s0', 'character', '林渡', '同名旁观者')
  const projection = { relation: 'projection', identity_ids: ['team0'] }
  const group = { relation: 'group', identity_ids: ['team0', 'team1'], important_ids: ['team0'], adaptation: true }
  const shadow = await add('s0', 'character', '投影', '虚影', null,
    { production_mapping: projection, appearance_name: '透明' }, { start: 0, end: 2 })
  const crowd = await add('s1', 'character', '人群', '合并表现', null, { production_mapping: group })
  await send(controls, { storyboard_release: 100, group_shots: {
    [parts[0]]: [{ id: 'meet', excerpt: parts[0], object_ids: members.flatMap(row => [row.main.id, row.other.id]) }],
    [parts[1]]: [{ id: 'enter', excerpt: parts[1], object_ids: members.map(row => row.later.id) }],
  } })
  await page.goto(origin + '/projects/canvas-project?tab=dashboard')
  await button('画布').click()
  await page.getByRole('region', { name: '创建中' }).getByText('庙前相见').click()
  await button('生成分镜（2 场）').click()
  await button('创建画布').waitFor()
  const address = page.url()
  const ready = await send(path + query)
  const before = await send(controls)
  await send(controls, { reject_canvas_receipts: true })
  await button('创建画布').click()
  await button('重试创建').waitFor()
  await send(controls, { reject_canvas_receipts: false, pause_worker: true })
  const other = await device()
  await other.goto(address)
  await other.getByRole('button', { name: '接管编辑' }).waitFor()
  await page.route('**/storyboard-drafts/*/deliver?*', async route => {
    assert.ok((await route.fetch()).ok())
    await route.abort()
  }, { times: 1 })
  await button('重试创建').click()
  for (const tab of [page, other]) {
    await tab.getByText('正在确认画布创建结果', { exact: true }).waitFor()
    assert.equal(await tab.getByRole('button', { name: /重试创建|接管编辑/ }).count(), 0)
    assert.ok(!await tab.getByLabel('画布名称').isEditable())
  }
  await send(controls, { pause_worker: false })
  const canvas = '**/canvases/' + ready.canvas_id
  await Promise.all([page.waitForURL(canvas), other.waitForURL(canvas)])
  await other.goto(address)
  await other.waitForURL(canvas)
  for (const tab of [page, other]) {
    assert.equal(await tab.getByRole('button', { name: /接管编辑|撤销上次整理|重新整理|创建画布/ }).count(), 0)
  }
  await other.close()
  assert.equal((await send(chapters + '/planning/canvases' + query)).pagination.total, 1)
  await page.goto(address)
  await page.waitForURL(canvas)
  const { document } = await send(studio + '/generation-canvases/' + ready.canvas_id + query)
  const { objects, shots, origins } = document.storyboard
  const card = id => document.cards.find(item => item.id === id)
  assert.equal(objects.length, 9)
  const ghost = objects.find(row => row.object_id === shadow.id)
  assert.equal(card(ghost.description_card_id).name, '投影')
  assert.deepEqual(ghost.scene_source_identities, { s0: 'team0' })
  assert.deepEqual(ghost.scene_production_mappings, { s0: projection })
  assert.deepEqual(objects.find(row => row.object_id === crowd.id).scene_production_mappings, { s1: group })
  assert.equal(objects.find(row => row.object_id === extra.id).story_id, extra.id)
  for (const { main, other, name, alias, young, old, shared, first, second } of members) {
    const pair = objects.filter(row => row.story_id === main.id)
    assert.ok(pair.every(row => row.story_name === name))
    assert.deepEqual(pair.map(row => row.appearance_id), [main.appearance_id, other.appearance_id])
    assert.deepEqual(pair.map(row => row.appearance_name), [young ?? undefined, old])
    const titles = [young ? name + '-' + young : name, name + '-' + old]
    assert.deepEqual(pair.map(row => card(row.description_card_id).name), titles)
    assert.deepEqual(pair.map(row => card(row.reference_card_id).name), titles)
    const stack = document.groups.find(group => group.card_ids.includes(pair[0].description_card_id))
    const pos = stack.card_ids.indexOf(pair[0].description_card_id)
    assert.equal(stack.card_ids[pos + 1], pair[1].description_card_id)
    const points = await Promise.all(pair.map(row => page.locator(`[data-card-id="${row.description_card_id}"]`)
      .evaluate(el => [parseFloat(el.style.left), parseFloat(el.style.top)])))
    assert.equal(points[0][1], points[1][1])
    assert.ok(points[0][0] < points[1][0])
    assert.deepEqual(pair[0].scene_names, { s0: name, s1: alias })
    assert.deepEqual(pair[1].scene_names, { s0: name })
    const key = pair[0].description_card_id
    assert.deepEqual(origins[key].manual_scene_ids, ['s0', 's1'])
    assert.equal(origins[key].sources[0].excerpt, name)
    assert.equal(card(key).text, shared || first)
    assert.equal(document.cards.filter(row => row.text === first).length, 1)
    if (first === second) {
      if (shared) {
        const note = document.cards.find(row => row.text === first)
        assert.deepEqual(origins[note.id].applicability.shot_ids, shots.map(shot => shot.shot_id))
      }
      continue
    }
    for (const [i, text] of [first, second].entries()) {
      const [id, origin] = Object.entries(origins).find(([, value]) =>
        value.semantic_key === 'scene-object:s' + i + ':' + pair[0].object_id)
      assert.equal(card(id).text, text)
      assert.deepEqual(origin.applicability.shot_ids, [shots[i].shot_id])
    }
  }
  const [young, old] = objects.filter(row => row.story_id === members[0].main.id)
  const open = row => page.locator(`[data-card-id="${row.description_card_id}"]`).press('Enter')
  const text = page.getByRole('textbox', { name: '对象描述正文', exact: true })
  await open(young)
  await text.fill('青衫黑发')
  await open(old)
  assert.equal(await text.inputValue(), card(old.description_card_id).text)
  await open(young)
  assert.equal(await text.inputValue(), '青衫黑发')
  const after = await send(controls)
  assert.deepEqual(after.group_designs, before.group_designs)
  assert.deepEqual(after.clue_calls, before.clue_calls)
  assert.deepEqual(after.organization_calls, before.organization_calls)
  assert.deepEqual(after.media_calls, [])
} finally { await cleanup() }
