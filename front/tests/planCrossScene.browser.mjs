import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
import { enterUnderstanding, analyzeChapter } from './chapter-entry.mjs'

const narrow = process.argv.includes('--narrow')
const delivery = narrow || process.argv.includes('--delivery')
const raw = '清晨，工厂空无一人，远处一声汽笛。'
const { api, studio, origin, device, cleanup, output } = await chapterDeliveryRuntime({
  prefix: 's09a-cross-', port: delivery ? 37113 : 37108, apiPort: delivery ? 38113 : 38108,
  env: { PORTRAIT_BROWSER_FIXTURE: '1', CHAPTER_IDENTITY_TEST: '1',
    CANVAS_BROWSER_ANALYSIS: JSON.stringify({ identities: [], empty: [{ unit: 1, excerpt: raw, reason: '没有具体人物' }] }) },
})
try {
  console.log(output)
  const page = await device()
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const url = origin + '/projects/canvas-project?tab=chapters'
  const click = name => page.getByRole('button', { name, exact: true }).click()
  const { id } = await enterUnderstanding({ page, url, index: 2, title: '清晨', raw })
  const path = studio + '/chapters/' + id
  await click('剧本')
  await click('生成剧本')
  await analyzeChapter(page, { id, api, send }, '授权补查全文身份')
  const saved = page.waitForResponse(r => r.url().endsWith('/chapters/' + id) && r.request().method() === 'PATCH')
  await click('保存')
  assert.ok((await saved).ok())
  const scenes = [['mill', '清晨，工厂空无一人', '今天'], ['door', '远处', '今天'], ['whistle', '一声汽笛', '昨日']]
    .map(([id, text, story_time]) => ({ id, location: '工厂', story_time, items: [{ id: id + '-1', kind: 'action', text }] }))
  await send(path, { structured_script: { scenes } }, 'PATCH')
  const list = url + '&canvases=' + id
  const detail = path + '/shooting-plans/' + crypto.randomUUID()
  const edit_token = crypto.randomUUID()
  const initial = await send(detail, { edit_token, name: '穿行', revision: 0,
    ...(delivery && { direction: { art: { mill: { text: '厂房' }, door: { text: '门口' } } } }),
    shooting_order: ['whistle', 'door', 'mill'],
    basis_version: (await send(path)).basis_version }, 'PUT')
  if (delivery) await send(detail, { edit_token, revision: initial.revision, basis_version: initial.basis_version,
    name: initial.name, direction: { ...initial.direction,
      spaces: [{ targets: ['mill', 'door'], layout: '厂房通往门口', passage: '门框向外' }] } }, 'PUT')
  await send(detail + '/editor', { edit_token, action: 'release' })
  const before = await send(controls)
  await page.goto(list)
  await click('穿行')
  const region = page.getByRole('region', { name: '文字分镜' })
  const rows = region.getByRole('article')
  for (const [key, intent, cue, scope] of [['door', '一镜穿场', '穿过门框', '推向远处'], ['whistle', '交叉叙事', '汽笛转场', '昨日汽笛回忆']]) {
    await click('手写一镜')
    await region.getByLabel('镜头剧本位置').selectOption('mill-1')
    await region.getByLabel('追加剧本位置').selectOption(key + '-1', { timeout: 4000 })
    const fields = { 创作意图: intent, 画面: '空厂', 拍法: '推镜', 预计秒数: '6', '声画范围 1': '厂房至门口',
      '交接位置 1': cue, '声画范围 2': scope }
    for (const [label, value] of Object.entries(fields)) await region.getByLabel(label, { exact: true }).fill(value)
    await click('保存镜头')
    await rows.getByText(cue, { exact: false }).waitFor({ timeout: 5000 })
  }
  await rows.last().getByRole('button', { name: '上移' }).click()
  await rows.first().getByText('昨日汽笛回忆', { exact: false }).waitFor()
  await click('返回画布列表')
  const opening = page.waitForRequest(r => r.url().includes(initial.id + '/editor') && r.postDataJSON()?.action === 'open')
  await click('穿行')
  await region.getByLabel('按剧本位置查镜头').selectOption('mill-1')
  assert.equal(await rows.count(), 2)
  await region.getByLabel('按剧本位置查镜头').selectOption('whistle-1')
  assert.equal(await rows.count(), 1)
  for (const text of ['昨日汽笛回忆', '剧情时间 · 昨日', '计划拍摄顺序 · 1', '第 1 镜']) assert.ok((await rows.innerText()).includes(text), text)
  const actual = await send(detail)
  assert.deepEqual(actual.structured_script, initial.structured_script)
  assert.deepEqual(actual.shooting_order, initial.shooting_order)
  assert.deepEqual(actual.shots.map(row => row.item_ids), [['mill-1', 'whistle-1'], ['mill-1', 'door-1']])
  assert.equal(actual.shots[1].source_ranges['mill-1'].handoff, '穿过门框')
  if (delivery) {
    await click('手写一镜')
    await region.getByLabel('镜头剧本位置').selectOption('door-1')
    for (const [label, value] of Object.entries({ 创作意图: '门外空镜', 画面: '门外', 拍法: '固定', 预计秒数: '3' }))
      await region.getByLabel(label, { exact: true }).fill(value)
    await click('保存镜头')
    await rows.getByText('门外空镜', { exact: false }).first().waitFor({ timeout: 5000 })
  }
  const preview = page.getByRole('region', { name: '交付准备预览' })
  const second = page.getByLabel('拟交付第 2 场', { exact: true })
  await second.check()
  assert.match(await preview.innerText({ timeout: 3000 }), /跨场截断.*第 1 场.*穿过门框.*第 2 场.*推向远处/s)
  await click('取消拟交付')
  assert.equal(await second.isChecked(), false)
  if (!delivery) assert.deepEqual(await send(detail), actual)
  if (delivery) {
    const { send: read } = storyboardRequests(await device(), controls)
    const plan = await read(detail)
    const canvases = studio + '/generation-canvases'
    const original = await read(canvases)
    const tasks = api + '/api/v1/film/tasks'
    const baseline = await read(tasks)
    const button = preview.getByRole('button', { name: '交付并打开新画布' })
    const data = { edit_token: (await opening).postDataJSON().edit_token, revision: plan.revision,
      basis_version: plan.basis_version, scene_id: 'mill', shot_id: plan.shots[1].id }
    const endpoint = detail + '/first-delivery?project_id=canvas-project'
    for (const other_scene_ids of [[], ['door', 'door'], ['door', 'whistle']]) {
      assert.equal((await page.request.post(endpoint, { data: { ...data, other_scene_ids } })).status(), 409)
    }
    await second.check()
    assert.match(await preview.innerText(), /工厂.*穿过门框.*工厂.*推向远处.*门外空镜/s)
    assert.match(await preview.innerText(), /厂房通往门口.*门框向外/s)
    await button.waitFor({ timeout: 3000 })
    await click('取消拟交付')
    assert.deepEqual(await read(detail), plan)
    assert.deepEqual(await read(canvases), original)
    await second.check()
    await page.getByLabel('拟交付第 1 场', { exact: true }).check()
    if (narrow) await page.getByLabel('拟交付第 1 场', { exact: true }).uncheck()
    else await preview.getByLabel('纳入第 3 镜').uncheck()
    assert.match(await preview.innerText(), /拟新增 1 镜/)
    await button.waitFor({ timeout: 3000 })
    const pending = page.waitForResponse(r => r.url().includes('/first-delivery?'))
    await button.click({ timeout: 3000 })
    const response = await pending
    assert.ok(response.ok(), await response.text())
    const receipt = (await response.json()).data
    assert.equal(receipt.added.length, 1)
    assert.equal(receipt.shot_id, plan.shots[narrow ? 2 : 1].id)
    await page.waitForURL('**/canvases/' + receipt.canvas_id)
    const canvas = await read(canvases + '/' + receipt.canvas_id + '?project_id=canvas-project')
    assert.equal(canvas.document.cards.filter(card => card.type === 'direction.shot').length, 1)
    if (narrow) {
      assert.deepEqual(canvas.document.fixed_source.shot_basis[receipt.card_id].items, { 'door-1': '远处' })
      assert.equal(receipt.scene_id, 'door')
    } else {
      assert.deepEqual(receipt.added[0].other_scene_ids, ['door'])
      for (const name of ['经典深色', '雾蓝纯色', '雾蓝微渐变']) {
        await page.getByRole('button', { name: '画布配色', exact: true }).press('Enter')
        await page.getByRole('menuitemradio', { name, exact: true }).click()
        await page.screenshot({ path: output + '/cross-' + name + '.png' })
      }
      await page.getByText('空厂', { exact: false }).first().dblclick({ timeout: 8000 })
      await page.locator('summary').filter({ hasText: '交付依据' }).click({ timeout: 4000 })
      const visible = page.getByRole('region', { name: '交付依据' })
      assert.match(await visible.innerText(), /第 1 场.*计划拍摄顺序 · 3.*第 2 场.*计划拍摄顺序 · 2.*第 1 场.*穿过门框.*第 2 场.*推向远处.*一镜穿场/s)
      const basis = canvas.document.fixed_source.shot_basis[receipt.card_id]
      assert.deepEqual(basis.shot, plan.shots[1])
      assert.deepEqual(basis.items, { 'mill-1': '清晨，工厂空无一人', 'door-1': '远处' })
      assert.deepEqual(basis.cross_scenes.map(row => [row.id, row.scene_number, row.shooting_number, row.story_time]),
        [['mill', 1, 3, '今天'], ['door', 2, 2, '今天']])
      await page.setViewportSize({ width: 375, height: 768 })
      await page.screenshot({ path: output + '/cross-mobile.png' })
      assert.ok(await visible.evaluate(node => node.scrollWidth <= node.clientWidth + 1))
    }
    assert.deepEqual(await read(detail), { ...plan, first_delivery: receipt })
    assert.deepEqual(await read(tasks), baseline)
    console.log(receipt, await read(controls).then(c => c.analysis_calls))
  }
  if (process.argv.includes('--impact')) {
    await click('返回画布列表')
    const target = path + '/shooting-plans/' + crypto.randomUUID()
    const base = { name: '两场共用', edit_token: crypto.randomUUID(), basis_version: initial.basis_version }
    let plan = await send(target, { ...base, revision: 0, direction: { statement: '保留晨雾' } }, 'PUT')
    async function save(change) {
      plan = await send(target, { ...base, revision: plan.revision, ...change }, 'PUT')
    }
    const source = '["statement",""]'
    for (const scene of scenes) {
      const shot_id = crypto.randomUUID()
      await save({ add_shot: { id: shot_id, item_ids: [scene.id + '-1'], intent: '厂房', picture: '空景',
        technique: '平视', duration: 4 } })
      const place = { shot_id, approach_id: shot_id }
      const position = { position_id: crypto.randomUUID(), purpose: 'image' }
      await save({ plan_still: { ...place, position: { ...position, intent: '空景' } } })
      await save({ write_prompt: { ...place, ...position, text: scene.id + ' {{设计:' + source + '}}' } })
    }
    const original = plan.position_prompts
    await save({ direction: { statement: '去掉晨雾' } })
    await save({ apply_design: { shot_id: plan.shots[2].id, source, status: 'exception', note: '昨日仍有雾' } })
    assert.deepEqual(plan.position_prompts, original)
    await send(target + '/editor', { edit_token: base.edit_token, action: 'release' })
    await page.reload()
    await click(base.name)
    await region.getByLabel('按剧本位置查镜头').selectOption('door-1')
    const canvases = await send(studio + '/generation-canvases')
    const tasks = await send(api + '/api/v1/film/tasks')
    await second.check()
    assert.match(await preview.innerText(), /已规划.*已有正文.*未选.*第 1 场.*mill 去掉晨雾.*第 2 场.*door 去掉晨雾.*第 3 场.*已确认例外.*昨日仍有雾/s)
    assert.deepEqual(await send(target), plan)
    assert.deepEqual(await send(studio + '/generation-canvases'), canvases)
    assert.deepEqual(await send(api + '/api/v1/film/tasks'), tasks)
    const impact = region.getByRole('region', { name: '提示词更新范围' })
    assert.match(await impact.innerText(), /第 1 场.*mill 保留晨雾.*mill 去掉晨雾.*第 2 场.*door 保留晨雾.*door 去掉晨雾.*第 3 场.*已确认例外.*昨日仍有雾/s)
    await region.getByLabel('图片提示词正文').fill('第二场仅保留薄雾')
    await region.getByLabel('选择整份采用').check()
    assert.match(await impact.innerText(), /第 1 场.*未选.*第 2 场.*已选/s)
    await click('确认采用所选 1 份')
    await page.getByText('已采用 1 份', { exact: true }).waitFor({ timeout: 5000 })
    const updated = await send(target)
    assert.equal(updated.revision, plan.revision + 1)
    assert.deepEqual(updated.position_prompts, [original[0], original[2], { ...original[1],
      basis: { ...original[1].basis, designs: updated.shot_designs[plan.shots[1].id] }, text: '第二场仅保留薄雾' }])
    assert.deepEqual(updated.still_positions, plan.still_positions)
    assert.doesNotMatch(await impact.innerText(), /第 2 场/)
    console.log(updated.id, updated.revision, '跨场影响')
  }
  const after = await send(controls)
  for (const key of ['analysis_calls', 'direction_calls', 'media_calls']) assert.deepEqual(after[key], before[key])
  console.log(id, initial.id, actual.revision)
} finally { await cleanup() }
