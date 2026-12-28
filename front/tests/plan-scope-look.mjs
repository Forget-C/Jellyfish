import assert from 'node:assert/strict'
import { reviewedPhotos } from './actorPhotoReview.mjs'

export async function checkScope({ api, page, send, read, studio, controls, target, button, capture, saved,
  actors, actor, blue, images, project_id, files, looks, look, second, body, headers, before }) {
  const subject = ['default', 'admin']
  const artist = ['default', 'artist']
  const control = options => send(controls, options)
  const deny = async request => {
    const response = await request
    assert.ok([403, 404].includes(response.status()), await response.text())
  }
  const name = '借图样本甲'
  const suggestion = id => actors + '/name/suggestion?project_id=' + id + '&name=' + encodeURIComponent(name)
  const create = project_id => send(actors, { id: crypto.randomUUID(), project_id, name })
  const project = () => send(studio + '/projects', { id: crypto.randomUUID(), name: '急诊', style: '真人都市' })
  const other = await project()
  const foreign = await create(other.id)
  const twin = await create(project_id)
  const conflict = await read(suggestion(project_id))
  assert.equal(conflict.conflict_id, twin.id)
  assert.equal(conflict.suggestion, name + '（2）')
  assert.equal((await read(actors + '/' + conflict.conflict_id)).name, name)
  const copy = await send(actors + '/image-source', {
    id: crypto.randomUUID(), name: conflict.suggestion, project_id, source_id: actor, expected_actor_fields: {},
    expected_profile_images: reviewedPhotos(await read(images)),
  })
  const local = actors + '/' + copy.id
  const [photo] = reviewedPhotos(await read(local + '/images'))
  assert.notEqual(photo.id, blue.id)
  assert.notEqual(photo.file_id, blue.file_id)
  const download = id => page.request.get(files + id + '/download')
  const bytes = await (await download(blue.file_id)).body()
  const checkLocal = async () => {
    const rows = (await read(actors + '?project_id=' + project_id)).items.filter(row => [name, conflict.suggestion].includes(row.name))
    assert.deepEqual(rows.map(row => row.id).sort(), [twin.id, copy.id].sort())
    assert.deepEqual(await (await download(photo.file_id)).body(), bytes)
  }
  await checkLocal()
  await button('方案选角').first().click()
  const picker = page.getByRole('dialog', { name: '选择本项目演员' })
  await picker.getByPlaceholder('搜索演员').fill(name)
  for (const row of [twin, copy]) await picker.getByRole('radio', { name: new RegExp(row.id) }).waitFor()
  assert.equal(await picker.getByRole('radio', { name: /借图样本/ }).count(), 2)
  await picker.locator('img[src*="' + photo.file_id + '"]').first().evaluate(img => img.decode())
  await capture('namesakes')
  await picker.getByRole('button', { name: /取.*消/ }).click()
  await picker.waitFor({ state: 'hidden' })
  // 来源项目失权后，库中独立副本仍可读，原项目编号和下载入口必须受限。
  const origin = actors + '/' + foreign.id
  const upload = await page.request.post(files + 'upload', { multipart: {
    project_id: other.id, file: { name: 'foreign.png', mimeType: 'image/png', buffer: bytes },
  } })
  assert.ok(upload.ok(), await upload.text())
  const source = await send(origin + '/images', { file_id: (await upload.json()).data.id, view_angle: 'FRONT' })
  const published = await send(origin + '/publish-to-library', {
    name, expected_profile_images: reviewedPhotos(await read(origin + '/images')),
  })
  assert.equal(published.source_id, foreign.id)
  const shared = actors + '/' + published.id
  const [independent] = reviewedPhotos(await read(shared + '/images'))
  assert.notEqual(independent.file_id, source.file_id)
  await control({ subject: artist, denied_projects: [other.id] })
  assert.equal((await read(shared)).source_id, null)
  const restricted = await page.request.get(suggestion(other.id))
  assert.equal(restricted.status(), 403)
  for (const key of [foreign.id, name, 'suggestion']) assert.ok(!(await restricted.text()).includes(key))
  assert.equal((await read(suggestion(project_id))).conflict_id, twin.id)
  await deny(download(source.file_id))
  assert.deepEqual(await (await download(independent.file_id)).body(), bytes)
  await deny(page.request.get(actors + '/' + foreign.id))
  await checkLocal()
  await control({ subject: artist, denied_projects: [project_id] })
  assert.equal((await read(actors + '/' + foreign.id)).name, name)
  for (const path of [target, local, looks, files + photo.file_id + '/download', files + second.file_id + '/download']) {
    await deny(page.request.get(path))
  }
  await control({ subject: ['another', 'admin'] })
  const tenant = await create((await project()).id)
  assert.equal((await read(suggestion(tenant.project_id))).conflict_id, tenant.id)
  const library = await send(actors, { id: crypto.randomUUID(), name })
  assert.equal((await read(actors + '/name/suggestion?name=' + encodeURIComponent(name))).conflict_id, library.id)
  await deny(page.request.get(shared))
  await deny(download(independent.file_id))
  for (const path of [target, local, images, files + blue.file_id + '/download']) await deny(page.request.get(path))
  await control({ subject, unavailable_projects: [project_id] })
  assert.equal((await page.request.get(target)).status(), 503)
  await control({ subject })
  assert.deepEqual(await read(target), saved)
  assert.ok((await read(images + '/' + blue.id + '/removal')).blockers.length)
  const locations = (await read(files + second.file_id)).plan_locations
  assert.equal(locations.length, 1)
  await control({ subject: artist, denied_chapter: locations[0].chapter_id })
  await deny(page.request.get(target))
  const hidden = await read(files + second.file_id)
  assert.deepEqual(hidden.plan_locations, [])
  assert.equal(hidden.can_request_deletion, false)
  assert.ok(!JSON.stringify(hidden).includes(saved.id))
  assert.equal((await page.request.delete(looks + '/' + look.id + '/images/' + second.id)).status(), 409)
  await control({ subject })
  assert.deepEqual((await read(files + second.file_id)).plan_locations, locations)
  console.log('scope reread', { twin, copy, photo, foreign })
  // 仅收回指定任务的执行资格。保留该限制，验证同一成员的下一次请求可交付。
  const jobs = looks + '/' + look.id + '/tasks'
  const submit = edit_instruction => page.request.post(jobs, { data: {
    mode: 'edit', model_id: 'story-image-model', view_angle: 'RIGHT', request_id: crypto.randomUUID(),
    look_image_id: second.id, edit_instruction,
  } })
  const accept = async instruction => {
    const response = await submit(instruction)
    assert.ok(response.ok(), await response.text())
    return (await response.json()).data.task_id
  }
  const task = id => api + '/api/v1/film/tasks/' + id + '/result'
  const result = id => read(task(id))
  const wait = async predicate => {
    for (let i = 0; i < 150; i++) {
      if (await predicate()) return
      await page.waitForTimeout(200)
    }
    assert.fail(String(predicate))
  }
  const calls = async () => (await control()).media_calls
  await control({ subject: ['default', 'reader'] })
  await deny(submit('禁止受理'))
  await control({ subject, pause_worker: true })
  const queued = await accept('银扣')
  await control({ subject, denied_task: queued, pause_worker: false })
  const stopped = async (id, outputs = []) => {
    await wait(async () => (await result(id)).status === 'failed')
    const failure = await result(id)
    console.log(JSON.stringify({ failure }))
    assert.equal(failure.error_code, 'task_access_denied')
    assert.deepEqual(failure.outputs.map(row => row.file_id), outputs)
  }
  await stopped(queued)
  assert.deepEqual(await calls(), before.media_calls)
  await control({ media_hold: true })
  const late = await accept('铜扣')
  await wait(async () => (await calls()).length === 1)
  await control({ subject, denied_task: late, media_hold: false })
  await stopped(late)
  assert.deepEqual((await read(looks))[0].images, look.images)
  // 等到任务已登记原件且尚未向定妆套交付，撤销该任务执行权限。
  await control({ pause_worker: true })
  const archived = await accept('铁扣')
  await control({ hold_execution: archived, allow_checks: 6, pause_worker: false })
  await wait(async () => (await control()).execution_checks === 7)
  const pending = await result(archived)
  console.log('before delivery', pending)
  assert.equal(pending.outputs.length, 1)
  const file = pending.outputs[0].file_id
  assert.ok(file)
  assert.deepEqual((await read(looks))[0].images, look.images)
  await control({ subject, denied_task: archived, hold_execution: null })
  await stopped(archived, [file])
  assert.deepEqual((await read(looks))[0].images, look.images)
  assert.equal((await read(files + file)).visible_usage_count, 0)
  const allowed = await accept('金扣')
  await wait(async () => (await result(allowed)).status === 'succeeded')
  const delivered = await result(allowed)
  const [output] = delivered.outputs
  assert.equal(output.delivery_status, 'published')
  const actual = await calls()
  assert.equal(actual.length, 3)
  assert.equal(actual[0].body.prompt, (await result(late)).look_basis.execution_prompt)
  assert.equal(actual[1].body.prompt, pending.look_basis.execution_prompt)
  assert.equal(actual[2].body.prompt, delivered.look_basis.execution_prompt)
  const adopted = (await read(looks))[0].images.find(row => row.file_id === output.file_id)
  const data = structuredClone(body)
  Object.assign(data.look_photo.photo, { look_image_id: adopted.id, file_id: adopted.file_id })
  await control({ subject: ['default', 'reader'] })
  await deny(page.request.put(target, { data, headers }))
  const history = await read(looks + '?include_pending=true')
  assert.ok(history[0].tasks.every(row => !row.generation))
  for (const id of [queued, late, archived, allowed]) assert.equal((await result(id)).look_basis, undefined)
  await control({ subject: artist, denied_projects: [project_id] })
  await deny(download(output.file_id))
  await deny(page.request.get(task(allowed)))
  await control({ subject })
  assert.deepEqual(await result(allowed), delivered)
  assert.deepEqual(await read(target), saved)
  const receipt = await page.request.put(target, { data, headers })
  assert.ok(receipt.ok(), await receipt.text())
  assert.deepEqual(await read(target), (await receipt.json()).data)
  assert.deepEqual(await calls(), actual)
  // 复用同一个浏览器上下文，防止用空存储掩盖跨主体的错误恢复。
  const secret = '原发起人的未存用途'
  const open = async user => {
    await control({ subject: user })
    await page.reload()
    await button(saved.name).click()
    const claim = button('接管方案')
    const select = button(/选用定妆照.*#1 护士/).first()
    await claim.or(page.locator('button[aria-label^="选用定妆照"]:enabled')).first().waitFor()
    if (await claim.isVisible()) await claim.click()
    await select.click()
    await button('查看选图依据').waitFor()
    return page.getByLabel('参考用途')
  }
  const original = await open(subject)
  await original.fill(secret)
  await capture('draft')
  const member = await open(artist)
  assert.equal(await member.inputValue(), data.look_photo.photo.purpose)
  await button('查看选图依据').click()
  await page.getByRole('img', { name: '当时选图' }).evaluate(img => img.decode())
  assert.equal(await button('生成参数与提示词').count(), 0)
  await capture('member')
  assert.ok(!(await page.locator('body').innerText()).includes('金扣'))
  const restored = await open(subject)
  assert.equal(await restored.inputValue(), secret)
  await button('查看选图依据').click()
  await button('生成参数与提示词').waitFor()
  await capture('restored')
  assert.deepEqual(await read(target), (await receipt.json()).data)

  // 冲突已返回后再撤权，点击查看必须重新核实该项目的资格。
  await page.goto(new URL('/projects/' + other.id + '?tab=actors', page.url()).href)
  await button('新建').first().click()
  await page.getByRole('button', { name: /^填写设定/ }).click()
  const field = page.getByRole('textbox', { name: '名称', exact: true })
  await field.fill(name)
  await button('保存设定').click()
  const view = button('查看同名演员')
  await view.click()
  await page.getByText(foreign.id, { exact: true }).waitFor()
  assert.equal(await field.inputValue(), name)
  await capture('conflict-allowed')
  await page.locator('.ant-alert').filter({ hasText: foreign.id }).getByRole('button', { name: /收\s*起/ }).click()
  await control({ subject: artist, denied_projects: [other.id] })
  const [blocked] = await Promise.all([
    page.waitForResponse(r => r.url().endsWith('/entities/actor/' + foreign.id)),
    view.click(),
  ])
  await deny(blocked)
  await field.waitFor({ state: 'hidden' })
  assert.equal(await page.getByText(foreign.id, { exact: true }).count(), 0)
  await capture('conflict-denied')
}
