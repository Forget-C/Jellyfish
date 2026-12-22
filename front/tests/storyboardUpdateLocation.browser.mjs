import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
import { selectObjectGroup } from './storyboardObjectMenu.mjs'

const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-update-location-', port: 5902, apiPort: 9902, env: { CANVAS_TEST_CONTEXT: '1' },
})
const page = await device({ viewport: { width: 1440, height: 900 } })
page.setDefaultTimeout(6000)
try {
  const control = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, control)
  const path = studio + '/chapters/location/storyboard-drafts/' + crypto.randomUUID()
  const query = '?project_id=canvas-project'
  const review = path + '/cross-scene-objects' + query
  const read = () => send(path + query)
  const objects = path + '/objects' + query + '&scene_id=s'
  const raw = '甲组。小张。老李。阿霞。小吴。'
  const button = name => page.getByRole('button', { name, exact: true })
  await send(studio + '/chapters', { id: 'location', project_id: 'canvas-project', title: '换装', index: 0, raw_text: raw })
  await send(path + query, { revision: 0, stage: 'configure', name: '定位核对',
    source_version: createHash('sha256').update(raw).digest('hex'),
    scenes: [{ id: 's', title: '门厅', span: { start: 0, end: raw.length } }] }, 'PUT')
  const waitTask = async (previous, status) => {
    for (let i = 0; i < 100; i++) {
      const state = await send(objects)
      if (state.task_id !== previous && state.status === status) return state
      await delay(150)
    }
    assert.fail('等待提取状态超时 ' + status)
  }
  await send(control, { group_members: ['小张', '老李', '阿霞'] })
  await send(objects + '&request_id=' + crypto.randomUUID(), {})
  const first = await waitTask(null, 'succeeded')
  const initial = await send(review)
  await send(review, { revision: initial.revision, decisions: Object.fromEntries(initial.items.map(({ candidate, task_id }) =>
    [candidate.id, { task_id, story_id: candidate.id, ...(candidate.name === '小张'
      ? { asset_id: 'object-browser-character', image_file_id: 'object-browser-image' } : {}) }])) })
  const before = (await read()).contexts.s.objects
  const member = before.find(item => item.name === '小张')
  await send(control, { group_members: ['小吴', { kind: 'character', name: '老李', excerpt: '老李', description: '甲组服装' },
    { kind: 'character', name: '小张', excerpt: '小张。', description: '雨衣' }] })
  await page.goto(origin + '/projects/canvas-project?tab=chapters')
  await button('画布').click()
  await page.getByRole('region', { name: '创建中' }).getByText('定位核对').click()
  const retry = async () => {
    await button('重新提取').click()
  }
  await retry()
  const valid = await waitTask(first.task_id, 'succeeded')
  const verify = async () => {
    assert.deepEqual((await read()).contexts.s.objects, before)
    const { items } = await send(review)
    assert.equal(items.length, 4)
    const updates = items.filter(item => item.reason_code === 'updated')
    assert.deepEqual(updates.map(item => item.candidate.id), [member.id])
    assert.equal(updates[0].candidate.description, '雨衣')
    assert.equal(updates[0].image_file_id, 'object-browser-image')
    assert.equal(updates[0].task_id, valid.task_id)
    assert.equal(items.find(item => item.candidate.name === '小吴').adopted, false)
    await page.getByText(/已确认 3/).first().waitFor()
    await page.getByRole('tab', { name: '待确认 1 · 有更新 1' }).click()
    await button('查看小张详情').click()
    const detail = page.getByRole('region', { name: '对象详情' })
    if (await button('核对更新').isVisible()) await button('核对更新').click()
    await detail.getByText('新描述 · 雨衣').waitFor()
    await button('返回对象列表').click()
  }
  await verify()
  await button('全场对象管理').click()
  await selectObjectGroup(page, '小张')
  await button('已确认 3/4').waitFor()
  const detail = page.getByRole('region', { name: '对象详情' })
  await detail.getByText('当前描述 · 甲组服装').waitFor()
  await detail.getByText('新描述 · 雨衣').waitFor()
  await button('返回').click()
  let previous = valid.task_id
  for (const status of ['cancelled', 'failed']) {
    await send(control, { pause_worker: status === 'cancelled', fail_object_text: status === 'failed' ? raw : '' })
    await retry()
    if (status === 'cancelled') {
      await button('排队中').click()
      await page.getByRole('menuitem', { name: '取消提取' }).click()
    }
    const restored = await waitTask(previous, status)
    assert.equal(restored.candidate_task_id, valid.task_id)
    previous = restored.task_id
    await page.reload()
    await verify()
  }
  await button('批量确认').click()
  await button('确认（1）').waitFor()
  assert.equal(await page.getByRole('checkbox', { name: '选择小张' }).count(), 0)
  await button('确认（1）').click()
  await page.getByRole('tab', { name: '已确认 4' }).waitFor()
  const final = (await read()).contexts.s.objects
  assert.deepEqual(final.filter(item => item.name !== '小吴'), before)
  assert.equal(final.filter(item => item.name === '小吴').length, 1)
  assert.equal((await send(review)).items.find(item => item.candidate.id === member.id).reason_code, 'updated')
  const omitted = before.find(item => item.name === '阿霞')
  await send(control, { fail_object_text: '', group_members: [
    { kind: 'character', name: '张队长', story_id: member.id, excerpt: '小张。', description: member.description },
    { kind: 'character', name: '阿霞', story_id: omitted.id, excerpt: '阿霞。', description: omitted.description,
      appearance_kind: 'costume', appearance_name: '礼服' },
  ] })
  await button('重试提取').click()
  await waitTask(previous, 'succeeded')
  const changes = (await send(review)).items.filter(item => item.reason_code === 'updated')
  assert.equal(changes.length, 2)
  assert.equal(changes.find(item => item.candidate.id === member.id).candidate.name, '张队长')
  const costume = changes.find(item => item.candidate.id === omitted.id)
  assert.ok(costume.extracted_appearance_id)
  assert.notEqual(costume.extracted_appearance_id, costume.appearance_id)
  assert.deepEqual((await read()).contexts.s.objects, final)
} catch (error) {
  console.error(await page.locator('body').innerText())
  throw error
} finally { await cleanup() }
