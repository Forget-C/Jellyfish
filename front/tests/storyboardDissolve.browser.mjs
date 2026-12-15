import { selectObjectGroup } from './storyboardObjectMenu.mjs'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

const { studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-dissolve-', port: 5112, apiPort: 9112,
  env: { CANVAS_TEST_CONTEXT: '1', CANVAS_BROWSER_STORYBOARD_REEXTRACT: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  let editorWindow
  page.on('request', req => { editorWindow ||= req.headers()['x-storyboard-window'] })
  const send = async (url, data, method = data ? 'POST' : 'GET') => {
    const response = await page.request.fetch(url, { method, data,
      headers: editorWindow ? { 'X-Storyboard-Window': editorWindow } : {} })
    assert.ok(response.ok(), await response.text())
    return (await response.json()).data
  }
  const button = name => page.getByRole('button', { name, exact: true })
  const id = crypto.randomUUID()
  const chapters = studio + '/chapters'
  const path = chapters + '/dissolve/storyboard-drafts/' + id
  const query = '?project_id=canvas-project'
  const parts = ['甲组。林渡。', '乙组。小林。', '甲组。林医生。', '乙组。少年林。', '甲组。林老师。', '乙组。小渡。']
  const text = parts.join('')
  let end = 0
  await send(chapters, { id: 'dissolve', project_id: 'canvas-project', index: 0, title: '拆分与解散', raw_text: text })
  const draft = await send(path + query, { revision: 0, stage: 'configure',
    scenes: parts.map((part, i) => ({ id: 's' + i, title: '场景' + i,
      span: { start: end, end: end += part.length } })),
    source_version: createHash('sha256').update(text).digest('hex') }, 'PUT')
  await send(path + '/object-batch' + query, { revision: draft.revision, request_id: crypto.randomUUID(),
    targets: Object.fromEntries(draft.scenes.map(scene => [scene.id, null])) })
  const review = path + '/cross-scene-objects' + query
  for (let i = 0; i < 80 && (await send(review)).items.length < 6; i++) await delay(150)
  const before = await send(review)
  const [a, b, c, d, e, f] = before.items
  const source = a.candidate.id
  const read = () => send(path + query)
  const stage = async changes => send(path + '/candidate-edits' + query, {
    revision: (await read()).revision, changes: Object.fromEntries(changes.map(([row, patch]) =>
      [row.scene_id, { task_id: row.task_id, items: { [row.candidate.id]: patch } }])),
  }, 'PUT')
  await stage([[a, { story_id: source, appearance_name: '少年' }]])
  const ids = (await send(review)).items.map(row => row.appearance_id)
  const reference = { asset_id: 'object-browser-character', image_file_id: 'object-browser-image' }
  await stage([b, c, d, e, f].map(row => [row, { story_id: source, appearance_id: ids[0], reference_changed: true, ...reference }]))
  await send(review, { revision: (await read()).revision, decisions: Object.fromEntries([a, b, c].map(row =>
    [row.candidate.id, { task_id: row.task_id, story_id: source, ...(row === a ? {} : reference) }])) })
  const prepared = await read()
  await send(review, { revision: prepared.revision, expected_impact: prepared.object_impact, decisions: {}, shared_descriptions: [{
    member_id: source, task_id: a.task_id, story_id: source, appearance_id: ids[0], description: '左眉有痣',
  }] })
  const original = (await send(review)).items
  await page.goto(origin + '/projects/canvas-project?tab=dashboard')
  await button('画布').click()
  await page.getByRole('region', { name: '创建中' }).getByText('配置分镜').click()
  await button('全场对象管理').click()
  const split = async (indices, impact = false) => {
    await selectObjectGroup(page, '林渡')
    await button('选择拆分成员').click()
    for (const i of indices) {
      await page.getByRole('checkbox', { name: '拆分场景' + i + ' · ' + original[i].candidate.name }).check()
    }
    const response = page.waitForResponse(row => row.url().includes('/cross-scene-objects') && row.request().method() === 'POST')
    await button('拆分为新组').click()
    if (impact) {
      await button('保存修改').click()
      const dialog = page.getByRole('dialog', { name: '核对改稿影响' })
      await dialog.getByText('直接影响 · 场景1').waitFor()
      await dialog.getByRole('button', { name: '确认改稿' }).click()
    }
    const saved = await response
    assert.ok(saved.ok(), await saved.text())
    const now = await read()
    const rows = (await send(review)).items
    const moved = rows[indices[0]]
    assert.notEqual(moved.story_id, source)
    for (const i of indices) assert.deepEqual(rows[i], {
      ...original[i], story_id: moved.story_id, appearance_id: moved.appearance_id,
    })
    assert.deepEqual(now.appearances[moved.story_id]?.[moved.appearance_id], { name: '少年', description: '左眉有痣' })
    assert.deepEqual(rows[0], original[0])
    assert.deepEqual(rows[5], original[5])
    return moved
  }
  const pending = await split([3, 4])
  await send(path + '/generate' + query, { revision: (await read()).revision, scene_id: 's1' })
  for (let i = 0; i < 80 && (await read()).runs[0]?.status !== 'succeeded'; i++) await delay(150)
  const result = (await read()).runs[0]
  assert.equal(result.context.objects[0].appearance_id, ids[0])
  await page.reload()
  const formal = await split([1, 2], true)
  await page.reload()
  await selectObjectGroup(page, '林渡')
  await button('林渡 · 分组操作').click()
  await page.getByRole('menuitem', { name: '解散分组' }).click({ timeout: 3000 })
  const response = page.waitForResponse(row => row.url().includes('/cross-scene-objects') && row.request().method() === 'POST')
  await button('确认解散').click()
  const saved = await response
  assert.ok(saved.ok(), await saved.text())
  await page.reload()
  const final = await read()
  assert.ok(!final.story_names[source] && !final.appearances[source])
  const rows = (await send(review)).items
  assert.equal(new Set(rows.map(row => row.story_id)).size, 4)
  for (const i of [0, 5]) {
    const { story_id, appearance_id } = rows[i]
    assert.notEqual(story_id, source)
    assert.deepEqual(rows[i], { ...original[i], story_id, appearance_id })
    assert.deepEqual(final.appearances[story_id][appearance_id], { name: '少年', description: '左眉有痣' })
  }
  await selectObjectGroup(page, '林渡')
  const profile = page.getByRole('textbox', { name: '形象描述' })
  await profile.fill('短发')
  const changed = rows[0]
  for (let i = 0; i < 60 && (await read()).appearances[changed.story_id][changed.appearance_id].description !== '短发'; i++) await delay(100)
  const updated = await read()
  assert.equal(updated.appearances[changed.story_id][changed.appearance_id].description, '短发')
  for (const other of [formal, pending, rows[5]]) {
    assert.equal(updated.appearances[other.story_id][other.appearance_id].description, '左眉有痣')
  }
  await button('返回').click()
  await button('查看场次 · 场景1').click()
  await button('查看小林详情').click()
  await button('移动到分组').click()
  await button('独立为新分组').click()
  for (let i = 0; i < 50 && (await read()).revision === updated.revision; i++) await delay(100)
  const independent = await read()
  const member = independent.contexts.s1.objects[0]
  const story = member.story_id || member.id
  assert.notEqual(story, formal.story_id)
  assert.deepEqual(independent.appearances[story][member.appearance_id], { name: '少年', description: '左眉有痣' })
  assert.deepEqual(independent.contexts.s2, updated.contexts.s2)
  // 跨场调整后仅搜索一个候选，整组删除仍须核对两名已确认成员及其成果。
  const beforeDelete = (await send(review)).items
  const target = beforeDelete[0]
  const referenceBefore = await send(studio + '/entities/character/object-browser-character')
  const grouped = await send(review, { revision: independent.revision, expected_impact: independent.object_impact,
    decisions: {}, group_changes: Object.fromEntries([beforeDelete[1], beforeDelete[5]].map(row => [
      row.candidate.id, { task_id: row.task_id, story_id: target.story_id, appearance_id: target.appearance_id },
    ])) })
  await send(path + '/generate' + query, { revision: grouped.revision, scene_id: 's1' })
  for (let i = 0; i < 80 && !(await read()).retained_scene_ids.includes('s1'); i++) await delay(150)
  const ready = await read()
  assert.ok(ready.retained_scene_ids.includes('s1'))
  const checklist = await send(review)
  await page.reload()
  await button('全场对象管理').click()
  const search = page.getByRole('textbox', { name: '搜索对象' })
  await search.fill('小渡')
  const confirm = page.getByRole('dialog', { name: '删除分组 · 林渡' })
  const open = async () => {
    await button('林渡 · 分组操作').click()
    await page.getByRole('menuitem', { name: '解散分组' }).waitFor()
    await page.getByRole('menuitem', { name: '删除分组' }).click({ timeout: 3000 })
    await confirm.getByText('共 3 个成员 · 已确认 2 · 待确认 1').waitFor()
    await confirm.getByText('涉及场次 · 场景0、场景1、场景5').waitFor()
    await confirm.getByText('直接影响 · 场景1').waitFor()
    await confirm.getByText(/保留项目资源/).waitFor()
    await confirm.getByText('成员明细').click()
    for (const label of ['场景0 · 林渡', '场景1 · 小林', '场景5 · 小渡']) {
      await confirm.getByText(label, { exact: false }).waitFor()
    }
  }
  await open()
  await confirm.getByRole('button', { name: /取.*消/ }).click()
  assert.deepEqual(await send(review), checklist)
  await open()
  await button('确认删除').click()
  await button('清除搜索').waitFor()
  await search.fill('')
  await button('已确认 1/3').waitFor()
  await page.reload()
  await button('已确认 1/3').waitFor()
  const afterDelete = await read()
  assert.deepEqual(afterDelete.retained_scene_ids, [])
  assert.deepEqual((await send(review)).items, checklist.items.filter(row => row.story_id !== target.story_id))
  assert.deepEqual(await send(studio + '/entities/character/object-browser-character'), referenceBefore)
  assert.ok(!afterDelete.story_names[target.story_id] && !afterDelete.appearances[target.story_id])
  const [last, ...others] = (await send(review)).items
  const lastGroup = await send(review, { revision: afterDelete.revision, decisions: {},
    group_changes: Object.fromEntries(others.map(row => [row.candidate.id, {
      task_id: row.task_id, story_id: last.story_id, appearance_id: last.appearance_id,
    }])) })
  await page.reload()
  await button(lastGroup.story_names[last.story_id] + ' · 分组操作').click()
  await page.getByRole('menuitem', { name: '删除分组' }).click()
  await button('确认删除').click()
  await page.getByText('当前草稿暂无对象，请先提取或添加对象').waitFor()
  await page.getByRole('navigation', { name: '对象分组' }).waitFor()
  assert.deepEqual((await send(review)).items, [])
} finally { await cleanup() }
