import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 's10a-arrangement-', port: 29361, apiPort: 28361, env: { CANVAS_BROWSER_SCENE_STORYBOARD: '1', CHAPTER_IDENTITY_TEST: '1', CANVAS_BROWSER_STORYBOARD_VIDEO_FIXTURE: '1' },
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
  const cards = [...document.cards]
  const files = []
  for (const color of ['red', 'blue']) {
    const buffer = execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=' + color + ':s=128x128:d=1',
      '-c:v', 'libx264', '-threads', '1', '-movflags', 'frag_keyframe+empty_moov', '-f', 'mp4', 'pipe:1'])
    const upload = await page.request.post(studio + '/files/upload', { multipart: {
      project_id: project, usage_kind: 'generation_upload', file: { name: color + '.mp4', mimeType: 'video/mp4', buffer },
    } })
    assert.ok(upload.ok(), await upload.text())
    const file_id = (await upload.json()).data.id
    files.push({ file_id, buffer })
    const source = { card_id: color, file_id }
    cards.push({ id: color, type: 'content.video', file_id },
      { id: color + 'Shot', name: '雨', type: 'direction.shot', production_positions: [
        { position_id: color + 'Part', purpose: 'segment', external_sources: [source], selection: { ...source, modality: 'video' } },
      ] })
  }
  await send(path, { request_id: crypto.randomUUID(), expected_revision: 0, document: { ...document, cards } }, 'PUT')
  const shots = async () => (await send(path)).document.cards.filter(card => card.type === 'direction.shot')
  const picks = async () => (await shots()).map(shot => shot.production_positions.map(item => item.selection.file_id))
  const [red, blue] = files.map(item => item.file_id)
  await page.goto(origin + '/projects/canvas-project/chapters/retained/canvases/' + id)
  const click = name => page.getByRole('button', { name, exact: true }).click({ timeout: 5000 })
  const save = async name => {
    const response = page.waitForResponse(r => r.request().method() === 'PUT' && r.url().includes('/generation-canvases/' + id))
    await click(name)
    assert.equal((await response).status(), 200)
  }
  await click('画布成果')
  await click('镜头选片')
  await click('下移镜头 1')
  await save('确认调序')
  assert.deepEqual((await shots()).map(item => item.id), ['blueShot', 'redShot'])
  assert.deepEqual(await picks(), [[blue], [red]])
  await click('合并下一镜 1')
  await save('确认合镜')
  assert.deepEqual(await picks(), [[blue, red]])
  await click('拆出末段 1')
  await save('确认拆镜')
  assert.deepEqual(await picks(), [[blue], [red]])
  await page.reload()
  const card = page.locator('[data-card-id="blueShot"]')
  const remove = async () => {
    await card.getByRole('button', { name: '卡片操作', exact: true }).press('Enter')
    await card.getByRole('button', { name: '删除卡片', exact: true }).press('Enter')
    await page.getByRole('dialog').getByText(new RegExp('解除选片.*' + blue.slice(0, 8))).waitFor({ timeout: 5000 })
    await page.getByRole('dialog').getByText(/保留用途.*blue/).waitFor({ timeout: 5000 })
  }
  await remove()
  await page.getByRole('dialog').getByRole('button', { name: '取消', exact: true }).click()
  assert.deepEqual(await picks(), [[blue], [red]])
  await remove()
  await save('确认删除')
  await page.reload()
  await page.getByRole('button', { name: '画布成果', exact: true }).waitFor()
  assert.deepEqual(await picks(), [[red]])
  for (const { file_id, buffer } of files) {
    assert.deepEqual(await (await page.request.get(studio + '/files/' + file_id + '/download')).body(), buffer)
    assert.equal((await page.request.delete(studio + '/files/' + file_id)).status(), 409)
  }
  // 同一原件在两镜选片与内容卡间独立保护。撤销、重做均回读保存结果。
  const original = studio + '/files/' + red
  const verifyUses = async expected => {
    const detail = await send(original)
    assert.deepEqual(detail.canvas_locations.map(item => item.card_id).sort(), [...expected].sort())
    assert.ok(detail.canvas_locations.every(item => item.chapter_id === 'retained' && item.canvas_id === id))
    assert.equal(detail.usage_status, 'in_use')
    assert.equal((await page.request.delete(original)).status(), 409)
    assert.deepEqual(await (await page.request.get(original + '/download')).body(), files[0].buffer)
  }
  const replaceCards = async cards => {
    const state = await send(path)
    await send(path, { request_id: crypto.randomUUID(), expected_revision: state.revision,
      document: { ...state.document, cards } }, 'PUT')
    await page.reload()
    await page.getByRole('button', { name: '画布成果', exact: true }).waitFor()
  }
  const current = (await send(path)).document.cards
  const retained = current.find(card => card.type === 'direction.shot').id
  const source = { card_id: 'red', file_id: red }
  const both = [...current, { id: 'other', name: '复用', type: 'direction.shot', production_positions: [
    { position_id: 'second', purpose: 'segment', external_sources: [source], selection: { ...source, modality: 'video' } },
  ] }]
  await replaceCards(both)
  await verifyUses(['other', 'red', retained])
  const other = page.locator('[data-card-id="other"]')
  await other.getByRole('button', { name: '卡片操作', exact: true }).press('Enter')
  await other.getByRole('button', { name: '删除卡片', exact: true }).press('Enter')
  await save('确认删除')
  await verifyUses(['red', retained])
  await save('撤销操作')
  await verifyUses(['other', 'red', retained])
  await save('重做操作')
  await verifyUses(['red', retained])
  await replaceCards(current.filter(card => card.id !== 'red').map(card => card.id !== retained ? card : {
    ...card, production_positions: card.production_positions.map(item => ({ ...item, external_sources: [] })),
  }))
  await verifyUses([retained])
  assert.deepEqual(await picks(), [[red]])
  await send(controls, { subject: ['default', 'artist'], denied_projects: [project] })
  for (const response of [await page.request.get(original), await page.request.delete(original)]) {
    assert.ok([403, 404].includes(response.status()), String(response.status()))
    const body = await response.text()
    for (const value of [project, id, retained, '旧雨']) assert.ok(!body.includes(value))
  }
  await send(controls, { subject: ['default', 'admin'] })
  await verifyUses([retained])
  assert.equal((await send(controls)).media_calls.length, 0)
  console.log('Shot arrangement passed', id)
} finally { await cleanup() }
