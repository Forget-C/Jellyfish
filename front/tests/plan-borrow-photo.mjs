import { editLook } from './lookConfirmations.mjs'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'

/** 同一参与者同时借用库图与另一角色定妆照，独立重读原件、使用位置和项目资料。 */
export async function checkBorrow({ scope, api, page, send, read, studio, controls, target, detail, role, button, output, writes }) {
  const project_id = 'canvas-project'
  const actors = studio + '/entities/actor'
  const actor = crypto.randomUUID()
  const source = crypto.randomUUID()
  const roles = studio + '/entities/character/'
  const files = studio + '/files/'
  const looks = roles + source + '/looks'
  await send(actors, { id: actor, name: '借图样本' })
  await send(roles.slice(0, -1), { id: source, name: '来源医生', project_id })
  const upload = async (url, color) => {
    const buffer = execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=' + color + ':s=96x64',
      '-frames:v', '1', '-f', 'image2pipe', '-c:v', 'png', 'pipe:1'])
    const response = await page.request.post(url, { multipart: { file: { name: color + '.png', mimeType: 'image/png', buffer } } })
    assert.ok(response.ok(), await response.text())
    return (await response.json()).data
  }
  const images = actors + '/' + actor + '/images'
  const blue = await send(images, { file_id: (await upload(files + 'upload', 'blue')).id })
  const add = async color => ({ upload_id: await upload(looks + '/uploads', color), view_angle: 'RIGHT' })
  const look = await send(looks + '/confirm-uploads', {
    name: '白衣', request_id: crypto.randomUUID(), images: [await add('red'), await add('green')],
  })
  const [first, second] = (await read(looks))[0].images
  const resources = () => Promise.all([actors + '?project_id=' + project_id, roles + role, roles + role + '/looks', looks].map(url => read(url)))
  const original = await resources()
  const before = await send(controls)
  page.setDefaultTimeout(8000)
  const dialog = page.getByRole('dialog', { name: /^选用(档案照|定妆照)/ })
  const capture = async name => {
    await page.waitForTimeout(450)
    await page.screenshot({ path: output + '/' + name + '.png' })
  }
  const position = view => view.production_objects.flatMap(o => o.uses).find(u => u.participant_id === 'p1' && u.item_id === 'i1')
  let body, headers
  const save = async (name = '保存到本次出镜') => {
    const receipt = page.waitForResponse(r => (r.url().endsWith('/' + detail.id) && r.request().method() === 'PUT'))
    await dialog.getByRole('button', { name, exact: true }).click()
    const response = await receipt
    assert.ok(response.ok(), await response.text())
    const saved = (await response.json()).data
    assert.deepEqual(await read(target), saved)
    assert.deepEqual(saved.plan_cast, detail.plan_cast)
    body = { ...response.request().postDataJSON(), revision: saved.revision }
    headers = { 'X-Storyboard-Window': response.request().headers()['x-storyboard-window'] }
    await dialog.waitFor({ state: 'hidden' })
    return saved
  }
  const write = async (data, status) => {
    const result = await page.request.put(target, { data, headers })
    assert.equal(result.status(), status, await result.text())
    return (await result.json()).data
  }
  const open = () => button(/选用档案照.*#1 护士/).first().click()
  const openLook = () => button(/选用定妆照.*#1 护士/).first().click()
  await open()
  await dialog.getByText('借用库演员图片').click()
  await dialog.getByRole('radio', { name: /借图样本/ }).check()
  await dialog.getByRole('img', { name: '档案照 #' + blue.id }).evaluate(img => img.decode())
  await dialog.getByRole('radio', { name: /档案照 #/ }).check()
  await dialog.getByLabel('参考用途').fill('面部光线')
  await capture('library')
  assert.deepEqual(await read(target), detail)
  const library = await save()
  assert.deepEqual(position(library).actor_photo, { borrowed: true, actor_id: actor, image_id: blue.id, file_id: blue.file_id, purpose: '面部光线' })
  const patch = (key, fields) => ({ ...body, [key]: { ...body[key], photo: { ...body[key].photo, ...fields } } })
  assert.ok((await page.request.get(files + blue.file_id + '/download')).ok())
  await write(patch('actor_photo', { borrowed: false }), 409)
  await write(patch('actor_photo', { borrowed: 1 }), 422)
  const subject = ['default', 'admin']
  await send(controls, { subject, denied_actions: ['update'] })
  await write(body, 403)
  await send(controls, { subject, denied_actions: [], unavailable_media_key: 'files/' + blue.file_id + '.png' })
  assert.ok(position(await read(target)).photo_unavailable)
  await write(body, 409)
  await send(controls, { subject, unavailable_media_key: '' })
  assert.deepEqual(await read(target), library)
  assert.ok((await read(images + '/' + blue.id + '/removal')).blockers.length)
  await openLook()
  await dialog.getByText('借用其他角色图片').click()
  await dialog.getByRole('button', { name: '来源医生' }).click()
  await dialog.getByRole('button', { name: /白衣.*#2/ }).click()
  await dialog.getByLabel('借用用途').fill('递水姿势')
  assert.equal(await dialog.getByRole('button', { name: /修改|删除|上传|生成|衍生/ }).count(), 0)
  await capture('role')
  const saved = await save()
  assert.deepEqual(position(saved).look_photo, { borrowed: true, character_id: source, look_id: look.id,
    look_image_id: second.id, file_id: second.file_id, purpose: '递水姿势', order: 1 })
  assert.deepEqual(position(saved).actor_photo, position(library).actor_photo)
  assert.equal(position(saved).character_id, role)
  assert.deepEqual(await resources(), original)
  if (scope) {
    const { checkScope } = await import('./plan-scope-look.mjs')
    return checkScope({ api, page, send, read, studio, controls, target, button, capture, saved,
      actors, actor, blue, images, project_id, files, looks, look, second, body, headers, before })
  }
  await write(patch('look_photo', { borrowed: false }), 422)
  await write(patch('look_photo', { file_id: first.file_id }), 409)
  await write(patch('look_photo', { character_id: role }), 422)
  await send(controls, { subject: ['other', 'admin'] })
  await write(body, 404)
  await send(controls, { subject })
  const both = await write({ ...body, look_photo: { ...body.look_photo, item_id: 'i2' } }, 200)
  assert.deepEqual(await read(target), both)
  const locations = async () => (await read(files + second.file_id)).plan_locations
  assert.deepEqual((await locations()).map(row => row.borrowed), [true, true])
  await editLook(send, looks + '/' + look.id, { name: '白衣改名' })
  const refreshed = position(await read(target))
  assert.equal(refreshed.look_photo_name, '白衣改名')
  assert.deepEqual(refreshed.look_photo, position(saved).look_photo)
  const renamed = await resources()
  await button('返回画布列表').click()
  await button(saved.name).click()
  await page.getByText(/递水姿势/).first().waitFor({ state: 'attached' })
  await page.setViewportSize({ width: 390, height: 844 })
  await openLook()
  await capture('narrow')
  const released = await save(/撤.*借/)
  assert.ok(!position(released).look_photo)
  assert.deepEqual((await locations()).map(row => row.item_id), ['i2'])
  assert.equal((await page.request.delete(looks + '/' + look.id + '/images/' + second.id)).status(), 409)
  await open()
  const final = await save(/撤.*借/)
  assert.ok(!position(final).actor_photo)
  assert.deepEqual(await resources(), renamed)
  const after = await send(controls)
  for (const key of ['analysis_calls', 'direction_calls', 'media_calls']) assert.deepEqual(after[key], before[key])
  assert.deepEqual(writes, [])
  console.log(detail.id, actor, blue.id, source, second.id, await locations(), final.revision)
}
