import { storyboardCanvasApi, withFixedSource } from './storyboard-canvas-fixture.mjs'
import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

process.env.S05A_NO_GENERATION = '1'
const { api, studio, origin, device, cleanup } = await storyRuntime({
  env: { CANVAS_TEST_ACTOR_HISTORY: '1', CANVAS_TEST_CONTEXT: '1' },
  prefix: 's05a2_t30-', port: 38430, apiPort: 39430,
})
try {
  const page = await device({ locale: 'zh-CN', viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const tasks = await send(api + '/api/v1/film/tasks')
  const entities = studio + '/entities/'
  const id = 'canvas-project'
  const originals = new Map()
  const add = async (url, color, view_angle, project_id = id) => {
    const png = await page.evaluate(color => {
      const canvas = document.createElement('canvas')
      const ctx = canvas.getContext('2d')
      ctx.fillStyle = color
      ctx.fillRect(0, 0, canvas.width, canvas.height)
      return canvas.toDataURL().split(',')[1]
    }, color)
    const response = await page.request.post(studio + '/files/upload', { multipart: {
      ...(project_id ? { project_id } : {}),
      file: { name: color + '.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') },
    } })
    assert.ok(response.ok(), await response.text())
    const file_id = (await response.json()).data.id
    originals.set(file_id, Buffer.from(png, 'base64'))
    return send(url + '/images', { file_id, view_angle })
  }
  const button = name => page.getByRole('button', { name, exact: true })
  const actor = await send(entities + 'actor', { id: crypto.randomUUID(), project_id: id, name: '江涛' })
  const local = entities + 'actor/' + actor.id
  const front = await add(local, 'red', 'FRONT')
  const review = ({ id, file_id, view_angle, is_primary, is_view_default }) =>
    ({ id, file_id, view_angle, is_primary, is_view_default })
  const copy = await send(local + '/publish-to-library', {
    name: '江海', expected_actor_fields: {}, expected_profile_images: [review(front)],
  })
  const library = entities + 'actor/' + copy.id
  const rows = async () => (await send(library + '/images')).items.filter(row => row.file_id)
  const [main] = await rows()
  const fixed = await add(library, 'green', 'FRONT', null)
  assert.ok(!fixed.is_primary && !fixed.is_view_default)
  const role = entities + 'character/object-browser-character'
  const dynamic = (await send(role + '/images')).items.find(row => row.is_primary)
  const reference = { role: 'identity', source_kind: 'actor', source_id: copy.id,
    source_image_id: fixed.id, file_id: fixed.file_id, view_angle: 'FRONT' }
  await send(role, { expected_references: [], references: [reference] }, 'PATCH')
  await send(role + '/default-actor', { actor_id: actor.id, expected_actor_id: null }, 'PUT')
  const looks = role + '/looks'
  const upload = await page.request.post(looks, { multipart: {
    request_id: crypto.randomUUID(), name: '旧装', view_angle: 'FRONT',
    file: { name: 'look.png', mimeType: 'image/png', buffer: originals.get(front.file_id) },
  } })
  assert.ok(upload.ok(), await upload.text())
  const [look] = await send(looks)
  const image = look.images[0]
  await send(looks + '/' + look.id + '/images/' + image.id + '/actor', { actor_id: actor.id }, 'PUT')
  const history = await send(looks)
  assert.equal(history[0].images[0].actual_actor.id, actor.id)
  const scene = studio + '/projects/' + id + '/directing/chapters/history-chapter/sequences/history-scene'
  await send(scene + '/objects/lin', { expected_revision: 1, asset_id: 'object-browser-character' }, 'PUT')
  const canvas = await send(scene + '/canvases', { name: '历史选图' })
  const endpoint = storyboardCanvasApi(studio + '/generation-canvases', canvas.id)
  const source = { sequence_id: 'history-scene', object_id: 'lin' }
  await send(endpoint, { request_id: crypto.randomUUID(), expected_revision: 0,
    document: withFixedSource(canvas, { ...canvas.document, cards: [
      { id: 'ref', type: 'reference.character', name: '林渡', scene_object_source: source },
    ] }) }, 'PUT')
  async function checkHistory(available = true) {
    const current = await send(role)
    assert.equal(current.default_actor_id, actor.id)
    assert.deepEqual(current.references, [reference])
    const { asset_locations } = await send(studio + '/files/' + fixed.file_id)
    assert.ok(asset_locations.some(use => use.asset_id === current.id && use.source_image_id === fixed.id &&
      use.reference_role === 'identity'))
    assert.deepEqual(await send(looks), history)
    for (const [file, bytes] of [[fixed.file_id, originals.get(fixed.file_id)], [image.file_id, originals.get(front.file_id)]]) {
      const response = await page.request.get(studio + '/files/' + file + '/download')
      assert.ok(response.ok())
      assert.deepEqual(await response.body(), bytes)
    }
    const snapshot = await send(endpoint)
    assert.deepEqual(snapshot.document.cards.find(card => card.id === 'ref').scene_object_source, source)
    const outputs = (await send(storyboardCanvasApi(studio + '/generation-canvases', canvas.id, '/runtime'))).current_outputs.ref
    if (available) assert.equal(outputs[0].payload.file_id, dynamic.file_id)
    else assert.ok(outputs.length && outputs.every(item => !item.available && !item.payload))
    assert.deepEqual(await send(api + '/api/v1/film/tasks'), tasks)
  }
  await checkHistory()
  page.setDefaultTimeout(6500)
  async function recommend(row) {
    await page.goto(origin + '/assets?tab=actor')
    await page.getByRole('link', { name: '江海', exact: true }).click()
    await page.locator('.actor-feature-image img[src*="' + row.file_id + '"]').waitFor()
    for (const label of ['主图', '视角默认']) {
      await page.locator('.actor-preview-caption').getByText(label, { exact: true }).waitFor()
    }
    await page.goto(origin + '/projects/' + id + '?tab=actors')
    await button('江涛').click()
    await button('生成图片').click()
    await button('添加参考图片').click()
    await page.getByRole('menuitem', { name: '选择参考主体' }).click()
    const target = button('选择参考资源 江海')
    await target.click()
    await target.and(page.locator('[aria-pressed=true]')).waitFor()
    await button('查看已选').click()
    await page.locator('.reference-picture img[src*="' + row.file_id + '"]').first().waitFor()
    console.log('recommended', row.id, row.file_id)
  }
  await recommend(main)
  const other = await add(local, 'blue', 'FRONT')
  await page.goto(origin + '/projects/' + id + '?tab=actors')
  await button('江涛').click()
  await button('更多操作').click()
  await page.getByRole('menuitem', { name: '更新入库副本', exact: true }).click()
  for (const label of ['设为主图', '设为视角默认']) {
    await page.getByRole('checkbox', { name: label + ' #' + other.id, exact: true }).check()
  }
  await button('预览更新').click()
  const pending = page.waitForResponse(r => r.url().endsWith('/update-library-copy'))
  await button('确认更新').click()
  const response = await pending
  assert.ok(response.ok(), await response.text())
  const updated = await rows()
  assert.equal(updated.length, 3)
  const added = updated.find(row => row.id !== fixed.id && row.id !== main.id)
  assert.ok(added.is_primary && added.is_view_default)
  assert.deepEqual(await (await page.request.get(studio + '/files/' + added.file_id + '/download')).body(), originals.get(other.file_id))
  await recommend(added)
  await checkHistory()
  console.log({ fixed: fixed.file_id, dynamic: dynamic.file_id, look: image.file_id, actor: actor.id })
  await send(scene + '/objects/lin', { expected_revision: 2, asset_id: null }, 'PUT')
  await checkHistory(false)
  await send(scene + '/objects/lin', { expected_revision: 3, asset_id: 'object-browser-character' }, 'PUT')
  await checkHistory()
} finally {
  await cleanup()
}
