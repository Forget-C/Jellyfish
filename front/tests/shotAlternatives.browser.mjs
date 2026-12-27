import assert from 'node:assert/strict'
import { closeCanvasDetails } from './generationCanvasWorkbench.browser-helpers.mjs'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'shot-alternatives-', port: 19313, apiPort: 18313, env: { CHAPTER_IDENTITY_TEST: '1', CANVAS_BROWSER_STORYBOARD_VIDEO_FIXTURE: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const subject = user => send(controls, { subject: ['default', user] })
  await subject('admin')
  await send(studio + '/chapters', { id: 'trial', project_id: 'canvas-project', title: '试拍', index: 1, raw_text: '' })
  const row = (view, index) => view.getByRole('row').filter({
    has: view.getByRole('button', { name: index + '. 试拍 · 编辑章节', exact: true }),
  })
  const url = origin + '/projects/canvas-project?tab=chapters'
  const button = name => page.getByRole('button', { name, exact: true })
  await page.goto(url)
  await row(page, 1).getByText('0 张画布', { exact: true }).waitFor()
  await row(page, 1).getByRole('button', { name: '画布', exact: true }).click()
  await button('新建画布').click()
  await page.getByRole('menuitem', { name: '直接创建' }).click()
  await page.waitForURL(/projects\/canvas-project\/chapters\/trial\/canvases\/[^/]+$/)
  const id = page.url().split('/').at(-1)
  const read = () => send(studio + '/generation-canvases/' + id + '?project_id=canvas-project')
  const initial = await read()
  const shot = id => ({ id, name: id, type: 'direction.shot',
    production_positions: ['a', 'b', 'c', 'd'].map(position_id => ({ position_id, purpose: 'segment' })) })
  const endpoint = studio + '/generation-canvases/' + id + '?project_id=canvas-project'
  await send(endpoint, { request_id: crypto.randomUUID(), expected_revision: initial.revision,
    document: { ...initial.document, cards: [shot('door'), shot('hall'), { id: 'light', type: 'model.image' }, ...initial.document.cards],
      display_titles: { 'card:light': '日光' } } }, 'PUT')
  await page.reload()
  const open = (view, key) => view.locator('article[data-card-id="' + key + '"]').press('Enter')
  await open(page, 'door')
  const arrange = async (...numbers) => {
    await button('添加备选拍法').click({ timeout: 5000 })
    for (const n of numbers) await button('替代片段 ' + n).click()
    await button('确认范围').click()
  }
  const add = async purpose => {
    await button('添加制作位置').click()
    await page.getByRole('menuitem', { name: purpose, exact: true }).click()
  }
  await arrange(1, 2)
  await add('视频片段')
  await page.getByLabel('起始状态', { exact: true }).fill('夜景')
  for (const range of [[1], [2, 3], [1, 3], []]) {
    await arrange(...range)
    await page.getByText(/请先整理拍法/).waitFor()
    await button('放弃添加').click()
  }
  await arrange(3)
  await add('起始图')
  await button('关联制作').click()
  await page.getByRole('combobox', { name: '搜索生成卡' }).fill('日光')
  await page.getByRole('option', { name: '日光', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '关联制作', exact: true })
  await dialog.getByText('备选 2 · 起始图 1', { exact: true }).first().waitFor({ timeout: 4000 })
  await dialog.getByRole('button', { name: '确认关联' }).click()
  await closeCanvasDetails(page)
  await open(page, 'hall')
  await arrange()
  await add('视频片段')
  await add('视频片段')
  await closeCanvasDetails(page)
  await button('保存画布').click()
  await page.getByLabel('画布保存状态').filter({ hasText: '已保存' }).waitFor()
  await button('生成控制').click()
  const drawer = page.getByRole('complementary', { name: '生成控制' })
  await drawer.getByText('door', { exact: true }).click()
  await drawer.getByText('备选 2 · 起始图 1', { exact: true }).waitFor({ timeout: 4000 })
  const saved = await read()
  assert.ok(saved.revision > initial.revision)
  await subject('reader')
  const reader = await device()
  const { send: get } = storyboardRequests(reader, controls)
  const { document } = await get(endpoint)
  assert.deepEqual(document, saved.document)
  const [door, hall] = document.cards
  assert.deepEqual(door.production_positions.map(p => p.position_id), ['a', 'b', 'c', 'd'])
  assert.deepEqual(door.alternatives.map(a => a.replaces), [['a', 'b'], ['c']])
  assert.equal(door.alternatives[0].production_positions[0].start, '夜景')
  assert.equal(door.productions[0].position_id, door.alternatives[1].production_positions[0].position_id)
  assert.equal(hall.alternatives[0].replaces, 'whole')
  assert.equal(hall.alternatives[0].production_positions.length, 2)
  await reader.goto(page.url())
  await open(reader, 'door')
  await reader.getByRole('button', { name: '备选 1 · 片段 1–2' }).click()
  await reader.getByRole('button', { name: '视频片段 1', exact: true }).click()
  assert.equal(await reader.getByLabel('起始状态', { exact: true }).inputValue(), '夜景')
  const receipts = await get(controls)
  assert.deepEqual([receipts.calls, receipts.check_calls, receipts.media_calls], [[], [], []])
  console.log('Alternatives passed', id)
} finally { await cleanup() }
