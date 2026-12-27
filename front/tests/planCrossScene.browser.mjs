import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
import { enterUnderstanding, analyzeChapter } from './chapter-entry.mjs'

const raw = '清晨，工厂空无一人，远处一声汽笛。'
const { api, studio, origin, device, cleanup, output } = await chapterDeliveryRuntime({
  prefix: 's09a-cross-', port: 37108, apiPort: 38108,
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
  const initial = await send(detail, { edit_token, name: '穿行', revision: 0, shooting_order: ['whistle', 'door', 'mill'],
    basis_version: (await send(path)).basis_version }, 'PUT')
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
  const preview = page.getByRole('region', { name: '交付准备预览' })
  const second = page.getByLabel('拟交付第 2 场', { exact: true })
  await second.check()
  assert.match(await preview.innerText({ timeout: 3000 }), /跨场截断.*第 1 场.*穿过门框.*第 2 场.*推向远处/s)
  await click('取消拟交付')
  assert.equal(await second.isChecked(), false)
  assert.deepEqual(await send(detail), actual)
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
