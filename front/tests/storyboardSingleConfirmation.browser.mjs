import { selectObjectGroup } from './storyboardObjectMenu.mjs'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

const { studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-single-', port: 5091, apiPort: 9091, env: { CANVAS_TEST_CONTEXT: '1' },
})
const page = await device()
try {
  const project = 'canvas-project'
  const id = crypto.randomUUID()
  const path = studio + '/chapters/costume/storyboard-drafts/' + id
  const query = '?project_id=' + project
  const cross = path + '/cross-scene-objects' + query
  let windowId
  page.on('request', req => { windowId = req.headers()['x-storyboard-window'] || windowId })
  const send = async (url, data, method = data ? 'POST' : 'GET') => {
    const response = await page.request.fetch(url, { method, data, headers: windowId ? { 'X-Storyboard-Window': windowId } : {} })
    assert.ok(response.ok(), await response.text())
    return (await response.json()).data
  }
  const read = () => send(path + query)
  const text = '甲组。小张。乙组。小王。老李。'
  await send(studio + '/chapters', { id: 'costume', project_id: project, title: '换装', index: 0, raw_text: text })
  await send(path + query, { revision: 0, stage: 'configure',
    source_version: createHash('sha256').update(text).digest('hex'),
    scenes: [{ id: 'a', title: '甲组', span: { start: 0, end: 6 } },
      { id: 'b', title: '乙组', predecessor_id: 'a', span: { start: 6, end: text.length } }] }, 'PUT')
  const extract = async targets => {
    const state = await read()
    await send(path + '/object-batch' + query, { revision: state.revision, request_id: crypto.randomUUID(),
      targets: Object.fromEntries(targets.map(key => [key, state.object_task_ids?.[key] ?? null])) })
    for (let i = 0; i < 100; i++) {
      const current = await read()
      if (targets.every(key => current.object_task_statuses[key] === 'succeeded' &&
        current.object_task_ids[key] !== state.object_task_ids?.[key])) return current
      await delay(150)
    }
    assert.fail('等待对象提取超时')
  }
  const state = await extract(['a', 'b'])
  const { items } = await send(cross)
  const wang = items.find(row => row.candidate.name === '小王')
  const zhang = items.find(row => row.candidate.name === '小张')
  const li = items.find(row => row.candidate.name === '老李')
  await send(path + '/candidate-edits' + query, { revision: state.revision,
    changes: {
      a: { task_id: zhang.task_id, items: { [zhang.candidate.id]: { story_id: zhang.candidate.id, description: '', appearance_name: '少年' } } },
      b: { task_id: wang.task_id, items: {
        [li.candidate.id]: { story_id: zhang.candidate.id },
        [wang.candidate.id]: {
          reference_changed: true, asset_id: 'object-browser-character', image_file_id: 'object-browser-image',
        },
      } },
    } }, 'PUT')
  const before = (await send(cross)).items.find(row => row.candidate.id === li.candidate.id)
  const images = studio + '/entities/character/object-browser-character/images'
  await send(images + '/' + (await send(images)).items[0].id, { file_id: 'costume-image' }, 'PATCH')
  const button = name => page.getByRole('button', { name, exact: true })
  await page.goto(origin + '/projects/canvas-project?tab=dashboard')
  await button('画布').click()
  await page.getByRole('region', { name: '创建中' }).getByText('配置分镜').click()
  const refs = page.getByRole('region', { name: '对象参考' })
  await refs.getByRole('article', { name: /^小张/ }).getByRole('button', { name: '确认', exact: true }).click()
  await refs.getByRole('article', { name: '小张 · 已确认' }).waitFor()
  assert.deepEqual((await read()).contexts.a.objects.map(row => row.name), ['小张'])
  await page.reload()
  await button('全场对象管理').click()
  await selectObjectGroup(page, '小王')
  await button('确认对象').click()
  await page.getByText('已确认', { exact: true }).first().waitFor()
  await page.reload()
  await page.getByText('已确认', { exact: true }).first().waitFor()
  const current = await read()
  assert.deepEqual(current.contexts.a.objects.map(row => row.name), ['小张'])
  assert.deepEqual(current.contexts.b.objects.map(row => row.name), ['小王'])
  assert.equal(current.contexts.b.objects[0].image_file_id, 'object-browser-image')
  assert.deepEqual(current.expired_reference_ids, ['b'])
  assert.equal(current.contexts.a.objects[0].description, '')
  const zhangAppearance = current.contexts.a.objects[0].appearance_id
  assert.equal(current.appearances[zhang.candidate.id][zhangAppearance].name, '少年')
  assert.deepEqual((await send(cross)).items.filter(row => !row.adopted), [before])
} finally {
  await cleanup()
}
