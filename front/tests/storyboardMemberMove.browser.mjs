import { selectObjectGroup } from './storyboardObjectMenu.mjs'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

const { studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-member-move-', port: 5111, apiPort: 9111,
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
  const path = chapters + '/member-move/storyboard-drafts/' + id
  const query = '?project_id=canvas-project'
  const parts = ['甲组。林渡。', '乙组。小林。', '甲组。林医生。', '乙组。少年林。']
  const text = parts.join('')
  let end = 0
  await send(chapters, { id: 'member-move', project_id: 'canvas-project', index: 0, title: '移动形象', raw_text: text })
  const draft = await send(path + query, { revision: 0, stage: 'configure',
    scenes: parts.map((part, i) => ({ id: 's' + i, title: '场景' + i,
      span: { start: end, end: end += part.length } })),
    source_version: createHash('sha256').update(text).digest('hex') }, 'PUT')
  await send(path + '/object-batch' + query, { revision: draft.revision, request_id: crypto.randomUUID(),
    targets: Object.fromEntries(draft.scenes.map(scene => [scene.id, null])) })
  const review = path + '/cross-scene-objects' + query
  for (let i = 0; i < 80 && (await send(review)).items.length < 4; i++) await delay(150)
  const before = await send(review)
  const [a, b, c, d] = before.items
  const source = a.candidate.id
  const target = c.candidate.id
  const read = () => send(path + query)
  const stage = async changes => send(path + '/candidate-edits' + query, {
    revision: (await read()).revision, changes: Object.fromEntries(changes.map(([row, patch]) =>
      [row.scene_id, { task_id: row.task_id, items: { [row.candidate.id]: patch } }])),
  }, 'PUT')
  await stage([[a, { story_id: source, appearance_name: '少年' }], [c, { story_id: target, appearance_name: '少年' }]])
  const ids = (await send(review)).items.map(row => row.appearance_id)
  const reference = { asset_id: 'object-browser-character', image_file_id: 'object-browser-image' }
  await stage([b, d].map(row => [row, { story_id: source, appearance_id: ids[0], reference_changed: true, ...reference }]))
  await send(review, { revision: (await read()).revision, decisions: Object.fromEntries([a, b, c].map(row =>
    [row.candidate.id, { task_id: row.task_id, story_id: row === c ? target : source, ...(row === b ? reference : {}) }])) })
  const original = (await send(review)).items
  await page.goto(origin + '/projects/canvas-project?tab=dashboard')
  await button('画布').click()
  await page.getByRole('region', { name: '创建中' }).getByText('配置分镜').click()
  await button('全场对象管理').click()
  const move = async (row, choice) => {
    await selectObjectGroup(page, '林渡')
    const trigger = page.getByRole('button', { name: '移动到分组' }).and(page.locator('[aria-description$="' + row.candidate.name + '"]'))
    if (!await trigger.isVisible()) await button('展开成员').first().click()
    await trigger.click()
    await page.getByRole('button', { name: /林医生.*首见/ }).click()
    await button(choice).first().click({ timeout: 3000 })
    for (let i = 0; i < 60; i++) {
      const moved = (await send(review)).items.find(item => item.scene_id === row.scene_id)
      if (moved.story_id === target) return moved
      await delay(100)
    }
    assert.fail('移动未保存')
  }
  const candidate = await move(d, '独立保留')
  assert.ok(!ids.includes(candidate.appearance_id))
  assert.equal((await read()).appearances[target][candidate.appearance_id].name, '少年')
  const member = await move(b, '复用形象')
  assert.equal(member.appearance_id, ids[2])
  await page.reload()
  await selectObjectGroup(page, '林医生')
  const after = (await send(review)).items
  for (const i of [1, 3]) {
    assert.deepEqual(after[i], { ...original[i], story_id: target, appearance_id: i === 1 ? ids[2] : candidate.appearance_id })
  }
  await send(path + '/generate' + query, { revision: (await read()).revision, scene_id: 's2' })
  let generated = await read()
  for (let i = 0; i < 80 && generated.runs[0]?.status !== 'succeeded'; i++) {
    await delay(150)
    generated = await read()
  }
  assert.equal(generated.runs[0]?.status, 'succeeded')
  await page.reload()
  await selectObjectGroup(page, '林医生')
  await button('修改故事身份名称').click()
  const input = page.getByRole('textbox', { name: '故事身份名称' })
  await input.fill('林大夫')
  await input.press('Enter')
  await selectObjectGroup(page, '林大夫')
  const renamed = await read()
  assert.deepEqual(renamed.object_impact, generated.object_impact)
  assert.deepEqual(renamed.runs, generated.runs)
  const updated = await send(review, { revision: renamed.revision, expected_impact: renamed.object_impact, decisions: {}, shared_descriptions: [{
    member_id: source, task_id: a.task_id, story_id: source, appearance_id: ids[0], description: '短发',
  }] })
  assert.equal(updated.appearances[source][ids[0]].description, '短发')
  assert.ok(!Object.values(updated.appearances[target]).some(profile => profile.description === '短发'))
  const sameScene = await send(path + '/context' + query, { revision: updated.revision, scope: 'object',
    object_action: 'add', scene_id: 's0', object_id: 'mirror', object_kind: 'character', object_name: '镜中人',
    choices: { mirror: null }, story_ids: { mirror: target }, appearance_id: ids[2] }, 'PUT')
  await assert.rejects(send(review, { revision: sameScene.revision, decisions: {}, group_changes: {
    [source]: { task_id: a.task_id, story_id: target, appearance_id: ids[2] },
  } }), /同一场次|相同形象/)
  await button('返回').click()
  await page.reload()
  await button('查看场次 · 场景0').click()
  await button('查看林渡详情').click()
  await button('移动到分组').click()
  await page.getByRole('button', { name: /林大夫.*首见/ }).click()
  assert.ok(await button('复用形象').first().isDisabled())
  await button('独立保留').click()
  for (let i = 0; i < 50 && (await read()).revision === sameScene.revision; i++) await delay(100)
  const saved = await read()
  const local = saved.contexts.s0.objects.find(row => row.id === source)
  assert.equal(local.story_id, target)
  assert.ok(![ids[0], ids[2], candidate.appearance_id].includes(local.appearance_id))
  assert.equal(saved.appearances[target][local.appearance_id].name, '少年')
} finally { await cleanup() }
