import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'

export async function checkExisting({ page, send, read, studio, controls, target, detail, role, button, output, writes }) {
  const project_id = 'canvas-project'
  const character = studio + '/entities/character/' + role
  const looks = character + '/looks'
  const actor = await send(studio + '/entities/actor', { id: crypto.randomUUID(), project_id, name: '小林' })
  const images = studio + '/entities/actor/' + actor.id + '/images'
  const upload = async (color, project = project_id) => {
    const buffer = execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=' + color + ':s=96x64',
      '-frames:v', '1', '-f', 'image2pipe', '-c:v', 'png', 'pipe:1'])
    const response = await page.request.post(studio + '/files/upload', {
      multipart: { project_id: project, file: { name: color + '.png', mimeType: 'image/png', buffer } },
    })
    assert.ok(response.ok(), await response.text())
    return (await response.json()).data.id
  }
  const add = async color => send(images, { file_id: await upload(color), view_angle: 'FRONT' })
  const first = await add('blue')
  const second = await add('green')
  const third = await add('cyan')
  const file = await upload('red')
  const other = crypto.randomUUID()
  await send(studio + '/projects', { id: other, name: '独立项目', style: '真人都市' })
  const external = await upload('pink', other)
  const foreign = await send(studio + '/entities/actor', { id: crypto.randomUUID(), project_id: other, name: '小林' })
  const foreignPhoto = await send(studio + '/entities/actor/' + foreign.id + '/images', { file_id: external })
  const before = await send(controls)
  const uploads = []
  page.on('request', request => {
    if (request.method() === 'POST' && /\/(upload|uploads)$/.test(request.url())) uploads.push(request.url())
  })
  const original = await read(character)
  const album = await read(images)
  assert.ok(first.is_primary && !second.is_primary)
  page.setDefaultTimeout(7000)
  const open = () => button(/选用定妆照.*#1 护士/).first().click()
  const dialog = page.getByRole('dialog', { name: /选用定妆照/ })
  const action = name => dialog.getByRole('button', { name, exact: true })
  for (const [override, status] of [[{}, 409], [{ explicit_actor: 1 }, 422],
    [{ explicit_actor: true, actor_id: foreign.id, profile_image_id: foreignPhoto.id, file_id: external }, 422],
    [{ explicit_actor: true, file_id: first.file_id }, 409]]) {
    const rejected = await page.request.post(looks + '/from-profile', { data: {
      name: '核对来源', request_id: crypto.randomUUID(), actor_id: actor.id, profile_image_id: second.id,
      file_id: second.file_id, ...override,
    } })
    assert.equal(rejected.status(), status, await rejected.text())
  }
  assert.deepEqual(await read(looks + '?include_pending=true'), [])
  await open()
  await action('档案照建套').click()
  const profile = page.getByRole('dialog', { name: '档案照建套', exact: true })
  const files = page.getByRole('dialog', { name: '用项目文件建套', exact: true })
  const capture = async name => {
    await page.waitForTimeout(450)
    await page.screenshot({ path: output + '/' + name + '.png' })
  }
  const confirm = async (modal, path, name, source, id) => {
    await modal.getByText('护士', { exact: true }).waitFor()
    await modal.getByLabel('套名').fill(name)
    await capture(source)
    const response = page.waitForResponse(r => r.url().endsWith('/looks/' + path))
    await modal.getByRole('button', { name: '确认建套' }).click()
    const result = await response
    assert.ok(result.ok(), await result.text())
    await modal.waitFor({ state: 'hidden' })
    const look = (await result.json()).data
    assert.equal(look.name, name)
    assert.equal(look.character_id, role)
    assert.equal(look.images.length, 1)
    const [member] = look.images
    assert.equal(member.file_id, id)
    assert.equal(member.source, source)
    assert.deepEqual((await read(looks)).find(row => row.id === look.id), look)
    return member
  }
  const select = async (name, member) => {
    const radio = dialog.getByRole('radio', { name: new RegExp(name) })
    assert.ok(!await radio.isChecked())
    await radio.check()
    await dialog.getByLabel('参考用途').fill('递水')
    const response = page.waitForResponse(r => r.request().method() === 'PUT' && r.url().endsWith('/' + detail.id))
    await action('保存到本次出镜').click()
    const result = await response
    assert.ok(result.ok(), await result.text())
    const saved = (await result.json()).data
    assert.deepEqual(await read(target), saved)
    assert.deepEqual(saved.plan_cast, detail.plan_cast)
    const used = saved.production_objects.flatMap(o => o.uses).filter(u => u.look_photo)
    assert.deepEqual(used.map(u => [u.scene_id, u.participant_id, u.item_id, u.look_photo.look_image_id, u.look_photo.file_id]),
      [['s1', 'p1', 'i1', member.id, member.file_id]])
    await dialog.waitFor({ state: 'hidden' })
    return saved
  }
  await profile.getByRole('radio', { name: /小林/ }).check()
  await profile.getByRole('radio', { name: '档案照 #' + second.id, exact: true }).check()
  await profile.getByRole('img', { name: '档案照 #' + second.id }).evaluate(img => img.decode())
  const portrait = await confirm(profile, 'from-profile', '日班', 'profile', second.file_id)
  assert.equal(portrait.actual_actor.id, actor.id)
  assert.equal(portrait.actual_actor.profile_image_id, second.id)
  assert.deepEqual(await read(target), detail)
  assert.deepEqual(await read(images), album)
  const saved = await select('日班', portrait)
  await send(images + '/' + third.id, {
    is_primary: true, expected_choice: { file_id: third.file_id, view_angle: 'FRONT', primary: first.id },
  }, 'PATCH')
  assert.ok((await read(images)).items.find(row => row.id === third.id).is_primary)
  assert.deepEqual(await read(target), saved)
  await button('返回画布列表').click()
  await button(detail.name).click()
  await open()
  assert.ok(await dialog.getByRole('radio', { name: /日班/ }).isChecked())
  await page.setViewportSize({ width: 390, height: 844 })
  const pickFile = async () => {
    await action('用项目文件建套').click()
    await files.getByRole('button', { name: 'red', exact: true }).click()
    await files.getByRole('img', { name: 'red', exact: true }).evaluate(img => img.decode())
  }
  await pickFile()
  await files.getByRole('button', { name: /取.*消/ }).click()
  assert.equal((await read(looks + '?include_pending=true')).length, 1)
  await pickFile()
  const member = await confirm(files, 'confirm-uploads', '夜班', 'file', file)
  assert.equal(member.actual_actor ?? null, null)
  assert.deepEqual(await read(target), saved)
  const final = await select('夜班', member)
  await button('返回画布列表').click()
  await button(detail.name).click()
  await open()
  assert.ok(await dialog.getByRole('radio', { name: /夜班/ }).isChecked())
  await capture('reopen')
  assert.deepEqual(await read(target), final)
  const denied = await page.request.post(looks + '/confirm-uploads', { data: {
    name: '错误来源', request_id: crypto.randomUUID(),
    images: [{ upload_id: crypto.randomUUID(), file_id: external, view_angle: 'UNKNOWN' }],
  } })
  assert.equal(denied.status(), 403, await denied.text())
  assert.deepEqual(await read(character), original)
  assert.equal((await read(looks + '?include_pending=true')).length, 2)
  await action(/取.*消/).click()
  await page.setViewportSize({ width: 1440, height: 900 })
  const project = page
  await project.goto(new URL('/projects/canvas-project?tab=roles', page.url()).href)
  await project.getByRole('button', { name: '护士', exact: true }).click()
  await capture('role')
  await button('定妆照').click().catch(async error => {
    await capture('blocked')
    console.log(await page.locator('body').innerText())
    throw error
  })
  for (const [name, row] of [['日班', portrait], ['夜班', member]]) {
    await button(name).and(page.locator('button[aria-pressed]')).click()
    await page.locator('img[src*="' + row.file_id + '"]').first().evaluate(img => img.decode())
    await button('编辑定妆照').waitFor()
  }
  assert.deepEqual((await read(character + '/images')).items, [])
  await project.screenshot({ path: output + '/project.png' })
  const after = await send(controls)
  for (const key of ['analysis_calls', 'direction_calls', 'calls', 'check_calls', 'media_calls']) assert.deepEqual(after[key], before[key])
  assert.deepEqual(uploads, [])
  assert.deepEqual(writes, [])
}
