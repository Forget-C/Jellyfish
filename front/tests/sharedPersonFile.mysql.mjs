import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

process.env.S05A_NO_GENERATION = '1'
const { api, studio, origin, device, cleanup } = await storyRuntime({
  prefix: 's05a1_t26-', port: 28126, apiPort: 29126, env: { CHAPTER_IDENTITY_TEST: '1', LOOK_ANGLE_FIXTURE: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  page.setDefaultTimeout(15000)
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const project = await send(studio + '/projects', { id: crypto.randomUUID(), name: '归航', style: '真人都市' })
  const create = (kind, name) => send(studio + '/entities/' + kind, {
    id: crypto.randomUUID(), project_id: project.id, name,
  })
  const actor = await create('actor', '江涛')
  const role = await create('character', '林渡')
  const entity = studio + '/entities/character/' + role.id
  const images = studio + '/entities/actor/' + actor.id + '/images'
  const tasks = api + '/api/v1/film/tasks'
  const before = await send(tasks)
  const button = name => page.getByRole('button', { name, exact: true })
  const click = name => button(name).click()
  const enter = tab => page.goto(origin + '/projects/' + project.id + '?tab=' + tab)
  const openRole = async () => { await enter('roles'); await click('林渡') }
  const openActor = async () => { await enter('actors'); await click('江涛') }
  await page.setContent('<body style="background:coral">工装 26</body>')
  const buffer = await page.screenshot({ clip: { x: 0, y: 0, width: 120, height: 90 } })
  await openRole()
  await click('定妆照')
  await click('新建定妆照')
  await page.getByRole('textbox', { name: '套名' }).fill('工装')
  await page.getByLabel('上传图片', { exact: true }).setInputFiles({ name: 'coral.png', mimeType: 'image/png', buffer })
  await click('保存定妆照')
  await page.getByRole('button', { name: '工装', pressed: true }).waitFor()
  const [look] = await send(entity + '/looks')
  const [picture] = look.images
  const path = studio + '/files/' + picture.file_id
  const file = await send(path)
  assert.equal(file.id, picture.file_id)
  const check = async count => {
    const detail = await send(path)
    assert.equal(detail.usage_count, count)
    assert.equal(detail.visible_usage_count, count)
    assert.equal(detail.usage_status, count ? 'in_use' : 'unused')
    assert.deepEqual(detail.projects, { [project.id]: project.name })
    assert.deepEqual(await (await page.request.get(path + '/download')).body(), buffer)
    if (count) assert.equal((await page.request.delete(path + '?project_id=' + project.id)).status(), 409)
    await enter('files')
    await click('预览' + file.name)
    await page.getByRole('dialog').getByText(count ? '使用中 · ' + count + ' 处' : '未使用 · 0 处', { exact: true }).waitFor()
    const modal = page.getByRole('dialog')
    assert.equal(detail.asset_locations.length, count)
    if (count) {
      await modal.getByRole('link', { name: /林渡.*定妆照.*工装/ }).waitFor()
      assert.ok(detail.asset_locations.some(row => row.look_id === look.id && row.look_image_id === picture.id))
    }
    if (count >= 2) await modal.getByRole('link', { name: /江涛.*图片/ }).waitFor()
    if (count === 3) await modal.getByRole('link', { name: /林渡.*长期参考.*身份/ }).waitFor()
    console.log(detail.id, count, detail.asset_locations.map(row => row.asset_name))
  }
  await check(1)
  const pick = async () => {
    await openActor()
    await click('从已有文件选择')
    await click('选择 ' + file.name)
  }
  await pick()
  await page.getByRole('dialog').getByRole('button', { name: /取.*消/ }).click()
  await check(1)
  const addPhoto = async () => {
    await pick()
    await page.getByText('正面', { exact: true }).last().click()
    await click('确认加入档案')
    await page.getByText('正面 · 当前预览').waitFor()
  }
  await addPhoto()
  await check(2)
  const [photo] = (await send(images)).items.filter(row => row.file_id)
  assert.equal(photo.file_id, file.id)
  const save = async () => {
    const patch = page.waitForResponse(r => r.url().endsWith(role.id) && r.request().method() === 'PATCH')
    await click('保存长期参考')
    const response = await patch
    assert.ok(response.ok(), await response.text())
  }
  await openRole()
  await click('选择参考主体')
  await page.getByText('项目资源', { exact: true }).last().click()
  await page.getByLabel('参考主体类别').click()
  await page.locator('.ant-select-item-option-content').getByText('演员', { exact: true }).click()
  await click('选择参考资源 江涛')
  await page.getByRole('button', { name: '正面 #' + photo.id }).click()
  await save()
  await check(3)
  const reference = { source_kind: 'actor', source_id: actor.id, source_image_id: photo.id,
    file_id: file.id, role: 'identity', view_angle: 'FRONT' }
  assert.deepEqual((await send(entity)).references, [reference])
  const member = images + '/' + photo.id
  const review = await send(member + '/removal')
  assert.equal((await page.request.delete(member + '?review=' + review.review)).status(), 409)
  const remove = async status => {
    const result = page.waitForResponse(r => r.request().method() === 'DELETE')
    await click('确认移除')
    const response = await result
    assert.equal(response.status(), status, await response.text())
  }
  const removeLook = async status => {
    await openRole()
    await click('定妆照')
    await click('移除图片')
    await remove(status)
  }
  await removeLook(409)
  await send(controls, { subject: ['default', 'member'], denied_projects: [project.id] })
  for (const url of [path, path + '/download']) {
    const denied = await page.request.get(url)
    assert.ok([403, 404].includes(denied.status()))
    assert.doesNotMatch(await denied.text(), /林渡|江涛|工装/)
  }
  await send(controls, { subject: ['default', 'admin'] })
  await check(3)
  await openRole()
  await click('选择参考主体')
  await click('查看已选')
  await click('移除')
  await save()
  await check(2)
  assert.deepEqual((await send(entity)).references, [])
  await openActor()
  await click('预览正面图片 ' + photo.id)
  await click('查看多角度图片')
  await click('移除档案照 ' + photo.id)
  await remove(200)
  await check(1)
  assert.deepEqual((await send(images)).items.filter(row => row.file_id), [])
  assert.deepEqual(await send(entity + '/looks'), [look])
  await removeLook(200)
  await check(0)
  assert.deepEqual(await send(entity + '/looks'), [])
  assert.deepEqual(await send(tasks), before)

  // 独立对照。任务只在暂停领取后受理，立即取消，让同一文件只留下历史输入。
  await send(controls, { pause_worker: true })
  await page.setContent('<body style="background:cyan">晚宴 26</body>')
  const blue = await page.screenshot({ clip: { x: 0, y: 0, width: 120, height: 90 } })
  const upload = await page.request.post(entity + '/looks/uploads', { multipart: {
    file: { name: 'blue.png', mimeType: 'image/png', buffer: blue },
  } })
  assert.ok(upload.ok(), await upload.text())
  const control = await send(entity + '/looks/confirm-uploads', {
    name: '晚宴', request_id: crypto.randomUUID(), images: [{ upload_id: (await upload.json()).data, view_angle: 'FRONT' }],
  })
  const accepted = await send(entity + '/looks/' + control.id + '/tasks', {
    request_id: crypto.randomUUID(), model_id: 'story-image-model', view_angle: 'LEFT',
    references: [{ file_id: file.id, role: 'identity' }],
  })
  const task = tasks + '/' + accepted.task_id
  const queued = await send(path)
  assert.equal(queued.usage_status, 'in_use')
  assert.deepEqual(queued.task_locations, [{ task_id: accepted.task_id, role: 'input', state: 'queued' }])
  assert.equal((await send(task + '/cancel', {})).status, 'cancelled')
  const historical = await send(path)
  assert.equal(historical.usage_status, 'history')
  assert.equal(historical.usage_count, 0)
  assert.deepEqual(historical.task_locations, [{ task_id: accepted.task_id, role: 'input', state: 'history' }])
  await enter('files')
  await click('预览' + file.name)
  await page.getByRole('dialog').getByText('仅历史使用', { exact: true }).waitFor()
  assert.deepEqual(await (await page.request.get(path + '/download')).body(), buffer)
  await addPhoto()
  const reused = await send(path)
  assert.equal(reused.usage_status, 'in_use')
  assert.equal(reused.usage_count, 1)
  assert.deepEqual(reused.task_locations, historical.task_locations)
  assert.equal(reused.asset_locations[0].asset_id, actor.id)
  await enter('files')
  await click('预览' + file.name)
  await page.getByRole('dialog').getByText('使用中 · 1 处', { exact: true }).waitFor()
  assert.deepEqual(await (await page.request.get(path + '/download')).body(), buffer)
  console.log(project.id, file.id, accepted.task_id, historical.usage_status, reused.usage_status)
} finally {
  await cleanup()
}
