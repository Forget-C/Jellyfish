import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-overlap-', port: 5126, apiPort: 9126, env: { CANVAS_TEST_CONTEXT: '1' },
})
const page = await device({ viewport: { width: 1440, height: 900 } })
try {
  const send = async (url, data, method = data ? 'POST' : 'GET') => {
    const response = await page.request.fetch(url, { method, data })
    assert.ok(response.ok(), await response.text())
    return (await response.json()).data
  }
  const path = studio + '/chapters/overlap/storyboard-drafts/' + crypto.randomUUID()
  const query = '?project_id=canvas-project'
  const read = () => send(path + query)
  const review = path + '/cross-scene-objects' + query
  const control = api + '/test/runtime-controls'
  const button = name => page.getByRole('button', { name, exact: true })
  const raw = '甲组。少年和老年阿明隔镜相见。两个保安对视。'.padEnd(178, '风') + '林渡走到屏幕前。'.padEnd(38, '雨') + '就在这时工程师拿起终端。'.padEnd(29, '雪') + '阿旧守在门外。'
  const actor = (name, start, end, description = '') => ({ kind: 'character', name, excerpt: raw.slice(start, end), description })
  await send(studio + '/chapters', { id: 'overlap', project_id: 'canvas-project', title: '重提', index: 0, raw_text: raw })
  await send(path + query, { revision: 0, stage: 'configure', name: '重提核对',
    source_version: createHash('sha256').update(raw).digest('hex'),
    scenes: [{ id: 's', title: '办公室', span: { start: 0, end: raw.length } }] }, 'PUT')
  const waitStatus = async (previous, status = 'succeeded') => {
    for (let i = 0; i < 100; i++) {
      const state = await read()
      if (state.object_task_ids.s !== previous && state.object_task_statuses.s === status) return state
      await delay(150)
    }
    assert.fail('提取未完成')
  }
  await send(control, { group_members: [actor('林渡', 178, 198), actor('工程师', 220, 244)] })
  await send(path + '/objects' + query + '&scene_id=s&request_id=' + crypto.randomUUID(), {})
  const before = await waitStatus()
  const initial = await send(review)
  await send(review, { revision: initial.revision, decisions: Object.fromEntries(initial.items.map(({ candidate, task_id }) =>
    [candidate.id, { task_id, story_id: candidate.id }])) })
  const saved = await send(path + '/context' + query, { revision: (await read()).revision, scope: 'object',
    scene_id: 's', object_id: 'manual', object_action: 'add', object_name: '阿旧', object_kind: 'character',
    object_description: '人工保留', choices: { manual: 'object-browser-character' },
    expected_images: { manual: 'object-browser-image' } }, 'PUT')
  const manual = saved.contexts.s.objects.at(-1)
  assert.equal(manual.span, null)
  const add = async (object_name, start, end, appearance_name, story) => {
    const result = await send(path + '/context' + query, { revision: (await read()).revision, scope: 'object',
      scene_id: 's', object_id: 'member', object_action: 'add', object_name, object_kind: 'character',
      object_span: { start, end }, appearance_name, choices: { member: null }, story_ids: story ? { member: story } : {},
    }, 'PUT')
    return result.contexts.s.objects.at(-1)
  }
  const guards = raw.indexOf('两个保安')
  const boy = await add('阿明', 3, guards, '少年')
  const elder = await add('阿明', 3, guards, '老年', boy.id)
  await add('保安', guards, guards + 6)
  await add('保安', guards + 1, guards + 7)
  const originals = (await read()).contexts.s.objects
  await page.goto(origin + '/projects/canvas-project?tab=chapters')
  await button('画布').click()
  await page.getByRole('region', { name: '创建中' }).getByText('重提核对').click()
  const expanded = [actor('林渡', 178, 216), actor('工程师', 216, 245)]
  await send(control, { group_members: expanded })
  await button('重新提取').click()
  const after = await waitStatus(before.object_task_ids.s)
  const latest = await send(review)
  assert.equal(latest.items.length, 7)
  assert.equal(after.object_review_states.s, 'reviewed')
  assert.deepEqual(latest.items.map(item => item.candidate.id), originals.map(item => item.id))
  const incoming = { ...actor('阿旧', 245, raw.length, '守在门外'), story_id: manual.id }
  await send(control, { group_members: [...expanded, incoming] })
  await button('重新提取').click()
  const changed = await waitStatus(after.object_task_ids.s)
  assert.deepEqual(changed.contexts.s.objects[2], { ...manual, span: { start: 245, end: raw.length }, excerpt: '阿旧守在门外。' })
  const updates = await send(review)
  assert.equal(updates.items.length, 7)
  const update = updates.items.find(item => item.candidate.id === manual.id)
  assert.equal(update.reason_code, 'updated')
  assert.equal(update.candidate.description, '守在门外')
  assert.equal(update.image_file_id, 'object-browser-image')
  // 同一摘录的不同形象靠明确形象对应。两位同名保安都有相近出处时不借用任何一位的资料。
  await send(control, { group_members: [
    ...[elder, boy].map(item => ({ ...actor('阿明', 2, guards), story_id: boy.id, appearance_id: item.appearance_id })),
    actor('保安', guards, guards + 7),
  ] })
  await button('重新提取').click()
  const last = await waitStatus(changed.object_task_ids.s)
  const ambiguous = (await send(review)).items.filter(item => !item.adopted)
  assert.deepEqual(ambiguous.map(item => item.candidate.name), ['保安'])
  assert.equal(ambiguous[0].story_id, null)
  assert.ok(!originals.some(item => item.id === ambiguous[0].candidate.id))
  // 两种终态均回退到最近成功批次，待核对对象与确认资料同时保留。
  await send(control, { hold_reference_update: true, group_members: expanded })
  await button('重新提取').click()
  const held = await waitStatus(last.object_task_ids.s, 'running')
  await send(api + '/api/v1/film/tasks/' + held.object_task_ids.s + '/cancel', {})
  await send(control, { hold_reference_update: false })
  const cancelled = await waitStatus(last.object_task_ids.s, 'cancelled')
  assert.deepEqual(cancelled.contexts.s.objects, changed.contexts.s.objects)
  assert.deepEqual((await send(review)).items.filter(item => !item.adopted), ambiguous)
  await send(control, { fail_object_text: raw })
  await button('重试提取 · 办公室').click()
  const failed = await waitStatus(cancelled.object_task_ids.s, 'failed')
  assert.deepEqual(failed.contexts.s.objects, changed.contexts.s.objects)
  assert.deepEqual((await send(review)).items.filter(item => !item.adopted), ambiguous)
} catch (error) {
  console.error(await page.locator('body').innerText())
  throw error
} finally { await cleanup() }
