import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-reorganize-', port: 4831, apiPort: 8831, env: { CANVAS_TEST_CONTEXT: '1' },
})
try {
  const page = await device()
  const project = 'canvas-project'
  const id = crypto.randomUUID()
  const path = studio + '/chapters/reorganize/storyboard-drafts/' + id
  const query = '?project_id=' + project
  const { send, track } = storyboardRequests(page)
  const calls = async () => (await page.request.get(api + '/test/runtime-controls')).json()
  const names = ['林医生', '林渡', '林渡']
  const sources = Object.fromEntries(names.map((name, index) => {
    const excerpt = name + '左眉有疤。林医生就是林渡。'
    return ['甲组。' + index + excerpt, [{ kind: 'character', name, excerpt, description: '左眉有疤' }]]
  }))
  const texts = Object.keys(sources)
  const controls = data => page.request.post(api + '/test/runtime-controls', { data })
  await controls({ organization_sources: sources, report_mode: 'empty' })
  const raw = texts.join('')
  await send(studio + '/chapters', { id: 'reorganize', project_id: project, title: '交接', index: 0, raw_text: raw })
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
  await button('提取所选（3 场）').click()
  const until = async check => {
    for (let i = 0; i < 100; i++) {
      if (await check()) return
      await new Promise(resolve => setTimeout(resolve, 150))
    }
    assert.fail('后台整理未到预期阶段')
  }
  await until(async () => (await calls()).organization_calls?.length === 1)
  const overview = () => send(path + '/cross-scene-objects' + query)
  await until(async () => (await overview()).report)
  const original = await overview()
  const first = original.items[0]
  const key = first.candidate.id
  const saved = await send(path + '/cross-scene-objects' + query, { revision: original.revision,
    decisions: { [key]: { story_id: key, task_id: first.task_id } } })
  const [, b, c] = original.items
  await send(path + '/candidate-edits' + query, { revision: saved.revision, changes: {
    b: { task_id: b.task_id, items: { [b.candidate.id]: { description: '左眉有疤，穿灰衣' } } },
    c: { task_id: c.task_id, items: { [c.candidate.id]: {
      reference_changed: true, asset_id: 'costume-character', image_file_id: 'costume-image',
    } } },
  } }, 'PUT')
  await controls({ report_mode: '', hold_organization: true })
  await page.reload()
  await button('全场对象管理').click()
  const model = api + '/api/v1/llm/models/canvas-runtime-text'
  await send(model, { capability_profile: { tool_results: false } }, 'PATCH')
  await page.reload()
  await page.getByText(/工具结果回传/).waitFor()
  assert.ok(await button('重新整理').isDisabled())
  await send(model, { capability_profile: { tool_results: true } }, 'PATCH')
  await page.getByRole('alert').getByRole('button', { name: /重.*试/ }).click()
  await button('重新整理').click({ timeout: 5000 })
  const modal = page.getByRole('dialog', { name: '重新整理' })
  await modal.getByText('全场对象 · 3').waitFor()
  const option = name => modal.getByRole('radio', { name, exact: true })
  assert.ok(await option('当前筛选').isDisabled({ timeout: 2400 }))
  await option('自选对象').check()
  await modal.getByRole('checkbox').nth(1).check()
  await modal.getByRole('checkbox').nth(2).check()
  await modal.getByText('参与对象 · 2').waitFor()
  await modal.getByRole('button', { name: /取.*消/ }).click()
  await page.setViewportSize({ width: 390, height: 844 })
  await button('整理操作').click()
  await page.getByRole('menuitem', { name: '重新整理' }).click()
  await option('自选对象').check()
  assert.equal(await modal.getByRole('checkbox', { checked: true }).count(), 0)
  await modal.getByRole('checkbox').nth(1).check()
  await modal.getByRole('button', { name: /取.*消/ }).click()
  await button('切换对象').click()
  await page.getByRole('textbox', { name: '搜索对象' }).fill('林渡')
  await page.keyboard.press('Escape')
  await button('整理操作').click()
  await page.getByRole('menuitem', { name: '重新整理' }).click()
  await option('当前筛选').check()
  await modal.getByText('参与对象 · 2').waitFor()
  const before = (await calls()).model_invocations
  const posting = page.waitForRequest(req => req.url().includes('/object-organization') && req.method() === 'POST')
  await button('开始整理').click()
  const req = await posting
  assert.deepEqual(Object.keys(req.postDataJSON().members).sort(), original.items.slice(1).map(item => item.candidate.id).sort())
  await send(req.url(), req.postDataJSON())
  await until(async () => (await calls()).organization_calls.length === 2)
  await controls({ hold_organization: false })
  await until(async () => (await overview()).report?.id !== original.report.id)
  await page.setViewportSize({ width: 1340, height: 840 })
  await page.reload()
  await button('最近整理报告').click()
  const latest = await overview()
  assert.equal(latest.report.entries.length, 2)
  assert.equal(latest.items.filter(item => item.adopted).length, 1)
  assert.equal(latest.items[1].candidate.description, '左眉有疤，穿灰衣')
  assert.equal(latest.items[2].image_file_id, 'costume-image')
  assert.ok(latest.items.every(item => item.story_id === key))
  await page.getByText(/3 组 → 1 组/).waitFor()
  assert.deepEqual((await send(path + query)).contexts, saved.contexts)
  assert.deepEqual(latest.items.map(item => item.task_id), original.items.map(item => item.task_id))
  assert.equal((await calls()).organization_calls.length, 2)
  assert.equal((await calls()).model_invocations, before + 1)
  await button('返回对象').click()
  await button('重新整理').click()
  await button('开始整理').click()
  await until(async () => (await overview()).report?.id !== latest.report.id)
  const second = await overview()
  assert.equal(second.report.before, second.report.after)
  const invocations = (await calls()).model_invocations
  const other = await device()
  track(other)
  await other.goto(page.url())
  const press = name => other.getByRole('button', { name, exact: true }).click({ timeout: 5500 })
  await press('接管编辑')
  await press('最近整理报告')
  await press('撤销上次整理')
  const undoing = other.waitForRequest(request => request.url().includes('/undo-organization'))
  await press('确认撤销')
  const undo = await undoing
  await until(async () => (await overview()).revision > second.revision)
  await other.reload()
  await press('最近整理报告')
  assert.equal(await other.getByRole('button', { name: '撤销上次整理' }).count(), 0)
  const replay = await other.request.post(undo.url(), { data: undo.postDataJSON(),
    headers: { 'X-Storyboard-Window': undo.headers()['x-storyboard-window'] } })
  assert.equal(replay.status(), 409)
  const restored = await overview()
  assert.equal(restored.report.id, second.report.id)
  assert.equal(new Set(restored.items.map(item => item.story_id || item.candidate.id)).size, 3)
  assert.deepEqual((await send(path + query)).contexts, saved.contexts)
  // 旧页重新读取同一草稿，不能覆盖接管窗口后续提交使用的编辑标识。
  const previous = page.waitForRequest(request => !!request.headers()['x-storyboard-window'])
  await page.reload()
  assert.notEqual((await previous).headers()['x-storyboard-window'], undo.headers()['x-storyboard-window'])
  const renamed = await send(path + '/story-names/' + key + query, { revision: restored.revision, name: '林主任' }, 'PATCH')
  assert.equal(renamed.story_names[key], '林主任')
  assert.equal((await calls()).model_invocations, invocations)

  // 共享描述绑定具体形象，其他成员改名、选图后仍可按原文加入已确认身份。
  const prepared = await send(path + '/candidate-edits' + query, { revision: renamed.revision, changes: {
    c: { task_id: c.task_id, items: { [c.candidate.id]: { name: '林渡医生' } } },
  } }, 'PUT')
  const shared = await send(path + '/cross-scene-objects' + query, {
    revision: prepared.revision, expected_impact: prepared.object_impact, decisions: {},
    shared_descriptions: [{ member_id: b.candidate.id, story_id: b.candidate.id, task_id: b.task_id,
      appearance_id: 'default', description: '人工指定的青年外观' }],
  })
  await controls({ report_mode: 'pairs' })
  const reorganize = async revision => {
    const before = (await overview()).report.id
    await send(req.url(), { revision, scope: 'all', request_id: crypto.randomUUID(),
      members: Object.fromEntries(original.items.map(item => [item.candidate.id, item.task_id])) })
    await until(async () => (await overview()).report.id !== before)
    await other.reload()
    return overview()
  }
  const scoped = await reorganize(shared.revision)
  assert.equal(scoped.items[1].story_id || b.candidate.id, b.candidate.id)
  assert.equal((await send(path + query)).appearances[b.candidate.id].default.description, '人工指定的青年外观')
  assert.equal(scoped.items[2].candidate.name, '林渡医生')
  assert.equal(scoped.items[2].story_id, key)
  assert.equal(scoped.items[2].image_file_id, 'costume-image')
  assert.deepEqual(scoped.items.map(item => item.adopted), [true, false, false])
} finally {
  await cleanup()
}
