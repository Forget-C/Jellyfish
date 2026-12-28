import assert from 'node:assert/strict'

export async function checkStops({ page, api, studio, read, send, output, button, first, looks, controls,
  preview, empty, submit, final, project_id, url, open, rendered, main, uploaded }) {
  const control = data => send(controls, data)
  // 保留同项目另一角色的可用套和实际字节，防止停止一项时连带撤销。
  const other = await send(studio + '/entities/character', { id: crypto.randomUUID(), project_id, name: '巡夜人' })
  const otherLooks = studio + '/entities/character/' + other.id + '/looks'
  const originalFile = await page.request.get(studio + '/files/' + main.file_id + '/download')
  assert.ok(originalFile.ok())
  const file = { name: 'other.png', mimeType: 'image/png', buffer: await originalFile.body() }
  const upload = await page.request.post(otherLooks + '/uploads', { multipart: { file } })
  assert.ok(upload.ok(), await upload.text())
  const saved = await send(otherLooks + '/confirm-uploads', {
    name: '制服', request_id: crypto.randomUUID(),
    images: [{ upload_id: (await upload.json()).data, view_angle: 'FRONT' }],
  })
  const otherBefore = await read(otherLooks)
  const before = await control()
  const list = () => read(looks + '?include_pending=true')
  const initial = await list()
  const target = looks + '/' + empty.id
  const model = api + '/api/v1/llm/models/story-image-model'
  const original = await read(model)
  const limits = edit => send(model, { capability_profile: { image_modes: { edit } } }, 'PATCH')
  await limits({ max_reference_images: 1 })
  const rejected = await submit()
  assert.equal(rejected.status(), 422, await rejected.text())
  await page.getByText(/最多.*1.*2/).first().waitFor()
  await page.screenshot({ path: output + '/limit.png' })
  const input = rejected.request().postDataJSON()
  assert.equal(input.expected_render_id, rendered.render_id)
  assert.deepEqual(input.references.map(row => row.file_id), [uploaded, main.file_id])
  await limits({ max_reference_images: 2, look_reference_roles: ['identity'] })
  const unsuitable = await page.request.post(target + '/tasks', { data: input })
  assert.equal(unsuitable.status(), 422, await unsuitable.text())
  assert.match(await unsuitable.text(), /不支持.*服装/)
  await send(model, { capability_profile: original.capability_profile }, 'PATCH')
  assert.deepEqual(await list(), initial)
  assert.deepEqual((await control()).media_calls, before.media_calls)
  const plan = first.plan
  const subject = ['default', 'admin']
  const submitAgain = () => page.request.post(target + '/tasks', { data: { ...input, request_id: crypto.randomUUID() } })
  const wait = async predicate => {
    for (let i = 0; i < 160; i++) {
      if (await predicate()) return
      await page.waitForTimeout(150)
    }
    assert.fail(String(predicate))
  }
  const start = async () => {
    const fresh = await send(studio + '/generation-prompts/assets/draft/render', preview)
    assert.equal(fresh.execution_prompt, final)
    input.expected_render_id = fresh.render_id
    const response = await submitAgain()
    assert.ok(response.ok(), await response.text())
    const id = (await response.json()).data.task_id
    const task = api + '/api/v1/film/tasks/' + id
    const readResult = () => read(task + '/result')
    return { id, readResult, cancel: () => send(task + '/cancel', {}) }
  }
  for (const scope of [{ subject: ['default', 'artist'], denied_projects: [project_id] }, { subject: ['another', 'admin'] }]) {
    await control(scope)
    for (const path of [looks, first.target, studio + '/files/' + main.file_id + '/download']) {
      const result = await page.request.get(path)
      assert.ok([403, 404].includes(result.status()), result.status() + ' ' + path)
    }
  }
  await control({ subject, pause_worker: true, denied_actions: ['execute'] })
  const denied = await submitAgain()
  assert.equal(denied.status(), 403, await denied.text())
  await control({ subject })
  const queued = await start()
  assert.equal((await queued.cancel()).status, 'cancelled')
  const pending = await start()
  await control({ subject, unavailable_actions: ['execute'], pause_worker: false })
  await wait(async () => (await control()).unavailable_checks >= 2)
  console.log(JSON.stringify({ unavailable: await pending.readResult() }))
  assert.equal((await control()).media_calls.length, before.media_calls.length)
  await control({ subject, denied_actions: ['execute'] })
  await wait(async () => (await pending.readResult()).status === 'failed')
  const failed = await pending.readResult()
  assert.equal(failed.error_code, 'task_access_denied')
  assert.deepEqual(failed.outputs, [])
  assert.deepEqual((await queued.readResult()).outputs, [])
  await control({ subject, media_hold: true })
  const sent = await start()
  await wait(async () => (await control()).media_calls.length > before.media_calls.length)
  const active = (await list()).find(row => row.id === empty.id)
  const removal = await page.request.post(target + '/remove', { data: active })
  assert.equal(removal.status(), 409, await removal.text())
  assert.match(await removal.text(), /仍在生成/)
  const cancellation = await sent.cancel()
  console.log(JSON.stringify({ cancellation }))
  await control({ media_hold: false })
  await wait(async () => (await sent.readResult()).status === 'cancelled')
  const cancelled = await sent.readResult()
  const fresh = await list()
  console.log(JSON.stringify({ cancelled, fresh, failed }))
  const after = await control()
  assert.equal(after.media_calls.length, before.media_calls.length + 1)
  assert.equal(after.image_charges.length, before.image_charges.length + 1)
  const { body } = after.media_calls.at(-1)
  assert.equal(body.prompt, final)
  assert.equal(body.images.length, 2)
  for (const [i, ref] of input.references.entries()) {
    const originalImage = await page.request.get(studio + '/files/' + ref.file_id + '/download')
    assert.ok(originalImage.ok())
    assert.deepEqual(Buffer.from(body.images[i].image_url.split(',')[1], 'base64'), await originalImage.body())
  }
  assert.equal(after.image_charges.at(-1).images, 1)
  assert.deepEqual(cancelled.outputs, [])
  assert.deepEqual(fresh.find(row => row.id === empty.id).images, [])
  await send(target + '/remove', fresh.find(row => row.id === empty.id))
  const invalid = await submitAgain()
  assert.ok([404, 409, 410].includes(invalid.status()), await invalid.text())
  await page.goto('about:blank')
  await page.goto(url)
  await button(plan.name).click()
  const claim = button('接管方案')
  await claim.or(page.locator('button[aria-label^="选用定妆照"]:enabled')).first().waitFor()
  if (await claim.isVisible()) await claim.click()
  await open()
  await page.screenshot({ path: output + '/reopen.png' })
  assert.deepEqual(await list(), initial.filter(row => row.id !== empty.id))
  assert.deepEqual(await read(first.target), plan)
  assert.deepEqual(await read(otherLooks), otherBefore)
  const otherFile = await page.request.get(studio + '/files/' + saved.images[0].file_id + '/download')
  assert.deepEqual(await otherFile.body(), file.buffer)
  const end = await control()
  assert.deepEqual(end.media_calls, after.media_calls)
  assert.deepEqual(end.image_charges, after.image_charges)
}
