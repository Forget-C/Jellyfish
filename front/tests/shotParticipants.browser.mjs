import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 's10a-participants-', port: 19308, apiPort: 18308, env: { CHAPTER_IDENTITY_TEST: '1', CANVAS_BROWSER_STORYBOARD_VIDEO_FIXTURE: '1' },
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
  const files = []
  for (const color of ['red', 'blue']) {
    const png = await page.evaluate(value => {
      const canvas = document.createElement('canvas')
      const ctx = canvas.getContext('2d')
      ctx.fillStyle = value
      ctx.fillRect(0, 0, 300, 150)
      return canvas.toDataURL().split(',')[1]
    }, color)
    const buffer = Buffer.from(png, 'base64')
    const upload = await page.request.post(studio + '/files/upload', { multipart: {
      project_id: project, usage_kind: 'generation_upload', file: { name: color + '.png', mimeType: 'image/png', buffer },
    } })
    assert.ok(upload.ok(), await upload.text())
    const file_id = (await upload.json()).data.id
    files.push({ file_id, buffer })
    const card_id = color + '-image'
    const source = { canvas_id: id, card_id, port_id: 'image', position: 0 }
    document.cards.push({ id: card_id, type: 'content.image', file_id },
      { id: color, type: 'reference.costume', name: color, angle: '正面', image_binding: { file_id, source } })
    document.edges.push({ id: color, source_card: card_id, source_port: 'image', target_card: color, target_port: 'image_source' })
    document.input_order[color] = { image_source: [color] }
  }
  const shot = { id: 'shot', type: 'direction.shot', name: '双影', sound: { text: '江涛去哪了？' } }
  const save = (revision, card) => page.request.put(path, { data: {
    request_id: crypto.randomUUID(), expected_revision: revision, document: { ...document, cards: [...document.cards, card] },
  } })
  const person = { participant_id: 'one', identity: '林渡', look: '青年', visible: '背影，不得露脸' }
  const response = await save(0, { ...shot, participants: [person] })
  assert.ok(response.ok(), await response.text())
  const saved = await send(path)
  assert.equal(saved.document.cards.find(c => c.id === 'shot').participants[0].look, '青年')
  for (const participants of [[person, person], [{ ...person, references: [{ card_id: 'missing', file_id: 'lost', purpose: '造型' }] }]]) {
    assert.equal((await save(saved.revision, { ...shot, participants })).status(), 422)
  }
  await page.goto(origin + '/projects/canvas-project/chapters/retained/canvases/' + id)
  await page.locator('[data-card-id="shot"]').press('Enter')
  const button = name => page.getByRole('button', { name, exact: true })
  const field = name => page.getByRole('textbox', { name, exact: true })
  await button('1 林渡 · 青年').click({ timeout: 4000 })
  const choose = async (name, purpose) => {
    await field('参考用途').fill(purpose)
    await button(name + ' · 正面').click()
  }
  await choose('red', '造型')
  await field('动作').fill('正脸特写')
  await page.getByRole('alert').filter({ hasText: '不得露脸' }).waitFor()
  await field('动作').fill('转身')
  for (const look of ['老年', '替身']) {
    await button('添加参与者').click()
    await field('身份').fill('林渡')
    await field('造型').fill(look)
    if (look === '老年') await choose('blue', '服饰')
  }
  const persist = async () => {
    await button('关闭详情').click()
    await button('保存画布').click()
    await page.getByLabel('画布保存状态').filter({ hasText: '已保存' }).waitFor()
    return (await send(path)).document.cards.find(c => c.id === 'shot').participants
  }
  const people = await persist()
  assert.deepEqual(people.map(p => p.look), ['青年', '老年', '替身'])
  assert.deepEqual(people.slice(0, 2).map(p => p.references[0].file_id), files.map(f => f.file_id))
  assert.deepEqual(people.slice(0, 2).map(p => p.references[0].purpose), ['造型', '服饰'])
  for (const { file_id, buffer } of files) {
    const asset = studio + '/files/' + file_id
    assert.equal((await page.request.delete(asset + '/upload-retention' + query)).status(), 409)
    assert.deepEqual(await (await page.request.get(asset + '/download')).body(), buffer)
  }
  await page.reload()
  await page.locator('[data-card-id="shot"]').press('Enter')
  await button('3 林渡 · 替身').click()
  await field('持物').fill('伞')
  assert.deepEqual(await persist(), [...people.slice(0, 2), { ...people[2], prop: '伞' }])
  await page.locator('[data-card-id="shot"]').press('Shift+F10')
  assert.ok(await page.getByRole('menuitem', { name: '复制', exact: true }).isDisabled())
  await page.keyboard.press('Escape')
  await page.locator('[data-card-id="red"]').press('Shift+F10')
  await page.getByRole('menuitem', { name: '删除', exact: true }).click()
  await page.getByText('请先移除镜头参与者的图片参考', { exact: false }).first().waitFor()
  const current = await send(path)
  const draft = current.document
  const linked = draft.cards.find(c => c.id === 'shot')
  linked.production_positions = [{ position_id: 'main', purpose: 'video' }]
  linked.productions = [{ position_id: 'main', role: 'segment', model_card_id: 'video' }]
  draft.cards.push({ id: 'video', type: 'model.video', model_id: 'story-video-model', config: { seconds: 5, resolution: '720p' },
    prompt: { segments: [{ id: 'prompt', kind: 'text', text: '背影转身，问：“江涛去哪了？”' }] } })
  const order = ['blue', 'red']
  draft.input_order.video = { subject_image: order.map(c => 'for-' + c) }
  for (const source_card of order) draft.edges.push({ id: 'for-' + source_card, source_card, source_port: 'image',
    target_card: 'video', target_port: 'subject_image' })
  await send(path, { expected_revision: current.revision, request_id: crypto.randomUUID(), document: draft }, 'PUT')
  const preview = await send(studio + '/generation-canvases/' + id + '/precheck' + query, { card_id: 'video' })
  assert.equal(preview.can_run, true, JSON.stringify(preview.diagnostics))
  assert.deepEqual(preview.input.video_media.subjects.map(group => [group.name, group.media.map(m => m.file_id)]),
    [['林渡-青年', [files[0].file_id]], ['林渡-老年', [files[1].file_id]]])
  await send(controls, { subject: ['default', 'reader'] })
  const reader = await device()
  await reader.goto(page.url())
  await reader.locator('[data-card-id="shot"]').press('Enter')
  await reader.getByRole('button', { name: '1 林渡 · 青年' }).click()
  await reader.getByText('red · 正面 · 造型', { exact: true }).waitFor()
  assert.equal(await reader.getByRole('button', { name: '添加参与者' }).count(), 0)
  const receipts = await send(controls)
  for (const key of ['calls','check_calls','media_calls']) assert.deepEqual(receipts[key], [])
  console.log('Shot participants passed', id)
} finally { await cleanup() }
