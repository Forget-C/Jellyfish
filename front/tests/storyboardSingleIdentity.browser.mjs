import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { createHash } from 'node:crypto'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

const { studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-single-identity-', port: 4976, apiPort: 8976,
  env: { CANVAS_TEST_CONTEXT: '1', CANVAS_BROWSER_STORYBOARD_REEXTRACT: '1' },
})
const page = await device({ viewport: { width: 1440, height: 900 } })
try {
  const send = async (url, data, method = data ? 'POST' : 'GET') => {
    const response = await page.request.fetch(url, { method, data })
    assert.ok(response.ok(), await response.text())
    return (await response.json()).data
  }
  const query = '?project_id=canvas-project'
  const drafts = studio + '/chapters/single/storyboard-drafts/'
  const actors = ['戴眼镜的男人', '林医生', '爸爸']
  const parts = actors.map(name => '甲组。' + name + '。')
  const raw = parts.join('')
  let end = 0
  const scenes = parts.map((part, index) => ({ id: 's' + index, title: '场景' + index, selected: index === 1,
    span: { start: end, end: end += part.length } }))
  await send(studio + '/chapters', { id: 'single', project_id: 'canvas-project', index: 0, title: '医院', raw_text: raw })
  const setup = async (title, range, partial = false) => {
    const path = drafts + crypto.randomUUID()
    let draft = await send(path + query, { name: title, revision: 0, stage: 'configure', scenes: range,
      source_version: createHash('sha256').update(raw).digest('hex') }, 'PUT')
    let story
    for (const [i, name] of actors.entries()) {
      const key = crypto.randomUUID()
      draft = await send(path + '/context' + query, { revision: draft.revision, scene_id: range[i].id, scope: 'object',
        object_id: key, object_action: 'add', object_name: name, object_kind: 'character',
        object_description: ['黑风衣', '白大褂', '灰毛衣'][i], object_span: { start: 3, end: 3 + name.length },
        choices: { [key]: i === 1 ? 'costume-character' : 'object-browser-character' },
        expected_images: { [key]: i === 1 ? 'costume-image' : 'object-browser-image' },
        ...(partial && (i === 2 ? { appearance_id: draft.contexts.s0.objects[0].appearance_id }
          : { appearance_name: i ? '老年' : '少年' })),
        story_ids: story ? { [key]: story } : {} }, 'PUT')
      story ??= draft.contexts.s0.objects[0].id
    }
    return { path, draft, story }
  }
  const { path } = await setup('单场交付', scenes)
  const button = name => page.getByRole('button', { name, exact: true })
  await page.goto(origin + '/projects/canvas-project?tab=chapters')
  await button('画布').click()
  await page.getByRole('button', { name: /^单场交付/ }).click()
  await button('生成分镜（1 场）').click()
  await button('创建画布').waitFor()
  const generated = await send(path + query)
  assert.equal(generated.runs.length, 1)
  await button('拍摄准备').click()
  await button('全场对象管理').click()
  await button('修改制作对象名称').click()
  const input = page.getByRole('textbox', { name: '制作对象名称', exact: true })
  await input.fill('林舟')
  await input.press('Enter')
  await page.getByRole('navigation', { name: '对象分组' }).getByText('林舟').waitFor()
  assert.deepEqual((await send(path + query)).runs, generated.runs)
  await button('返回').click()
  await button('分镜生成').click()
  const address = page.url()
  await button('创建画布').click()
  const canvas = '**/canvases/' + generated.canvas_id
  await page.waitForURL(canvas)
  await page.goto(address)
  await page.waitForURL(canvas)
  const { document } = await send(studio + '/generation-canvases/' + generated.canvas_id + query)
  const { objects, origins, shots } = document.storyboard
  assert.equal(objects.length, 1)
  const [member] = objects
  const card = id => document.cards.find(item => item.id === id)
  assert.equal(card(member.description_card_id).name, '林舟')
  assert.equal(card(member.reference_card_id).name, '林舟')
  assert.equal(card(member.reference_card_id).image_binding.file_id, 'costume-image')
  assert.deepEqual(shots[0].object_ids, [member.object_id])
  assert.deepEqual(origins[member.description_card_id].sources.map(row => row.excerpt), ['林医生'])
  const local = Object.entries(origins).find(([, origin]) => origin.semantic_key.startsWith('scene-object:s1:'))
  assert.equal(document.display_titles['card:' + local[0]], '场景1 · 林医生')
  assert.equal(card(local[0]).text, '白大褂')
  assert.deepEqual(local[1].applicability.shot_ids, [shots[0].shot_id])
  assert.doesNotMatch(JSON.stringify(document.cards), /黑风衣|灰毛衣|object-browser-image/)
  assert.equal((await send(studio + '/chapters/single/canvases' + query)).pagination.total, 1)
  // 同场同称呼的另一人已采用但未出镜，独立身份可与主角重名并使用同一主图。
  for (const partial of [false, true]) {
    const range = scenes.map(scene => ({ ...scene, selected: true }))
    const { path, story, draft } = await setup(partial ? '部分交付' : '全部交付', range, partial)
    const key = crypto.randomUUID()
    const added = await send(path + '/context' + query, { revision: draft.revision, scene_id: 's0', scope: 'object',
      object_id: key, object_action: 'add', object_name: actors[0], object_kind: 'character', object_description: '暗处的旁观者',
      choices: { [key]: 'object-browser-character' }, expected_images: { [key]: 'object-browser-image' } }, 'PUT')
    const other = added.contexts.s0.objects[1].id
    if (partial) {
      const prop = crypto.randomUUID()
      await send(path + '/context' + query, { revision: added.revision, scene_id: 's1', scope: 'object',
        choices: { [prop]: null }, object_id: prop, object_action: 'add', object_name: '病历', object_kind: 'prop' }, 'PUT')
    }
    const read = () => send(path + query)
    for (const scene of partial ? range.toReversed() : [null]) {
      await send(path + '/generate' + query, { scene_id: scene?.id, revision: (await read()).revision })
      for (let i = 0; i < 100 && !(await read()).runs.every(run => run.status === 'succeeded'); i++) await delay(150)
    }
    const generated = await read()
    assert.equal(generated.runs.length, 3)
    assert.equal(generated.contexts.s1.objects.length, partial ? 2 : 1)
    assert.deepEqual(generated.contexts.s0.objects.map(obj => obj.name), [actors[0], actors[0]])
    for (const id of [story, other]) {
      await send(path + '/story-names/' + id + query, { revision: (await read()).revision, name: '林舟' }, 'PATCH')
    }
    const named = await read()
    assert.deepEqual(named.runs, generated.runs)
    assert.deepEqual([named.story_names[story], named.story_names[other]], ['林舟', '林舟'])
    if (partial) {
      range[1].selected = false
      await send(path + query, { revision: named.revision, stage: 'configure', source_version: draft.source_version,
        scenes: range }, 'PUT')
    }
    const address = origin + '/projects/canvas-project?tab=chapters&canvases=single&draft=' + draft.id
    await page.goto(address)
    await button('创建画布').click()
    const canvas = '**/canvases/' + generated.canvas_id
    await page.waitForURL(canvas)
    await page.goto(address)
    await page.waitForURL(canvas)
    const { document } = await send(studio + '/generation-canvases/' + generated.canvas_id + query)
    const { objects, origins, shots, scenes: delivered } = document.storyboard
    const card = id => document.cards.find(item => item.id === id)
    assert.equal(objects.length, 2)
    assert.deepEqual(objects.map(row => card(row.description_card_id).name), ['林舟', '林舟（2）'])
    const [shared, extra] = objects
    if (partial) {
      assert.equal(shared.appearance_name, '少年')
      assert.equal(shared.story_name, '林舟')
      assert.equal(extra.story_name, '林舟')
      assert.equal(extra.scene_names.s0, actors[0])
    }
    assert.equal(card(extra.reference_card_id).image_binding.file_id, 'object-browser-image')
    const local = Object.entries(origins).find(([, row]) => row.semantic_key === 'scene-object:s0:' + extra.object_id)
    assert.equal(document.display_titles['card:' + local[0]], '场景0 · 戴眼镜的男人')
    assert.deepEqual(local[1].applicability.shot_ids, [])
    assert.equal(card(local[0]).text, '暗处的旁观者')
    assert.deepEqual(delivered.map(scene => card(scene.card_id).text), parts)
    assert.equal(document.cards.find(row => row.type === 'content.basis').text, raw)
    const indices = partial ? [0, 2] : [0, 1, 2]
    assert.equal(shots.length, indices.length)
    assert.deepEqual(origins[shared.description_card_id].sources.map(source => source.excerpt), indices.map(i => actors[i]))
    for (const [position, i] of indices.entries()) {
      const shot = shots[position]
      assert.deepEqual(shot.object_ids, [shared.object_id])
      assert.deepEqual(delivered[i].shot_ids, [shot.shot_id])
      const reference = card(shot.reference_overrides?.[shared.object_id] || shared.reference_card_id)
      assert.equal(reference.name, '林舟')
      assert.equal(reference.image_binding.file_id, i === 1 ? 'costume-image' : 'object-browser-image')
      const [note, origin] = Object.entries(origins).find(([, row]) => row.semantic_key === 'scene-object:s' + i + ':' + shared.object_id)
      assert.equal(document.display_titles['card:' + note], '场景' + i + ' · ' + actors[i])
      assert.equal(card(note).text, ['黑风衣', '白大褂', '灰毛衣'][i])
      assert.deepEqual(origin.applicability.shot_ids, [shot.shot_id])
    }
    if (partial) {
      assert.deepEqual(delivered[1].shot_ids, [])
      assert.equal(delivered[1].task_id, null)
      assert.doesNotMatch(JSON.stringify(document.cards), /白大褂|costume-image|病历/)
    }
  }
} catch (error) {
  console.error(await page.locator('body').innerText())
  throw error
} finally { await cleanup() }
