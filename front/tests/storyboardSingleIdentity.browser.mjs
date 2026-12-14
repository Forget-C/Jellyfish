import assert from 'node:assert/strict'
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
  const path = studio + '/chapters/single/storyboard-drafts/' + crypto.randomUUID()
  const actors = ['戴眼镜的男人', '林医生', '爸爸']
  const parts = actors.map(name => '甲组。' + name + '。')
  const raw = parts.join('')
  let end = 0
  const scenes = parts.map((part, index) => ({ id: 's' + index, title: '场景' + index, selected: index === 1,
    span: { start: end, end: end += part.length } }))
  await send(studio + '/chapters', { id: 'single', project_id: 'canvas-project', index: 0, title: '医院', raw_text: raw })
  let draft = await send(path + query, { name: '单场交付', revision: 0, stage: 'configure', scenes,
    source_version: createHash('sha256').update(raw).digest('hex') }, 'PUT')
  let story
  for (const [i, name] of actors.entries()) {
    const key = crypto.randomUUID()
    draft = await send(path + '/context' + query, { revision: draft.revision, scene_id: scenes[i].id, scope: 'object',
      object_id: key, object_action: 'add', object_name: name, object_kind: 'character',
      object_description: ['黑风衣', '白大褂', '灰毛衣'][i], object_span: { start: 3, end: 3 + name.length },
      choices: { [key]: i === 1 ? 'costume-character' : 'object-browser-character' },
      expected_images: { [key]: i === 1 ? 'costume-image' : 'object-browser-image' },
      story_ids: story ? { [key]: story } : {} }, 'PUT')
    story ??= draft.contexts.s0.objects[0].id
  }
  const button = name => page.getByRole('button', { name, exact: true })
  await page.goto(origin + '/projects/canvas-project?tab=chapters')
  await button('画布').click()
  await page.getByRole('button', { name: /^单场交付/ }).click()
  await button('生成分镜（1 场）').click()
  await button('创建画布').waitFor()
  const generated = await send(path + query)
  assert.equal(generated.runs.length, 1)
  await button('分镜配置').click()
  await button('全场对象管理').click()
  await button('修改故事身份名称').click()
  const input = page.getByRole('textbox', { name: '故事身份名称', exact: true })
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
} catch (error) {
  console.error(await page.locator('body').innerText())
  throw error
} finally { await cleanup() }
