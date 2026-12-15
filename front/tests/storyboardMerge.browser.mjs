import { selectObjectGroup } from './storyboardObjectMenu.mjs'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

const { studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-merge-', port: 5113, apiPort: 9113,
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
  const path = chapters + '/merge/storyboard-drafts/' + id
  const query = '?project_id=canvas-project'
  const parts = ['甲组。林渡。林舟。', '乙组。小林。', '甲组。林医生。', '乙组。林老。']
  const text = parts.join('')
  let end = 0
  await send(chapters, { id: 'merge', project_id: 'canvas-project', index: 0, title: '合并形象', raw_text: text })
  const draft = await send(path + query, { revision: 0, stage: 'configure',
    scenes: parts.map((part, i) => ({ id: 's' + i, title: '场景' + i,
      span: { start: end, end: end += part.length } })),
    source_version: createHash('sha256').update(text).digest('hex') }, 'PUT')
  await send(path + '/object-batch' + query, { revision: draft.revision, request_id: crypto.randomUUID(),
    targets: Object.fromEntries(draft.scenes.map(scene => [scene.id, null])) })
  const review = path + '/cross-scene-objects' + query
  for (let i = 0; i < 80 && (await send(review)).items.length < 5; i++) await delay(150)
  const before = await send(review)
  const [a, b, c, d, e] = before.items
  const source = a.candidate.id
  const target = b.candidate.id
  const read = () => send(path + query)
  const stage = async changes => send(path + '/candidate-edits' + query, {
    revision: (await read()).revision, changes,
  }, 'PUT')
  const batch = (row, story_id, appearance_name) => ({ task_id: row.task_id,
    items: { [row.candidate.id]: { story_id, appearance_name } } })
  await stage({
    s0: { task_id: a.task_id, items: {
      [source]: { story_id: source, appearance_name: '少年' },
      [target]: { story_id: target, appearance_name: '少年' },
    } },
    s2: batch(d, source, '老年'), s3: batch(e, target, '老年'),
  })
  const looks = (await send(review)).items.map(row => row.appearance_id)
  const reference = { asset_id: 'object-browser-character', image_file_id: 'object-browser-image' }
  await stage({ s1: { task_id: c.task_id, items: { [c.candidate.id]: {
    story_id: source, appearance_id: looks[0], reference_changed: true, ...reference,
  } } } })
  await send(review, { revision: (await read()).revision, decisions: Object.fromEntries([a, b, d, e].map(row =>
    [row.candidate.id, { task_id: row.task_id, story_id: row === a || row === d ? source : target }])) })
  const prepared = await read()
  await send(review, { revision: prepared.revision, expected_impact: prepared.object_impact, decisions: {}, shared_descriptions: [{
    member_id: source, task_id: a.task_id, story_id: source, appearance_id: looks[0], description: '左眉有痣',
  }] })
  const initial = await read()
  const original = (await send(review)).items
  await page.goto(origin + '/projects/canvas-project?tab=dashboard')
  await button('画布').click()
  await page.getByRole('region', { name: '创建中' }).getByText('配置分镜').click()
  await button('全场对象管理').click()
  const dialog = page.getByRole('dialog', { name: '合并到其他对象' })
  const open = async () => {
    await selectObjectGroup(page, '林渡')
    await button('合并到其他对象').click()
    await dialog.getByLabel('选择保留身份').click()
    await page.getByText(/林舟 · 人物 · 场景0/).click()
  }
  const reuse = label => dialog.getByRole('radio', { name: '复用形象 · ' + label })
  await open()
  await reuse('少年').waitFor({ timeout: 3000 })
  assert.equal(await dialog.getByRole('radio', { name: '独立保留', checked: true }).count(), 2)
  assert.ok(!await reuse('少年').isChecked() && !await reuse('老年').isChecked())
  await reuse('少年').check()
  assert.ok(await button('确认合并').isDisabled())
  await button('定位场景0 · 林舟').click()
  assert.deepEqual(await read(), initial)
  await open()
  await reuse('老年').check()
  await button('取消合并').click()
  assert.deepEqual(await read(), initial)
  await open()
  assert.ok(!await reuse('老年').isChecked())
  await reuse('老年').check()
  const response = page.waitForResponse(row => row.url().includes('/cross-scene-objects') && row.request().method() === 'POST')
  await button('确认合并').click()
  const saved = await response
  assert.ok(saved.ok(), await saved.text())
  await page.reload()
  await selectObjectGroup(page, '林舟')
  const merged = await read()
  const items = (await send(review)).items
  const independent = items[0].appearance_id
  assert.notEqual(independent, looks[1])
  assert.deepEqual(merged.appearances[target][independent], { name: '少年', description: '左眉有痣' })
  assert.ok(!merged.appearances[source] && !merged.story_names[source])
  assert.equal(Object.keys(merged.appearances[target]).length, 3)
  assert.deepEqual(items, original.map((row, i) => ({ ...row, story_id: target,
    appearance_id: [independent, looks[1], independent, looks[4], looks[4]][i] })))
} finally { await cleanup() }
