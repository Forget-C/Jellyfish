import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
const { api, studio, origin, device, cleanup, output } = await chapterDeliveryRuntime({
  prefix: 's10a-design-preview-', port: 29370, apiPort: 28370, env: { CANVAS_BROWSER_SCENE_STORYBOARD: '1', CHAPTER_IDENTITY_TEST: '1', CANVAS_BROWSER_STORYBOARD_VIDEO_FIXTURE: '1' },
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
  const buffer = execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=red:s=128x128',
    '-frames:v', '1', '-c:v', 'png', '-f', 'image2pipe', 'pipe:1'])
  const uploaded = await page.request.post(studio + '/files/upload', { multipart: {
    project_id: project, usage_kind: 'generation_upload', file: { name: 'red.png', mimeType: 'image/png', buffer },
  } })
  assert.ok(uploaded.ok(), await uploaded.text())
  const file_id = (await uploaded.json()).data.id
  document.cards.push({ id: 'red', type: 'content.image', file_id },
    { id: 'door', type: 'direction.shot', name: '开门', visible_result: { text: '门露出一线' },
      estimated_duration: { text: '三秒' }, sound: { text: '进来吧。雨声渐弱' },
      production_positions: [{ position_id: 'light', purpose: 'key_frame', external_sources: [{ card_id: 'red', file_id }] }] },
    { id: 'wait', type: 'direction.shot', name: '静待', visible_result: { text: '空镜' } },
    { id: 'finish', type: 'direction.shot', name: '离开' })
  await send(path, { request_id: crypto.randomUUID(), expected_revision: 0, document }, 'PUT')
  await page.goto(origin + '/projects/canvas-project/chapters/retained/canvases/' + id)
  const button = name => page.getByRole('button', { name, exact: true })
  await button('画布成果').click()
  await button('镜头选片').click()
  await button('选用 red · 外部成果').click()
  await page.getByRole('status', { name: '画布保存状态' }).filter({ hasText: '已保存' }).waitFor()
  const before = await send(path)
  await button('设计预览').click({ timeout: 5000 })
  const preview = page.getByRole('region', { name: '设计预览' })
  const names = () => preview.getByRole('heading').allTextContents()
  await button('全画布').click()
  assert.deepEqual(await names(), ['开门', '静待', '离开'])
  for (const text of ['门露出一线', '三秒', '进来吧。雨声渐弱', '空镜', '未选片']) assert.ok((await preview.innerText()).includes(text), text)
  const pixel = await preview.locator('img').evaluate(async img => {
    await img.decode()
    const ctx = document.createElement('canvas').getContext('2d')
    ctx.drawImage(img, 0, 0)
    return [...ctx.getImageData(0, 0, 1, 1).data]
  })
  assert.ok(pixel[0] > 220 && pixel[1] < 30 && pixel[2] < 30)
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 })
    await preview.screenshot({ path: output + '/preview-' + width + '.png' })
    assert.ok(await preview.evaluate(element => element.scrollWidth <= element.clientWidth + 1))
  }
  await page.setViewportSize({ width: 1440, height: 900 })
  await button('当前镜头').click()
  assert.deepEqual(await names(), ['开门'])
  assert.ok(await button('当前场次').isDisabled())
  await button('指定镜头').click()
  for (const name of ['离开', '静待']) await preview.getByRole('checkbox', { name }).check()
  assert.deepEqual(await names(), ['静待', '离开'])
  assert.equal(await preview.locator('audio,video').count(), 0)
  await button('设计预览').click()
  assert.ok(await button('取消选片').isVisible())
  const after = await send(path)
  assert.equal(after.revision, before.revision)
  assert.deepEqual(after.document, before.document)
  assert.deepEqual((await send(controls)).media_calls, [])
  console.log('Design preview passed', id)
} finally { await cleanup() }
