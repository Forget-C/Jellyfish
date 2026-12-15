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
  const [first, second, third, doctor] = before.items.filter(row => !row.adopted)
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
    s1: batch(second, { story_id: second.candidate.id }),
    s2: batch(third, { story_id: first.candidate.id }),
    s3: batch(doctor, { selected: false }),
  } }, 'PUT')
  await send(edits, { revision: (await send(review)).revision, changes: {
    s0: batch(first, { name: '林先生' }),
  } }, 'PUT')
  const open = async () => {
    await page.goto(origin + '/projects/canvas-project?tab=chapters&canvases=link&draft=' + id + '&step=configure')
    await button('全场对象管理').click()
    await button('已确认 1/5').waitFor()
  }
  await open()
  const groups = page.getByRole('navigation', { name: '对象分组' })
  const singleton = groups.locator('button[aria-current]').filter({ hasText: '首见第 2 场' })
  await singleton.click({ timeout: 5000 })
  const singleDetail = page.getByRole('region', { name: '对象详情' })
  await singleDetail.waitFor({ timeout: 3000 })
  assert.equal(await singleDetail.getByRole('button', { name: '林舟', exact: true }).count(), 0)
  assert.equal(await singleDetail.getByRole('checkbox', { name: /选择.*林舟/ }).count(), 0)
  const renameSingle = async value => {
    await button('分组操作').click({ timeout: 3000 })
    await page.getByText('修改故事身份名称', { exact: true }).click()
    const input = page.getByRole('textbox', { name: '故事身份名称' })
    await input.fill(value)
    await input.press('Enter')
    await groups.locator('button[aria-current=true]').filter({ hasText: value }).waitFor()
  }
  await renameSingle('林主任')
  await groups.getByRole('button', { name: '林主任', exact: false }).click()
  await groups.getByRole('button', { name: /定位.*林舟/ }).first().click({ timeout: 3000 })
  await renameSingle('林舟')
  await groups.locator('button[aria-current]').filter({ hasText: '首见第 1 场' }).click()
  const scope = (await send(path + query)).scenes
  const filter = page.getByRole('textbox', { name: '搜索对象' })
  await filter.fill('林医生')
  await groups.getByRole('button', { name: '移动到分组' }).click({ timeout: 4000 })
  const move = page.getByRole('region', { name: '移动「林医生」到分组' })
  const search = move.getByRole('textbox')
  await search.fill('陌生人')
  await move.getByText('没有匹配的对象').waitFor()
  await move.getByRole('button', { name: '清除搜索' }).click()
  await search.fill('林先生')
  const targets = move.getByRole('button', { name: /首见第/ })
  assert.equal(await targets.count(), 1)
  await search.fill('林舟')
  assert.equal(await targets.count(), 2)
  await move.locator('summary').first().click()
  await move.getByText(/场景0 · 林先生/).waitFor()
  const staged = page.waitForResponse(response => response.url().includes('/candidate-edits') && response.ok())
  await targets.filter({ hasText: '首见第 1 场' }).click()
  await staged
  await move.waitFor({ state: 'hidden' })
  await page.getByRole('heading', { name: /林舟 .*场景3/ }).getByRole('button').click({ timeout: 4000 })
  assert.equal(await filter.inputValue(), '林医生')
  await filter.fill('')
  await open()
  const after = (await send(review)).items.filter(row => !row.adopted)
  assert.deepEqual(after.map(row => row.story_id), [first, second, first, first].map(row => row.candidate.id))
  assert.deepEqual(after[3].candidate, doctor.candidate)
  assert.deepEqual((await send(path + query)).scenes, scope)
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
  await page.getByRole('article', { name: '场景3 · 林医生' }).getByRole('button', { name: /^林医生 / }).click()
  const panel = singleDetail.getByRole('region', { name: '项目参考', exact: true })
  await panel.waitFor({ timeout: 3000 })
  const width = (await panel.boundingBox()).width
  assert.ok(width >= 200 && width <= 280)
  const reuse = panel.getByRole('button', { name: '已有角色 · 2 场' })
  assert.equal(await reuse.count(), 1)
  await reuse.click()
  const preview = page.getByRole('dialog', { name: '已有角色' })
  await preview.getByText('第 1 场 · 场景0').waitFor()
  await preview.getByText('第 3 场 · 场景2').waitFor()
  await preview.getByRole('button', { name: /^选 *用$/ }).click()
  await preview.waitFor({ state: 'hidden' })
  await panel.getByText('已有角色', { exact: true }).first().waitFor()
  assert.equal(await reuse.count(), 0)
  await panel.getByRole('button', { name: /^更多操作：/ }).click()
  await page.getByRole('menuitem', { name: '清除关联' }).click()
  await panel.getByRole('button', { name: '选用参考' }).waitFor()
  await open()
  assert.equal((await send(review)).items.find(row => row.scene_id === 's3' && !row.adopted).asset_id, null)
  await group(1).filter({ hasText: '林' }).click()
  await useReference('场景3 · 林医生', '已有角色')
  await check('object-browser-character')

  const otherId = crypto.randomUUID()
  const other = chapters + '/link/storyboard-drafts/' + otherId
  let state = await send(other + query, body, 'PUT')
  for (const [i, label] of ['甲医生', '乙医生', '丙医生', '林主任'].entries()) {
    const key = crypto.randomUUID()
    state = await send(other + '/context' + query, { revision: state.revision, scene_id: 's' + i, scope: 'object',
      object_id: key, object_action: 'add', object_name: label, object_kind: 'character',
      choices: { [key]: i === 3 ? 'object-browser-character' : null },
      expected_images: i === 3 ? { [key]: 'object-browser-image' } : {},
      story_ids: i === 3 ? { [key]: state.contexts.s0.objects[0].id } : {} }, 'PUT')
  }
  await page.goto(origin + '/projects/canvas-project?tab=chapters&canvases=link&draft=' + otherId + '&step=configure')
  await button('全场对象管理').click()
  await filter.fill('甲医生')
  await button('展开成员').click()
  await button('定位场景3 · 林主任').click()
  const moveHead = async label => {
    await groups.getByRole('button', { name: '移动到分组' }).and(page.locator('[aria-description="场景3 · 林主任"]')).click({ timeout: 3000 })
    await page.getByRole('region', { name: '移动「林主任」到分组' }).getByRole('button', { name: new RegExp(label) }).click()
    await page.getByRole('heading', { name: label + ' / 第 4 场 · 场景3' }).waitFor({ timeout: 3000 })
  }
  await moveHead('乙医生')
  await groups.getByText('筛选外', { exact: true }).waitFor()
  await moveHead('甲医生')
  assert.equal(await groups.getByText('未保存修改').count(), 0)
  await moveHead('乙医生')
  await moveHead('丙医生')
  assert.deepEqual((await send(other + query)).contexts, state.contexts)
  await page.getByRole('heading', { name: /丙医生/ }).getByRole('button').click()
  assert.equal(await filter.inputValue(), '甲医生')
  const saved = page.waitForResponse(r => r.url().includes('/cross-scene-objects?') && r.request().method() === 'POST')
  await button('保存修改').click()
  assert.ok((await saved).ok())
  const { contexts } = await send(other + query)
  assert.deepEqual(contexts.s3.objects, [{ ...state.contexts.s3.objects[0], story_id: state.contexts.s2.objects[0].id }])
  assert.deepEqual(contexts.s1, state.contexts.s1)
  // 已有分镜时，移动才需要核对影响，可以放弃本轮修改。
  const current = () => send(other + query)
  const started = await page.request.post(other + '/generate' + query, {
    headers: { 'X-Storyboard-Window': (await saved).request().headers()['x-storyboard-window'] },
    data: { revision: (await current()).revision, scene_id: 's3' },
  })
  assert.ok(started.ok(), await started.text())
  for (let i = 0; i < 100 && (await current()).runs[0]?.status !== 'succeeded'; i++) await delay(150)
  assert.equal((await current()).runs[0].status, 'succeeded')
  await page.reload()
  await filter.fill('')
  await button('定位场景3 · 林主任').click()
  await moveHead('甲医生')
  await button('返回').click()
  await button('放弃修改').click()
  await button('全场对象管理').waitFor()
  assert.deepEqual((await send(other + query)).contexts, contexts)

  await button('全场对象管理').click()
  await button('定位场景3 · 林主任').click()
  await moveHead('甲医生')
  const local = page.getByRole('textbox', { name: '本场描述' })
  await local.fill('本机未提交描述')
  const secondDevice = await device()
  await secondDevice.goto(page.url())
  await secondDevice.getByRole('button', { name: '接管编辑' }).click()
  await button('接管编辑').waitFor()
  await button('核对未保存输入').click()
  await page.getByText(/场景3.*林主任.*本机未提交描述.*丙医生 → 甲医生.*已有角色/).last().waitFor({ timeout: 3000 })
  await button('核对未保存输入').click()
  await button('接管编辑').click()
  await button('接管编辑').waitFor({ state: 'hidden' })
  await secondDevice.close()
  assert.deepEqual((await send(other + query)).contexts, contexts)
  assert.notEqual(await local.inputValue(), '本机未提交描述')

  // 后出现的单成员作为目标，不能因原文顺序而被移入成员的名称覆盖。
  const pairId = crypto.randomUUID()
  const pair = chapters + '/link/storyboard-drafts/' + pairId
  const seed = await send(pair + query, body, 'PUT')
  await send(pair + '/object-batch' + query, { revision: seed.revision, request_id: crypto.randomUUID(),
    targets: { s0: null, s3: null } })
  const pairReview = pair + '/cross-scene-objects' + query
  for (let i = 0; i < 80 && (await send(pairReview)).items.length !== 2; i++) await delay(150)
  const extracted = await send(pairReview)
  const [a, b] = extracted.items
  await send(pair + '/candidate-edits' + query, { revision: extracted.revision, changes: {
    s0: batch(a, { selected: false, reference_changed: true, asset_id: 'object-browser-character',
      image_file_id: 'object-browser-image' }), s3: batch(b, { selected: false }) } }, 'PUT')
  await page.goto(origin + '/projects/canvas-project?tab=chapters&canvases=link&draft=' + pairId + '&step=configure')
  await button('全场对象管理').click()
  const moveA = groups.getByRole('button', { name: '移动到分组' }).and(page.locator('[aria-description="场景0 · 林舟"]'))
  await moveA.click()
  await page.getByRole('region', { name: '移动「林舟」到分组' }).getByRole('button', { name: /林医生/ }).click({ timeout: 3000 })
  await groups.getByRole('button', { name: /林医生.*2 场/ }).waitFor({ timeout: 4000 })
  await button('收起成员').waitFor({ timeout: 3000 })
  await page.getByRole('heading', { name: /林医生 .*场景0/ }).getByRole('button').click({ timeout: 4000 })
  await filter.fill('林舟')
  await groups.getByRole('button', { name: '定位场景3 · 林医生' }).waitFor({ timeout: 3000 })
  await filter.clear()
  await page.reload()
  await button('展开成员').or(button('收起成员')).waitFor()
  if (await button('展开成员').isVisible()) await button('展开成员').click()
  assert.deepEqual((await send(pairReview)).items.map(row => row.story_id), [b.candidate.id, b.candidate.id])
  await moveA.click()
  await button('独立为新分组').click()
  await groups.getByRole('button', { name: /林舟.*1 场/ }).waitFor()
  await groups.getByRole('button', { name: '定位场景3 · 林医生' }).waitFor({ timeout: 3000 })
  await filter.fill('林医生')
  await filter.clear()
  assert.deepEqual((await groups.locator('[aria-current] strong').allTextContents()).sort(), ['林医生', '林舟'])
  await page.reload()
  await groups.getByRole('button', { name: /林医生.*第 4 场/ }).waitFor()
  const separated = (await send(pairReview)).items
  assert.ok(separated.every(row => !row.adopted && row.selected === false))
  assert.equal(separated[0].image_file_id, 'object-browser-image')
  assert.notEqual(separated[0].story_id, separated[1].story_id)
  assert.deepEqual(separated.map(row => row.candidate.name), ['林舟', '林医生'])
  // 先出现的已采用对象也可以移入未确认的异名单成员组。
  const mixedId = crypto.randomUUID()
  const mixed = chapters + '/link/storyboard-drafts/' + mixedId
  const earlier = await manual(mixed, 'character')
  await send(mixed + '/object-batch' + query, { revision: earlier.revision, request_id: crypto.randomUUID(),
    targets: { s3: null } })
  const mixedReview = mixed + '/cross-scene-objects' + query
  for (let i = 0; i < 80 && (await send(mixedReview)).items.length < 2; i++) await delay(150)
  const initial = await send(mixedReview)
  const later = initial.items[1]
  await send(mixed + '/candidate-edits' + query, { revision: initial.revision, changes: {
    s3: batch(later, { selected: false, reference_changed: true, asset_id: 'object-browser-character',
      image_file_id: 'object-browser-image' }) } }, 'PUT')
  await page.goto(origin + '/projects/canvas-project?tab=chapters&canvases=link&draft=' + mixedId + '&step=configure')
  await button('全场对象管理').click()
  await moveA.click()
  await page.getByRole('region', { name: '移动「林舟」到分组' }).getByRole('button', { name: /林医生/ }).click()
  await groups.getByRole('button', { name: /林医生.*2 场/ }).waitFor({ timeout: 4000 })
  if (await button('展开成员').isVisible()) await button('展开成员').click()
  await button('定位场景0 · 林舟').click()
  await panel.getByRole('button', { name: '已有角色 · 1 场' }).click()
  await preview.getByRole('button', { name: /^选 *用$/ }).click()
  for (let i = 0; i < 50 && !(await send(mixed + query)).contexts.s0.objects[0].asset_id; i++) await delay(100)
  const updated = await send(mixed + query)
  assert.equal(updated.story_names[later.candidate.id], '林医生')
  assert.equal(updated.contexts.s0.objects[0].story_id, later.candidate.id)
  assert.equal(updated.contexts.s0.objects[0].asset_id, 'object-browser-character')
  assert.equal((await send(mixedReview)).items[1].adopted, false)

  const pending = chapters + '/link/storyboard-drafts/' + crypto.randomUUID()
  const draft = await send(pending + query, body, 'PUT')
  await send(pending + '/object-batch' + query, { revision: draft.revision, request_id: crypto.randomUUID(),
    targets: { s0: null, s1: null } })
  const pendingReview = pending + '/cross-scene-objects' + query
  for (let i = 0; i < 80 && (await send(pendingReview)).items.length < 2; i++) await delay(150)
  const unconfirmed = await send(pendingReview)
  assert.deepEqual(unconfirmed.items.map(row => row.story_id), [null, null])
  const change = Object.fromEntries(unconfirmed.items.map(row => [row.candidate.id, {
    task_id: row.task_id, story_id: 'new:doctor',
  }]))
  const regrouped = await send(pendingReview, { revision: unconfirmed.revision, decisions: {},
    group_changes: change, group_names: { 'new:doctor': '林医生' } })
  const joined = (await send(pendingReview)).items
  assert.equal(regrouped.story_names[joined[0].story_id], '林医生')
  assert.equal(joined[0].story_id, joined[1].story_id)
  assert.ok(joined.every(row => !row.adopted && !row.reason_code))
} finally {
  await cleanup()
}
