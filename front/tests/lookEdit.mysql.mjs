import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await storyRuntime({
  env: { PORTRAIT_BROWSER_FIXTURE: '1' },
  prefix: 'jellyfish-s05a25-', port: 15125, apiPort: 18125,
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
  await send(entity + '/images', { file_id: source.file_id, view_angle: 'LEFT' })
  const profile = async () => (await send(entity + '/images')).items.filter(i => i.file_id)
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
  await button('生成图片').click()
  await page.getByLabel('本次附加要求').fill('仅档案照要求')
  await button('取消').last().click()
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
  await page.getByLabel('修改要求').fill('左肩加银扣')
  await send(controls, { media_hold: true })
  const accepted = await submit()
  assert.ok(accepted.ok(), await accepted.text())
  const input = accepted.request().postDataJSON()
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
  await button('生成图片').click()
  await page.getByLabel('本次附加要求').fill('仅档案照要求')
  await button('取消').last().click()
  await button('定妆照').click()
  await edit.waitFor()
  await page.locator('img[src*="' + output.file_id + '"]').first().waitFor()
  await button('返回档案照').click()
  await button('查看多角度图片').click()
  await button('局部修改侧面图片 1').click()
  await page.getByLabel('修改要求').fill('换成黑扣')
  await button('生成').last().click()
  await page.getByRole('group', { name: '多视角缩略图' }).getByRole('button').nth(1).waitFor({ timeout: 20000 })
  const updated = await profile()
  assert.equal(updated.length, 2)
  assert.ok(updated.every(i => i.view_angle === 'LEFT' && i.file_id !== output.file_id))
  assert.ok(updated.some(i => i.file_id === source.file_id))
  assert.deepEqual(await send(url + '?include_pending=true'), [after])
  const final = (await send(controls)).media_calls
  assert.equal(final.length, 3)
  assert.deepEqual(final[2].body.images, body.images)
  assert.match(final[2].body.prompt, /换成黑扣/)
  assert.doesNotMatch(final[2].body.prompt, /工装/)
  assert.deepEqual(await send(loan), borrowed)
  // 既有单图套允许右侧等角度，局部修改沿用原图，不开放右侧新建。
  const added = await page.request.post(url, { multipart: {
    request_id: crypto.randomUUID(), name: '右侧工装', view_angle: 'RIGHT', file: files[0],
  } })
  assert.ok(added.ok(), await added.text())
  const right = (await added.json()).data
  const endpoint = url + '/' + right.id + '/tasks'
  const angle = { view_angle: 'RIGHT', model_id: input.model_id, request_id: crypto.randomUUID() }
  assert.equal((await page.request.post(endpoint, { data: angle })).status(), 422)
  const change = await send(endpoint, { ...angle, mode: 'edit', edit_instruction: '换成银扣',
    look_image_id: right.images[0].id })
  const readRight = async () => (await send(url + '?include_pending=true')).find(item => item.id === right.id)
  const selectedTask = row => row.tasks.find(item => item.task_id === change.task_id)
  let changed = await readRight()
  for (let tries = 0; tries < 200 && ['queued', 'running'].includes(selectedTask(changed)?.status); tries++) {
    await page.waitForTimeout(100)
    changed = await readRight()
  }
  const rightTask = selectedTask(changed)
  assert.equal(rightTask.status, 'succeeded', rightTask.error)
  assert.equal(rightTask.delivery_status, 'published', JSON.stringify(rightTask))
  assert.equal(changed.images.length, 2)
  assert.ok(changed.images.every(row => row.view_angle === 'RIGHT'))
  console.log({ source, output, task: task.task_id })
} finally { await cleanup() }
