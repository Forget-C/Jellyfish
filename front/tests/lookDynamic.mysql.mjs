import assert from 'node:assert/strict'
import { storyboardCanvasApi, withFixedSource } from './storyboard-canvas-fixture.mjs'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

assert.ok(process.env.JELLYFISH_BROWSER_OUTPUT)
const old = await import(process.env.S05A5_DYNAMIC_TREE + '/front/tests/story-runtime.mjs')
const options = {
  env: { CHAPTER_IDENTITY_TEST: '1', CANVAS_TEST_ACTOR_HISTORY: '1', CANVAS_TEST_CONTEXT: '1', PORTRAIT_BROWSER_FIXTURE: '1' },
  prefix: 's05a5_t05-', port: 25144, apiPort: 25145,
}
const previous = await old.storyRuntime(options)
let canvas
try {
  const { studio, api, device } = previous
  const page = await device({})
  const { send } = storyboardRequests(page, api + '/test/runtime-controls')
  const scene = studio + '/projects/canvas-project/directing/chapters/history-chapter/sequences/history-scene'
  await send(scene + '/objects/lin', { expected_revision: 1, asset_id: 'object-browser-character' }, 'PUT')
  canvas = await send(scene + '/canvases', { name: '历史选图' })
  const endpoint = suffix => storyboardCanvasApi(studio + '/generation-canvases', canvas.id, suffix)
  const source = { canvas_id: canvas.id, card_id: 'ref', port_id: 'image', position: 0 }
  await send(endpoint(), { request_id: crypto.randomUUID(), expected_revision: 0,
    document: withFixedSource(canvas, { ...canvas.document, cards: [
      { id: 'ref', type: 'reference.character', name: '林渡', scene_object_source: { sequence_id: 'history-scene', object_id: 'lin' } },
      { id: 'consumer', type: 'model.image', model_id: 'story-image-model', config: { count: 1 },
        input_bindings: [{ id: 'portrait', input_port: 'image', source }],
        prompt: { segments: [{ id: 'p', kind: 'text', text: '林渡转身' }] } },
    ], edges: [{ id: 'link', source_card: 'ref', source_port: 'image', target_card: 'consumer', target_port: 'image' }],
    input_order: { consumer: { image: ['link'] } } }) }, 'PUT')
} finally { await previous.cleanup() }

const { api, studio, origin, device, cleanup } = await storyRuntime({
  ...options, env: { ...options.env, CANVAS_RESUME_HISTORY: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const project_id = 'canvas-project'
  const entities = studio + '/entities/'
  const actor = await send(entities + 'actor', { id: crypto.randomUUID(), project_id, name: '江涛' })
  const photos = entities + 'actor/' + actor.id + '/images'
  const file_id = 'object-browser-image'
  const alternate = await send(photos, { file_id: 'costume-image', view_angle: 'LEFT' })
  const original = await send(photos, { file_id, view_angle: 'FRONT' })
  assert.equal(original.is_primary, false)
  const role = await send(entities + 'character', { id: crypto.randomUUID(), project_id, name: '林渡', default_actor_id: actor.id })
  const url = entities + 'character/' + role.id
  const fixed = { role: 'identity', source_kind: 'actor', source_id: actor.id,
    source_image_id: original.id, file_id, view_angle: 'FRONT' }
  await send(url, { expected_references: [], references: [fixed] }, 'PATCH')
  const looks = url + '/looks'
  const suit = await send(looks + '/from-profile', {
    name: '工装', request_id: crypto.randomUUID(), actor_id: actor.id, profile_image_id: original.id, file_id,
  })
  const member = photos + '/' + original.id
  const { review } = await send(member + '/removal')
  assert.equal((await page.request.delete(member + '?review=' + review)).status(), 409)
  const scene = studio + '/projects/canvas-project/directing/chapters/history-chapter/sequences/history-scene'
  const select = (expected_revision, asset_id) => send(scene + '/objects/lin', { expected_revision, asset_id }, 'PUT')
  const endpoint = suffix => storyboardCanvasApi(studio + '/generation-canvases', canvas.id, suffix)
  const compile = () => send(endpoint('/cards/consumer/compile'))
  const check = async (file, references = [fixed]) => {
    assert.deepEqual((await send(url)).references, references)
    const result = await compile()
    process.stdout.write(JSON.stringify(result) + '\n')
    assert.equal(result.can_run, !!file)
    if (file) assert.deepEqual(result.media.map(item => item.file_id), [file])
    else assert.ok(result.diagnostics.some(item => item.message.includes('重新选择') && item.target.source_card_id === 'ref'))
  }
  await check(file_id)
  const mismatched = await page.request.patch(url, { data: {
    expected_references: [fixed], references: [{ ...fixed, source_image_id: alternate.id }],
  } })
  assert.equal(mismatched.status(), 400, await mismatched.text())
  assert.match((await mismatched.json()).message, /第 1 张参考图.*重新选择/)
  const other = await send(studio + '/projects', { id: crypto.randomUUID(), name: '乙', style: '真人都市' })
  await assert.rejects(send(entities + 'character', {
    id: crypto.randomUUID(), project_id: other.id, name: '林渡', references: [fixed],
  }), /400.*其他项目/)
  await assert.rejects(send(url, {
    expected_references: [fixed], references: [{ ...fixed, role: 'prop' }],
  }, 'PATCH'), /400.*相应类别/)
  await send(controls, { subject: ['default', 'reader'], denied_projects: [project_id] })
  await assert.rejects(send(url, { expected_references: [fixed], references: [] }, 'PATCH'), /403|404/)
  await send(controls, { subject: ['default', 'admin'] })
  await send(photos + '/' + original.id, {
    is_primary: true, expected_choice: { file_id, view_angle: 'FRONT', primary: alternate.id },
  }, 'PATCH')
  await check(file_id)
  await select(2, 'costume-character')
  await check('costume-image')
  // 长期参考另含一张侧面，未明确选用时不能随主图一起送出。
  const side = { ...fixed, file_id: alternate.file_id, source_image_id: alternate.id, view_angle: 'LEFT' }
  await send(url, { expected_references: [fixed], references: [fixed, side] }, 'PATCH')
  const button = name => page.getByRole('button', { name, exact: true })
  await page.goto(origin + '/projects/' + project_id + '?tab=roles')
  await button(role.name).click()
  await button('定妆照').click()
  await button('生成新套').click()
  await page.getByLabel('新套名称').fill('雨夜')
  await button('保存并配置生成').click()
  await button('移除参考：江涛').waitFor()
  await button('预览提示词').click()
  const prompt = await page.getByLabel('最终提示词').inputValue()
  const pending = page.waitForResponse(r => r.url().includes(role.id + '/looks/') && r.url().endsWith('/tasks'))
  await button('生成').last().click()
  const accepted = await pending
  assert.ok(accepted.ok(), await accepted.text())
  assert.deepEqual(accepted.request().postDataJSON().references, [fixed])
  const task = (await accepted.json()).data.task_id
  await send(photos + '/' + alternate.id, {
    is_primary: true, expected_choice: { file_id: alternate.file_id, view_angle: 'LEFT', primary: original.id },
  }, 'PATCH')
  assert.equal((await send(photos)).items.find(row => row.is_primary).id, alternate.id)
  assert.deepEqual((await send(url)).references, [fixed, side])
  const replacement = await send(entities + 'actor', { id: crypto.randomUUID(), project_id, name: '方海' })
  await send(url + '/default-actor', { actor_id: replacement.id, expected_actor_id: actor.id }, 'PUT')
  assert.equal((await send(url)).default_actor_id, replacement.id)
  await check('costume-image', [fixed, side])
  await send(looks + '/preferred', { look_id: suit.id, expected_look_id: null }, 'PUT')
  await send(url, { description: '夜班巡逻', expected_settings: { description: role.description } }, 'PATCH')
  await check('costume-image', [fixed, side])
  await select(3, null)
  await check(null, [fixed, side])
  await page.reload()
  await button(role.name).click()
  await button('定妆照').click()
  await button('雨夜').click()
  await page.getByText('生成成功', { exact: true }).first().waitFor({ timeout: 30000 })
  await button('本图生成记录').click()
  const record = page.getByRole('dialog', { name: '生成记录' })
  await record.getByText(task, { exact: true }).waitFor()
  const thumbnail = record.locator('img[src*="' + file_id + '"]')
  await thumbnail.waitFor()
  assert.equal(await thumbnail.evaluate(async img => { await img.decode(); return img.naturalWidth }), 86)
  const reopened = await send(looks + '?include_pending=true')
  const work = reopened.find(item => item.id === suit.id)
  assert.equal(work.preferred, true)
  assert.deepEqual(work.images, suit.images)
  assert.equal((await send(url)).description, '夜班巡逻')
  await check(null, [fixed, side])
  const look = reopened.find(item => item.name === '雨夜')
  assert.equal(look.tasks[0].task_id, task)
  assert.deepEqual(look.tasks[0].generation.references, [fixed])
  assert.equal(look.tasks[0].generation.execution_prompt, prompt)
  const file = studio + '/files/' + file_id
  const detail = await send(file)
  assert.ok(detail.asset_locations.some(item => item.look_id === suit.id && item.look_image_id === suit.images[0].id))
  await page.goto(origin + '/projects/' + project_id + '?tab=files')
  await page.locator('[data-file-id="' + file_id + '"]').getByRole('button', { name: '预览' + detail.name }).click()
  await page.getByRole('link', { name: /林渡.*定妆照.*工装/ }).waitFor()
  await send(controls, { unavailable_media_key: 'files/asset.png' })
  if (process.env.S05A6_THUMBNAIL) {
    const preview = await page.request.get(file + '/thumbnail')
    assert.equal(preview.status(), 200)
    assert.equal((await preview.body()).readUInt32BE(16), 43)
    process.stdout.write('thumbnail readable\n')
  }
  assert.equal((await page.request.get(file + '/download')).status(), 404)
  const regenerate = looks + '/' + look.id + '/tasks/' + task + '/regeneration/preview?mode=original'
  await assert.rejects(send(regenerate, {}), /400.*第 1 张参考图不可用，请重新选择/)
  await send(controls, { unavailable_media_key: null })
  process.stdout.write(JSON.stringify({ role: role.id, suit: suit.id, image: suit.images[0].id, canvas: canvas.id, task }) + '\n')
  const { calls, media_calls } = await send(controls)
  assert.deepEqual(calls, [])
  assert.equal(media_calls.length, 1)
  const { body } = media_calls[0]
  assert.equal(body.images.length, 1)
  assert.equal(body.model, 'gpt-image-1')
  assert.equal(body.n, 1)
  assert.equal(body.prompt, prompt)
  const raw = await page.request.get(studio + '/files/' + file_id + '/download')
  assert.deepEqual(Buffer.from(body.images[0].image_url.split(',')[1], 'base64'), await raw.body())
  process.stdout.write(JSON.stringify({ task, fixed, side, body }) + '\n')
} finally { await cleanup() }
