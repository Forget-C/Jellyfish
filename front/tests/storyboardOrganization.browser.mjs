import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-org23-', port: 5123, apiPort: 9123, env: { CANVAS_TEST_CONTEXT: '1' },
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
  const control = api + '/test/runtime-controls'
  const a = '甲组。林医生就是林渡，左眉有疤，正在值班。医院保安。'
  const b = '乙组。林渡左眉有疤，回家换衣。小区保安。'
  const c = '甲组。旧人。'
  const text = a + b + c
  const person = (name, excerpt, description) => ({ kind: 'character', name, excerpt, description })
  await send(control, { organization_sources: {
    [a]: [person('林医生', '林医生就是林渡，左眉有疤，正在值班。', '左眉有疤，正在值班'), person('保安', '医院保安。', '医院门口')],
    [b]: [person('林渡', '林渡左眉有疤，回家换衣。', '左眉有疤，回家换衣'), person('保安', '小区保安。', '小区门口')],
  } })
  await send(studio + '/chapters', { id: 'costume', project_id: project, title: '归组', index: 0, raw_text: text })
  await send(path + query, { revision: 0, stage: 'configure',
    source_version: createHash('sha256').update(text).digest('hex'),
    scenes: [{ id: 'a', title: '医院', span: { start: 0, end: a.length } },
      { id: 'b', title: '小区', predecessor_id: 'a', span: { start: a.length, end: a.length + b.length } },
      { id: 'c', title: '往事', predecessor_id: 'b', span: { start: a.length + b.length, end: text.length } }] }, 'PUT')
  const button = name => page.getByRole('button', { name, exact: true })
  await page.goto(origin + '/projects/canvas-project?tab=dashboard')
  await button('画布').click()
  await page.getByRole('region', { name: '创建中' }).getByText('配置分镜').click()
  const until = async predicate => {
    for (let i = 0; i < 100; i++) {
      if (await predicate()) return
      await delay(100)
    }
    assert.fail('未按期收到后台结果 ' + JSON.stringify((await read()).object_task_statuses))
  }
  const batch = async targets => {
    const { revision } = await read()
    const body = { revision, request_id: crypto.randomUUID(), targets }
    await send(path + '/object-batch' + query, body)
    await send(path + '/object-batch' + query, body)
  }
  await batch({ c: null })
  await until(async () => (await read()).object_task_statuses.c === 'succeeded')
  const old = (await send(cross)).items[0]
  await send(control, { fail_object_text: c, hold_organization: true, fail_organization: true })
  await batch({ a: null, b: null, c: old.task_id })
  await page.goto('about:blank')
  await until(async () => (await read()).object_task_statuses.c === 'failed')
  const calls = async () => (await (await page.request.get(control)).json()).organization_calls?.length || 0
  await until(async () => await calls() === 1)
  const sources = (await read()).object_task_ids
  await page.goto(origin + '/projects/canvas-project?tab=dashboard')
  await button('画布').click()
  await page.getByRole('region', { name: '创建中' }).getByText('配置分镜').click()
  const progress = page.getByText('正在整理对象', { exact: true })
  await progress.waitFor({ timeout: 4000 })
  await button('查看保安详情').click()
  await page.getByRole('textbox', { name: '本场描述' }).fill('守在医院门口')
  await until(async () => (await send(cross)).items.some(row => row.candidate.description === '守在医院门口'))
  await button('返回对象列表').click()
  await page.getByRole('article', { name: '保安 · 待确认' }).getByRole('button', { name: '确认', exact: true }).click()
  await until(async () => (await read()).contexts.a?.objects?.length === 1)
  await button('全场对象管理').click()
  await progress.waitFor()
  await send(control, { hold_organization: false })
  await button('重新整理').waitFor()
  await page.reload()
  await button('重新整理').waitFor()
  assert.equal((await send(cross)).items.length, 5)
  await send(control, { fail_organization: false })
  const [failed] = Object.keys((await read()).organization_tasks)
  await button('重新整理').click()
  await send(path + '/object-organization/' + failed + '/retry' + query, {})
  await until(async () => Object.values((await read()).story_names).includes('林渡'))
  await button('重新整理').waitFor({ state: 'hidden' })
  await progress.waitFor({ state: 'hidden' })
  assert.equal(await calls(), 2)
  assert.deepEqual((await read()).object_task_ids, sources)
  if (await button('全场对象管理').isVisible()) await button('全场对象管理').click()
  await page.getByRole('navigation', { name: '对象分组' }).getByRole('button', { name: /^林渡 人物 · 2 场/ }).waitFor()
  const { items } = await send(cross)
  assert.equal(items.length, 5)
  assert.equal(items.find(row => row.scene_id === 'c').task_id, old.task_id)
  const people = items.filter(row => row.candidate.name.startsWith('林'))
  assert.ok(people[0].story_id && people[0].story_id === people[1].story_id)
  assert.deepEqual(people.map(row => row.candidate.description), ['正在值班', '回家换衣'])
  const draft = await read()
  assert.equal(draft.appearances[people[0].story_id].default.description, '左眉有疤')
  const guards = items.filter(row => row.candidate.name === '保安')
  assert.ok(guards.some(row => row.adopted && row.candidate.description === '守在医院门口'))
  assert.equal(new Set(guards.map(row => row.story_id || row.candidate.id)).size, 2)
  await button('返回').click()
  await page.getByRole('tab', { name: /待确认/ }).click()
  await page.getByRole('article', { name: '林医生 · 待确认' }).getByRole('button', { name: '确认', exact: true }).click()
  await until(async () => (await read()).contexts.a?.objects?.length === 2)
  const saved = (await read()).contexts.a.objects.find(item => item.name === '林医生')
  assert.equal(saved.description, '正在值班')
  assert.equal(saved.story_id || saved.id, people[0].story_id)
} finally {
  await cleanup()
}
