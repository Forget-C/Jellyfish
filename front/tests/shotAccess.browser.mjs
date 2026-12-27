import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 's10a-access-', port: 29387, apiPort: 28387, env: { CANVAS_BROWSER_SCENE_STORYBOARD: '1', CHAPTER_IDENTITY_TEST: '1', CANVAS_BROWSER_STORYBOARD_VIDEO_FIXTURE: '1' },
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
  const shot = { id: 'door', type: 'direction.shot', name: '开门',
    production_positions: [{ position_id: 'first', purpose: 'start_frame' }],
    productions: [{ model_card_id: 'sun', position_id: 'first', role: 'start_frame' }] }
  document.cards.push(shot, { id: 'sun', type: 'model.image', model_id: 'story-image-model',
    prompt: { segments: [{ kind: 'text', id: 'day', text: 'sun' }] },
    config: { count: 3, target_ratio: '1:1', resolution_profile: 'standard' } })
  await send(path, { request_id: crypto.randomUUID(), expected_revision: 0, document }, 'PUT')
  const endpoint = suffix => studio + '/generation-canvases/' + id + suffix + query
  const preview = async () => (await send(endpoint('/precheck'), { card_id: 'sun' })).preview_token
  const submit = async () => send(endpoint('/runs'), { request_id: crypto.randomUUID(), preview_token: await preview() })
  const finish = async ({ run_id }) => {
    for (let i = 0; i < 100; i++) {
      const run = (await send(endpoint('/runtime'))).runs.find(item => item.id === run_id)
      if (run?.lifecycle === 'finished') return run.nodes[0]
      await page.waitForTimeout(100)
    }
    assert.fail('画布运行未结束 ' + run_id)
  }
  const generated = await finish(await submit())
  assert.equal(generated.status, 'succeeded', generated.error_message)
  const [first, second] = generated.outputs.map(output => output.file_id)
  const results = page.getByRole('complementary', { name: '画布成果' })
  await page.goto(origin + '/projects/canvas-project/chapters/retained/canvases/' + id)
  await page.getByRole('button', { name: '画布成果', exact: true }).click()
  const compare = async () => {
    await results.getByRole('button', { name: '镜头选片' }).click()
    await results.getByRole('button', { name: '试看 · ' + first.slice(0, 8) }).click()
    await results.getByRole('button', { name: '对比 · ' + second.slice(0, 8) }).click({ timeout: 3000 })
    const images = results.locator('img[data-preview-file-id]')
    await images.nth(1).waitFor()
    for (const image of await images.all()) await image.evaluate(img => img.decode())
    const [left, right] = await Promise.all([images.first().boundingBox(), images.last().boundingBox()])
    assert.ok(left.x + left.width <= right.x + 1 && left.y === right.y)
    await results.getByText('原输入与依据').first().click()
    await results.getByText('sun', { exact: true }).first().waitFor({ timeout: 3000 })
  }
  await compare()
  const note = results.getByRole('textbox', { name: '素材备注 · ' + first.slice(0, 8) })
  const content = '保留红光，右侧偏暗，后期补色'
  await note.fill(content)
  await page.getByRole('status', { name: '画布保存状态' }).filter({ hasText: '已保存' }).waitFor()
  const artist = ['default', 'artist']
  const originalUrl = studio + '/files/' + first + '/download'
  // 87：授权跟随当前主体，已保存的画布备注不授予文件访问权。
  await send(controls, { subject: artist })
  const snapshot = await send(path)
  const token = await preview()
  assert.ok(token)
  const deniedRead = async url => {
    const response = await page.request.get(url)
    assert.ok([403, 404].includes(response.status()), url + ' ' + response.status())
    const body = await response.text()
    for (const value of [first, content, '开门']) assert.ok(!body.includes(value))
  }
  for (const restriction of [{ subject: artist, denied_projects: [project] }, { subject: ['other', 'artist'] }]) {
    await send(controls, restriction)
    for (const url of [path, endpoint('/runtime'), originalUrl]) await deniedRead(url)
  }
  await send(controls, { subject: artist, read_only: true })
  assert.deepEqual((await send(path)).document.material_notes, { [first]: content })
  await page.reload()
  await page.getByRole('button', { name: '画布成果', exact: true }).click()
  await compare()
  assert.equal(await note.inputValue(), content)
  assert.equal(await note.isEditable(), false)
  const forbiddenSave = await page.request.put(path, { data: { request_id: crypto.randomUUID(),
    expected_revision: snapshot.revision, document: { ...snapshot.document, material_notes: {} } } })
  assert.equal(forbiddenSave.status(), 403)
  const forbiddenRun = await page.request.post(endpoint('/runs'), { data: { request_id: crypto.randomUUID(), preview_token: token } })
  assert.equal(forbiddenRun.status(), 403)
  const previous = (await send(endpoint('/runtime'))).current_outputs
  await send(controls, { subject: artist, pause_worker: true })
  const queued = await submit()
  await send(controls, { subject: artist, read_only: true, pause_worker: false })
  const stopped = await finish(queued)
  assert.equal(stopped.status, 'failed')
  assert.equal(stopped.error_code, 'task_access_denied')
  assert.deepEqual(stopped.outputs, [])
  assert.deepEqual((await send(endpoint('/runtime'))).current_outputs, previous)
  await send(controls, { subject: artist })
  assert.deepEqual((await send(path)).document, snapshot.document)
  assert.ok(await preview())
  assert.deepEqual((await send(controls)).media_calls.map(call => call.body.prompt), ['sun'])
  console.log('Canvas access passed', id)
} finally { await cleanup() }
