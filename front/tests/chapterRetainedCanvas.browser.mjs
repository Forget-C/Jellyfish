import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 's10a-retained-', port: 19343, apiPort: 18343, env: { CHAPTER_IDENTITY_TEST: '1', CANVAS_BROWSER_STORYBOARD_VIDEO_FIXTURE: '1' },
})
try {
  const page = await device()
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const project = 'canvas-project'
  const query = '?project_id=' + project
  const chapter = studio + '/chapters/retained'
  await send(studio + '/chapters', { id: 'retained', project_id: project, title: '旧雨', index: 1, raw_text: '月下雨停。' })
  const { id, document } = await send(chapter + '/canvases' + query + '&request_id=' + crypto.randomUUID(), undefined, 'POST')
  const path = studio + '/generation-canvases/' + id + query
  const png = await page.evaluate(() => {
    const tile = document.createElement('canvas')
    const ctx = tile.getContext('2d')
    ctx.fillStyle = '#012245'
    ctx.fillRect(0, 0, 300, 150)
    ctx.fillStyle = '#ffe486'
    ctx.fillRect(10, 10, 32, 32)
    return tile.toDataURL().split(',')[1]
  })
  const buffer = Buffer.from(png, 'base64')
  const upload = await page.request.post(studio + '/files/upload', { multipart: {
    project_id: project, usage_kind: 'generation_upload', file: { name: '月光.png', mimeType: 'image/png', buffer },
  } })
  assert.ok(upload.ok(), await upload.text())
  const file = (await upload.json()).data.id
  const edge = { id: 'link', source_card: 'lost', source_port: 'image', target_card: 'shot', target_port: 'image' }
  const source = { canvas_id: id, card_id: 'lost', port_id: 'image', position: 0 }
  document.cards.push(
    { id: 'image', type: 'content.image', file_id: file },
    { id: 'kept', name: '月光', type: 'reference.prop',
      image_binding: { file_id: file, source: { ...source, card_id: 'image' } } },
    { id: 'lost', name: '月光', type: 'reference.prop' },
    { id: 'shot', type: 'direction.shot', name: '远景', visible_result: { state: 'proposal',
      document: { segments: [{ id: 'missing', kind: 'reference', source }] } } },
    { id: 'note', type: 'content.text', text: '月亮在左' },
  )
  await send(path, { request_id: 'retained', expected_revision: 0,
    document: { ...document, edges: [edge,
      { id: 'ref', source_card: 'image', source_port: 'image', target_card: 'kept', target_port: 'image_source' },
    ], input_order: { kept: { image_source: ['ref'] }, shot: { image: ['link'] } } } }, 'PUT')
  assert.ok((await page.request.post(api + '/test/history/retained/' + id)).ok())
  const before = await send(path)
  assert.equal(before.project_id, project)
  assert.equal(before.document.fixed_source.chapter_id, 'retained')
  assert.equal(before.document.cards.find(c => c.id === 'kept').image_binding.file_id, file)
  assert.equal(before.document.cards.find(c => c.id === 'lost').image_binding, null)
  const tasks = async () => (await send(api + '/api/v1/film/tasks')).items
  const original = await tasks()
  assert.equal(original.length, 1)
  assert.equal(original[0].status, 'failed')
  const asset = studio + '/files/' + file
  assert.equal((await page.request.delete(asset + '/upload-retention' + query)).status(), 409)
  const open = async tab => {
    await tab.goto(origin + '/projects/canvas-project?tab=chapters&canvases=retained')
    await tab.getByRole('link', { name: document.name }).click()
    await tab.waitForURL(origin + '/projects/canvas-project/chapters/retained/canvases/' + id)
    await tab.locator('[data-card-id="shot"]').getByText(/失效来源/).waitFor()
    assert.deepEqual(await (await tab.request.get(asset + '/download')).body(), buffer)
  }
  await open(page)
  await page.locator('[data-card-id="note"]').press('Enter')
  await page.getByRole('textbox', { name: '文本内容', exact: true }).fill('月光落在水面')
  await page.getByRole('button', { name: '关闭详情', exact: true }).click()
  await page.getByRole('button', { name: '保存画布', exact: true }).click()
  await page.getByLabel('画布保存状态').filter({ hasText: '已保存' }).waitFor()
  const saved = await send(path)
  assert.equal(saved.revision, before.revision + 1)
  const expected = structuredClone(before.document)
  expected.cards.find(c => c.id === 'note').text = '月光落在水面'
  assert.deepEqual(saved.document, expected)
  assert.deepEqual(await send(chapter + '/shooting-plans'), [])
  assert.equal((await send(chapter)).has_shooting_plan, false)
  assert.deepEqual(await tasks(), original)
  await send(controls, { subject: ['default', 'reader'] })
  const reader = await device()
  await open(reader)
  await reader.getByText('月光落在水面', { exact: true }).first().waitFor()
  assert.ok(await reader.getByRole('button', { name: '保存画布', exact: true }).isDisabled())
  assert.equal((await reader.request.put(path, { data: { expected_revision: saved.revision,
    request_id: 'unauthorized', document: before.document } })).status(), 403)
  const { send: get } = storyboardRequests(reader, controls)
  assert.deepEqual((await get(path)).document, expected)
  const receipts = await get(controls)
  for (const key of ['calls', 'check_calls', 'media_calls']) assert.deepEqual(receipts[key], [])
  console.log('Retained chapter canvas passed', id, file, saved.revision)
} finally { await cleanup() }
