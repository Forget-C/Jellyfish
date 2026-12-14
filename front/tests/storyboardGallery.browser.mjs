import { selectObjectGroup } from './storyboardObjectMenu.mjs'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

const { studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-reference-gallery-', port: 4875, apiPort: 8875,
  env: { CANVAS_TEST_CONTEXT: '1', CANVAS_BROWSER_STORYBOARD_REEXTRACT: '1' },
})
try {
  const page = await device({ hasTouch: true, viewport: { width: 1440, height: 900 } })
  const send = async (url, data, method = data ? 'POST' : 'GET') => {
    const response = await page.request.fetch(url, { method, data })
    assert.ok(response.ok(), await response.text())
    return (await response.json()).data
  }
  const button = name => page.getByRole('button', { name, exact: true })
  const id = crypto.randomUUID()
  const chapters = studio + '/chapters'
  const path = chapters + '/reference-gallery/storyboard-drafts/' + id
  const query = '?project_id=canvas-project'
  const parts = ['甲组。小张。小李。', '乙组。小张。', ...Array(9).fill('甲组。小张。')]
  const text = parts.join('')
  let end = 0
  await send(chapters, { id: 'reference-gallery', project_id: 'canvas-project', index: 0, title: '参考摘要', raw_text: text })
  const draft = await send(path + query, { revision: 0, stage: 'configure',
    scenes: parts.map((part, i) => ({ id: 's' + i, title: '场景' + i,
      span: { start: end, end: end += part.length } })),
    source_version: createHash('sha256').update(text).digest('hex') }, 'PUT')
  await send(path + '/object-batch' + query, { revision: draft.revision, request_id: crypto.randomUUID(),
    targets: Object.fromEntries(draft.scenes.map(scene => [scene.id, null])) })
  const review = path + '/cross-scene-objects' + query
  for (let i = 0; i < 80 && (await send(review)).items.length < 12; i++) await delay(150)
  const before = await send(review)
  const rows = before.items.filter(row => row.candidate.name === '小张')
  const story = rows[0].candidate.id

  for (let i = 0; i < 9; i++) {
    await send(studio + '/entities/character', { id: 'look' + i, name: '造型' + i, project_id: 'canvas-project' })
    await send(studio + '/entities/character/look' + i + '/images', { file_id: 'costume-image', is_primary: true })
  }
  await send(path + '/candidate-edits' + query, { revision: before.revision,
    changes: Object.fromEntries(rows.map((row, index) => [row.scene_id, { task_id: row.task_id,
      items: { [row.candidate.id]: { story_id: story, selected: index === 0, ...(index === 1 ? {} : {
        reference_changed: true, asset_id: 'look' + Math.max(0, index - 2), image_file_id: 'costume-image',
      }) } } }])) }, 'PUT')
  await page.goto(origin + '/projects/canvas-project?tab=chapters&canvases=reference-gallery&draft=' + id + '&step=configure')
  await button('全场对象管理').click()
  const summary = page.getByRole('region', { name: '本组参考' })
  await summary.waitFor({ timeout: 5000 })
  const cards = page.getByRole('article')
  const selections = () => cards.getByRole('checkbox').evaluateAll(inputs => inputs.map(input => input.checked))
  const beforeSelection = await selections()
  assert.equal(beforeSelection.length, 11)
  await summary.getByRole('button', { name: '2 场' }).click()
  await button('第 3 场 · 场景2').click()
  await page.locator('article:focus').getByText('第 3 场 · 场景2').waitFor()
  const preview = summary.getByRole('button', { name: '造型0', exact: true })
  await preview.click()
  await page.getByText('第 1 场 · 场景0 · 小张 · 造型0').waitFor()
  await page.keyboard.press('ArrowRight')
  await page.getByText('第 3 场 · 场景2 · 小张 · 造型0').waitFor()
  await page.keyboard.press('ArrowRight')
  await page.getByText('第 4 场 · 场景3 · 小张 · 造型1').waitFor()
  await page.locator('.ant-image-preview-switch-prev').tap()
  await page.getByText('第 3 场 · 场景2 · 小张 · 造型0').waitFor()
  await page.keyboard.press('Escape')
  await summary.locator('button:focus').waitFor()
  assert.ok(await preview.evaluate(el => el === document.activeElement))
  assert.deepEqual(await selections(), beforeSelection)
  await page.setViewportSize({ width: 720, height: 800 })
  const more = summary.getByRole('button', { name: /^\+\d+$/ })
  await more.waitFor()
  assert.ok((await summary.boundingBox()).height <= 48)
  const hidden = Number(await more.textContent())
  assert.equal(await summary.locator('img').count() + hidden, 9)
  await more.click()
  await button('造型8').filter({ hasText: '造型8' }).waitFor()
  await more.click()
  await page.setViewportSize({ width: 1440, height: 900 })
  await selectObjectGroup(page, '小李')
  await summary.waitFor({ state: 'hidden' })
} finally { await cleanup() }
