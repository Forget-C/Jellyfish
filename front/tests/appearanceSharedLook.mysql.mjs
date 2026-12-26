import { retryLookAngle } from './retryLookAngle.mjs'
// 样本 F、K。旧 lookEdit 的角色档案照前提已退出，改验同图的演员成员和角色借用。
import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await storyRuntime({
  env: { PORTRAIT_BROWSER_FIXTURE: '1', CHAPTER_IDENTITY_TEST: '1', LOOK_ANGLE_FIXTURE: '1' },
  prefix: 's05a3_t48look-', port: 28348, apiPort: 29348,
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const project = await send(studio + '/projects', {
    id: crypto.randomUUID(), name: crypto.randomUUID(), style: '真人都市',
  })
  const role = await send(studio + '/entities/character', {
    id: crypto.randomUUID(), project_id: project.id, name: '林渡',
  })
  const entity = studio + '/entities/character/' + role.id
  const url = entity + '/looks'
  // 在进入应用前生成可从颜色、编号和宽度区分的合成图。
  await page.setContent('<body style="margin:0">' + ['coral', 'cyan'].map((color, i) =>
    '<div style="height:100px;background:' + color + '">' + (i + 1) + '</div>').join('') + '</body>')
  const files = await Promise.all([80, 90].map(async (width, index) => ({
    name: width + '.png', mimeType: 'image/png',
    buffer: await page.screenshot({ clip: { x: 0, y: index * 100, width, height: 100 } }),
  })))
  const upload = async (file, status = 200) => {
    const response = await page.request.post(url + '/uploads', { multipart: { file } })
    assert.equal(response.status(), status, await response.text())
    return (await response.json()).data
  }
  const second = await upload(files[1])
  const first = await upload(files[0])
  const batch = {
    name: '工装', request_id: crypto.randomUUID(),
    images: [
      { upload_id: first, view_angle: 'LEFT' },
      { upload_id: second, view_angle: 'LEFT' },
    ],
  }
  const look = await send(url + '/confirm-uploads', batch)
  const source = look.images.find(i => i.id === second)
  assert.ok(!source.is_primary && !source.is_view_default)
  const actor = await send(studio + '/entities/actor', {
    id: crypto.randomUUID(), project_id: project.id, name: '江涛',
  })
  const gallery = studio + '/entities/actor/' + actor.id + '/images'
  await send(gallery, { request_id: crypto.randomUUID(), file_id: source.file_id, view_angle: 'LEFT' })
  const profile = async () => (await send(gallery)).items.filter(i => i.file_id)
  const peer = await send(studio + '/entities/character', {
    id: crypto.randomUUID(), project_id: project.id, name: '借用角色',
  })
  const loan = studio + '/entities/character/' + peer.id + '/looks/borrowed'
  await send(loan, { source_character_id: role.id, look_id: look.id, image_id: source.id, file_id: source.file_id, purpose: '袖口' })
  const borrowed = await send(loan)
  assert.equal(borrowed[0].file_id, source.file_id)
  const portraits = await profile()
  assert.equal(portraits[0].file_id, source.file_id)
  await page.goto(origin + '/projects/' + project.id + '?tab=roles')
  const button = name => page.getByRole('button', { name, exact: true })
  await button(role.name).click()
  await button('定妆照').click()
  page.setDefaultTimeout(6500)
  const edit = page.getByRole('group').filter({ has: page.locator('img[src*="' + source.file_id + '"]') }).getByRole('button', { name: '局部修改', exact: true })
  await edit.click()
  await button('取消').last().click()
  await button('定妆照').click()
  await button('生成定妆照').click()
  assert.equal(await page.getByLabel('本次附加要求').inputValue(), '')
  await button('取消').last().click()
  await button('定妆照').click()
  await edit.click()
  await page.getByLabel('修改要求').fill('左肩加银扣')
  await button('预览提示词').click()
  const prompt = await page.getByLabel('最终提示词').inputValue()
  assert.match(prompt, /左肩加银扣/)
  assert.deepEqual((await send(controls)).media_calls, [])
  const tasks = url + '/' + look.id + '/tasks'
  const submit = async () => {
    const accepted = page.waitForResponse(r => r.url().endsWith('/tasks') && r.url().includes(look.id))
    await button('生成').last().click()
    return accepted
  }
  await send(controls, { unavailable_media_key: 'files/' + source.file_id + '.png' })
  const unavailable = await submit()
  assert.ok([400, 409].includes(unavailable.status()), await unavailable.text())
  assert.deepEqual((await send(controls)).media_calls, [])
  await send(controls, { unavailable_media_key: null, media_fail_next: true })
  const rejected = await submit()
  assert.ok(rejected.ok(), await rejected.text())
  await page.getByText('生成失败', { exact: true }).first().waitFor({ timeout: 20000 })
  assert.deepEqual(await send(url), [look])
  await button('重试此角度').click()
  await send(controls, { media_hold: true })
  const retried = page.waitForResponse(r => r.url().endsWith('/regeneration?mode=retry'))
  await button('确认生成新任务').click()
  const accepted = await retried
  assert.ok(accepted.ok(), await accepted.text())
  const input = rejected.request().postDataJSON()
  assert.equal(input.look_image_id, source.id)
  for (const invalid of [{ view_angle: 'FRONT' }, { look_image_id: first }, { look_image_id: null }, { references: [] }]) {
    const response = await page.request.post(tasks, { data: { ...input, ...invalid, request_id: crypto.randomUUID() } })
    assert.equal(response.status(), 422, await response.text())
  }
  const removal = await page.request.delete(url + '/' + look.id + '/images/' + second)
  await send(controls, { media_hold: false })
  assert.equal(removal.status(), 409, await removal.text())
  await page.getByText('生成成功', { exact: true }).waitFor({ timeout: 20000 })
  const calls = (await send(controls)).media_calls
  assert.equal(calls.length, 2)
  const { body } = calls[1]
  assert.deepEqual(calls[0].body.images, body.images)
  assert.match(body.prompt, /左肩加银扣/)
  assert.equal(body.images.length, 1)
  assert.deepEqual(Buffer.from(body.images[0].image_url.split(',')[1], 'base64'), files[1].buffer)
  const [after] = await send(url + '?include_pending=true')
  assert.equal(after.id, look.id)
  assert.equal(after.images.length, 3)
  for (const old of look.images) assert.deepEqual(after.images.find(i => i.id === old.id), old)
  const task = after.tasks.find(t => t.status === 'succeeded')
  assert.equal(task.task_id, (await accepted.json()).data.task_id)
  assert.equal(task.view_angle, 'LEFT')
  assert.equal(task.generation.look_image_id, second)
  assert.equal(task.generation.execution_prompt, prompt)
  assert.equal(body.prompt, prompt)
  const output = after.images.find(i => i.file_id === task.generation.file_id)
  assert.ok(output.view_angle === 'LEFT' && !output.is_primary && !output.is_view_default)
  const result = await send(api + "/api/v1/film/tasks/" + task.task_id + "/result")
  assert.equal(result.outputs[0].delivery_status, 'published')
  assert.equal(result.outputs[0].file_id, output.file_id)
  const download = async id => (await page.request.get(studio + '/files/' + id + '/download')).body()
  assert.deepEqual(await download(source.file_id), files[1].buffer)
  assert.notDeepEqual(await download(output.file_id), files[1].buffer)
  assert.deepEqual(await profile(), portraits)
  await page.reload()
  await button(role.name).click()
  await button('定妆照').click()
  await edit.waitFor()
  await page.locator('img[src*="' + output.file_id + '"]').first().waitFor()
  await button('本图生成记录').click()
  await page.getByText(task.task_id, { exact: false }).first().waitFor()
  assert.deepEqual(await send(loan), borrowed)
  assert.deepEqual((await send(entity + '/images')).items, [])
  for (const id of [source.file_id, output.file_id]) {
    assert.equal((await page.request.delete(studio + '/files/' + id)).status(), 409)
  }
  const { items } = await send(api + '/api/v1/film/tasks?project_id=' + project.id)
  assert.equal(items.length, 2)
  assert.ok(items.every(row => row.target_type === 'character_look_image_slot' && row.target_id === look.id))
  const archived = await download(output.file_id)
  assert.equal(archived.readUInt32BE(16), 82)
  await page.reload()
  await button(role.name).click()
  await button('定妆照').click()
  const member = page.getByRole('group').filter({ has: page.locator('img[src*="' + output.file_id + '"]') })
  await member.getByRole('button', { name: '移除图片' }).click()
  await button('确认移除').click()
  await member.waitFor({ state: 'detached' })
  const [remaining] = await send(url)
  assert.deepEqual(remaining.images, look.images)
  assert.deepEqual(await send(loan), borrowed)
  assert.deepEqual(await profile(), portraits)
  assert.deepEqual(await download(output.file_id), archived)
  assert.equal((await send(controls)).media_calls.length, 2)
  assert.deepEqual((await send(controls)).calls, [])
  process.stdout.write(JSON.stringify({ source, output, task: task.task_id }) + "\n")
  await retryLookAngle({ device, controls, looks: url, look, action: 'edit', input: {
    mode: 'edit', look_image_id: second, view_angle: 'LEFT', edit_instruction: '保留帽子',
  }, correct: { expected_angle: 'LEFT', view_angle: 'BACK', previous_default_id: first, destination_default_id: null } })
} finally { await cleanup() }
