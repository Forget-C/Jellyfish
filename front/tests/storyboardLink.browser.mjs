import { chooseMemberReference } from './storyboardObjectMenu.mjs'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

const { studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-link-', port: 4872, apiPort: 8872,
  env: { CANVAS_TEST_CONTEXT: '1', CANVAS_BROWSER_STORYBOARD_REEXTRACT: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const send = async (url, data, method = data ? 'POST' : 'GET') => {
    const response = await page.request.fetch(url, { method, data })
    assert.ok(response.ok(), await response.text())
    return (await response.json()).data
  }
  const button = name => page.getByRole('button', { name, exact: true })
  const id = crypto.randomUUID()
  const chapters = studio + '/chapters'
  const path = chapters + '/link/storyboard-drafts/' + id
  const query = '?project_id=canvas-project'
  const parts = ['甲组。林舟。', '乙组。林舟。', '甲组。林舟。', '乙组。林医生。']
  const text = parts.join('')
  let end = 0
  await send(chapters, { id: 'link', project_id: 'canvas-project', index: 0, title: '同名与异名', raw_text: text })
  const body = { revision: 0, stage: 'configure',
    scenes: parts.map((part, i) => ({ id: 's' + i, title: '场景' + i,
      span: { start: end, end: end += part.length } })),
    source_version: createHash('sha256').update(text).digest('hex') }
  const manual = async (url, kind) => {
    const draft = await send(url + query, body, 'PUT')
    const key = crypto.randomUUID()
    const data = await send(url + '/context' + query, { revision: draft.revision, scene_id: 's0', scope: 'object',
      object_id: key, object_action: 'add', object_name: '林舟', object_kind: kind,
      choices: { [key]: null }, expected_images: {} }, 'PUT')
    return { key: data.contexts.s0.objects[0].id, revision: data.revision }
  }
  const foreign = await manual(chapters + '/link/storyboard-drafts/' + crypto.randomUUID(), 'character')
  const prop = await manual(path, 'prop')
  await send(path + '/object-batch' + query, { revision: prop.revision, request_id: crypto.randomUUID(),
    targets: Object.fromEntries(body.scenes.map(scene => [scene.id, null])) })
  const review = path + '/cross-scene-objects' + query
  for (let i = 0; i < 80 && (await send(review)).items.length < 5; i++) await delay(150)
  const before = await send(review)
  const [first, second, , doctor] = before.items.filter(row => !row.adopted)
  const edits = path + '/candidate-edits' + query
  const batch = (row, change) => ({ task_id: row.task_id, items: { [row.candidate.id]: change } })
  for (const target of [foreign, prop]) {
    const response = await page.request.put(edits, { data: { revision: before.revision,
      changes: { s3: batch(doctor, { story_id: target.key }) } } })
    assert.equal(response.status(), 409)
  }
  await send(edits, { revision: before.revision, changes: {
    s0: batch(first, { story_id: first.candidate.id, reference_changed: true,
      asset_id: 'object-browser-character', image_file_id: 'object-browser-image' }),
    s3: batch(doctor, { selected: false }),
  } }, 'PUT')
  await send(edits, { revision: (await send(review)).revision, changes: {
    s0: batch(first, { name: '林先生' }),
  } }, 'PUT')
  const open = async () => {
    await page.goto(origin + '/projects/canvas-project?tab=chapters&canvases=link&draft=' + id + '&step=configure')
    await button('全场对象管理').click()
    await page.getByText('已采用 1 · 未采用 4').waitFor()
  }
  await open()
  const link = name => page.getByRole('article', { name }).getByRole('button', { name: '关联已有对象' })
  await link('场景1 · 林舟').click({ timeout: 4000 })
  const picker = page.getByRole('region', { name: '关联已有对象' })
  const options = picker.getByRole('radio')
  assert.equal(await options.count(), 1)
  await picker.getByText('场景0 · 已有角色').waitFor()
  await button('作为独立对象').click()
  await open()
  await button('下一个待核对').click()
  await link('场景2 · 林舟').click()
  assert.equal(await options.count(), 2)
  assert.ok(await button('加入已有对象').isDisabled())
  await picker.getByText('首见第 1 场', { exact: false }).click()
  await button('加入已有对象').click()
  await picker.waitFor({ state: 'hidden' })
  const groups = page.getByRole('navigation', { name: '对象分组' })
  await groups.getByRole('button', { name: /林医生/ }).click()
  const snapshot = await send(review)
  await link('场景3 · 林医生').click()
  await button('取消关联').click()
  assert.deepEqual(await send(review), snapshot)
  await link('场景3 · 林医生').click()
  await picker.getByRole('textbox').fill('林先生')
  assert.equal(await options.count(), 1)
  await picker.getByRole('textbox').fill('林舟')
  assert.equal(await options.count(), 2)
  await picker.getByText('首见第 1 场', { exact: false }).click()
  await button('加入已有对象').click()
  await picker.waitFor({ state: 'hidden' })
  await open()
  const after = (await send(review)).items.filter(row => !row.adopted)
  assert.deepEqual(after.map(row => row.story_id), [first, second, first, first].map(row => row.candidate.id))
  assert.equal(after[3].candidate.name, doctor.candidate.name)
  assert.equal(after[3].selected, false)
  assert.equal(after[0].image_file_id, 'object-browser-image')
  assert.ok(!after[2].asset_id && !after[3].asset_id)

  const group = index => groups.locator('button[aria-current]').filter({ hasText: '首见第 ' + index + ' 场' })
  await group(1).filter({ hasText: '林' }).click()
  const quick = page.getByRole('dialog', { name: '本组参考' })
  const useReference = async (member, name) => {
    const card = page.getByRole('article', { name: member, exact: true })
    await card.getByRole('button', { name: /^(重新)?选用$/ }).click()
    await quick.waitFor({ timeout: 4000 })
    await quick.getByRole('button', { name, exact: true }).click()
    await quick.waitFor({ state: 'hidden' })
    await card.getByRole('img', { name, exact: true }).waitFor()
  }
  await useReference('场景2 · 林舟', '已有角色')
  await chooseMemberReference(page, '场景3 · 林医生', '换装参考')
  await group(2).click()
  await chooseMemberReference(page, '场景1 · 林舟', '已有角色')
  const check = async last => {
    await open()
    const rows = (await send(review)).items.filter(row => !row.adopted)
    assert.deepEqual(rows.map(row => row.asset_id), ['object-browser-character', 'object-browser-character',
      'object-browser-character', last])
    assert.deepEqual(rows.map(row => [row.story_id, row.selected, row.reason_code]),
      after.map(row => [row.story_id, row.selected, row.reason_code]))
  }
  await check('costume-character')
  await group(1).filter({ hasText: '林' }).click()
  await useReference('场景3 · 林医生', '已有角色')
  await check('object-browser-character')
} finally {
  await cleanup()
}
