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
  const c = '甲组。旧人。小林就是林医生，左眉有疤，微笑着挥手。'
  const d = '乙组。林渡左眉有疤，天台远望。'
  const text = a + b + c + d
  const person = (name, excerpt, description) => ({ kind: 'character', name, excerpt, description })
  await send(control, { organization_sources: {
    [a]: [person('林医生', '林医生就是林渡，左眉有疤，正在值班。', '左眉有疤，正在值班'), person('保安', '医院保安。', '医院门口')],
    [d]: [person('林渡', '林渡左眉有疤，天台远望。', '左眉有疤，天台远望')],
    [b]: [person('林渡', '林渡左眉有疤，回家换衣。', '左眉有疤，回家换衣'), person('保安', '小区保安。', '小区门口')],
  } })
  await send(studio + '/chapters', { id: 'costume', project_id: project, title: '归组', index: 0, raw_text: text })
  await send(path + query, { revision: 0, stage: 'configure',
    source_version: createHash('sha256').update(text).digest('hex'),
    scenes: [{ id: 'a', title: '医院', span: { start: 0, end: a.length } },
      { id: 'b', title: '小区', predecessor_id: 'a', span: { start: a.length, end: a.length + b.length } },
      { id: 'c', title: '往事', predecessor_id: 'b', span: { start: a.length + b.length, end: text.length - d.length } },
      { id: 'd', title: '天台', predecessor_id: 'c', span: { start: text.length - d.length, end: text.length } }] }, 'PUT')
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
  await send(control, { group_members: ['旧人'] })
  await batch({ c: null })
  await until(async () => (await read()).object_task_statuses.c === 'succeeded')
  const old = (await send(cross)).items[0]
  await send(control, { fail_object_text: c, hold_organization: true, fail_organization: true })
  await batch({ a: null, b: null, c: old.task_id, d: null })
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
  await button('生成本场分镜').click()
  await until(async () => (await read()).runs.some(run => run.scene_id === 'a' && run.review_status === 'passed'))
  const [generated] = (await read()).runs
  assert.deepEqual(generated.context.objects.map(obj => obj.description), ['守在医院门口'])
  await button('分镜配置').click()
  await button('全场对象管理').click()
  await progress.waitFor()
  await send(control, { hold_organization: false })
  await button('重试失败范围').waitFor()
  await page.reload()
  await button('重试失败范围').waitFor()
  assert.equal((await send(cross)).items.length, 6)
  await send(control, { fail_organization: false })
  const [failed] = Object.keys((await read()).organization_tasks)
  await button('重试失败范围').click()
  await send(path + '/object-organization/' + failed + '/retry' + query, {})
  await until(async () => Object.values((await read()).story_names).includes('林渡'))
  await button('重试失败范围').waitFor({ state: 'hidden' })
  await progress.waitFor({ state: 'hidden' })
  assert.equal(await calls(), 2)
  assert.deepEqual((await read()).runs, [generated])
  assert.deepEqual((await read()).object_task_ids, sources)
  if (await button('全场对象管理').isVisible()) await button('全场对象管理').click()
  await page.getByRole('navigation', { name: '对象分组' }).getByRole('button', { name: /^林渡 人物 · 3 场/ }).waitFor()
  const { items } = await send(cross)
  assert.equal(items.length, 6)
  assert.equal(items.find(row => row.scene_id === 'c').task_id, old.task_id)
  const people = items.filter(row => row.candidate.name.startsWith('林'))
  assert.ok(people[0].story_id && people[0].story_id === people[1].story_id)
  assert.deepEqual(people.map(row => row.candidate.description), ['正在值班', '回家换衣', '天台远望'])
  const draft = await read()
  assert.equal(draft.appearances[people[0].story_id].default.description, '左眉有疤')
  const guards = items.filter(row => row.candidate.name === '保安')
  assert.ok(guards.some(row => row.adopted && row.candidate.description === '守在医院门口'))
  assert.equal(new Set(guards.map(row => row.story_id || row.candidate.id)).size, 2)
  await button('返回').click()
  await page.getByRole('tab', { name: /待确认/ }).click()
  await page.getByRole('article', { name: '林医生 · 待确认' }).getByRole('button', { name: '确认', exact: true }).click()
  await button('确认改稿').click()
  await until(async () => (await read()).contexts.a?.objects?.length === 2)
  const saved = (await read()).contexts.a.objects.find(item => item.name === '林医生')
  assert.equal(saved.description, '正在值班')
  assert.equal(saved.story_id || saved.id, people[0].story_id)
  await button('全场对象管理').click()
  const group = page.getByRole('navigation', { name: '对象分组' })
  await group.getByRole('button', { name: /^林渡 人物 · 3 场/ }).click()
  await button('林渡 · 分组操作').click()
  await page.getByRole('menuitem', { name: '修改故事身份名称' }).click()
  const heading = page.getByRole('textbox', { name: '故事身份名称' })
  await heading.fill('林主任')
  await heading.press('Enter')
  const story = people[0].story_id
  await until(async () => (await read()).story_names[story] === '林主任')
  await button('林主任 · 分组操作').click()
  await page.getByRole('menuitem', { name: '选择拆分成员' }).click()
  await page.getByLabel('拆分小区 · 林渡').check()
  await page.getByLabel('拆分天台 · 林渡').check()
  await button('拆分为新组').click()
  const existing = async () => (await send(cross)).items.filter(row => row.scene_id !== 'c')
  await until(async () => (await existing()).find(row => row.candidate.name === '林渡').story_id !== story)
  const current = await read()
  const anchor = (await existing()).find(row => row.candidate.name === '林医生')
  await send(cross, { revision: current.revision, expected_impact: current.object_impact, decisions: {
    [anchor.candidate.id]: { story_id: story, task_id: anchor.task_id, appearance_name: '白大褂' },
  } })
  const manual = await read()
  const look = manual.contexts.a.objects.find(obj => obj.name === '林医生').appearance_id
  assert.equal(manual.appearances[story][look].name, '白大褂')
  const kept = await existing()
  await send(control, { fail_object_text: '', organization_sources: {
    [c]: [person('小林', '小林就是林医生，左眉有疤，微笑着挥手。', '左眉有疤，微笑着挥手')],
  } })
  const verifyAlias = async count => {
    await until(async () => await calls() === count && !Object.keys((await read()).organization_tasks).length)
    const entry = (await send(cross)).items.find(row => row.scene_id === 'c')
    assert.equal(entry.story_id, story)
    assert.equal(entry.appearance_id, look)
    assert.match(entry.candidate.description, /微笑着挥手/)
    assert.deepEqual(await existing(), kept)
    const state = await read()
    assert.deepEqual(state.contexts, manual.contexts)
    assert.deepEqual(state.appearances, manual.appearances)
    assert.deepEqual(state.story_names, manual.story_names)
    const { organization_calls } = await (await page.request.get(control)).json()
    const members = organization_calls.at(-1).organization_members
    assert.deepEqual(members.filter(item => item.fresh).map(item => item.scene), ['c'])
    assert.equal(members.find(item => item.scene === 'a' && item.name === '林医生').group_name, '林主任')
  }
  await batch({ c: manual.object_task_ids.c })
  await verifyAlias(3)
  const request = path + '/objects' + query + '&scene_id=c&request_id=' + crypto.randomUUID()
  const first = await send(request, {})
  const replay = await send(request, {})
  assert.ok(first.task_id && first.task_id === replay.task_id)
  await verifyAlias(4)

  // 既有同组有少年和默认形象，只有少年的选段及新增别名出现唯一工号。
  const parts = ['林医生的工号是X8192。', '小林倚窗。', '林渡出示工号是X8192的卡片。',
    '甲客转身。', '乙客回头。', '丙客进门。', '丁客出门。', '戊客坐下。', '医院保安。', '小区保安。', '阿明。小明。', '明仔。']
    .map(text => '甲组。' + text)
  const raw = parts.join('')
  const evidence = studio + '/chapters/evidence/storyboard-drafts/' + crypto.randomUUID()
  const inspect = () => send(evidence + query)
  let offset = 0
  await send(studio + '/chapters', { id: 'evidence', project_id: project, title: '证据', index: 1, raw_text: raw })
  await send(evidence + query, { revision: 0, stage: 'configure', name: '证据场景',
    source_version: createHash('sha256').update(raw).digest('hex'),
    scenes: parts.map((part, i) => ({ id: 's' + i, title: '场景' + i, span: { start: offset, end: offset += part.length } })) }, 'PUT')
  await page.goto(origin + '/projects/canvas-project?tab=chapters&canvases=evidence&draft=' + evidence.split('/').at(-1))
  await button('全场对象管理').waitFor()
  const add = async (i, story) => {
    const prior = await inspect()
    const scene_id = 's' + i
    const saved = await send(evidence + '/context' + query, { revision: prior.revision, scope: 'object',
      scene_id, object_action: 'add', object_id: 'member', object_kind: 'character', object_name: i ? '小林' : '林医生',
      object_description: '', object_span: { start: 3, end: parts[i].length }, expected_impact: prior.object_impact,
      ...(story ? { story_ids: { member: story } } : { appearance_name: '少年' }), choices: { member: null },
    }, 'PUT')
    return saved.contexts[scene_id].objects[0]
  }
  const boy = await add(0)
  const plain = await add(1, boy.id)
  assert.equal(plain.appearance_id, 'default')
  const descriptions = ['', '左眉有疤', '左眉有疤', '左眉有疤，右手断指', '右手断指', '右手断指', '保安', '保安']
  const sourcesByText = Object.fromEntries(descriptions.map((description, i) => {
    const part = parts[i + 2]
    return [part, [person(i >= 6 ? '保安' : part.slice(3, 5), part.slice(3), description)]]
  }))
  // 同场两个原本独立的少年形象，归入同一身份后会发生冲突。
  const pupil = name => ({ ...person(name, name + '。', '手持金色奖杯'), appearance_name: '少年', appearance_kind: 'age' })
  sourcesByText[parts[10]] = [pupil('阿明'), pupil('小明')]
  sourcesByText[parts[11]] = [pupil('明仔')]
  await send(control, { hold_organization: true, organization_sources: sourcesByText })
  await send(evidence + '/object-batch' + query, { revision: (await inspect()).revision,
    request_id: crypto.randomUUID(), targets: Object.fromEntries(parts.slice(2).map((_, i) => ['s' + (i + 2), null])) })
  await until(async () => (await calls()) === 5)
  const payload = (await (await page.request.get(control)).json()).organization_calls.at(-1).organization_members
  const bridge = payload.find(row => row.name === '丙客')
  const pending = await inspect()
  await send(evidence + '/candidate-edits' + query, { revision: pending.revision, changes: {
    s5: { task_id: pending.object_task_ids.s5, items: { [bridge.id]: { description: '已人工修改' } } },
  } }, 'PUT')
  await send(control, { hold_organization: false })
  await until(async () => !Object.keys((await inspect()).organization_tasks).length)
  const result = (await send(evidence + '/cross-scene-objects' + query)).items
  assert.deepEqual(payload.map(item => item.scene).sort(), ['s0', 's1', 's10', 's10', 's11', 's2', 's3', 's4', 's5', 's6', 's7', 's8', 's9'])
  const incoming = result.find(row => row.scene_id === 's2')
  assert.equal(incoming.story_id, boy.id)
  assert.equal(incoming.reason_code, 'match_required')
  assert.deepEqual(new Set(incoming.match_ids), new Set([boy.id, plain.id]))
  assert.equal(incoming.image_file_id, null)
  await page.reload()
  await button('全场对象管理').click()
  await page.getByRole('navigation', { name: '对象分组' }).getByRole('button', { name: /待匹配/ }).first().click({ timeout: 4000 })
  await page.getByRole('group', { name: '待匹配' }).getByRole('button', { name: /少年/ }).click({ timeout: 4000 })
  await until(async () => {
    const rows = (await send(evidence + '/cross-scene-objects' + query)).items
    const chosen = rows.find(row => row.scene_id === 's2')
    return !chosen.match_ids.length && !chosen.adopted && chosen.appearance_id === boy.appearance_id && chosen.story_id === boy.id
  })
  assert.equal(result.find(row => row.scene_id === 's0').appearance_id, boy.appearance_id)
  const pupils = result.filter(row => row.candidate.name.includes('明'))
  assert.equal(new Set(pupils.map(row => row.story_id || row.candidate.id)).size, 3)
  const guests = result.filter(row => row.candidate.name.endsWith('客'))
  assert.equal(new Set(guests.map(row => row.story_id || row.candidate.id)).size, 5)
} finally {
  await cleanup()
}
