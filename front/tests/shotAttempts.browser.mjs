import assert from 'node:assert/strict'
import { closeCanvasDetails } from './generationCanvasWorkbench.browser-helpers.mjs'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'shot-attempts-', port: 19310, apiPort: 18310, env: { CHAPTER_IDENTITY_TEST: '1', CANVAS_BROWSER_STORYBOARD_VIDEO_FIXTURE: '1' },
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
  const attempts = ['日光', '逆光', '夜景'].map((text, i) => ({ id: 'attempt-' + i, type: 'model.image',
    prompt: { segments: [{ id: 'p', kind: 'text', text }] } }))
  const shot = { id: 'door', name: '开门', type: 'direction.shot', production_positions: [
    { position_id: 'first', purpose: 'start_frame' }, { position_id: 'second', purpose: 'key_frame' },
  ] }
  const endpoint = studio + '/generation-canvases/' + id + '?project_id=canvas-project'
  await send(endpoint, { request_id: crypto.randomUUID(), expected_revision: initial.revision,
    document: { ...initial.document, cards: [shot, ...attempts, ...initial.document.cards],
      display_titles: { 'card:attempt-0': '日光', 'card:attempt-1': '逆光', 'card:attempt-2': '夜景' } } }, 'PUT')
  await page.reload()
  const card = key => page.locator('article[data-card-id="' + key + '"]')
  await card('door').waitFor()
  await button('适应全部').click()
  const drag = () => card('door').locator('[data-connection-side="right"]').dragTo(card('attempt-0').locator('[data-connection-side="left"]'))
  await drag()
  const choose = async () => {
    const dialog = page.getByRole('dialog', { name: '关联制作', exact: true })
    assert.ok(await dialog.getByRole('button', { name: '确认关联' }).isDisabled())
    await dialog.getByRole('combobox', { name: '选择制作位置' }).click()
    await page.getByRole('option', { name: '起始图 1' }).click()
    await dialog.getByRole('button', { name: '确认关联' }).click()
  }
  await page.getByRole('dialog', { name: '关联制作' }).getByRole('button', { name: '取消' }).click()
  assert.equal((await read()).document.cards[0].productions, undefined)
  await drag()
  await choose()
  await drag()
  const existing = page.getByRole('dialog', { name: '编辑制作归属' })
  await existing.getByText('起始图 1', { exact: true }).first().waitFor()
  assert.ok(await existing.getByRole('button', { name: '保存用途' }).isDisabled())
  await existing.getByRole('button', { name: '取消' }).click()
  await card('door').press('Enter')
  await button('关联制作').click()
  await page.getByRole('combobox', { name: '搜索生成卡' }).fill('逆光')
  await page.getByRole('option', { name: '逆光', exact: true }).click()
  await choose()
  await closeCanvasDetails(page)
  await card('attempt-2').press('Enter')
  await page.getByRole('combobox', { name: '关联镜头' }).click()
  await page.getByRole('option', { name: /开门/ }).click()
  await choose()
  await closeCanvasDetails(page)
  await button('保存画布').click()
  await page.getByLabel('画布保存状态').filter({ hasText: '已保存' }).waitFor()
  const saved = await read()
  assert.ok(saved.revision > initial.revision)
  await subject('reader')
  const reader = await device()
  const { send: get } = storyboardRequests(reader, controls)
  const { document } = await get(endpoint)
  assert.deepEqual(document, saved.document)
  assert.deepEqual(document.cards[0].productions, attempts.map(item => ({ model_card_id: item.id, role: 'start_frame', position_id: 'first' })))
  assert.deepEqual(document.cards.slice(1, 4).map(item => item.prompt.segments[0].text), ['日光', '逆光', '夜景'])
  assert.deepEqual(document.edges || [], [])
  await reader.goto(page.url())
  await reader.locator('article[data-card-id="attempt-1"]').press('Enter')
  await reader.getByText(/开门.*起始图 1/).first().waitFor()
  const receipts = await get(controls)
  assert.deepEqual([receipts.calls, receipts.check_calls, receipts.media_calls], [[], [], []])
  console.log('Shot attempts passed', id)
} finally { await cleanup() }
