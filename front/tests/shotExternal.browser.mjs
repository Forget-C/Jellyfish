import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { closeCanvasDetails } from './generationCanvasWorkbench.browser-helpers.mjs'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'shot-external-', port: 29312, apiPort: 28312, env: {
    CHAPTER_IDENTITY_TEST: '1', CANVAS_BROWSER_STORYBOARD_VIDEO_FIXTURE: '1',
    CANVAS_BROWSER_SCENE_OBJECTS: '1', CANVAS_BROWSER_SCENE_STORYBOARD: '1',
  },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send, headers } = storyboardRequests(page, controls)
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
  const upload = async (name, mimeType, buffer) => {
    const response = await page.request.post(studio + '/files/upload', { multipart: {
      project_id: 'canvas-project', usage_kind: 'generation_upload', file: { name, mimeType, buffer },
    } })
    assert.ok(response.ok(), await response.text())
    return (await response.json()).data.id
  }
  const image = color => execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=' + color + ':s=128x128',
    '-frames:v', '1', '-c:v', 'png', '-f', 'image2pipe', 'pipe:1'])
  const red = image('red')
  const photo = await upload('red.png', 'image/png', red)
  const ref = await upload('blue.png', 'image/png', image('blue'))
  const clip = await upload('test.mp4', 'video/mp4', execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi',
    '-i', 'testsrc2=s=128x128:r=10:d=1', '-c:v', 'libx264', '-bf', '0', '-threads', '1',
    '-movflags', 'frag_keyframe+empty_moov', '-f', 'mp4', 'pipe:1']))
  const endpoint = studio + '/generation-canvases/' + id + '?project_id=canvas-project'
  const shot = { id: 'door', name: '开门', type: 'direction.shot', production_positions: [
    { position_id: 'first', purpose: 'start_frame' }, { position_id: 'movie', purpose: 'video' },
  ], productions: [{ model_card_id: 'attempt', role: 'start_frame', position_id: 'first' }] }
  await send(endpoint, { request_id: crypto.randomUUID(), expected_revision: initial.revision,
    document: { ...initial.document, cards: [shot, { id: 'attempt', type: 'model.image', prompt: { segments: [] },
      input_bindings: [{ id: 'actual', input_port: 'image', prompt_owned: false,
        source: { canvas_id: id, card_id: 'ref', port_id: 'image', position: 0 } }] },
      { id: 'ref', type: 'content.image', file_id: ref }, { id: 'photo', type: 'content.image', file_id: photo },
      { id: 'clip', type: 'content.video', file_id: clip }, ...initial.document.cards],
      display_titles: { 'card:photo': '红图', 'card:clip': '动态色块', 'card:ref': '蓝图' } } }, 'PUT')
  const open = async () => {
    await page.reload()
    await page.locator('article[data-card-id="door"]').press('Enter')
    await page.getByRole('region', { name: '制作位置' }).getByRole('button', { name: '起始图 1' }).click()
  }
  const add = async name => {
    await button('指定外部成果').click({ timeout: 5000 })
    await page.getByRole('menuitem', { name, exact: true }).click()
  }
  const save = async () => {
    await closeCanvasDetails(page)
    await button('保存画布').click()
    await page.getByLabel('画布保存状态').filter({ hasText: '已保存' }).waitFor()
    return read()
  }
  await open()
  await add('红图')
  await button('整镜视频 2').click()
  await add('动态色块')
  const saved = await save()
  await button('生成控制').click()
  const drawer = page.getByRole('complementary', { name: '生成控制' })
  await drawer.getByRole('button', { name: '开门' }).click()
  await drawer.getByText('外部成果 · 动态色块', { exact: true }).waitFor({ timeout: 4000 })
  await drawer.getByText('外部成果 · 红图', { exact: true }).waitFor()
  assert.equal(await drawer.getByText('尚未建卡').count(), 0)
  await drawer.getByRole('article').getByText(/蓝图/).waitFor()
  assert.equal(await drawer.getByText('外部成果 · 蓝图', { exact: true }).count(), 0)
  const first = saved.document.cards[0]
  assert.deepEqual(first.productions, shot.productions)
  assert.deepEqual(first.production_positions.map(item => item.external_sources), [
    [{ card_id: 'photo', file_id: photo }], [{ card_id: 'clip', file_id: clip }],
  ])
  for (const invalid of [[{ card_id: 'clip', file_id: clip }], [{ card_id: 'photo', file_id: ref }],
    [{ card_id: 'missing', file_id: photo }], Array(2).fill({ card_id: 'photo', file_id: photo })]) {
    const document = structuredClone(saved.document)
    document.cards[0].production_positions[0].external_sources = invalid
    const rejected = await page.request.put(endpoint, { headers: headers(), data: {
      request_id: crypto.randomUUID(), expected_revision: saved.revision, document,
    } })
    assert.equal(rejected.status(), 422, await rejected.text())
    assert.match(await rejected.text(), /INVALID_EXTERNAL_SOURCE/)
  }
  for (const file of [photo, clip, ref]) assert.equal((await page.request.delete(studio + '/files/' + file)).status(), 409)
  await open()
  await button('更多制作操作').click()
  await page.getByRole('menuitem', { name: '只规划', exact: true }).click()
  assert.ok(await button('拆分片段').isDisabled())
  await page.getByText(/动态色块 · 实长 1 秒/).waitFor({ timeout: 5000 })
  await button('取消').last().click()
  await subject('reader')
  await open()
  await page.getByText('外部成果 · 红图', { exact: true }).waitFor()
  assert.equal(await button('指定外部成果').count(), 0)
  assert.equal(await button('解除外部成果 红图').count(), 0)
  await subject('admin')
  await open()
  await button('解除外部成果 红图').click()
  const removed = await save()
  assert.equal(removed.document.cards[0].production_positions[0].external_sources, undefined)
  assert.deepEqual(await (await page.request.get(studio + '/files/' + photo + '/download')).body(), red)
  const receipts = await send(controls)
  assert.deepEqual([receipts.calls, receipts.check_calls, receipts.media_calls], [[], [], []])
  console.log('External sources passed', id)
} finally { await cleanup() }
