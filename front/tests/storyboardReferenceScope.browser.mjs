import { selectObjectGroup } from './storyboardObjectMenu.mjs'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-reference-scope-', port: 5110, apiPort: 9110, env: { CANVAS_TEST_CONTEXT: '1' },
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
  const first = '甲组。' + excerpt
  const second = '乙组。少年林渡回头。少年林渡微笑。实验室和怀表由完好变为受损。'
  const last = '乙组。少年林渡告别。'
  const text = first + second + last
  await send(api + '/test/runtime-controls', { group_members: ['老年', '少年', '少年'].map(appearance_name => ({
    kind: 'character', name: '林渡', excerpt, appearance_name, appearance_kind: 'age', local_group: '镜中人',
  })) })
  await send(studio + '/chapters', { id: 'costume', project_id: project, title: '镜子', index: 0, raw_text: text })
  await send(path + query, { revision: 0, stage: 'configure',
    source_version: createHash('sha256').update(text).digest('hex'),
    scenes: [{ id: 'a', title: '镜中', span: { start: 0, end: first.length } },
      { id: 'b', title: '回忆', predecessor_id: 'a', span: { start: first.length, end: first.length + second.length } },
      { id: 'c', title: '告别', span: { start: first.length + second.length, end: text.length } }] }, 'PUT')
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
  const extract = async (key, excerpt) => {
    await send(api + '/test/runtime-controls', { group_members: [
      { kind: 'character', name: '林渡', story_id: story, appearance_id: young.appearance_id,
        appearance_kind: 'age', appearance_name: '少年', excerpt },
    ] })
    await send(path + '/object-batch' + query, { revision: (await read()).revision, request_id: crypto.randomUUID(), targets: { [key]: null } })
    for (let i = 0; i < 100; i++) {
      if ((await read()).object_task_statuses[key] === 'succeeded') return
      await delay(150)
    }
    assert.fail('等待对象提取超时')
  }
  await extract('b', '少年林渡回头。')
  await page.reload()
  await button('全场对象管理').click()
  await selectObjectGroup(page, '林渡')
  const panel = page.getByRole('dialog', { name: '批量配置参考' })
  const choose = async name => {
    await panel.getByLabel('项目参考').click()
    await page.getByText(name, { exact: true }).last().click()
  }
  const radio = name => panel.getByRole('radio', { name, exact: true })
  const apply = n => button('应用到 ' + n + ' 个对象')
  const progress = button('已确认 2/3')
  await progress.waitFor()
  await button('批量配置参考').click()
  await choose('已有角色')
  assert.equal(await panel.getByRole('radio', { checked: true }).count(), 0)
  assert.ok(await apply(0).isDisabled())
  await radio('相同形象 · 少年').check()
  await apply(2).click()
  await panel.waitFor({ state: 'hidden' })
  await progress.waitFor()
  const images = async () => (await send(cross)).items.map(row => [row.scene_id, row.appearance_id === young.appearance_id, row.asset_id, row.adopted])
  const saved = async expected => {
    for (let i = 0; i < 50; i++) {
      if (JSON.stringify(await images()) === JSON.stringify(expected)) return
      await delay(100)
    }
    assert.deepEqual(await images(), expected)
  }
  const expected = [['a', false, null, true], ['a', true, 'object-browser-character', true], ['b', true, 'object-browser-character', false]]
  await saved(expected)
  await button('批量配置参考').click()
  await page.getByRole('menuitem', { name: '选用项目参考' }).click()
  await choose('换装参考')
  await radio('全组').check()
  await panel.getByText(/新增 1 · 替换 2/).waitFor()
  await panel.getByText('镜中 · 少年', { exact: true }).waitFor()
  await panel.getByRole('button', { name: /取.*消/ }).click()
  await panel.waitFor({ state: 'hidden' })
  assert.deepEqual(await images(), expected)
  const old = page.getByRole('article').filter({ has: page.getByRole('heading', { name: /老年/ }) })
  await old.getByText('林渡', { exact: true }).click()
  await page.getByRole('button', { name: /的更多操作$/ }).click()
  await page.getByRole('menuitem', { name: '批量配置参考' }).click()
  assert.ok(await radio('当前对象').isChecked())
  await choose('换装参考')
  await apply(1).click()
  expected[0][2] = 'costume-character'
  await saved(expected)
  await button('返回').click()
  await page.reload()
  const pictures = refs.getByRole('img', { name: '林渡已选参考图' })
  await pictures.nth(1).waitFor()
  const sources = await pictures.evaluateAll(nodes => nodes.map(node => node.src))
  for (const file of ['object-browser-image', 'costume-image']) assert.ok(sources.some(url => url.includes(file)))
  await extract('c', '少年林渡告别。')
  assert.deepEqual(await images(), [...expected, ['c', true, null, false]])
} finally { await cleanup() }
