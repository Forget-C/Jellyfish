import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

const { studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-semantic-', port: 5127, apiPort: 9127, env: { CANVAS_TEST_CONTEXT: '1' },
})
const page = await device({ viewport: { width: 1440, height: 900 } })
try {
  const send = async (url, data, method = data ? 'POST' : 'GET') => {
    const response = await page.request.fetch(url, { method, data })
    assert.ok(response.ok(), await response.text())
    return (await response.json()).data
  }
  const path = studio + '/chapters/semantic/storyboard-drafts/' + crypto.randomUUID()
  const query = '?project_id=canvas-project'
  const read = () => send(path + query)
  const review = path + '/cross-scene-objects' + query
  const button = name => page.getByRole('button', { name, exact: true })
  const raw = '甲组。怪手从屏幕探出。东门保安守岗。西门保安抬头。那只手随即拉拽林渡。远处保安惊叫。女经理走近。接着女经理递出手机。'
  await send(studio + '/chapters', { id: 'semantic', project_id: 'canvas-project', title: '重提', index: 0, raw_text: raw })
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
  const add = async (name, excerpt) => {
    const start = raw.indexOf(excerpt)
    const saved = await send(path + '/context' + query, { revision: (await read()).revision, scope: 'object',
      scene_id: 's', object_id: 'member', object_action: 'add', object_name: name, object_kind: 'character',
      object_description: '人工保留', object_span: { start, end: start + excerpt.length },
      choices: { member: 'object-browser-character' }, expected_images: { member: 'object-browser-image' } }, 'PUT')
    return saved.contexts.s.objects.at(-1)
  }
  const hand = await add('怪手', '怪手从屏幕探出。')
  await add('保安', '东门保安守岗。')
  await add('保安', '西门保安抬头。')
  const manager = await add('女经理', '女经理递出手机。')
  const before = (await read()).contexts.s.objects
  await page.goto(origin + '/projects/canvas-project?tab=chapters')
  await button('画布').click()
  await page.getByRole('region', { name: '创建中' }).getByText('重提核对').click()
  await button('提取对象').click()
  const after = await waitStatus()
  assert.deepEqual(after.contexts.s.objects, before)
  const { items } = await send(review)
  assert.equal(items.length, 5)
  const expanded = items.find(row => row.candidate.id === manager.id)
  assert.equal(expanded.reason_code, 'updated')
  assert.equal(expanded.candidate.excerpt, '接着女经理递出手机。')
  assert.deepEqual(after.contexts.s.merged_sources[manager.id], ['女经理走近。'])
  const update = items.find(row => row.candidate.id === hand.id)
  assert.equal(update.reason_code, 'updated')
  assert.equal(update.image_file_id, 'object-browser-image')
  assert.equal(update.candidate.description, '拉拽林渡')
  const unknown = items.find(row => !row.adopted && row.candidate.name === '保安')
  assert.equal(unknown.image_file_id, null)
  assert.equal(unknown.story_id, null)
  assert.equal(unknown.reason_code, 'match_required')
  assert.deepEqual(unknown.match_ids, before.slice(1, 3).map(item => item.id))
  await button('全场对象管理').click()
  await page.getByRole('navigation', { name: '对象分组' }).getByRole('button', { name: /待匹配/ }).click()
  const selection = page.getByRole('group', { name: '待匹配' })
  await selection.getByRole('button', { name: /西门保安抬头/ }).click()
  await selection.waitFor({ state: 'hidden', timeout: 5000 })
  const updated = (await send(review)).items.find(row => row.candidate.id === before[2].id)
  assert.equal(updated.reason_code, 'updated')
  assert.equal(updated.candidate.excerpt, '远处保安惊叫。')
  assert.deepEqual((await read()).contexts.s.objects, before)
} finally { await cleanup() }
