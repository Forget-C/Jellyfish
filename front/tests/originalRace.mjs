import assert from 'node:assert/strict'

/** 在确认按钮与服务器收到 DELETE 之间插入另一会话的真实保存。 */
export async function checkOriginalRace({ page, other, list, studio, canvasUrl, detail, read, send, controls, image, shot, api, query }) {
  const original = await read(canvasUrl)
  const plan = await read(detail)
  const tasks = api + '/api/v1/film/tasks'
  const runtime = canvasUrl.replace(query, '/runtime' + query)
  const before = await read(controls)
  const history = await read(tasks)
  const state = await read(runtime)
  const model = original.document.cards.find(c => c.type === 'model.image')
  const compile = canvasUrl.replace(query, '/cards/' + model.id + '/compile' + query)
  const files = studio + '/files/'
  const source = original.document.cards.find(c => c.type === 'content.image' && c.file_id === image)
  const upload = async color => {
    const buffer = Buffer.from(await page.evaluate(value => {
      const canvas = document.createElement('canvas')
      const ctx = canvas.getContext('2d')
      ctx.fillStyle = value
      ctx.fillRect(0, 0, canvas.width, canvas.height)
      return canvas.toDataURL().split(',')[1]
    }, color), 'base64')
    const response = await page.request.post(files + 'upload', { multipart: {
      project_id: 'canvas-project', file: { name: color + '.png', mimeType: 'image/png', buffer },
    } })
    assert.ok(response.ok(), await response.text())
    return { ...(await response.json()).data, buffer }
  }
  const command = (current, file_id) => {
    const document = structuredClone(current.document)
    document.cards.find(c => c.id === source.id).file_id = file_id
    const position = document.cards.find(c => c.id === shot.id).production_positions.find(p => p.purpose === 'start_frame')
    const ref = { card_id: source.id, file_id }
    position.external_sources = [ref]
    position.selection = { ...ref, modality: 'image' }
    return { document, expected_revision: current.revision, request_id: crypto.randomUUID() }
  }
  const hidden = 'restricted-project'
  const chapter = 'restricted-chapter'
  const scope = '?project_id=' + hidden
  await send(studio + '/projects', { id: hidden, name: hidden, style: '真人都市' })
  await send(studio + '/chapters', { id: chapter, project_id: hidden, index: 1, title: chapter, raw_text: '清晨。' })
  const restrict = () => send(controls, { subject: ['default', 'member'], denied_projects: [hidden] })
  const admin = () => send(controls, { subject: ['default', 'admin'] })
  const compete = async (color, restricted) => {
    const current = await read(canvasUrl)
    const shared = await upload(color)
    const path = files + shared.id
    console.log('原件竞争', plan.id, original.id, shot.id, source.id, image, shared.id)
    await other.goto(new URL('/projects/canvas-project?tab=files', list).href)
    await other.getByRole('button', { name: '预览' + shared.name }).click({ timeout: 8000 })
    const dialog = other.getByRole('dialog')
    await dialog.getByRole('button', { name: '删除文件', exact: true }).click()
    const data = command(current, shared.id)
    let extra, card
    const matches = url => url.pathname === new URL(path).pathname
    const pending = other.waitForResponse(r => r.request().method() === 'DELETE' && matches(new URL(r.url())))
    await other.route(matches, async route => {
      if (route.request().method() === 'DELETE') {
        if (restricted) {
          await send(path + '/projects/' + hidden + '?request_id=' + crypto.randomUUID(), undefined, 'PUT')
          extra = await send(studio + '/chapters/' + chapter + '/canvases' + scope + '&request_id=' + crypto.randomUUID(), undefined, 'POST')
          const privateUrl = studio + '/generation-canvases/' + extra.id + scope
          card = { id: 'restricted-image', type: 'content.image', file_id: shared.id }
          extra.document.cards.push(card)
          await send(privateUrl, { expected_revision: extra.revision, request_id: crypto.randomUUID(), document: extra.document }, 'PUT')
        }
        await send(canvasUrl, data, 'PUT')
      }
      await route.continue()
    })
    await dialog.getByRole('button', { name: '确认删除' }).click()
    assert.equal((await pending).status(), 409)
    const used = await read(path)
    console.log('使用先行', data.request_id, used.usage_status)
    assert.ok(used.usages.some(u => u.source_ref.startsWith(original.id + ':pick:')))
    assert.deepEqual(await (await page.request.get(path + '/download')).body(), shared.buffer)
    const selected = await read(canvasUrl)
    const owner = selected.document.cards.find(c => c.id === shot.id)
    assert.equal(owner.production_positions.find(p => p.position_id === 'opening').selection.file_id, shared.id)
    assert.deepEqual((await read(compile)).media.map(item => item.file_id), [shared.id])
    assert.deepEqual(await read(detail), plan)
    assert.deepEqual(used.plan_locations, [])
    return { path, shared, selected, used, extra, card }
  }
  const first = await compete('cyan', false)
  const removed = await upload('magenta')
  const gone = files + removed.id
  // 先选入外部原件，领取一份对照，另留一份真实凭据到撤下选片且受理删除之后。
  const exportUrl = canvasUrl.replace(query, '/files/export' + query)
  const prepare = () => send(exportUrl, { file_ids: [removed.id] })
  const claim = receipt => page.request.get(api + receipt.download_path)
  await send(canvasUrl, command(first.selected, removed.id), 'PUT')
  assert.deepEqual(await (await claim(await prepare())).body(), removed.buffer)
  const old = await prepare()
  const chosen = await read(canvasUrl)
  await send(canvasUrl, { expected_revision: chosen.revision, request_id: crypto.randomUUID(),
    document: first.selected.document }, 'PUT')
  const restoredSelection = await read(canvasUrl)
  const prior = await read(first.path)
  assert.deepEqual(restoredSelection.document, first.selected.document)
  const stale = command(restoredSelection, removed.id)
  const deleted = await other.request.delete(gone + query)
  assert.ok(deleted.ok(), await deleted.text())
  assert.equal((await read(gone)).deletion_status, 'pending')
  assert.equal((await claim(old)).status(), 404)
  assert.equal((await page.request.post(exportUrl, { data: { file_ids: [removed.id] } })).status(), 404)
  const reject = await page.request.put(canvasUrl, { data: stale })
  console.log('移除先行', removed.id, stale.request_id, deleted.status(), reject.status(), await reject.text())
  assert.equal(reject.status(), 422)
  assert.equal((await reject.json()).data.code, 'INVALID_MEDIA_FILE')
  assert.deepEqual(await read(canvasUrl), restoredSelection)
  assert.deepEqual(await read(first.path), prior)
  assert.deepEqual((await read(compile)).media.map(item => item.file_id), [first.shared.id])
  assert.equal((await read(gone)).deletion_status, 'pending')
  assert.ok(!(await other.request.get(gone + '/download')).ok())
  const { path, shared, selected, extra, card } = await compete('yellow', true)
  await restrict()
  const visible = await read(path)
  assert.ok(visible.visible_usage_count > 0)
  await admin()
  await send(canvasUrl, { document: original.document, expected_revision: selected.revision, request_id: crypto.randomUUID() }, 'PUT')
  await restrict()
  const limited = await read(path)
  assert.equal(limited.visible_usage_count, 0)
  assert.equal(limited.usage_count, null)
  assert.equal(limited.usage_status, 'unknown')
  assert.equal(limited.can_request_deletion, false)
  assert.deepEqual(limited.canvas_locations, [])
  const blocked = await other.request.delete(path + query)
  assert.equal(blocked.status(), 403)
  const snapshot = JSON.stringify([visible, limited, await blocked.json()])
  for (const key of [hidden, chapter, card.id, extra.id]) assert.ok(!snapshot.includes(key))
  await admin()
  const retained = await read(path)
  assert.deepEqual(retained.canvas_locations.map(c => [c.canvas_id, c.card_id]), [[extra.id, card.id]])
  assert.equal((await other.request.delete(path + query)).status(), 409)
  assert.deepEqual(await (await page.request.get(path + '/download')).body(), shared.buffer)
  assert.deepEqual((await read(canvasUrl)).document, original.document)
  assert.deepEqual(await read(detail), plan)
  console.log('不可见使用', extra.id, visible.visible_usage_count, limited.usage_status, retained.usage_count)
  assert.deepEqual((await read(compile)).media.map(item => item.file_id), [image])
  assert.deepEqual(await read(tasks), history)
  const after = await read(controls)
  for (const key of ['calls', 'check_calls', 'analysis_calls', 'media_calls', 'video_posts']) assert.deepEqual(after[key], before[key])
  const restored = await read(runtime)
  assert.deepEqual(restored.runs, state.runs)
  assert.deepEqual(restored.current_outputs, state.current_outputs)
}
