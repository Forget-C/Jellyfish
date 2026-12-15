import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-semantics-', port: 4821, apiPort: 8821, env: { CANVAS_TEST_CONTEXT: '1' },
})
try {
  const page = await device()
  const project = 'canvas-project'
  const id = crypto.randomUUID()
  const path = studio + '/chapters/semantics/storyboard-drafts/' + id
  const query = '?project_id=' + project
  const send = async (url, data, method = data ? 'POST' : 'GET') => {
    const response = await page.request.fetch(url, { method, data })
    assert.ok(response.ok(), await response.text())
    return (await response.json()).data
  }
  const calls = async () => (await page.request.get(api + '/test/runtime-controls')).json()
  const texts = ['甲组。医院保安值班。快递员提箱钻入侧门。', '乙组。沈星从门内出来递出包裹。', '甲组。小区保安站岗。']
  const actor = (name, excerpt) => ({ kind: 'character', name, excerpt, description: name })
  const setup = await page.request.post(api + '/test/runtime-controls', { data: { organization_sources: {
    [texts[0]]: [actor('快递员', '快递员提箱钻入侧门。'), actor('保安', '医院保安值班。')],
    [texts[1]]: [actor('沈星', texts[1].slice(3))],
    [texts[2]]: [actor('保安', texts[2].slice(3))],
  } } })
  assert.ok(setup.ok())
  const detail = '快递员又名沈星。'
  const tone = '采用冷色调。'
  const raw = texts.join('') + detail + tone + '下集揭秘。'
  await send(studio + '/chapters', { id: 'semantics', project_id: project, title: '快递', index: 0, raw_text: raw })
  const scenes = texts.map((text, i) => {
    const start = raw.indexOf(text)
    return { id: 'abc'[i], title: '地点' + i, span: { start, end: start + text.length } }
  })
  const initial = await send(path + query, { revision: 0, stage: 'configure', scenes,
    source_notes: [
      { id: 'alias', category: 'continuity', span: { start: raw.indexOf(detail), end: raw.indexOf(tone) } },
      { id: 'tone', category: 'shooting', span: { start: raw.indexOf(tone), end: raw.indexOf('下集') } },
      { id: 'future', category: 'cross_episode', span: { start: raw.indexOf('下集'), end: raw.length } },
    ],
    source_version: createHash('sha256').update(raw).digest('hex') }, 'PUT')
  await send(path + '/context' + query, { revision: initial.revision, scene_id: 'a', scope: 'shared_notes', shooting_notes: [
    { id: 'who', text: detail, source_note_ids: ['alias'], scene_ids: ['a', 'b'] },
    { id: 'look', text: tone, source_note_ids: ['tone'] },
    { id: 'maybe', text: '疑似同伙', choice: 'review' },
  ] }, 'PUT')
  const button = name => page.getByRole('button', { name, exact: true })
  await page.goto(origin + '/projects/canvas-project?tab=dashboard')
  await button('画布').click()
  await page.getByRole('region', { name: '创建中' }).getByText('配置分镜').click()
  assert.equal((await calls()).model_invocations || 0, 0)
  await button('批量提取对象').click()
  await button('提取所选（3 场）').click()
  await page.getByRole('article', { name: '快递员 · 待确认' }).waitFor()
  await button('全场对象管理').click()
  await page.getByRole('navigation', { name: '对象分组' }).getByRole('button', { name: /^沈星 人物 · 2 场/ }).waitFor({ timeout: 8000 })
  const { organization_calls, note_objects, clue_calls } = await calls()
  assert.doesNotMatch(JSON.stringify([organization_calls, note_objects, clue_calls]), /冷色调|下集揭秘|疑似同伙/)
  for (const row of [...note_objects, ...organization_calls[0].scene_context]) {
    assert.equal(JSON.stringify(row).includes(detail), (row.scene ?? row.sequence_id) !== 'c')
  }
  assert.equal(organization_calls.length, 1)
  assert.deepEqual(organization_calls[0].scene_context.map(scene => scene.text), texts)
  const { items } = await send(path + '/cross-scene-objects' + query)
  const people = items.filter(row => row.candidate.name !== '保安')
  assert.deepEqual(people.map(row => row.candidate.name), ['快递员', '沈星'])
  assert.ok(people[0].story_id && people[0].story_id === people[1].story_id)
  assert.ok(people.every(row => !row.adopted && !row.image_file_id))
  const guards = items.filter(row => row.candidate.name === '保安')
  assert.equal(new Set(guards.map(row => row.story_id || row.candidate.id)).size, 2)
} finally {
  await cleanup()
}
