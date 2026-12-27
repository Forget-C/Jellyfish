import { execFileSync } from 'node:child_process'
import { closeCanvasDetails } from './generationCanvasWorkbench.browser-helpers.mjs'
import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 's10a-official-shot-', port: 29359, apiPort: 28359, env: { CANVAS_BROWSER_SCENE_STORYBOARD: '1', CHAPTER_IDENTITY_TEST: '1', CANVAS_BROWSER_STORYBOARD_VIDEO_FIXTURE: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const project = 'canvas-project'
  const query = '?project_id=' + project
  const chapter = studio + '/chapters/retained'
  await send(studio + '/chapters', { id: 'retained', project_id: project, title: '旧雨', index: 1, raw_text: '月下雨停。' })
  const { id, document } = await send(chapter + '/canvases' + query + '&request_id=' + crypto.randomUUID(), undefined, 'POST')
  const path = studio + '/generation-canvases/' + id + query
  const cards = []
  const originals = []
  for (const color of ['red', 'blue']) {
    const movie = execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi',
      '-i', 'color=' + color + ':s=128x128:r=10:d=1', '-c:v', 'libx264', '-threads', '1',
      '-movflags', 'frag_keyframe+empty_moov', '-f', 'mp4', 'pipe:1'])
    const video = await page.request.post(studio + '/files/upload', { multipart: {
      project_id: project, usage_kind: 'generation_upload', file: { name: color + '.mp4', mimeType: 'video/mp4', buffer: movie },
    } })
    assert.ok(video.ok(), await video.text())
    originals.push(movie)
    cards.push({ id: color, type: 'content.video', file_id: (await video.json()).data.id })
  }
  const segment = (position_id, card) => ({ position_id, purpose: 'segment', start: position_id + '入', end: position_id + '出',
    external_sources: [{ card_id: card.id, file_id: card.file_id }] })
  document.cards.push(...cards, { id: 'door', type: 'direction.shot', name: '开门',
    production_positions: ['A', 'B', 'C', 'D'].map(key => segment(key, cards[0])),
    alternatives: [{ alternative_id: 'night', replaces: ['B', 'C'], production_positions: [segment('E', cards[1])] }] })
  await send(path, { request_id: crypto.randomUUID(), expected_revision: 0, document }, 'PUT')
  await page.goto(origin + '/projects/canvas-project/chapters/retained/canvases/' + id)
  const click = name => page.getByRole('button', { name, exact: true }).click({ timeout: 6000 })
  const open = async () => { await click('画布成果'); await click('镜头选片') }
  const saved = () => page.getByRole('status', { name: '画布保存状态' }).filter({ hasText: '已保存' }).waitFor()
  await open()
  await page.getByRole('button', { name: '选用 red · 外部成果' }).nth(1).click()
  await saved()
  await click('选用 blue · 外部成果')
  await saved()
  const check = async official => {
    const shot = (await send(path)).document.cards.find(card => card.id === 'door')
    assert.equal(!!shot.alternatives[0].is_official, official)
    assert.equal(shot.production_positions[1].selection.file_id, cards[0].file_id)
    assert.equal(shot.alternatives[0].production_positions[0].selection.file_id, cards[1].file_id)
    assert.deepEqual(shot.production_positions.map(item => item.position_id), ['A', 'B', 'C', 'D'])
  }
  await click('试看 · ' + cards[1].file_id.slice(0, 8))
  await check(false)
  await click('切换为备选 1')
  const review = page.getByRole('region', { name: '核对切换' })
  for (const part of ['片段 2–3', 'A出', 'D入', 'red', 'blue']) assert.ok((await review.innerText()).includes(part), part)
  await click('取消切换')
  await check(false)
  await click('切换为备选 1')
  await click('确认切换')
  await saved()
  await check(true)
  await page.reload()
  await open()
  await page.getByText('正式顺序 · 视频片段 1 → 备选 1 · 视频片段 1 → 视频片段 4', { exact: true }).waitFor({ timeout: 5000 })
  await click('切回原拍法')
  await click('确认切换')
  await saved()
  await check(false)
  await click('镜头选片')
  await click('画布成果')
  await click('撤销操作')
  await saved()
  await check(true)
  await click('画布成果')
  await click('镜头选片')
  await click('切回原拍法')
  await click('确认切换')
  await saved()
  await click('镜头选片')
  await click('画布成果')
  const before = (await send(path)).document.cards
  await page.locator('article[data-card-id="door"]').press('Enter')
  await click('添加备选拍法')
  await click('替代片段 3')
  await click('替代片段 2')
  const preview = page.getByRole('region', { name: '核对重新分段' })
  await preview.waitFor({ timeout: 5000 })
  for (const key of ['B入', 'C出', 'red', cards[0].file_id.slice(0, 8)]) assert.ok((await preview.innerText()).includes(key), key)
  await click('保留原拍法，合为新段')
  await closeCanvasDetails(page)
  await saved()
  const after = (await send(path)).document.cards.find(card => card.id === 'door')
  const original = before.find(card => card.id === 'door')
  assert.deepEqual(after.production_positions, original.production_positions)
  assert.deepEqual(after.alternatives[0], original.alternatives[0])
  const fresh = after.alternatives[1]
  assert.deepEqual(fresh.replaces, ['B', 'C'])
  assert.equal(fresh.production_positions.length, 1)
  const [part] = fresh.production_positions
  assert.ok(!['A', 'B', 'C', 'D', 'E'].includes(part.position_id))
  assert.equal(part.start, 'B入')
  assert.equal(part.end, 'C出')
  assert.ok(!part.selection && !part.external_sources?.length && !part.video_plan)
  await click('撤销操作')
  await saved()
  assert.deepEqual((await send(path)).document.cards, before)
  for (const [index, card] of cards.entries()) {
    const file = studio + '/files/' + card.file_id
    assert.deepEqual(await (await page.request.get(file + '/download')).body(), originals[index])
    assert.equal((await page.request.delete(file)).status(), 409)
  }
  const receipts = await send(controls)
  assert.deepEqual([receipts.calls, receipts.check_calls, receipts.media_calls], [[], [], []])
  console.log('Official arrangement passed', id)
} finally { await cleanup() }
