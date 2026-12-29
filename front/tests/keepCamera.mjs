import assert from 'node:assert/strict'
import { closeCanvasDetails, moveCanvasCard, openCanvasCard } from './generationCanvasWorkbench.browser-helpers.mjs'

// 从本次取舍和增量回执定位原画布。解除首镜的起始图，仅为末镜补整镜视频。
export async function keepCameraAndFill({ page, list, one, third, kept, read, canvasPath, replay, verifyIdle }) {
  const button = name => page.getByRole('button', { name, exact: true })
  const open = async () => {
    await page.goto(list)
    await page.locator('a.chapter-canvas-open[href$="/canvases/' + third.canvas_id + '"]').click()
    await button('画布配色').waitFor()
  }
  const card = (snapshot, id) => snapshot.document.cards.find(item => item.id === id)
  const save = async () => {
    await closeCanvasDetails(page)
    await button('保存画布').click()
    await page.getByLabel('画布保存状态').filter({ hasText: '已保存' }).waitFor()
    return read(canvasPath)
  }
  const plan = async id => {
    const detail = await openCanvasCard(page, id)
    await detail.getByRole('button', { name: '更多制作操作' }).click()
    await page.getByRole('menuitem', { name: '规划并创建', exact: true }).click()
  }
  const [link] = card(kept, one.card_id).productions
  assert.equal(link.position_id, 'opening')
  assert.equal(card(kept, link.model_card_id).prompt.segments[0].text, '手改院门')
  assert.equal(card(kept, third.card_id).design_requirements.cinematography, '手持')
  await open()
  assert.deepEqual(await read(canvasPath), kept)
  const box = () => page.locator('article[data-card-id="' + one.card_id + '"]').boundingBox()
  await moveCanvasCard(page, one.card_id, -1300, 340)
  const layout = await box()
  const first = await openCanvasCard(page, one.card_id)
  await first.getByRole('button', { name: /^解除制作归属 / }).click()
  const detached = await save()
  const original = card(detached, one.card_id)
  assert.equal(original.productions?.length ?? 0, 0)
  assert.equal(original.production_positions[0].manual_rebuild, true)
  assert.deepEqual(card(detached, link.model_card_id), card(kept, link.model_card_id))
  await plan(one.card_id)
  await page.getByText(/已解除来源，可重连或重建/).waitFor()
  assert.ok(await button('确认创建 0 张').isDisabled())
  await button('取消').last().click()
  await closeCanvasDetails(page)
  await plan(third.card_id)
  await page.getByRole('spinbutton', { name: '规划秒数' }).fill('5')
  await button('确认创建 1 张').click()
  const filled = await save()
  assert.equal(filled.revision, detached.revision + 1)
  assert.equal(filled.document.cards.length, detached.document.cards.length + 1)
  for (const old of detached.document.cards) {
    if (old.id !== third.card_id) assert.deepEqual(card(filled, old.id), old)
  }
  const shot = card(filled, third.card_id)
  assert.equal(shot.design_requirements.cinematography, '手持')
  assert.equal(shot.productions.length, 1)
  assert.equal(shot.production_positions.length, 1)
  assert.equal(shot.production_positions[0].position_id, shot.productions[0].position_id)
  const video = card(filled, shot.productions[0].model_card_id)
  assert.equal(video.type, 'model.video')
  assert.equal(video.model_id, 'story-video-model')
  assert.deepEqual(video.config, { ratio: '16:9', seconds: 5, resolution: '720p', seed: null })
  assert.deepEqual(video.prompt?.segments ?? [], [])
  assert.deepEqual(filled.document.fixed_source, kept.document.fixed_source)
  await verifyIdle()
  assert.deepEqual(await replay(), third)
  await open()
  assert.deepEqual(await read(canvasPath), filled)
  assert.deepEqual(await box(), layout)
  await plan(third.card_id)
  await page.getByText('无需新增生成卡', { exact: true }).waitFor()
  assert.ok(await button('确认创建 0 张').isDisabled())
  await verifyIdle()
  console.log('保留后补卡', link.model_card_id, video.id, video.config, layout, detached.revision, filled.revision)
}
