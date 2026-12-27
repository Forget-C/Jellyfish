import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const { api, origin, studio, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'canvas-media-access-', port: 19227, apiPort: 18227, env: { CHAPTER_IDENTITY_TEST: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const projects = [randomUUID(), randomUUID()]
  for (const id of projects) await send(studio + '/projects', { id, name: id, style: '真人都市' })
  const [first, second] = projects
  const chapter = randomUUID()
  await send(studio + '/chapters', { project_id: first, id: chapter, title: '共享', index: 1, raw_text: '共享文件' })
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGMwCFgAAAHUASELh2rEAAAAAElFTkSuQmCC', 'base64')
  const uploaded = await page.request.post(studio + '/files/upload', { multipart: {
    project_id: first, usage_kind: 'upload', file: { name: 'source.png', mimeType: 'image/png', buffer: png },
  } })
  assert.equal(uploaded.status(), 201)
  const key = (await uploaded.json()).data.id
  const file = studio + '/files/' + key
  await send(file, { usage: { project_id: second, usage_kind: 'upload', source_ref: 'second' } }, 'PATCH')
  const scope = denied => send(controls, { subject: ['default', 'artist'], denied_projects: denied })
  await scope([])
  const independent = await send(studio + '/projects', { id: randomUUID(), name: '独立封面', style: '真人都市' })
  const cover = await send(studio + '/projects/' + independent.id, { cover_file_id: key }, 'PATCH')
  assert.notEqual(cover.cover_file_id, key)
  const root = studio + '/generation-canvases'
  const free = await send(root, { name: '复用' })
  const project = await send(studio + '/chapters/' + chapter + '/canvases?project_id=' + first + '&request_id=' + randomUUID(), {})
  for (const canvas of [project, free]) {
    const document = canvas.document
    document.material_notes = { [key]: '画布内的试拍备注' }
    document.cards.push({ id: 'image', type: 'content.image', file_id: key })
    document.cards.push({ id: 'model', type: 'model.image' })
    document.edges.push({ id: 'use', source_card: 'image', source_port: 'image', target_card: 'model', target_port: 'image' })
    document.input_order.model = { image: ['use'] }
    await send(root + '/' + canvas.id + '?project_id=' + (canvas.project_id || ''), {
      document, expected_revision: 0, request_id: randomUUID(),
    }, 'PUT')
  }
  for (const subject of [['other', 'artist'], ['default', 'peer']]) {
    await send(controls, { subject })
    for (const suffix of ['', '/runtime']) {
      const blocked = await page.request.get(root + '/' + free.id + suffix)
      assert.equal(blocked.status(), 404)
      const body = await blocked.text()
      assert.ok(!body.includes(key) && !body.includes('画布内的试拍备注'))
    }
  }
  await scope([])
  const path = origin + '/canvases/' + free.id
  const preview = page.locator('img[data-preview-file-id="' + key + '"]').first()
  await page.goto(origin + '/projects/' + first + '/chapters/' + chapter + '/canvases/' + project.id)
  await preview.waitFor()
  assert.ok(await preview.evaluate(image => image.complete && image.naturalWidth > 0))
  await scope([first])
  await page.goto(path)
  await preview.waitFor()
  assert.ok(await preview.evaluate(image => image.complete && image.naturalWidth > 0))
  assert.deepEqual((await send(file)).usages.map(row => row.project_id).filter(Boolean), [second])
  await scope(projects)
  await page.reload()
  await page.getByText('图片暂不可预览', { exact: true }).first().waitFor()
  assert.equal((await page.request.get(file + '/download')).status(), 404)
  assert.equal((await page.request.get(studio + '/files/' + cover.cover_file_id + '/download')).status(), 200)
  const saved = (await send(root + '/' + free.id)).document
  // 原作者仍有权取回自己的文档，保留备注不能成为取回原件的依据。
  assert.deepEqual(saved.material_notes, { [key]: '画布内的试拍备注' })
  assert.equal((await page.request.get(file)).status(), 404)
  assert.equal(saved.cards[0].file_id, key)
  assert.equal(saved.edges[0].id, 'use')
  assert.equal((await send(root + '/' + free.id + '/runtime')).current_outputs.image[0].available, false)
  await scope([second])
  await page.reload()
  await preview.waitFor()
  assert.ok(await preview.evaluate(image => image.complete && image.naturalWidth > 0))
  assert.deepEqual(await (await page.request.get(file + '/download')).body(), png)
} finally {
  await cleanup()
}
