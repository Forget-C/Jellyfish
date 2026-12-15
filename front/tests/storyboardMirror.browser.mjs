import { selectObjectGroup } from './storyboardObjectMenu.mjs'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-mirror22-', port: 5122, apiPort: 9122, env: { CANVAS_TEST_CONTEXT: '1' },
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
  const excerpt = '老年的林渡站在镜子前，镜中却映出少年时期的自己'
  const props = '手表，\n 实体键条。'
  const first = '甲组。' + excerpt + props
  const second = '乙组。少年林渡回头。少年林渡微笑。实验室和怀表由完好变为受损。'
  const text = first + second
  await send(api + '/test/runtime-controls', { group_members: ['老年', '少年', '少年'].map(appearance_name => ({
    kind: 'character', name: '林渡', excerpt, appearance_name, appearance_kind: 'age', local_group: '镜中人',
  })) })
  await send(studio + '/chapters', { id: 'costume', project_id: project, title: '镜子', index: 0, raw_text: text })
  await send(path + query, { revision: 0, stage: 'configure',
    source_version: createHash('sha256').update(text).digest('hex'),
    scenes: [{ id: 'a', title: '镜中', span: { start: 0, end: first.length } },
      { id: 'b', title: '回忆', predecessor_id: 'a', span: { start: first.length, end: text.length } }] }, 'PUT')
  const button = name => page.getByRole('button', { name, exact: true })
  await page.goto(origin + '/projects/canvas-project?tab=dashboard')
  await button('画布').click()
  await page.getByRole('region', { name: '创建中' }).getByText('配置分镜').click()
  const before = await read()
  await send(path + '/object-batch' + query, { revision: before.revision, request_id: crypto.randomUUID(), targets: { a: null } })
  for (let i = 0; i < 100; i++) {
    const status = (await read()).object_task_statuses.a
    if (status === 'succeeded') break
    if (status === 'failed') assert.fail((await send(path + '/objects' + query + '&scene_id=a')).error)
    await delay(150)
  }
  const { items } = await send(cross)
  assert.equal(items.length, 2)
  assert.ok(items[0].story_id && items[0].story_id === items[1].story_id)
  assert.equal(new Set(items.map(row => row.candidate.id)).size, 2)
  await page.reload()
  const refs = page.getByRole('region', { name: '对象参考' })
  for (let i = 0; i < 2; i++) {
    if (i) await refs.getByText('待确认 1', { exact: true }).click()
    await refs.getByRole('button', { name: '确认', exact: true }).first().click()
    await refs.getByRole('article', { name: '林渡 · 已确认' }).nth(i).waitFor()
    await page.reload()
  }
  const state = await read()
  const members = state.contexts.a.objects
  assert.equal(members.length, 2)
  assert.deepEqual(members.map(obj => {
    assert.equal(text.slice(obj.span.start, obj.span.end), excerpt)
    assert.equal(obj.story_id || obj.id, items[0].story_id)
    return state.appearances[items[0].story_id][obj.appearance_id].name
  }).sort(), ['少年', '老年'])
  assert.ok((await send(cross)).items.every(row => row.adopted))
  const story = items[0].story_id
  const young = members.find(obj => state.appearances[story][obj.appearance_id].name === '少年')
  await send(api + '/test/runtime-controls', { group_members: [
    ...['少年林渡回头。', '少年林渡微笑。'].map(excerpt => ({
      kind: 'character', name: '林渡', story_id: story, appearance_id: young.appearance_id,
      appearance_kind: 'age', appearance_name: '幼时', excerpt,
    })),
    ...['scene', 'prop'].flatMap(kind => ['完好', '受损'].map(appearance_name => ({
      kind, name: kind === 'scene' ? '实验室' : '怀表', local_group: kind,
      appearance_name, appearance_kind: 'condition', excerpt: '实验室和怀表由完好变为受损。',
    }))),
  ] })
  await send(path + '/object-batch' + query, { revision: state.revision, request_id: crypto.randomUUID(), targets: { b: null } })
  for (let i = 0; i < 100; i++) {
    const status = (await read()).object_task_statuses.b
    if (status === 'succeeded') break
    if (status === 'failed') assert.fail((await send(path + '/objects' + query + '&scene_id=b')).error)
    await delay(150)
  }
  const next = (await send(cross)).items.filter(row => row.scene_id === 'b')
  assert.equal(next.length, 5)
  const reused = next.find(row => row.candidate.kind === 'character')
  assert.equal(reused.appearance_id, young.appearance_id)
  assert.deepEqual((await read()).contexts.b?.merged_sources?.[reused.candidate.id], ['少年林渡微笑。'])
  const { appearances } = await read()
  assert.equal(appearances[story][young.appearance_id].name, '少年')
  for (const kind of ['prop', 'scene']) {
    const rows = next.filter(row => row.candidate.kind === kind)
    assert.equal(rows[0].story_id, rows[1].story_id)
    assert.deepEqual(rows.map(row => appearances[row.story_id][row.appearance_id].name).sort(), ['受损', '完好'])
  }
  await send(api + '/test/runtime-controls', { group_members: ['老年', '少年'].map(appearance_name => ({
    kind: 'character', name: appearance_name === '少年' ? '少年林渡' : '林渡', excerpt,
    appearance_name, appearance_kind: 'age', local_group: '镜中人',
    description: appearance_name === '少年' ? '镜里白衣' : '',
  })) })
  await send(path + '/object-batch' + query, { revision: (await read()).revision,
    request_id: crypto.randomUUID(), targets: { a: state.object_task_ids.a } })
  for (let i = 0; i < 100; i++) {
    if ((await read()).object_task_statuses.a === 'succeeded') break
    await delay(150)
  }
  await page.reload()
  await button('全场对象管理').click()
  await page.getByText('已确认 2/7', { exact: true }).first().waitFor()
  await selectObjectGroup(page, '林渡')
  if (!await button('定位镜中 · 少年林渡').isVisible()) await button('展开成员').first().click()
  await button('定位镜中 · 少年林渡').click()
  await page.getByRole('region', { name: '核对更新' }).getByText('新描述 · 镜里白衣').waitFor()
  await button('镜中 · 少年林渡的更多操作').click()
  await page.getByRole('menuitem', { name: '前往本场' }).click()
  await refs.getByText('待确认 0 · 有更新 1', { exact: true }).click()
  await button('查看少年林渡详情').click()
  await page.getByText('使用新描述', { exact: true }).click()
  assert.ok(await button('确认更新').isDisabled())
  await page.getByText('保留当前名称', { exact: true }).click()
  await button('确认更新').click()
  await refs.getByText('镜里白衣', { exact: true }).first().waitFor()
  await page.reload()
  assert.deepEqual((await read()).contexts.a.objects,
    members.map(row => row.id === young.id ? { ...row, description: '镜里白衣' } : row))
  const extractProps = async names => {
    await send(api + '/test/runtime-controls', { group_members: names.map(name => ({ kind: 'prop', name, excerpt: '手表,实体键条。' })) })
    const prior = await read()
    await send(path + '/object-batch' + query, { revision: prior.revision,
      request_id: crypto.randomUUID(), targets: { a: prior.object_task_ids.a } })
    for (let i = 0; i < 100; i++) {
      const status = (await read()).object_task_statuses.a
      if (status === 'failed') assert.fail((await send(path + '/objects' + query + '&scene_id=a')).error)
      if (status === 'succeeded') break
      await delay(150)
    }
    const rows = (await send(cross)).items.filter(row => row.scene_id === 'a' && row.candidate.kind === 'prop')
    assert.equal(new Set(rows.map(row => row.candidate.id)).size, 2)
    for (const { candidate } of rows) {
      assert.equal(candidate.excerpt, props)
      assert.deepEqual(candidate.span, { start: first.indexOf(props), end: first.length })
    }
    return Object.fromEntries(rows.map(({ candidate }) => [candidate.name, candidate.id]))
  }
  const ids = await extractProps(['手表', '实体键条'])
  assert.deepEqual(await extractProps(['实体键条', '手表']), ids)
} finally {
  await cleanup()
}
