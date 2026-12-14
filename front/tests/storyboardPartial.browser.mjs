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
  const [first, , second, third] = before.items
  await send(path + '/candidate-edits' + query, { revision: before.revision,
    changes: Object.fromEntries([first, second, third].map(row => [row.scene_id, { task_id: row.task_id,
      items: { [row.candidate.id]: { reference_changed: true, ...(row === third
        ? { asset_id: 'costume-character', image_file_id: 'costume-image' }
        : { asset_id: 'object-browser-character', image_file_id: 'object-browser-image', selected: false }) } } }])) }, 'PUT')
  const open = async () => {
    await page.goto(origin + '/projects/canvas-project?tab=chapters&canvases=partial&draft=' + id + '&step=configure')
    await button('全场对象管理').click()
    await page.getByText('已采用 0 · 未采用 6').waitFor()
  }
  await open()
  await button('身份比对').click({ timeout: 4000 })
  const checks = page.getByRole('checkbox', { name: /^比对场景/ })
  assert.equal(await checks.count(), 5)
  assert.ok(await button('确认采用（1）').isDisabled())
  await button('取消比对').click()
  await page.getByText('待核对 1', { exact: true }).click()
  assert.ok(await button('确认采用（1）').isEnabled())
  await button('身份比对').click()
  await button('确认是同一对象').click()
  await button('返回调整').click()
  await checks.nth(0).uncheck()
  await checks.nth(4).uncheck()
  await button('确认是同一对象').click()
  await button('跳过参考').click({ timeout: 5000 })
  await button('确认采用（3）').waitFor()
  const ordered = page.getByRole('navigation', { name: '对象分组' }).locator('[aria-current]')
  await ordered.first().getByText('已确认身份').waitFor({ timeout: 3000 })
  assert.equal(await ordered.count(), 2)
  assert.equal(await ordered.first().getAttribute('aria-current'), 'true')
  assert.match(await ordered.last().innerText(), /待核对/)
  await button('下一个待核对').click()
  assert.equal(await ordered.count(), 1)
  assert.match(await ordered.first().innerText(), /待核对/)
  await open()
  const rows = async () => (await send(review)).items.filter(row => row.candidate.name === '小张')
  const nav = page.getByRole('navigation', { name: '对象分组' })
  assert.equal(await ordered.count(), 1)
  await button('清除筛选').click()
  const arrows = nav.getByRole('button', { name: '展开成员' })
  assert.equal(await arrows.count(), 2)
  const parents = nav.locator('[aria-current]')
  const x = (await parents.first().locator('strong').boundingBox()).x
  assert.equal((await parents.first().boundingBox()).height, 56)
  await arrows.last().press('Enter')
  assert.equal(await parents.first().getAttribute('aria-current'), 'true')
  await arrows.first().click()
  const child = nav.getByRole('button', { name: '定位场景1 · 小张' })
  assert.equal((await child.boundingBox()).height, 52)
  const preview = nav.getByRole('button', { name: '预览场景1 · 小张' })
  assert.equal((await preview.getByRole('img').boundingBox()).width, 32)
  await preview.press('Enter')
  await page.getByText('第 2 场 · 场景1 · 小张 · 已有角色').waitFor({ timeout: 4000 })
  await page.keyboard.press('Escape')
  await preview.and(page.locator(':focus')).waitFor()
  assert.equal(await parents.first().getAttribute('aria-current'), 'true')
  const queryField = page.getByRole('textbox', { name: '搜索跨场对象' })
  await queryField.fill('小张')
  await child.press('Enter')
  await page.getByRole('article', { name: '场景1 · 小张' }).and(page.locator(':focus')).waitFor()
  await page.reload()
  await page.getByRole('article', { name: '场景1 · 小张' }).and(page.locator(':focus')).waitFor({ timeout: 5000 })
  assert.equal(await queryField.inputValue(), '小张')
  await button('返回').click()
  await button('全场对象管理').and(page.locator(':focus')).waitFor()
  await button('全场对象管理').click()
  await child.waitFor()
  assert.equal(await queryField.inputValue(), '小张')
  await button('清除筛选').click()
  await parents.first().click()
  assert.equal(await nav.getByRole('button', { name: '收起成员' }).count(), 2)
  assert.equal((await parents.first().locator('strong').boundingBox()).x, x)
  const linked = await rows()
  assert.ok(linked.slice(0, 2).every(row => row.selected === false && row.image_file_id === 'object-browser-image'))
  assert.deepEqual(linked.slice(1, 4).map(row => row.asset_id), ['object-browser-character', 'costume-character', null])
  assert.ok(linked[1].story_id && linked.slice(1, 4).every(row => row.story_id === linked[1].story_id))
  assert.ok([linked[0], linked[4]].every(row => row.reason_code === 'identity_unconfirmed'))
  await page.getByText('待核对 1', { exact: true }).click()
  await button('身份比对').click()
  assert.equal(await checks.count(), 2)
  await button('分别保留').click()
  await button('跳过参考').click({ timeout: 5000 })
  await page.getByText('没有待核对的对象').waitFor()
  assert.equal(await ordered.count(), 1)
  await button('恢复全部').click()
  assert.equal(await ordered.count(), 4)
  await open()
  await page.getByText('待核对 0', { exact: true }).waitFor()
  assert.equal(new Set((await rows()).map(row => row.story_id)).size, 3)
  const selection = async (count, action) => {
    await button('已选 ' + count).click({ timeout: 4000 })
    await page.getByRole('menuitem', { name: action, exact: true }).click()
  }
  await selection(4, '全选可采用对象')
  await selection(6, '取消全部选择')
  await page.getByLabel('所属场次', { exact: true }).click()
  await page.getByText('场景1', { exact: true }).last().click()
  await button('全选本组').click()
  await button('筛选外 2').waitFor()
  await page.getByLabel('选择场景2 · 小张').uncheck()
  const search = page.getByRole('textbox', { name: '搜索跨场对象' })
  await search.fill('无匹配')
  await page.getByText('没有匹配的对象').waitFor()
  await selection(2, '查看已选')
  assert.equal(await parents.count(), 1)
  assert.equal(await page.getByRole('article').count(), 3)
  await button('清除筛选').click()
  await parents.filter({ hasText: '小李' }).click()
  await button('全选本组').click()
  await search.fill('无匹配')
  await button('筛选外 3').waitFor()
  await button('确认采用（3）').click()
  await page.getByText('已采用 3 · 未采用 3').waitFor()
  const result = await send(review)
  assert.deepEqual(result.items.filter(row => row.adopted).map(row => row.scene_id), ['s0', 's1', 's3'])
  assert.equal(result.items.find(row => row.scene_id === 's1').image_file_id, 'object-browser-image')
  assert.equal(result.items.find(row => row.scene_id === 's2').image_file_id, 'costume-image')
  await button('清除筛选').click()
  await parents.filter({ hasText: '3 场' }).click()
  await button('全选本组').click()
  await page.setViewportSize({ width: 1280, height: 388 })
  await parents.last().scrollIntoViewIfNeeded()
  const anchor = await nav.evaluate(node => node.scrollTop)
  assert.ok(anchor > 0)
  await button('确认采用（1）').click()
  await page.getByText('已采用 4 · 未采用 2').waitFor()
  assert.equal(await nav.evaluate(node => node.scrollTop), anchor)
  assert.equal((await send(review)).items.find(row => row.scene_id === 's2').adopted, true)
} finally {
  await cleanup()
}
