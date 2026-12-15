import { timeoutAfterWrite } from './storyboardObjectMenu.mjs'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-del29-', port: 5129, apiPort: 9129, env: { CANVAS_TEST_CONTEXT: '1' },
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
  const text = '甲组。小张。老李。'
  await send(api + '/test/runtime-controls', { group_members: ['小张', '老李'] })
  await send(studio + '/chapters', { id: 'costume', project_id: project, title: '删除', index: 0, raw_text: text })
  await send(path + query, { revision: 0, stage: 'configure',
    source_version: createHash('sha256').update(text).digest('hex'),
    scenes: [{ id: 'a', title: '甲场', span: { start: 0, end: text.length } }] }, 'PUT')
  const button = name => page.getByRole('button', { name, exact: true })
  await page.goto(origin + '/projects/canvas-project?tab=dashboard')
  await button('画布').click()
  await page.getByRole('region', { name: '创建中' }).getByText('配置分镜').click()
  const extract = async () => {
    const state = await read()
    await send(path + '/object-batch' + query, { revision: state.revision, request_id: crypto.randomUUID(),
      targets: { a: state.object_task_ids.a ?? null } })
    for (let i = 0; i < 100; i++) {
      if ((await read()).object_task_statuses.a === 'succeeded') return
      await delay(100)
    }
    assert.fail('等待提取超时')
  }
  await send(api + '/test/runtime-controls', { organization_sources: { [text]: [] } })
  await button('提取对象').click()
  await button('重新提取').waitFor()
  await button('全场对象管理').click()
  await button('添加对象').click({ timeout: 4000 })
  await page.getByRole('region', { name: '对象详情' }).getByLabel('本场名称').fill('旁白')
  await button('添加并确认').click()
  await button('查看旁白详情').waitFor()
  await button('更多操作：旁白').click()
  await page.getByRole('menuitem', { name: '删除对象' }).click()
  await button('确认删除').click()
  await button('查看旁白详情').waitFor({ state: 'hidden' })
  await send(api + '/test/runtime-controls', { organization_sources: {} })
  await extract()
  const { revision, items: [candidate, confirmed] } = await send(cross)
  const asset = studio + '/entities/character/object-browser-character'
  const resource = await send(asset)
  const staged = await send(path + '/candidate-edits' + query, { revision, changes: { a: {
    task_id: candidate.task_id, items: { [candidate.candidate.id]: { description: '红色外套' } },
  } } }, 'PUT')
  await send(cross, { revision: staged.revision, decisions: { [confirmed.candidate.id]: {
    task_id: confirmed.task_id, story_id: confirmed.story_id, asset_id: 'object-browser-character',
    image_file_id: 'object-browser-image',
  } } })
  const before = await read()
  await page.reload()
  await page.getByRole('tab', { name: '待确认 1' }).click()
  const remove = async trigger => {
    await button(trigger).click()
    await page.getByRole('menuitem', { name: '删除对象' }).click({ timeout: 3000 })
  }
  await remove('更多操作：小张')
  await page.getByText(/暂存修改.*项目资源/).waitFor()
  await page.getByRole('button', { name: /^取 *消$/ }).click()
  assert.deepEqual(await read(), before)
  await remove('更多操作：小张')
  await button('确认删除').click()
  await button('查看老李详情').waitFor()
  const after = await read()
  assert.deepEqual(after.contexts.a.objects, before.contexts.a.objects)
  assert.deepEqual(after.candidate_edits, {})
  const restore = (revision, item) => page.request.put(path + '/context' + query, {
    headers: { 'X-Storyboard-Window': windowId }, data: {
      revision, scene_id: 'a', scope: 'object', object_action: 'undo_discard',
      object_task: item.task_id, object_id: item.candidate.id, choices: { [item.candidate.id]: null },
    },
  })
  assert.equal((await restore(after.revision, candidate)).status(), 409)
  await button('全场对象管理').click()
  await remove('分组操作')
  await page.getByText(/保留项目资源/).waitFor()
  await button('确认删除').click()
  await page.getByText('暂无对象', { exact: true }).first().waitFor()
  await page.getByRole('navigation', { name: '对象分组' }).waitFor()
  await button('添加对象').waitFor()
  await page.reload()
  const empty = await read()
  assert.deepEqual(empty.contexts.a.objects, [])
  assert.equal(empty.contexts.a.skipped_objects, false)
  assert.deepEqual((await send(cross)).items, [])
  assert.deepEqual(await send(asset), resource)
  await extract()
  assert.deepEqual((await send(cross)).items.map(item => item.candidate.name), [])
  await page.reload()
  await button('返回').click()
  await button('更多操作').click()
  const allowed = page.waitForResponse(response => response.url().includes('/context?') && response.request().method() === 'PUT')
  await page.getByRole('menuitem', { name: '允许重新识别本场已删除对象' }).click()
  await button('允许重新识别').click()
  assert.equal((await allowed).status(), 200)
  assert.deepEqual((await send(cross)).items, [])
  await send(api + '/test/runtime-controls', { group_members: [
    { kind: 'character', name: '小张', excerpt: '小张。', appearance_name: '少年', appearance_kind: 'age' }, '老李',
  ] })
  await extract()
  await page.reload()
  const rediscovered = (await send(cross)).items
  assert.equal(rediscovered.length, 2)
  assert.ok(rediscovered.every(row => !row.adopted && row.candidate.description !== '红色外套'))
  const undo = button('撤销')
  await timeoutAfterWrite(page, 'context')
  await remove('更多操作：小张')
  await undo.waitFor({ timeout: 3000 })
  assert.equal((await send(cross)).items.length, 1)
  await timeoutAfterWrite(page, 'context')
  await undo.click()
  await button('查看小张详情').waitFor()
  assert.deepEqual((await send(cross)).items, rediscovered)
  await remove('更多操作：小张')
  await undo.waitFor()
  const deleted = await read()
  await undo.waitFor({ state: 'hidden', timeout: 6500 })
  const young = rediscovered.find(row => row.candidate.name === '小张')
  assert.equal(deleted.appearances?.[young.story_id]?.[young.appearance_id]?.name, '少年')
  assert.equal((await restore(deleted.revision, young)).status(), 409)
  assert.equal((await send(cross)).items.length, 1)
  await button('全场对象管理').click()
  await remove('分组操作')
  await undo.click()
  await page.getByRole('textbox', { name: '本场名称' }).waitFor()
  assert.deepEqual((await send(cross)).items, rediscovered.filter(row => row.candidate.name === '老李'))
} finally {
  await cleanup()
}
