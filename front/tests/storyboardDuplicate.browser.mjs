import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

const { studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-duplicate-', port: 4873, apiPort: 8873,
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
  const path = chapters + '/duplicate/storyboard-drafts/' + id
  const query = '?project_id=canvas-project'
  const text = '甲组。小张进门。小张点头。小张离开。'
  await send(chapters, { id: 'duplicate', project_id: 'canvas-project', index: 0, title: '同场重名', raw_text: text })
  const draft = await send(path + query, { revision: 0, stage: 'configure',
    scenes: [{ id: 's0', title: '门口', span: { start: 0, end: text.length } }],
    source_version: createHash('sha256').update(text).digest('hex') }, 'PUT')
  const key = crypto.randomUUID()
  const saved = await send(path + '/context' + query, { revision: draft.revision, scene_id: 's0', scope: 'object',
    object_id: key, object_action: 'add', object_name: '小张', object_kind: 'character',
    choices: { [key]: 'object-browser-character' }, expected_images: { [key]: 'object-browser-image' } }, 'PUT')
  await send(path + '/object-batch' + query, { revision: saved.revision, request_id: crypto.randomUUID(),
    targets: { s0: null } })
  const review = path + '/cross-scene-objects' + query
  for (let i = 0; i < 80 && (await send(review)).items.length < 4; i++) await delay(150)
  const before = await send(review)
  const first = before.items.find(row => !row.adopted)
  const conflict = await page.request.post(review, { data: { revision: before.revision,
    decisions: { [first.candidate.id]: { task_id: first.task_id, story_id: before.items[0].story_id } } } })
  assert.equal(conflict.status(), 409)
  const join = await page.request.put(path + '/candidate-edits' + query, { data: { revision: before.revision,
    changes: { s0: { task_id: first.task_id, items: { [first.candidate.id]: { story_id: before.items[0].story_id } } } } } })
  assert.equal(join.status(), 409)
  assert.deepEqual(await send(review), before)
  const open = async () => {
    await page.goto(origin + '/projects/canvas-project?tab=chapters&canvases=duplicate&draft=' + id + '&step=configure')
    await button('全场对象管理').click()
  }
  await open()
  await page.getByText('已采用 1 · 未采用 3').waitFor()
  const cards = page.getByRole('article')
  assert.equal(await cards.getByText('本场同名').count(), 3)
  await cards.first().getByRole('button', { name: '查看原文' }).click()
  await page.getByRole('region', { name: '对象依据原文' }).getByText('小张进门。', { exact: true }).waitFor()
  await cards.first().getByRole('button', { name: '查看原文' }).click()
  const groups = page.getByRole('navigation', { name: '对象分组' })
  await groups.getByRole('button', { name: '展开成员' }).click()
  await groups.getByRole('button', { name: '移动到分组' }).first().click()
  const move = page.getByRole('region', { name: '移动「小张」到分组' })
  await move.getByText('本场已有成员').waitFor()
  assert.ok(await move.getByRole('button', { name: /首见第 1 场/ }).isDisabled())
  await move.getByRole('button', { name: '定位门口 · 小张' }).click()
  assert.deepEqual(await send(review), before)
  const detail = page.getByRole('region', { name: '对象详情' })
  await detail.getByText('已采用', { exact: true }).waitFor()
  await groups.locator('button[aria-current]').filter({ hasText: '待核对' }).click()
  await cards.getByRole('button', { name: /小张.*黑衣/ }).click()
  await detail.getByRole('button', { name: /更多操作$/ }).click()
  await page.getByRole('menuitem', { name: '删除对象' }).click()
  await button('确认删除').click()
  await page.getByText('已采用 1 · 未采用 2').waitFor()
  await open()
  await page.getByText('已采用 1 · 未采用 2').waitFor()
  await page.getByText('同一场次只能选择一个对象').waitFor()
  const checks = page.getByRole('checkbox', { name: '比对门口 · 小张' })
  assert.equal(await checks.count(), 2)
  for (const check of await checks.all()) {
    assert.ok(!await check.isChecked())
    await check.check()
  }
  assert.ok(await button('确认为同一对象').isDisabled())
  await button('分别保留').click()
  await button('确认采用（2）').click()
  await page.getByText('已采用 3 · 未采用 0').waitFor()
  await open()
  await page.getByText('待核对 0 组', { exact: true }).waitFor()
  const after = (await send(review)).items
  assert.equal(new Set(after.map(row => row.story_id)).size, 3)
  assert.deepEqual(after[0], before.items[0])
  assert.deepEqual(after.slice(1).map(row => row.candidate.description), ['红衣', '蓝衣'])
} finally {
  await cleanup()
}
