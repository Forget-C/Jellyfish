import { chooseMemberReference, selectObjectGroup } from './storyboardObjectMenu.mjs'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

const { studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-split-', port: 4989, apiPort: 8989,
  env: { CANVAS_TEST_CONTEXT: '1', CANVAS_BROWSER_STORYBOARD_REEXTRACT: '1' },
})
const page = await device({ viewport: { width: 1440, height: 900 } })
try {
  let editor
  page.on('request', request => { editor = request.headers()['x-storyboard-window'] || editor })
  const send = async (url, data, method = data ? 'POST' : 'GET') => {
    const response = await page.request.fetch(url, { method, data, headers: editor ? { 'X-Storyboard-Window': editor } : {} })
    assert.ok(response.ok(), await response.text())
    return (await response.json()).data
  }
  const parts = ['甲组。男人。', '乙组。林医生。', '甲组。爸爸。', '乙组。小林。']
  const text = parts.join('')
  let end = 0
  const scenes = parts.map((part, i) => ({ id: 's' + i, title: '场景' + i, selected: true,
    span: { start: end, end: end += part.length } }))
  const chapters = studio + '/chapters'
  await send(chapters, { id: 'split', project_id: 'canvas-project', index: 0, title: '身份', raw_text: text })
  const button = name => page.getByRole('button', { name, exact: true })
  const id = crypto.randomUUID()
  const path = chapters + '/split/storyboard-drafts/' + id
  const query = '?project_id=canvas-project'
  const draft = await send(path + query, { revision: 0, stage: 'configure', scenes,
    source_version: createHash('sha256').update(text).digest('hex') }, 'PUT')
  await send(path + '/object-batch' + query, { revision: draft.revision, request_id: crypto.randomUUID(),
    targets: { s0: null, s1: null, s2: null, s3: null } })
  const review = path + '/cross-scene-objects' + query
  let rows
  for (let i = 0; i < 80; i++) {
    rows = await send(review)
    if (rows.items.length === 4) break
    await delay(150)
  }
  assert.equal(rows.items.length, 4)
  const first = rows.items[0].candidate.id
  const linked = await send(path + '/candidate-edits' + query, { revision: rows.revision,
    changes: Object.fromEntries(rows.items.map(row => [row.scene_id, { task_id: row.task_id,
      items: { [row.candidate.id]: { story_id: first, selected: false } } }])) }, 'PUT')
  const original = await send(review, { revision: linked.revision, decisions: {
    [first]: { task_id: rows.items[0].task_id, story_id: first, asset_id: 'object-browser-character',
      image_file_id: 'object-browser-image' },
  } })
  const before = (await send(review)).items
  const generate = async scene_id => {
    await send(path + '/generate' + query, { revision: (await send(path + query)).revision, scene_id })
    for (let i = 0; i < 80; i++) {
      if ((await send(path + query)).retained_scene_ids.includes(scene_id)) return
      await delay(150)
    }
    assert.fail('分镜生成超时')
  }
  await generate('s0')
  await page.goto(origin + '/projects/canvas-project?tab=chapters&canvases=split&draft=' + id + '&step=configure')
  await button('全场对象管理').click()
  const groups = page.getByRole('navigation', { name: '对象分组' }).locator('button[aria-current]')
  await button('选择拆分成员').click()
  assert.ok(await button('拆分为新组').isDisabled())
  await button('取消拆分').click()
  await chooseMemberReference(page, '场景0 · 男人', '换装参考')
  await button('选择拆分成员').click()
  await page.getByLabel('拆分场景2 · 爸爸').check()
  assert.ok(await button('保存修改').isDisabled())
  await button('取消拆分').click()
  assert.ok(await button('保存修改').isEnabled())
  await chooseMemberReference(page, '场景0 · 男人', '已有角色')
  const move = async () => {
    if (!await button('场景0 · 男人的更多操作').isVisible()) await page.getByRole('article', { name: '场景0 · 男人' }).getByText('男人', { exact: true }).click()
    await button('场景0 · 男人的更多操作').click()
    await page.getByRole('menuitem', { name: '移出此组' }).click({ timeout: 4000 })
    await button('分组操作').click()
    await page.getByRole('menuitem', { name: '修改故事身份名称' }).click()
    const field = page.getByRole('textbox', { name: '故事身份名称' })
    await field.fill('林舟')
    await field.press('Enter')
    await groups.filter({ hasText: '林舟' }).waitFor()
    assert.match(await groups.first().innerText(), /3 场/)
    assert.match(await groups.nth(1).innerText(), /林舟/)
  }
  await move()
  assert.deepEqual((await send(path + query)).story_names, original.story_names)
  await button('取消调整').click()
  assert.equal(await groups.count(), 1)
  await move()
  await button('保存修改').click()
  await button('确认改稿').click()
  await button('取消调整').waitFor({ state: 'hidden' })
  await page.reload()
  await selectObjectGroup(page, '男人')
  const moved = (await send(review)).items
  assert.notEqual(moved[0].story_id, first)
  assert.deepEqual(moved, [{ ...before[0], story_id: moved[0].story_id }, ...before.slice(1)])
  assert.equal((await send(path + query)).story_names[moved[0].story_id], '林舟')
  await button('选择拆分成员').click()
  for (const name of ['场景1 · 林医生', '场景2 · 爸爸']) {
    await page.getByRole('checkbox', { name: '拆分' + name }).check()
  }
  const saved = page.waitForResponse(response => response.url().includes('/cross-scene-objects') && response.request().method() === 'POST')
  await button('拆分为新组').click()
  assert.ok((await saved).ok())
  await groups.filter({ hasText: '林医生' }).waitFor()
  await page.reload()
  await selectObjectGroup(page, '林医生')
  assert.equal(await page.getByRole('article').count(), 2)
  const after = (await send(review)).items
  const story_id = after[1].story_id
  assert.ok(story_id && story_id !== first && story_id !== moved[0].story_id)
  assert.ok(!(await page.getByRole('region', { name: '场次成员' }).innerText()).includes(story_id))
  assert.deepEqual(after, [moved[0], { ...moved[1], story_id }, { ...moved[2], story_id }, moved[3]])
  assert.doesNotMatch(await groups.filter({ hasText: '男人' }).innerText(), /待核对/)
  // 已生成的成员参与调整，正式修改需一次核对后共同保存。
  const confirmed = after[1]
  await send(review, { revision: (await send(review)).revision, decisions: {
    [confirmed.candidate.id]: { task_id: confirmed.task_id, story_id },
  } })
  // 默认形象同场重复与异类对象都必须先解决。
  for (const [object_kind, object_name] of [['character', '护士'], ['prop', '病历']]) {
    const key = crypto.randomUUID()
    await send(path + '/context' + query, { revision: (await send(path + query)).revision, scene_id: 's1', scope: 'object',
      object_id: key, object_action: 'add', object_name, object_kind, choices: { [key]: null } }, 'PUT')
  }
  await generate('s1')
  await page.reload()
  const initial = await send(path + query)
  const unmerged = (await send(review)).items
  for (const conflict of unmerged.filter(row => ['护士', '病历'].includes(row.candidate.name))) {
    await assert.rejects(send(review, { revision: initial.revision, decisions: {}, adjustment: {
      source_id: story_id, target_id: conflict.story_id,
      member_ids: [after[1].candidate.id, after[2].candidate.id],
    } }), /不能合并|相同形象/)
  }
  const dialog = page.getByRole('dialog', { name: '合并到其他对象' })
  const open = async () => {
    await selectObjectGroup(page, '林医生')
    await button('合并到其他对象').click({ timeout: 5000 })
    assert.ok(await button('确认合并').isDisabled())
    assert.match(await dialog.innerText(), /场景1 · 林医生/)
    assert.match(await dialog.innerText(), /场景2 · 爸爸/)
  }
  const choose = async name => {
    await dialog.getByLabel('选择保留身份').click()
    await page.locator('.ant-select-item-option').filter({ hasText: name }).click()
  }
  await open()
  await choose('病历')
  assert.ok(await button('确认合并').isDisabled())
  await choose('护士')
  assert.ok(await button('确认合并').isDisabled())
  await button('定位场景1 · 护士').click()
  await page.getByRole('heading', { name: /护士 .*场景1/ }).waitFor()
  assert.deepEqual((await send(review)).items, unmerged)
  const combine = async () => {
    await open()
    await choose('林舟')
    assert.match(await dialog.innerText(), /场景0 · 男人/)
    await button('确认合并').click()
    await dialog.waitFor({ state: 'hidden' })
    assert.equal(await page.getByRole('article').count(), 3)
    await button('修改故事身份名称').click()
    const field = page.getByRole('textbox', { name: '故事身份名称' })
    await field.fill('林大夫')
    await field.press('Enter')
    await groups.filter({ hasText: '林大夫' }).waitFor()
    assert.deepEqual((await send(path + query)).story_names, initial.story_names)
  }
  await combine()
  const resplit = async () => {
    await button('林大夫 · 分组操作').click({ timeout: 3000 })
    await page.getByRole('menuitem', { name: '选择拆分成员' }).click()
    await page.getByLabel('拆分场景0 · 男人').check()
    await page.getByLabel('拆分场景1 · 林医生').check()
    await button('拆分为新组').click()
    await button('修改故事身份名称').click()
    const field = page.getByRole('textbox', { name: '故事身份名称' })
    await field.fill('林主任')
    await field.press('Enter')
    await groups.filter({ hasText: '林主任' }).waitFor()
    const doctor = page.getByRole('article', { name: '场景1 · 林医生' })
    await doctor.getByRole('button', { name: /^选 *用$/ }).click()
    await page.getByRole('dialog', { name: '本组参考' }).getByRole('button', { name: '已有角色' }).click()
    await doctor.getByRole('img', { name: '已有角色' }).waitFor()
    assert.deepEqual((await send(review)).items, unmerged)
    assert.deepEqual((await send(path + query)).story_names, initial.story_names)
  }
  await resplit()
  await button('取消调整').click()
  await page.reload()
  assert.deepEqual((await send(review)).items, unmerged)
  await combine()
  await resplit()
  await chooseMemberReference(page, '场景1 · 林医生', '换装参考')
  await selectObjectGroup(page, '男人')
  await chooseMemberReference(page, '场景3 · 小林', '已有角色')
  const staged = (await send(review)).items
  const unrelated = staged.find(row => row.scene_id === 's3')
  assert.equal(unrelated.image_file_id, 'object-browser-image')
  assert.ok(!unrelated.selected && !unrelated.adopted)
  assert.deepEqual((await send(path + query)).story_names, initial.story_names)
  const costume = studio + '/entities/character/costume-character/images'
  const slot = costume + '/' + (await send(costume)).items[0].id
  await send(slot, { file_id: 'object-browser-image' }, 'PATCH')
  const prior = await send(path + query)
  await button('保存修改').click()
  await button('确认改稿').click()
  const affected = page.getByRole('article', { name: '场景1 · 林医生' })
  await affected.getByRole('button', { name: '核对主图' }).waitFor({ timeout: 4000 })
  assert.deepEqual(await send(path + query), prior)
  assert.equal(await groups.filter({ hasText: '林主任' }).count(), 1)
  await chooseMemberReference(page, '场景1 · 林医生', '已有角色')
  await affected.getByRole('img', { name: '已有角色' }).waitFor()
  let acknowledged
  await page.route('**/cross-scene-objects?*', async route => {
    if (route.request().method() !== 'POST' || acknowledged) return route.continue()
    const saved = await route.fetch()
    assert.ok(saved.ok(), await saved.text())
    acknowledged = (await saved.json()).data
    await route.abort('failed')
  })
  await button('保存修改').click()
  await button('确认改稿').click()
  await button('取消调整').waitFor({ state: 'hidden' })
  await page.reload()
  await selectObjectGroup(page, '林大夫')
  await page.getByRole('heading', { name: /林大夫 .*场景2/ }).waitFor({ timeout: 5000 })
  await selectObjectGroup(page, '林主任')
  assert.equal(await page.getByRole('article').count(), 2)
  const kept = moved[0].story_id
  const final = await send(path + query)
  assert.equal(acknowledged.revision, prior.revision + 1)
  assert.deepEqual(final, acknowledged)
  assert.equal(final.story_names[kept], '林大夫')
  assert.ok(!(story_id in final.story_names))
  const fresh = final.contexts.s0.objects[0].story_id
  assert.equal(final.story_names[fresh], '林主任')
  assert.deepEqual(final.contexts.s0.objects, [{ ...initial.contexts.s0.objects[0], story_id: fresh }])
  assert.deepEqual((await send(review)).items, staged.map(row => {
    if (row.story_id !== story_id && row.story_id !== kept) return row
    if (row.scene_id === 's1') return { ...row, story_id: fresh, candidate: { ...row.candidate, asset_id: 'object-browser-character' },
      asset_id: 'object-browser-character', image_file_id: 'object-browser-image' }
    return { ...row, story_id: row.scene_id === 's2' ? kept : fresh }
  }))
} catch (error) {
  console.error(await page.locator('body').innerText())
  throw error
} finally { await cleanup() }
