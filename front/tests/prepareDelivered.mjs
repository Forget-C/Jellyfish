import assert from 'node:assert/strict'
import { closeCanvasDetails, openCanvasCard } from './generationCanvasWorkbench.browser-helpers.mjs'

// 第 1 场只补一张视频卡。第 8 场解除前段，不动后段的待选帧、原图和已有制作。
export async function prepareDelivered(page, list, canvas, read) {
  const [design, mixed] = canvas.document.cards.filter(card => card.type === 'direction.shot')
  const front = mixed.productions.find(link => link.position_id === 'front')
  const button = name => page.getByRole('button', { name, exact: true })
  const reopen = async () => {
    await page.goto(list)
    await page.locator('a.chapter-canvas-open[href$="/canvases/' + canvas.id + '"]').click()
    await button('画布配色').waitFor()
  }
  const plan = async shot => {
    const detail = await openCanvasCard(page, shot.id)
    if (shot === design) {
      const basis = detail.locator('summary').filter({ hasText: '交付依据' })
      await basis.click()
      assert.match(await detail.getByRole('region', { name: '交付依据' }).innerText(), /留存1\s+场景1\s+平视/)
      await basis.click()
    }
    await detail.getByRole('button', { name: '更多制作操作' }).click()
    await page.getByRole('menuitem', { name: '规划并创建', exact: true }).click()
  }
  const save = async () => {
    await closeCanvasDetails(page)
    await button('保存画布').click()
    await page.getByLabel('画布保存状态').filter({ hasText: '已保存' }).waitFor()
    return read()
  }
  await reopen()
  assert.deepEqual(await read(), canvas)
  const detail = await openCanvasCard(page, mixed.id)
  const detach = detail.getByRole('button', { name: /^解除制作归属 / })
  await detach.first().waitFor()
  assert.equal(await detach.count(), mixed.productions.length)
  await detach.nth(mixed.productions.indexOf(front)).click()
  const detached = await save()
  assert.equal(detached.revision, canvas.revision + 1)
  const shot = detached.document.cards.find(card => card.id === mixed.id)
  assert.deepEqual(shot.productions, mixed.productions.filter(link => link !== front))
  assert.equal(shot.production_positions.find(item => item.position_id === 'front').manual_rebuild, true)
  await plan(mixed)
  await page.getByText(/已解除来源，可重连或重建/).waitFor()
  assert.ok(await button('确认创建 0 张').isDisabled())
  await button('取消').last().click()
  await closeCanvasDetails(page)
  await plan(design)
  await page.getByRole('spinbutton', { name: '规划秒数' }).fill('5')
  await button('确认创建 1 张').click()
  const saved = await save()
  assert.equal(saved.revision, detached.revision + 1)
  assert.deepEqual(saved.document.fixed_source, canvas.document.fixed_source)
  const cards = saved.document.cards
  const updated = cards.find(card => card.id === design.id)
  assert.equal(updated.productions.length, 1)
  const video = cards.find(card => card.id === updated.productions[0].model_card_id)
  assert.equal(video.type, 'model.video')
  assert.equal(video.config.seconds, 5)
  assert.equal(video.model_id, 'story-video-model')
  assert.equal(updated.production_positions[0].purpose, 'video')
  assert.equal(updated.production_positions[0].position_id, updated.productions[0].position_id)
  assert.deepEqual(video.prompt?.segments ?? [], [])
  assert.equal(cards.length, canvas.document.cards.length + 1)
  const back = mixed.productions.find(link => link.position_id === 'back')
  const pending = cards.find(card => card.id === back.model_card_id)
  assert.deepEqual(pending.prompt.segments, [])
  assert.deepEqual(pending.input_bindings, [])
  assert.ok(cards.some(card => card.id === front.model_card_id))
  for (const old of detached.document.cards) {
    if (old.id !== design.id) assert.deepEqual(cards.find(card => card.id === old.id), old)
  }
  await reopen()
  await plan(design)
  await page.getByText('无需新增生成卡', { exact: true }).waitFor()
  assert.ok(await button('确认创建 0 张').isDisabled())
  assert.deepEqual(await read(), saved)
  console.log('混合补卡', design.id, front.model_card_id, video.id, saved.revision)
}
