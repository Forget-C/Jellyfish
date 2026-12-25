import { reviewedPhotos } from './actorPhotoReview.mjs'
import { assignActor, editLook } from './lookConfirmations.mjs'
import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await storyRuntime({
  env: { PORTRAIT_BROWSER_FIXTURE: '1', LOOK_ANGLE_FIXTURE: '1' },
  prefix: 'jellyfish-s05a39-', port: 15339, apiPort: 18339,
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const bytes = new Map()
  const project = () => send(studio + '/projects', {
    id: crypto.randomUUID(), name: crypto.randomUUID(), style: '真人都市',
  })
  const { id } = await project()
  const entities = studio + '/entities/'
  const create = (kind, name, project_id = id) => send(entities + kind, {
    id: crypto.randomUUID(), name, project_id,
  })
  const character = await create('character', '林渡')
  const alternate = await create('character', '林青')
  const role = entities + 'character/' + character.id
  const looks = role + '/looks'
  const picture = async (name, color) => {
    await page.setContent(`<body style="background:${color};font-size:40px">${name}</body>`)
    return { name: name + '.png', mimeType: 'image/png', buffer: await page.screenshot({ clip: { x: 0, y: 0, width: 300, height: 200 } }) }
  }
  const response = await page.request.post(looks, { multipart: {
    request_id: crypto.randomUUID(), name: '工装', view_angle: 'FRONT', file: await picture('工装', 'gray'),
  } })
  assert.ok(response.ok(), await response.text())
  const look = (await response.json()).data
  const reference = async (source_kind, resource, color, view_angle = 'FRONT') => {
    const file = await picture(resource.name + view_angle, color)
    const upload = await page.request.post(studio + '/files/upload', { multipart: { file } })
    assert.ok(upload.ok(), await upload.text())
    const file_id = (await upload.json()).data.id
    bytes.set(file_id, file.buffer)
    const member = await send(entities + source_kind + '/' + resource.id + '/images', { file_id, view_angle })
    return { file_id, role: ['character', 'actor'].includes(source_kind) ? 'identity' : source_kind,
      source_kind, source_id: resource.id, source_image_id: member.id, view_angle }
  }
  const actor = await create('actor', '江涛')
  const other = await create('actor', '吴凡')
  const subject = await reference('actor', actor, 'yellow')
  const coat = await reference('costume', await create('costume', '大衣'), 'orange', 'LEFT')
  const glasses = await reference('prop', await create('prop', '眼镜'), 'lime', 'LEFT')
  const scene = await reference('scene', await create('scene', '车站'), 'cyan', 'LEFT')
  const target = looks + '/' + look.id
  const saved = [subject, coat, glasses]
  await editLook(send, target, { references: saved, requirements: '雨夜' })
  await assignActor(send, role, other.id)
  await page.goto(origin + '/projects/' + id + '?tab=roles')
  const button = name => page.getByRole('button', { name, exact: true })
  page.setDefaultTimeout(7000)
  await button('林渡').click()
  await button('定妆照').click()
  await button('生成定妆照').click()
  await button('本次演员 · 未选角').click()
  await page.getByRole('radio', { name: actor.name, exact: true }).check()
  await button('确认选择').click()
  await button('本次演员 · 江涛').waitFor()
  assert.equal((await send(role)).default_actor_id, other.id)
  const checkCalls = async (stage, expected) => {
    const state = await send(controls)
    assert.deepEqual(state.calls, [])
    assert.equal(state.media_calls.length, expected, stage)
    for (const call of state.media_calls) assert.match(call.path, /images\/edits$/)
    console.log(stage, expected)
    return state.media_calls
  }
  await checkCalls('上传、保存与选角', 0)
  await page.getByRole('group', { name: '本次生成角度' }).getByText('侧面').click()
  await button('预览提示词').click()
  const preview = await page.getByLabel('最终提示词').inputValue()
  await checkCalls('预览', 0)
  await send(controls, { media_fail_next: true })
  await button('生成').last().click()
  const success = page.getByText('生成成功', { exact: true })
  await success.first().waitFor({ timeout: 20000 })
  await checkCalls('双角度', 2)
  const history = async () => (await send(looks + '?include_pending=true'))[0]
  const initial = await history()
  const failed = initial.tasks.find(t => t.status === 'failed')
  assert.ok(failed.error)
  assert.equal(initial.images.length, 2)
  await page.reload()
  await button(character.name).click()
  await button('定妆照').click()
  await button('重试此角度').click()
  await button('生成').last().click()
  await success.nth(1).waitFor({ timeout: 20000 })
  const calls = await checkCalls('重试', 3)
  const after = await history()
  const download = async file => {
    const response = await page.request.get(studio + '/files/' + file + '/download')
    assert.ok(response.ok())
    return response.body()
  }
  const verifyOutput = async (task, batch, width) => {
    const result = await send(api + '/api/v1/film/tasks/' + task.task_id + '/result')
    assert.equal(result.outputs.length, 1)
    assert.equal(result.outputs[0].delivery_status, 'published')
    assert.equal(result.outputs[0].file_id, task.generation.file_id)
    const member = batch.images.find(i => i.file_id === task.generation.file_id)
    assert.equal(member.view_angle, task.view_angle)
    assert.equal((await download(member.file_id)).readUInt32BE(16), width)
    console.log(task.task_id, member.view_angle, member.file_id)
    return member
  }
  assert.equal(after.images.length, 3)
  assert.equal(after.tasks.length, 3)
  const first = initial.tasks.find(t => t.status === 'succeeded')
  const retry = after.tasks.find(t => t.status === 'succeeded' && t.view_angle === failed.view_angle)
  for (const [index, task] of [failed, first, retry].entries()) {
    const { body } = calls[index]
    assert.equal(body.prompt, task.generation.execution_prompt)
    assert.equal(task.generation.actual_actor.id, actor.id)
    assert.deepEqual(task.generation.references, saved)
    assert.match(body.prompt, /图 1：身份参考.*图 2：服装参考.*图 3：道具参考/s)
    if (task.view_angle === 'FRONT') assert.equal(body.prompt, preview)
    else assert.match(body.prompt, /左侧面/)
    assert.deepEqual(body.images.map(i => Buffer.from(i.image_url.split(',')[1], 'base64')), saved.map(r => bytes.get(r.file_id)))
    if (index) await verifyOutput(task, after, 81 + index)
  }
  const source = after.images.find(i => i.view_angle === 'LEFT')
  const group = file => page.getByRole('group').filter({ has: page.locator('img[src*="' + file + '"]') })
  const edit = group(source.file_id).getByRole('button', { name: '局部修改', exact: true })
  await edit.click()
  await button('取消').last().click()
  await checkCalls('取消', 3)
  await button('定妆照').click()
  await edit.click()
  await page.getByLabel('修改要求').fill('左肩加银扣')
  await button('预览提示词').click()
  const prompt = await page.getByLabel('最终提示词').inputValue()
  assert.match(prompt, /左肩加银扣/)
  await checkCalls('局改预览', 3)
  await send(controls, { media_hold: true })
  const accepted = page.waitForResponse(r => r.url().endsWith(look.id + '/tasks'))
  await button('生成').last().click()
  const taskId = (await (await accepted).json()).data.task_id
  await assignActor(send, role, actor.id)
  await page.reload()
  await button(alternate.name).click()
  await send(controls, { media_hold: false })
  await page.reload()
  await button(character.name).click()
  await button('定妆照').click()
  await success.nth(2).waitFor({ timeout: 20000 })
  const final = await history()
  assert.equal(final.images.length, 4)
  assert.equal(final.tasks.length, 4)
  for (const image of after.images) assert.deepEqual(final.images.find(i => i.id === image.id), image)
  const task = final.tasks.find(t => t.task_id === taskId)
  assert.equal(task.generation.look_image_id, source.id)
  assert.equal(task.generation.execution_prompt, prompt)
  const output = await verifyOutput(task, final, 84)
  const { body } = (await checkCalls('局改', 4))[3]
  assert.equal(body.prompt, prompt)
  assert.deepEqual(body.images.map(i => Buffer.from(i.image_url.split(',')[1], 'base64')), [await download(source.file_id)])
  const images = async path => (await send(path + '/images')).items
  assert.deepEqual(await images(role), [])
  await page.reload()
  await button(character.name).click()
  await button('从默认演员入库').waitFor()
  assert.equal(await button('进入资产库').count(), 0)
  await assert.rejects(send(role + '/publish-to-library', { name: '旧角色入库' }), /409 .*项目演员/)
  assert.equal(await button('从定妆照补选').count(), 0)
  await assert.rejects(send(role + '/profile-images', {
    source: { look_id: look.id, image_id: output.id, file_id: output.file_id }, view_angle: 'FRONT',
  }), /409 .*角色档案照已停写/)
  assert.deepEqual(await images(role), [])
  assert.ok(!(await send(role)).library_copy_id)
  await checkCalls('停写', 4)

  // 独立上传同字节的对照原件，不通过角色补选或转化创建库演员。
  const original = await page.request.post(studio + '/files/upload', { multipart: {
    file: { name: 'actor.png', mimeType: 'image/png', buffer: await download(output.file_id) },
  } })
  assert.ok(original.ok(), await original.text())
  const { id: shared } = await send(entities + 'actor/image-source', {
    id: crypto.randomUUID(), name: '独立演员',
    images: [{ file_id: (await original.json()).data.id, view_angle: 'FRONT' }],
  })
  const library = entities + 'actor/' + shared
  assert.ok(!(await send(library)).source_character_id)
  assert.equal((await page.request.patch(library, { data: { name: '未开放' } })).status(), 403)
  await checkCalls('入库', 4)
  const second = await project()
  const imported = await send(entities + 'actor/image-source', {
    id: crypto.randomUUID(), project_id: second.id, source_id: shared, name: '异地演员',
    expected_profile_images: reviewedPhotos(await send(library + '/images')),
  })
  const local = entities + 'actor/' + imported.id
  assert.equal(imported.project_id, second.id)
  assert.equal(imported.source_id, shared)
  assert.ok(!imported.source_character_id)
  await checkCalls('跨项目导入', 4)
  const files = new Set([output.file_id])
  for (const path of [library, local]) {
    const portraits = await images(path)
    assert.equal(portraits.length, 1)
    const [image] = portraits
    assert.equal(image.view_angle, 'FRONT')
    assert.ok(image.is_primary && image.is_view_default)
    files.add(image.file_id)
    assert.deepEqual(await download(image.file_id), await download(output.file_id))
    const data = await send(path)
    assert.ok(!data.references?.length && !data.default_actor_id && !data.looks?.length && !data.tasks?.length)
  }
  assert.equal(files.size, 3)
  const upload = await page.request.post(studio + '/files/upload', { multipart: {
    file: { name: 'new.png', mimeType: 'image/png', buffer: bytes.get(subject.file_id) },
  } })
  assert.ok(upload.ok())
  const replacement = (await upload.json()).data.id
  const uploaded = await send(entities + 'actor/image-source', {
    id: crypto.randomUUID(), name: '上传演员', images: [{ file_id: replacement, view_angle: 'LEFT' }],
  })
  assert.equal(uploaded.origin, 'upload')
  const uploadPath = entities + 'actor/' + uploaded.id
  assert.equal((await page.request.patch(uploadPath, { data: { name: '未开放' } })).status(), 403)
  for (const path of [uploadPath, library]) {
    await send(path, { details_editable: true, supplementary_info: '新资料', expected_settings: { supplementary_info: (await send(path)).supplementary_info } }, 'PATCH')
    assert.equal((await send(path)).supplementary_info, '新资料')
  }
  await send(entities + 'actor/' + other.id, { name: '吴凡新名', expected_settings: { name: other.name } }, 'PATCH')
  assert.equal((await send(entities + 'actor/' + other.id)).name, '吴凡新名')
  const [localImage] = await images(local)
  const localUpload = await page.request.post(studio + '/files/upload', { multipart: {
    project_id: second.id, file: { name: 'local.png', mimeType: 'image/png', buffer: bytes.get(subject.file_id) },
  } })
  assert.ok(localUpload.ok(), await localUpload.text())
  const localFile = (await localUpload.json()).data.id
  const localPath = local + '/images/' + localImage.id
  await assert.rejects(send(localPath, { file_id: localFile }, 'PATCH'), /409/)
  assert.deepEqual(await images(local), [localImage])
  const localReview = await send(localPath + '/removal')
  await send(localPath + '?review=' + localReview.review, undefined, 'DELETE')
  await send(local + '/images', { file_id: localFile, view_angle: 'FRONT' })
  assert.equal((await images(local))[0].file_id, localFile)
  const removedPhotoPath = library + '/images/' + (await images(library))[0].id
  const photoReview = await send(removedPhotoPath + '/removal')
  await send(removedPhotoPath + '?review=' + photoReview.review, undefined, 'DELETE')
  assert.deepEqual(await images(library), [])
  assert.deepEqual(await images(role), [])
  assert.deepEqual(await download((await images(local))[0].file_id), bytes.get(subject.file_id))
  assert.deepEqual(await history(), final)
  assert.deepEqual(await send(entities + 'character/' + alternate.id + '/looks'), [])
  await checkCalls('详情、换图与移除', 4)
  for (const ref of [scene, glasses, coat]) {
    const base = entities + ref.source_kind + '/'
    const path = base + ref.source_id
    const copy = await send(path + '/publish-to-library', { name: '副本' + ref.source_kind })
    assert.equal(copy.source_kind, ref.source_kind)
    assert.equal(copy.source_id, ref.source_id)
    const [image] = await images(base + copy.id)
    assert.equal(image.view_angle, 'LEFT')
    assert.ok(image.is_primary && image.is_view_default)
    assert.notEqual(image.file_id, ref.file_id)
    assert.deepEqual(await download(image.file_id), bytes.get(ref.file_id))
    await checkCalls(ref.source_kind, 4)
  }
  // 历史任务实际采用江涛。库中追加一张并改回项目主图后，重读原输入与成果。
  const performer = entities + 'actor/' + actor.id
  const profile = async path => reviewedPhotos(await send(path + '/images'))
  const retained = await profile(performer)
  assert.equal(retained[0].file_id, subject.file_id)
  const copy = await send(performer + '/publish-to-library', {
    name: '江涛入库', expected_profile_images: retained,
  })
  const sourcePath = entities + 'actor/' + copy.id
  const next = await reference('actor', copy, 'purple')
  const sourceImages = await profile(sourcePath)
  const added = sourceImages.find(row => row.id === next.source_image_id)
  const historyBytes = await Promise.all(final.images.map(image => download(image.file_id)))
  const update = await send(sourcePath + '/update-library-copy', {
    request_id: crypto.randomUUID(), target_id: actor.id,
    expected_source: {}, expected_target: {}, values: {},
    append_images: [added], retained_images: retained,
    display_choices: ['primary', 'view_default'].map(position => ({
      position, appended: true, previous_id: retained[0].id,
      id: added.id, file_id: added.file_id, view_angle: added.view_angle,
    })),
  })
  const changed = await profile(performer)
  const primary = changed.find(row => row.is_primary)
  assert.equal(changed.length, 2)
  assert.ok(primary.is_view_default)
  assert.notEqual(primary.file_id, added.file_id)
  assert.notEqual(primary.file_id, subject.file_id)
  assert.deepEqual(await download(primary.file_id), bytes.get(added.file_id))
  assert.deepEqual(await download(subject.file_id), bytes.get(subject.file_id))
  assert.deepEqual(await profile(sourcePath), sourceImages)
  assert.deepEqual(await history(), final)
  assert.deepEqual(await Promise.all(final.images.map(image => download(image.file_id))), historyBytes)
  for (const past of final.tasks.filter(item => item.status === 'succeeded')) {
    const result = await send(api + '/api/v1/film/tasks/' + past.task_id + '/result')
    assert.equal(result.outputs[0].file_id, past.generation.file_id)
    assert.equal(result.outputs[0].delivery_status, 'published')
  }
  await checkCalls('更新后重读历史', 4)
  console.log(update.request_id, subject.file_id, primary.file_id)
  console.log({ role, target, library, local, files })
} finally { await cleanup() }
