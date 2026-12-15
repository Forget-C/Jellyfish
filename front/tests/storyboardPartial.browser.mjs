import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

const { studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-partial-', port: 4871, apiPort: 8871,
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
  const path = chapters + '/partial/storyboard-drafts/' + id
  const query = '?project_id=canvas-project'
  const parts = ['甲组。小张。小李。', '乙组。小张。', ...Array(3).fill('甲组。小张。')]
  const text = parts.join('')
  let end = 0
  await send(chapters, { id: 'partial', project_id: 'canvas-project', index: 0, title: '部分确认', raw_text: text })
  const draft = await send(path + query, { revision: 0, stage: 'configure',
    scenes: parts.map((part, i) => ({ id: 's' + i, title: '场景' + i,
      span: { start: end, end: end += part.length } })),
    source_version: createHash('sha256').update(text).digest('hex') }, 'PUT')
  await send(path + '/object-batch' + query, { revision: draft.revision, request_id: crypto.randomUUID(),
    targets: Object.fromEntries(draft.scenes.map(scene => [scene.id, null])) })
  const review = path + '/cross-scene-objects' + query
  for (let i = 0; i < 80 && (await send(review)).items.length < 6; i++) await delay(150)
  const before = await send(review)
  const members = before.items.filter(row => row.candidate.name === '小张')
  assert.equal(members.length, 5)
  // 中间三场同属一个身份，首尾两场同名但独立。
  const changes = Object.fromEntries(members.map((row, index) => {
    const story_id = index > 0 && index < 4 ? members[1].candidate.id : row.candidate.id
    const reference = index === 2 ? { asset_id: 'costume-character', image_file_id: 'costume-image' }
      : index < 2 ? { asset_id: 'object-browser-character', image_file_id: 'object-browser-image' } : undefined
    return [row.scene_id, { task_id: row.task_id, items: { [row.candidate.id]: {
      story_id, ...(reference && { reference_changed: true, ...reference }),
    } } }]
  }))
  await send(path + '/candidate-edits' + query, { revision: before.revision, changes }, 'PUT')
  await page.goto(origin + '/projects/canvas-project?tab=chapters&canvases=partial&draft=' + id + '&step=configure')
  await button('全场对象管理').click()
  await button('已确认 0/6').waitFor()
  const nav = page.getByRole('navigation', { name: '对象分组' })
  const parents = nav.locator('[aria-current]')
  const pane = page.locator('.storyboard-cross-scene')
  const arrows = nav.getByRole('button', { name: '展开成员' })
  assert.equal(await parents.count(), 4)
  assert.equal((await parents.first().boundingBox()).height, 56)
  const group = parents.filter({ hasText: '3 场' })
  await group.click()
  if (await arrows.isVisible()) await arrows.press('Enter')
  const child = nav.getByRole('button', { name: '定位场景1 · 小张' })
  assert.equal((await child.boundingBox()).height, 52)
  const preview = nav.getByRole('button', { name: '预览场景1 · 小张' })
  assert.equal((await preview.getByRole('img').boundingBox()).width, 32)
  await preview.press('Enter')
  await page.getByText('第 2 场 · 场景1 · 小张 · 已有角色').waitFor({ timeout: 4000 })
  await page.keyboard.press('Escape')
  await preview.and(page.locator(':focus')).waitFor()
  assert.equal(await group.getAttribute('aria-current'), 'true')
  const queryField = page.getByRole('textbox', { name: '搜索对象' })
  await queryField.fill('小张')
  await child.press('Enter')
  const memberDetail = page.getByRole('heading', { name: '小张 / 第 2 场 · 场景1' })
  await memberDetail.waitFor({ timeout: 3000 })
  await page.setViewportSize({ width: 1024, height: 440 })
  await pane.evaluate(node => { node.scrollTop = 92 })
  await nav.evaluate(node => { node.scrollTop = 40 })
  const top = node => node.scrollTop
  const offsets = [await pane.evaluate(top), await nav.evaluate(top)]
  assert.ok(offsets.every(value => value > 0))
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  await page.reload()
  await memberDetail.waitFor({ timeout: 4000 })
  assert.equal(await queryField.inputValue(), '小张')
  await page.waitForFunction(([right, left]) => document.querySelector('.storyboard-cross-scene')?.scrollTop === right && document.querySelector('nav[aria-label=对象分组]')?.scrollTop === left, offsets, { timeout: 3000 })
  await page.setViewportSize({ width: 1440, height: 900 })
  await nav.getByRole('button', { name: '收起成员' }).first().click()
  assert.ok(await memberDetail.isVisible())
  await arrows.first().click()
  await memberDetail.getByRole('button', { name: '小张' }).click()
  const card = page.getByRole('article', { name: '场景1 · 小张' })
  await card.and(page.locator(':focus')).waitFor()
  await button('已确认 0/6').focus()
  await button('批量确认（6）').click()
  assert.ok(await card.getByRole('checkbox').isChecked())
  assert.equal(await memberDetail.count(), 0)
  await card.getByRole('checkbox').uncheck()
  await button('取消').click()
  await card.getByText('小张', { exact: true }).click()
  await memberDetail.waitFor()
  await memberDetail.getByRole('button', { name: '小张' }).click()
  await page.getByRole('article', { name: '场景1 · 小张' }).and(page.locator(':focus')).waitFor()
  await page.reload()
  await page.getByRole('article', { name: '场景1 · 小张' }).and(page.locator(':focus')).waitFor({ timeout: 5000 })
  assert.equal(await queryField.inputValue(), '小张')
  await button('返回').click()
  await button('全场对象管理').and(page.locator(':focus')).waitFor()
  await button('全场对象管理').click()
  await child.waitFor()
  assert.equal(await queryField.inputValue(), '小张')
  await queryField.clear()
  const rows = (await send(review)).items.filter(row => row.candidate.name === '小张')
  assert.equal(new Set(rows.map(row => row.story_id)).size, 3)
  assert.ok(rows.every(row => !row.adopted))

  await button('已确认 0/6').focus()
  await button('批量确认（6）').click()
  await page.getByRole('checkbox', { name: '全选', exact: true }).uncheck()
  await nav.locator('.storyboard-object-group').filter({ hasText: '3 场' }).getByRole('checkbox', { name: '全选本组' }).check()
  await button('确认（3）').waitFor()
  await nav.getByRole('checkbox', { name: '勾选场景2 · 小张' }).uncheck()
  await button('确认（2）').waitFor()
  await queryField.fill('小李')
  await button('筛选外 2').click()
  assert.equal(await parents.count(), 1)
  assert.equal(await page.getByRole('article').count(), 3)
  assert.equal(await page.getByRole('article').getByRole('checkbox', { checked: true }).count(), 2)
  await button('返回全部对象').click()
  assert.equal(await queryField.inputValue(), '小李')
  await page.getByRole('checkbox', { name: '全选匹配项' }).check()
  await queryField.fill('无匹配')
  await button('筛选外 3').waitFor()
  await button('确认（3）').click()
  await page.mouse.move(0, 0)
  await button('已确认 3/6').waitFor()
  const result = await send(review)
  assert.deepEqual(result.items.filter(row => row.adopted).map(row => row.scene_id), ['s0', 's1', 's3'])
  assert.equal(result.items.find(row => row.scene_id === 's1').image_file_id, 'object-browser-image')
  assert.equal(result.items.find(row => row.scene_id === 's2').image_file_id, 'costume-image')
  await queryField.clear()
  await group.click()
  await page.setViewportSize({ width: 1280, height: 388 })
  await button('确认剩余').focus()
  await nav.evaluate(node => { node.scrollTop = 48 })
  const anchor = await nav.evaluate(node => node.scrollTop)
  assert.ok(anchor > 0)
  await page.keyboard.press('Enter')
  await button('已确认 4/6').waitFor()
  assert.equal(await nav.evaluate(node => node.scrollTop), anchor)
  assert.equal((await send(review)).items.find(row => row.scene_id === 's2').adopted, true)
  await page.setViewportSize({ width: 1440, height: 900 })
  const remove = async (index, action) => {
    const card = page.getByRole('article', { name: '场景' + index + ' · 小张' })
    if (await card.isVisible()) await card.getByText('小张', { exact: true }).click()
    await button('场景' + index + ' · 小张的更多操作').or(button('分组操作')).click()
    await page.getByRole('menuitem', { name: action, exact: true }).click({ timeout: 3000 })
  }
  const prior = await send(review)
  await remove(1, '删除对象')
  await page.getByRole('button', { name: /^取 *消$/ }).click()
  assert.deepEqual(await send(review), prior)
  await remove(1, '删除对象')
  await button('确认删除').click()
  await button('已确认 3/5').waitFor()
  await page.getByRole('article', { name: '场景2 · 小张' }).and(page.locator(':focus')).waitFor()
  await remove(2, '删除对象')
  await button('确认删除').click()
  await button('已确认 2/4').waitFor()
  await page.reload()
  await page.getByRole('heading', { name: /第 4 场 · 场景3/ }).waitFor()
  assert.doesNotMatch(await nav.locator('[aria-current=true]').innerText(), /待核对/)
  assert.deepEqual((await send(review)).items.find(row => row.scene_id === 's3'), prior.items.find(row => row.scene_id === 's3'))
  await parents.filter({ hasText: '首见第 1 场' }).filter({ hasText: '小张' }).click()
  await remove(0, '删除对象')
  await page.getByText('只删除此候选及其暂存修改，保留其他成员和项目资源。').waitFor()
  await button('确认删除').click()
  await button('已确认 2/3').waitFor()
  await page.reload()
  await button('已确认 2/3').waitFor()
  assert.equal(await parents.count(), 3)
  const latest = await send(path + query)
  assert.ok(!latest.contexts.s1.skipped_objects)
  assert.equal(latest.contexts.s0.objects[0].name, '小李')
} finally {
  await cleanup()
}
