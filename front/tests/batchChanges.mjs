import assert from 'node:assert/strict'
import { verifyFileCleanup } from './outputDeletion.mjs'

export async function verifyBatchChanges({ files, page, b, read, file, save, versions, controls, reports, download }) {
  assert.match(process.env.CANVAS_BROWSER_DATABASE_URL, /@127\.0\.0\.1:33256\/jellyfish_check_s12b56_\d+$/)
  assert.equal(process.env.S3_ENDPOINT_URL, 'http://127.0.0.1:39356')
  assert.equal(process.env.CANVAS_BROWSER_PRIVATE_BUCKET, '1')
  const [report, selected, note] = versions.map(v => v.file_id)
  const upload = await page.request.post(file('upload'), { multipart: {
    file: { name: 'ordinary.mp4', mimeType: 'video/mp4', buffer: await download(note) },
  } })
  assert.ok(upload.ok(), await upload.text())
  const ordinary = (await upload.json()).data.id
  const calls = await read(controls)
  const evidence = await reports()
  const click = name => files.getByRole('button', { name, exact: true }).click({ timeout: 8000 })
  const dialog = files.getByRole('dialog')
  const check = id => dialog.locator('[data-review-id="' + id + '"]').getByRole('checkbox')
  await files.goto(new URL('/files', page.url()).href)
  await click('批量管理')
  await files.getByText('已选 0 项').waitFor()
  await files.getByText('全选筛选结果', { exact: true }).click()
  await click('删除文件')
  await click('查看明细')
  assert.ok(await check(selected).isDisabled())
  await check(report).check()
  await check(note).check()
  const sent = []
  files.on('request', req => {
    if (req.method() === 'DELETE') sent.push(new URL(req.url()).pathname.split('/').pop())
  })
  // 本人点击后暂缓首份请求，另一会话先提交业务变化，再按原清单逐件发送。
  const held = Promise.withResolvers()
  await files.route('**/files/*', route => {
    if (route.request().method() === 'DELETE') held.resolve(route)
    else return route.continue()
  }, { times: 1 })
  const submitted = files.waitForResponse(res => res.request().method() === 'DELETE' &&
    new URL(res.url()).pathname.endsWith('/' + ordinary))
  await click('确认永久删除')
  const route = await held.promise
  const draft = await read(b())
  draft.document.material_notes[note] = '重新核实第三版侧光'
  const position = draft.document.cards.flatMap(card => card.production_positions ?? [])
    .find(row => row.selection?.file_id === selected)
  position.selection = versions[0]
  await save(b, draft)
  await route.continue()
  await dialog.getByText('未受理 · #' + note, { exact: true }).waitFor({ timeout: 8000 })
  assert.deepEqual(sent.sort(), [note, report, ordinary].sort())
  assert.equal((await read(file(report))).canvas_locations[0].kind, 'selection')
  assert.equal((await read(file(selected))).history_eligibility, 'extra_confirmation')
  assert.ok((await download(selected)).length)
  assert.ok((await download(report)).length)
  assert.deepEqual((await read(file(note))).material_notes, { [draft.id]: '重新核实第三版侧光' })
  const changed = dialog.getByRole('article').filter({ hasText: '未受理 · #' + note })
  const popup = files.waitForEvent('popup')
  await changed.getByRole('link', { name: '重新核对影响' }).click({ timeout: 4000 })
  const review = await popup
  await review.getByText('重新核实第三版侧光', { exact: true }).waitFor({ timeout: 10000 })
  assert.equal(await review.getByRole('checkbox', { name: '纳入本次历史影响核对' }).isChecked(), false)
  await review.close()
  const result = await verifyFileCleanup({ page, read, url: file(ordinary), id: ordinary, response: await submitted, replayStatus: 409 })
  console.log('逐件复核', sent, result.keys)
  assert.ok((await download(note)).length)
  assert.deepEqual(await reports(), evidence)
  for (const key of ['media_calls', 'calls', 'check_calls', 'analysis_calls', 'direction_calls', 'video_posts'])
    assert.deepEqual((await read(controls))[key], calls[key])
  await files.close()
}

export async function verifyImageChanges({ studio, read, send, upload, confirmed, reader, project_id, b, save }) {
  const other = crypto.randomUUID()
  await send(studio + '/projects', { id: other, name: '另一个项目', style: '真人都市' })
  const verify = async (image, url) => {
    const path = studio + '/files/' + image.id
    const before = await read(path)
    assert.equal((await reader.request.delete(url)).status(), 409)
    assert.deepEqual(await read(path), before)
    assert.deepEqual(await (await reader.request.get(path + '/download')).body(), image.buffer)
    console.log('保留', image.id, before.usage_status, before.usage_count)
    return before
  }
  for (const hidden of [false, true]) {
    const image = await upload(hidden ? 'pink' : 'white')
    const stale = await confirmed(image)
    await send(studio + '/files/' + image.id + '/projects/' + other + '?request_id=' + crypto.randomUUID(), undefined, 'PUT')
    if (hidden) {
      await send(studio + '/entities/scene', { id: image.id, name: '隐藏参考', project_id: other,
        references: [{ file_id: image.id, role: 'design' }] })
      const controls = new URL('/test/runtime-controls', studio).href
      await send(controls, { subject: ['default', 'admin'], denied_projects: [other] })
      const restricted = await verify(image, stale)
      assert.ok(!JSON.stringify(restricted).includes(other))
      assert.deepEqual(restricted.asset_locations, [])
      await send(controls, { subject: ['default', 'admin'] })
    }
    const detail = await verify(image, stale)
    assert.deepEqual(Object.keys(detail.projects).sort(), [project_id, other].sort())
    assert.equal(detail.usage_count, Number(hidden))
  }
  const borrowed = await upload('yellow')
  const stale = await confirmed(borrowed)
  const characters = studio + '/entities/character'
  const make = async name => (await send(characters, { id: crypto.randomUUID(), project_id, name })).id
  const source = await make('夏天')
  const target = await make('江水')
  const look = await send(characters + '/' + source + '/looks/confirm-uploads', {
    request_id: crypto.randomUUID(), name: '工装',
    images: [{ file_id: borrowed.id, upload_id: crypto.randomUUID(), view_angle: 'LEFT' }],
  })
  const borrow = characters + '/' + target + '/looks/borrowed'
  await send(borrow, { source_character_id: source, look_id: look.id, image_id: look.images[0].id,
    file_id: borrowed.id, purpose: '袖口' })
  assert.ok((await verify(borrowed, stale)).asset_locations.some(row => row.borrowed && row.asset_id === target))
  assert.equal((await read(borrow))[0].file_id, borrowed.id)
  const first = await upload('purple')
  const next = await upload('orange')
  const original = (await read(b())).document
  for (const image of [first, next]) {
    const previous = await confirmed(image)
    await save(b, doc => {
      const card = doc.cards.find(row => row.id === 'retained')
      if (card) card.file_id = image.id
      else doc.cards.push({ id: 'retained', type: 'content.image', file_id: image.id })
    })
    assert.ok((await verify(image, previous)).canvas_locations.some(row => row.card_id === 'retained'))
  }
  await save(b, doc => Object.assign(doc, original))
}
