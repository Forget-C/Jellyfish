import assert from 'node:assert/strict'
import { shootDelivered } from './shootMixed.mjs'
import { closeCanvasDetails, openCanvasCard } from './generationCanvasWorkbench.browser-helpers.mjs'

export async function resumeProduction(context, { first, previous, send, click }) {
  await click('收起设计进度')
  const { page, list, read, studio, query } = context
  await page.getByLabel('本次工作第 10 场', { exact: true }).check()
  if (context.prepareLimited) await context.prepareLimited(first)
  else await page.getByLabel('拟交付第 10 场', { exact: true }).check()
  const adding = page.waitForResponse(r => r.url().includes('/add-shots?'))
  await click('加入原画布')
  const response = await adding
  assert.ok(response.ok(), await response.text())
  const extra = (await response.json()).data
  console.log('追加', extra)
  assert.equal(extra.canvas_id, first.id)
  assert.equal(extra.canvas_revision, first.revision + 1)
  assert.deepEqual(extra.omitted, [])
  assert.deepEqual(extra.added.map(row => row.scene_id), ['s10'])
  const endpoint = studio + '/generation-canvases/' + first.id
  const current = () => read(endpoint + query)
  const added = await current()
  for (const card of first.document.cards) assert.deepEqual(added.document.cards.find(c => c.id === card.id), card)
  await page.goto(list)
  await page.locator('a.chapter-canvas-open[href$="/canvases/' + first.id + '"]').click()
  const detail = await openCanvasCard(page, extra.added[0].card_id)
  await detail.getByRole('button', { name: '更多制作操作' }).click()
  await page.getByRole('menuitem', { name: '规划并创建', exact: true }).click()
  await page.getByRole('spinbutton', { name: '规划秒数' }).fill('5')
  await click('确认创建 1 张')
  await closeCanvasDetails(page)
  await click('保存画布')
  await page.getByLabel('画布保存状态').filter({ hasText: '已保存' }).waitFor()
  const saved = await current()
  const shot = saved.document.cards.find(c => c.id === extra.added[0].card_id)
  assert.equal(shot.productions.length, 1)
  const video = saved.document.cards.find(c => c.id === shot.productions[0].model_card_id)
  console.log('补卡', video)
  assert.equal(video.model_id, 'story-video-model')
  const missing = await read(endpoint + '/precheck' + query, { card_id: video.id })
  assert.equal(missing.can_run, false)
  assert.deepEqual(missing.diagnostics.map(d => d.code), ['TEXT_REQUIRED'])
  const prompt = '仓库关门'
  const source = first.document.cards.find(c => c.id === previous.data.card_id)
  video.prompt = structuredClone(source.prompt)
  video.prompt.segments[0].text = prompt
  await send(endpoint + query, { request_id: crypto.randomUUID(), expected_revision: saved.revision, document: saved.document }, 'PUT')
  const canvas = await current()
  assert.deepEqual(canvas.document, saved.document)
  const additions = canvas.document.cards.filter(c => !first.document.cards.some(old => old.id === c.id))
  assert.deepEqual(additions.map(c => c.type).sort(), ['content.place', 'direction.shot', 'model.video'])
  assert.deepEqual(canvas.document.display_titles, first.document.display_titles)
  for (const card of first.document.cards) assert.deepEqual(canvas.document.cards.find(c => c.id === card.id), card)
  const back = first.document.cards.find(c => c.id === previous.data.production.shot_card_id)
    .productions.find(p => p.position_id === 'back')
  const blocked = await read(endpoint + '/precheck' + query, { card_id: back.model_card_id })
  assert.equal(blocked.can_run, false)
  assert.deepEqual(blocked.diagnostics.map(d => d.code), ['TEXT_REQUIRED', 'BRIDGE_FRAME_REQUIRED'])
  const media = ['media_calls', 'video_posts', 'video_queries', 'video_downloads']
  const afterVideo = async video => {
    const tasks = await read(context.api + '/api/v1/film/tasks')
    const verifyTraffic = (after, allowed = []) => {
      context.verifyTraffic(after, [...allowed, ...media])
      for (const key of media) if (!allowed.includes(key)) assert.deepEqual(after[key], video.after[key])
    }
    return { ...context, tasks, verifyTraffic }
  }
  const ready = await afterVideo(previous)
  assert.deepEqual(context.taskIds(ready.tasks), [...context.taskIds(context.tasks), ...previous.data.task_ids].sort())
  const next = await shootDelivered({ ...ready, previous, continuation: shot, prompt, canvas })
  assert.deepEqual(await read(endpoint + '/run-receipt' + query, next.submitted), next.data)
  const updated = await afterVideo(next)
  assert.deepEqual(context.taskIds(updated.tasks), [...context.taskIds(ready.tasks), ...next.data.task_ids].sort())
  return { extra, canvas, previous: { ...previous, runs: next.runs, after: next.after }, context: updated }
}
