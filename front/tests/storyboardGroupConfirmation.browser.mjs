import { timeoutAfterWrite } from './storyboardObjectMenu.mjs'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-confirm-groups-', port: 5116, apiPort: 9116, env: { CANVAS_TEST_CONTEXT: '1', CANVAS_BROWSER_STORYBOARD_REEXTRACT: '1' },
})
const page = await device()
try {
  const project = 'canvas-project'
  const id = crypto.randomUUID()
  const path = studio + '/chapters/costume/storyboard-drafts/' + id
  const query = '?project_id=' + project
  const cross = path + '/cross-scene-objects' + query
  const control = api + '/test/runtime-controls'
  let windowId
  page.on('request', req => { windowId = req.headers()['x-storyboard-window'] || windowId })
  const send = async (url, data, method = data ? 'POST' : 'GET') => {
    const response = await page.request.fetch(url, { method, data, headers: windowId ? { 'X-Storyboard-Window': windowId } : {} })
    assert.ok(response.ok(), await response.text())
    return (await response.json()).data
  }
  const read = () => send(path + query)
  const scenes = Array.from('abcd', (id, i) => ({ id, title: id + '组', span: { start: i * 18, end: i * 18 + 18 } }))
  const text = scenes.map(scene => '甲组。小张。林渡。工程师。老李。' + scene.id + '。').join('')
  await send(studio + '/chapters', { id: 'costume', project_id: project, title: '换装', index: 0, raw_text: text })
  await send(path + query, { revision: 0, stage: 'configure',
    source_version: createHash('sha256').update(text).digest('hex'),
    scenes }, 'PUT')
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
  await send(control, { group_members: ['小张', '林渡', '工程师'] })
  await extract(scenes.map(scene => scene.id))
  const before = await send(cross)
  const changes = {}
  for (const row of before.items) {
    const story = before.items.find(item => item.candidate.name === row.candidate.name)
    const change = changes[row.scene_id] ??= { task_id: row.task_id, items: {} }
    change.items[row.candidate.id] = { story_id: story.candidate.id }
    if (row.scene_id === 'b' && row.candidate.name === '小张') Object.assign(change.items[row.candidate.id], {
      reference_changed: true, asset_id: 'object-browser-character', image_file_id: 'object-browser-image',
    })
  }
  await send(path + '/candidate-edits' + query, { revision: before.revision, changes }, 'PUT')
  const images = studio + '/entities/character/object-browser-character/images'
  await send(images + '/' + (await send(images)).items[0].id, { file_id: 'costume-image' }, 'PATCH')
  const button = name => page.getByRole('button', { name, exact: true })
  await page.goto(origin + '/projects/' + project + '?tab=dashboard')
  await button('画布').click()
  await page.getByRole('region', { name: '创建中' }).getByText('配置分镜').click()
  const refs = page.getByRole('region', { name: '对象参考' })
  await timeoutAfterWrite(page, 'context')
  await refs.getByRole('article', { name: '小张 · 待确认' }).getByRole('button', { name: '确认', exact: true }).click()
  await refs.getByRole('article', { name: '小张 · 已确认' }).waitFor()
  await send(control, { pause_worker: true })
  const state = await read()
  await send(path + '/object-batch' + query, { revision: state.revision, request_id: crypto.randomUUID(),
    discard_candidate_scenes: ['d'], targets: { d: state.object_task_ids.d } })
  await page.reload()
  await button('全场对象管理').click()
  const nav = page.getByRole('navigation', { name: '对象分组' })
  const action = (name, label = '确认本组') => nav.locator('.storyboard-object-group').filter({ hasText: name })
    .getByRole('button', { name: label, exact: true })
  const remaining = action('小张', '确认剩余')
  await remaining.waitFor({ timeout: 5000 })
  assert.match(await remaining.getAttribute('aria-description'), /可确认 2 个.*已确认 1 个.*重提中 1 个/)
  await timeoutAfterWrite(page, 'cross-scene-objects')
  await remaining.press('Enter')
  await button('已确认 3/12').waitFor({ timeout: 5000 })
  assert.equal((await read()).contexts.b.objects[0].image_file_id, 'object-browser-image')
  await action('林渡').press('Enter')
  await action('工程师').press('Enter')
  await button('已确认 9/12').waitFor({ timeout: 8000 })
  await page.getByText('待确认 3 组', { exact: true }).waitFor()
  assert.ok(await button('下一组').isDisabled())
  assert.match(await button('下一组').getAttribute('aria-description'), /暂不可操作/)
  await page.reload()
  await button('已确认 9/12').waitFor()
  await button('返回').click()
  await refs.getByRole('article', { name: '林渡 · 已确认' }).waitFor()
  await refs.getByRole('article', { name: '工程师 · 已确认' }).waitFor()
  assert.equal((await send(cross)).items.filter(row => row.adopted).length, 9)
} finally {
  await cleanup()
}
