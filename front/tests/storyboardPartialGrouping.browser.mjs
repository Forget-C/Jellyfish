import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-partial-', port: 4824, apiPort: 8824, env: { CANVAS_TEST_CONTEXT: '1' },
})
try {
  const page = await device()
  const project = 'canvas-project'
  const id = crypto.randomUUID()
  const path = studio + '/chapters/partial/storyboard-drafts/' + id
  const query = '?project_id=' + project
  const { send } = storyboardRequests(page)
  const calls = async () => (await page.request.get(api + '/test/runtime-controls')).json()
  const chain = ['北客', '东客', '桥客', '南客', '西客']
  const extras = [['学徒', '小工'], ['工人'], [], ['老张'], ['张师傅']]
  const sources = {}
  const texts = chain.map((name, i) => {
    const actor = (name, excerpt) => ({ kind: 'character', name, excerpt, description: '' })
    const actors = [actor(name, name + '交接包裹。'), ...extras[i].map(person =>
      actor(person, person + (i < 2 ? '佩戴同一枚银章。' : '左手金表。')))]
    const text = '甲组。' + actors.map(obj => obj.excerpt).join('')
    sources[text] = actors
    return text
  })
  const setup = await page.request.post(api + '/test/runtime-controls', {
    data: { organization_sources: sources, hold_organization: true },
  })
  assert.ok(setup.ok())
  const raw = texts.join('')
  await send(studio + '/chapters', { id: 'partial', project_id: project, title: '交接', index: 0, raw_text: raw })
  const scenes = texts.map((text, i) => {
    const start = raw.indexOf(text)
    return { id: 'abcde'[i], title: '地点' + i, span: { start, end: start + text.length } }
  })
  await send(path + query, { revision: 0, stage: 'configure', scenes,
    source_version: createHash('sha256').update(raw).digest('hex') }, 'PUT')
  const button = name => page.getByRole('button', { name, exact: true })
  await page.goto(origin + '/projects/canvas-project?tab=dashboard')
  await button('画布').click()
  await page.getByRole('region', { name: '创建中' }).getByText('配置分镜').click()
  assert.equal((await calls()).model_invocations || 0, 0)
  await button('批量提取对象').click()
  await button('提取所选（5 场）').click()
  await page.getByRole('article', { name: '北客 · 待确认' }).waitFor()
  const until = async check => {
    for (let i = 0; i < 100; i++) {
      if (await check()) return
      await new Promise(resolve => setTimeout(resolve, 150))
    }
    assert.fail('后台整理未到预期阶段')
  }
  await until(async () => (await calls()).organization_calls?.length === 1)
  const members = (await calls()).organization_calls[0].organization_members
  const bridge = members.find(item => item.name === '桥客')
  const state = await send(path + query)
  await send(path + '/candidate-edits' + query, { revision: state.revision, changes: {
    c: { task_id: state.object_task_ids.c, items: { [bridge.id]: { description: '人工决定' } } },
  } }, 'PUT')
  assert.ok((await page.request.post(api + '/test/runtime-controls', { data: { hold_organization: false } })).ok())
  await until(async () => !Object.keys((await send(path + query)).organization_tasks).length)
  const { items } = await send(path + '/cross-scene-objects' + query)
  const actor = name => items.find(row => row.candidate.name === name)
  const story = name => actor(name).story_id || actor(name).candidate.id
  assert.equal(actor('桥客').candidate.description, '人工决定')
  assert.equal(story('北客'), story('东客'))
  assert.equal(story('南客'), story('西客'))
  assert.equal(new Set(chain.map(story)).size, 3)
  assert.equal(new Set(['学徒', '小工', '工人'].map(story)).size, 3)
  assert.equal(story('老张'), story('张师傅'))
  const count = (await calls()).model_invocations
  await page.reload()
  await button('全场对象管理').click()
  await button('最近整理报告').click({ timeout: 4500 })
  const report = page.getByRole('region', { name: '最近整理报告' })
  await report.getByText(/10 组 → 7 组/).waitFor()
  await report.getByText(/人工保护/).first().waitFor()
  await button('本次变化').click()
  assert.equal(await report.getByRole('article').count(), 3)
  await report.locator('summary').first().click()
  await report.getByText(/交接包裹/).first().waitFor()
  await button('未能应用').click()
  await report.getByText(/桥客 ·/).waitFor()
  await button('返回对象').click()
  assert.equal((await calls()).model_invocations, count)
  const overview = () => send(path + '/cross-scene-objects' + query)
  const prior = await overview()
  const east = actor('东客')
  await send(path + '/cross-scene-objects' + query, { revision: prior.revision, decisions: {},
    group_names: { 'new:east': '东部客人' },
    group_changes: { [east.candidate.id]: { task_id: east.task_id, story_id: 'new:east' } } })
  await page.reload()
  await button('最近整理报告').click()
  await report.getByRole('article').filter({ hasText: '东客' }).getByText('已过期').waitFor()
  assert.equal((await calls()).model_invocations, count)
  // 第二次整理已预演，人工给先前改过描述的桥客选图。剩余证据只能支撑两边各自的关系。
  const hold = report_mode => page.request.post(api + '/test/runtime-controls', { data: { report_mode } })
  await hold('hold-repair')
  const current = await overview()
  const request = { revision: current.revision, scope: 'all', request_id: crypto.randomUUID(),
    members: Object.fromEntries(current.items.map(item => [item.candidate.id, item.task_id])) }
  const repairs = (await calls()).repairs?.length || 0
  await send(path + '/object-organization' + query, request)
  await until(async () => (await calls()).repairs?.length > repairs)
  const waiting = await overview()
  assert.deepEqual(waiting.items, current.items)
  const callsAtPreview = (await calls()).model_invocations
  await send(path + '/candidate-edits' + query, { revision: waiting.revision, changes: {
    c: { task_id: state.object_task_ids.c, items: { [bridge.id]: {
      reference_changed: true, asset_id: 'costume-character', image_file_id: 'costume-image',
    } } },
  } }, 'PUT')
  const removed = actor('小工').candidate.id
  await send(path + '/context' + query, { revision: (await overview()).revision, scope: 'object',
    scene_id: 'a', object_action: 'discard', object_task: state.object_task_ids.a, object_id: removed,
    choices: { [removed]: null },
  }, 'PUT')
  const moved = actor('学徒').candidate.id
  const confirmed = actor('老张').candidate.id
  await send(path + '/cross-scene-objects' + query, { revision: (await overview()).revision,
    decisions: { [confirmed]: { task_id: state.object_task_ids.d, story_id: story('老张') } },
    group_changes: { [moved]: { task_id: state.object_task_ids.a, story_id: story('工人') } },
  })
  await hold('')
  await until(async () => (await overview()).report.id !== current.report.id)
  const applied = await overview()
  const retained = applied.items.find(item => item.candidate.id === bridge.id)
  assert.ok(!applied.items.some(item => item.candidate.id === removed))
  assert.equal(applied.items.find(item => item.candidate.id === moved).story_id, story('工人'))
  assert.ok(applied.items.find(item => item.candidate.id === confirmed).adopted)
  assert.equal(applied.report.entries.find(entry => entry.id === removed).reason, 'invalid')
  assert.equal(retained.image_file_id, 'costume-image')
  assert.equal(retained.candidate.description, '人工决定')
  assert.equal(applied.report.entries.find(entry => entry.id === bridge.id).reason, 'protected')
  assert.equal(retained.story_id || retained.candidate.id, bridge.id)
  await send(path + '/object-organization' + query, request)
  assert.equal((await overview()).revision, applied.revision)
  assert.equal((await calls()).model_invocations, callsAtPreview)
  for (const mode of ['empty', 'reject', 'coverage', 'single-group']) {
    await page.request.post(api + '/test/runtime-controls', { data: { report_mode: mode } })
    const other = path.replace(id, crypto.randomUUID())
    const fresh = await send(other + query, { revision: 0, stage: 'configure', scenes,
      source_version: createHash('sha256').update(raw).digest('hex') }, 'PUT')
    await send(other + '/object-batch' + query, { revision: fresh.revision, request_id: crypto.randomUUID(), targets: { a: null, b: null } })
    let latest
    await until(async () => (latest = (await send(other + '/cross-scene-objects' + query)).report))
    if (mode === 'single-group') {
      assert.equal(latest.before - latest.after, 1)
      assert.deepEqual(latest.preview.filter(item => item.reason === 'unfinished').map(item => item.id),
        latest.entries.filter(item => ['学徒', '小工', '工人'].includes(item.name)).map(item => item.id))
      assert.equal(latest.independent, 0)
      continue
    }
    assert.equal(latest.before, latest.after)
    assert.equal(latest.entries.length, 5)
    if (mode === 'coverage') {
      assert.deepEqual(latest.entries.map(row => row.reason), ['independent', 'ambiguity', 'unfinished', 'unfinished', 'unfinished'])
      assert.equal(latest.independent, 1)
      assert.equal(latest.entries[1].evidence, '银章也可能是制服配饰')
    } else {
      assert.ok(latest.entries.every(row => row.reason === (mode === 'empty' ? 'unfinished' : 'invalid')))
      assert.equal(latest.independent, 0)
    }
  }
} finally {
  await cleanup()
}
