import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
import { enterUnderstanding, analyzeChapter } from './chapter-entry.mjs'
import { recordLookTrace } from './recordLookTrace.mjs'

assert.match(process.env.CANVAS_BROWSER_DATABASE_URL ?? '', /^mysql\+aiomysql:\/\/[^/]+@127\.0\.0\.1:\d+\/jellyfish_check_s05b_t30\w*$/)
const { api, studio, origin, device: newDevice, output, cleanup } = await chapterDeliveryRuntime({
  prefix: 's05b-reveal-', port: 31230, apiPort: 31330,
  env: { PORTRAIT_BROWSER_FIXTURE: '1', CHAPTER_IDENTITY_TEST: '1',
    CANVAS_BROWSER_ANALYSIS: JSON.stringify({ identities: [], empty: [{ unit: 1, excerpt: '黑场。', reason: '没有具体人物' }] }) },
})
const { device, tasks, log } = recordLookTrace(newDevice, output, true)
let page
try {
  page = await device()
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const url = origin + '/projects/canvas-project?tab=chapters'
  const click = name => page.getByRole('button', { name, exact: true }).click({ timeout: 5000 })
  const { id } = await enterUnderstanding({ page, url, index: 2, title: '走廊', raw: '黑场。' })
  const path = studio + '/chapters/' + id
  await click('剧本')
  await click('生成剧本')
  await analyzeChapter(page, { id, api, send }, '授权补查全文身份')
  const saved = page.waitForResponse(r => r.url().endsWith('/chapters/' + id) && r.request().method() === 'PATCH')
  await click('保存')
  assert.ok((await saved).ok())
  const objects = [{ id: 'o', name: '黑衣人', origin: 'manual' }]
  const scenes = [{
    id: 'hall', location: '走廊', requirements: '黑衣人是林渡，此时不露脸，不可出现姓名',
    participants: [{ id: 'visitor', name: '黑衣人', object_id: 'o' }],
    items: [{ id: 'turn', kind: 'action', text: '走廊尽头的黑衣人转身。', participant_ids: ['visitor'] },
      { id: 'line', kind: 'dialogue', text: '林先生？' }],
  }, { id: 'later', items: [{ id: 'end', kind: 'action', text: '车门打开。' }] }]
  const chapter = await send(path, { structured_script: { scenes, objects } }, 'PATCH')
  assert.equal(chapter.structured_script.identity_basis.status, 'confirmed')
  await page.goto(url + '&canvases=' + id)
  await click('新建拍摄方案')
  await click('编辑导演决定')
  await page.getByRole('textbox', { name: '决定内容' }).fill('守卫已认出林渡，观众暂不知身份，允许暗示袖章')
  await click('保存并采用')
  await page.getByText('已采用 · 导演阐述').waitFor()
  const [plan] = await send(path + '/shooting-plans')
  const detail = path + '/shooting-plans/' + plan.id
  await click('编辑声音与留白')
  const panel = page.getByRole('region', { name: '声音与留白' })
  await panel.getByLabel('声音位置').selectOption('line')
  await panel.getByLabel('声音层次与留白').fill('保留原声沙哑尾音')
  await click('采用声音决定')
  await panel.locator('span').filter({ hasText: '保留原声沙哑尾音' }).first().waitFor({ timeout: 5000 })
  const actor = crypto.randomUUID()
  const actors = studio + '/entities/actor'
  await send(actors, { id: actor, project_id: chapter.project_id, name: '林渡' })
  const png = await page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = 128
    canvas.height = 160
    const ctx = canvas.getContext('2d')
    ctx.fillStyle = '#cad9ec'
    ctx.fillRect(0, 0, 128, 160)
    ctx.fillStyle = '#20222f'
    ctx.fillRect(13, 91, 102, 69)
    ctx.fillStyle = '#fad09c'
    ctx.beginPath()
    ctx.arc(64, 54, 38, 0, 2 * Math.PI)
    ctx.fill()
    ctx.fillStyle = '#20222f'
    ctx.fillRect(46, 45, 6, 6)
    ctx.fillRect(76, 45, 6, 6)
    ctx.fillRect(56, 69, 16, 3)
    return canvas.toDataURL().split(',')[1]
  })
  const buffer = Buffer.from(png, 'base64')
  const file = { name: 'front.png', mimeType: 'image/png', buffer }
  const uploaded = await page.request.post(studio + '/files/upload', { multipart: { project_id: chapter.project_id, file } })
  const { id: fileId } = (await uploaded.json()).data
  const image = await send(actors + '/' + actor + '/images', { file_id: fileId, view_angle: 'FRONT' })
  assert.equal(image.view_angle, 'FRONT')
  const initial = await send(controls)
  const prior = await send(detail)
  const open = page.getByRole('button', { name: /^选用档案照 · .*黑衣人/ })
  await open.click()
  const dialog = page.getByRole('dialog', { name: /^选用档案照/ })
  await dialog.getByRole('radio', { name: /林渡/ }).check()
  const label = '档案照 #' + image.id
  await dialog.getByRole('img', { name: label, exact: true }).evaluate(img => img.decode())
  await dialog.getByRole('radio', { name: label + ' · 主图', exact: true }).check()
  const purpose = '正面照仅供体态'
  await dialog.getByLabel('参考用途').fill(purpose)
  assert.doesNotMatch(await dialog.innerText(), /风险|必须.*背面/)
  await dialog.screenshot({ path: output + '/pick.png' })
  const written = async action => {
    const receipt = page.waitForResponse(r => r.url().endsWith(plan.id) && r.request().method() === 'PUT', { timeout: 8000 })
    await click(action)
    const response = await receipt
    assert.ok(response.ok(), await response.text())
    const view = (await response.json()).data
    assert.deepEqual(view, await send(detail))
    return { view, body: response.request().postDataJSON() }
  }
  const { view, body } = await written('保存到本次出镜')
  const photo = { file_id: fileId, actor_id: actor, image_id: image.id, purpose }
  const uses = view.production_objects.flatMap(obj => obj.uses).filter(use => use.actor_photo)
  assert.equal(uses.length, 1)
  assert.deepEqual(uses[0], { ...uses[0], scene_id: 'hall', participant_id: 'visitor', item_id: 'turn', actor_photo: photo })
  assert.deepEqual(view.direction, prior.direction)
  const change = { ...body, revision: view.revision }
  const reject = async (data, status) => assert.equal((await page.request.put(detail, { data })).status(), status)
  await send(controls, { subject: ['other', 'admin'] })
  await reject(change, 404)
  await send(controls, { subject: ['default', 'admin'], unavailable_media_key: 'files/' + fileId + '.png' })
  await reject(change, 409)
  const missing = (await send(detail)).production_objects.flatMap(obj => obj.uses).find(use => use.item_id === 'turn')
  assert.ok(missing.photo_unavailable && !missing.actor_photo)
  await send(controls, { unavailable_media_key: '' })
  await reject({ ...change, actor_photo: { ...body.actor_photo, photo: { ...photo, purpose: '' } } }, 422)
  assert.deepEqual(await send(detail), view)
  await click('返回画布列表')
  await click(plan.name)
  await page.getByText(new RegExp(purpose)).first().waitFor()
  const reopened = page.getByRole('img', { name: label, exact: true })
  await reopened.evaluate(image => image.decode())
  assert.ok((await reopened.getAttribute('src')).includes(fileId))
  await reopened.scrollIntoViewIfNeeded()
  await page.screenshot({ path: output + '/reopened.png' })
  assert.deepEqual(await send(detail), view)
  const selected = await send(controls)
  for (const key of ['analysis_calls', 'media_calls', 'direction_calls']) assert.deepEqual(selected[key], initial[key])

  await click('编辑摄影方向')
  const camera = page.getByRole('region', { name: '摄影方向' })
  const shot = '黑衣人转身时清晰正脸特写'
  await page.getByLabel('本场摄影方向').fill(shot)
  const { view: conflict } = await written('采用摄影方向')
  assert.equal(conflict.direction.camera.hall.text, shot)
  assert.deepEqual(conflict.direction.sound, prior.direction.sound)
  assert.deepEqual(conflict.production_objects, view.production_objects)
  await click('编辑摄影方向')
  assert.deepEqual((await send(controls)).direction_calls, initial.direction_calls)
  const request = page.waitForResponse(r => r.url().endsWith('/direction-tasks'))
  await click('授权跨专业揭示核对')
  const response = await request
  assert.ok(response.ok(), await response.text())
  await camera.getByText('仅核对计划，实际效果未知').waitFor({ timeout: 12000 })
  const taskId = (await response.json()).data.task_id
  const receipt = await send(api + '/api/v1/film/tasks/' + taskId + '/result')
  assert.equal(receipt.result.status, 'candidate')
  const final = await send(controls)
  assert.equal(final.direction_calls.length, 2)
  const scope = JSON.parse(final.direction_calls[1].at(-1))
  assert.equal(scope.camera.previous.text, shot)
  assert.equal(scope.scenes[0].requirements, scenes[0].requirements)
  assert.equal(scope.camera.reveal.sound.line.layers, '保留原声沙哑尾音')
  for (const value of [fileId, actor, png, '车门打开']) assert.ok(!JSON.stringify(final.direction_calls).includes(value))
  await camera.screenshot({ path: output + '/conflict.png' })
  assert.equal(await camera.getByLabel('摄影场次').inputValue(), 'hall')
  await camera.getByText(shot, { exact: true }).first().waitFor()
  assert.match(await camera.innerText(), /明确冲突.*清晰露脸/)
  assert.match(await camera.innerText(), /参考用途.*正面照.*不构成冲突/)
  await click('保留现有决定')
  assert.deepEqual(await send(detail), conflict)
  assert.deepEqual(await (await page.request.get(studio + '/files/' + fileId + '/download')).body(), buffer)
  assert.deepEqual(final.analysis_calls, initial.analysis_calls)
  assert.deepEqual(final.media_calls, [])
  console.log({ id, plan: plan.id, actor, photo, taskId, selected: view.revision, conflict: conflict.revision })
} catch (error) {
  log(['exception', error.stack])
  throw error
} finally {
  try {
    await page?.close()
    await Promise.allSettled(tasks)
  } finally { await cleanup() }
}
