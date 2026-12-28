import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { assignActor, editLook, selectImage } from './lookConfirmations.mjs'

export async function checkDerive({ page, send, read, studio, controls, target, detail, role, button, output, writes }) {
  page.setDefaultTimeout(6500)
  const entities = studio + '/entities/'
  const create = (kind, name) => send(entities + kind, { id: crypto.randomUUID(), project_id: 'canvas-project', name })
  const src = entities + 'character/' + (await create('character', '医生')).id
  const dst = entities + 'character/' + role
  const actor = await create('actor', '张晨')
  await assignActor(send, src, actor.id)
  const file = color => ({
    name: color + '.png', mimeType: 'image/png',
    buffer: execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=' + color + ':s=96x64',
      '-frames:v', '1', '-f', 'image2pipe', '-c:v', 'png', 'pipe:1']),
  })
  const upload = async (url, color) => {
    const response = await page.request.post(url, { multipart: { file: file(color) } })
    assert.ok(response.ok(), await response.text())
    return (await response.json()).data
  }
  const image = async (path, color) => ({ upload_id: await upload(path + '/looks/uploads', color), view_angle: 'FRONT' })
  const original = await send(src + '/looks/confirm-uploads', {
    name: '诊疗服', request_id: crypto.randomUUID(), images: [await image(src, 'red'), await image(src, 'green')],
  })
  const base = src + '/looks/' + original.id
  const member = original.images[1]
  await send(base + '/images/' + member.id + '/actor', { actor_id: actor.id }, 'PUT')
  const reference = async (kind, name, color) => {
    const resource = await create(kind, name)
    const file_id = (await upload(studio + '/files/upload', color)).id
    const photo = await send(entities + kind + '/' + resource.id + '/images', { file_id, view_angle: 'FRONT' })
    return { file_id, role: kind, source_kind: kind, source_id: resource.id, source_image_id: photo.id, view_angle: 'FRONT' }
  }
  const coat = await reference('costume', '白褂', 'white')
  const glasses = await reference('prop', '眼镜', 'gray')
  const style = { role: 'style', file_id: (await upload(studio + '/files/upload', 'pink')).id }
  await editLook(send, base, { description: '夜诊', hair_makeup: '短发', references: [coat, glasses, style] })
  const source = await read(src + '/looks')
  const before = await send(controls)
  const open = () => button(/选用定妆照.*#1 护士/).first().click()
  await open()
  await button('衍生新套').click()
  await button('医生').click()
  await button('诊疗服').click()
  const dialog = page.getByRole('dialog', { name: /选用定妆照/ })
  assert.match(await dialog.innerText(), /目标角色.*护士/)
  assert.match(await dialog.innerText(), /张晨/)
  await dialog.getByLabel('新套名称').fill('护理服')
  assert.ok(await button('保存新套').isDisabled())
  await dialog.getByRole('checkbox', { name: /图片 2/ }).check()
  await dialog.getByRole('checkbox', { name: /造型说明/ }).check()
  const trace = process.argv.includes('--trace')
  await dialog.getByRole('checkbox', { name: '保留参考图 1' }).check()
  if (trace) await dialog.getByRole('checkbox', { name: '保留参考图 2' }).check()
  await page.setViewportSize({ width: 390, height: 844 })
  await dialog.getByRole('checkbox', { name: '保留参考图 3' }).scrollIntoViewIfNeeded()
  await page.waitForTimeout(400) // 等待窄屏布局与选择动效完成再截图。
  await page.screenshot({ path: output + '/review.png' })
  const receipt = page.waitForResponse(r => r.url().endsWith('/derive'))
  await button('保存新套').click()
  const response = await receipt
  assert.ok(response.ok(), await response.text())
  const copy = (await response.json()).data
  assert.deepEqual(await read(dst + '/looks'), [copy])
  assert.deepEqual(await read(src + '/looks'), source)
  assert.deepEqual(await read(target), detail)
  assert.equal(copy.character_id, role)
  assert.equal(copy.description, '夜诊')
  assert.equal(copy.hair_makeup, null)
  assert.deepEqual(copy.references, trace ? [coat, glasses] : [coat])
  assert.equal(copy.images.length, 1)
  const [picked] = copy.images
  assert.notEqual(picked.id, member.id)
  assert.equal(picked.file_id, member.file_id)
  assert.equal(picked.actual_actor.id, actor.id)
  assert.equal(copy.derived_from.source_images[picked.id], member.id)
  await button('查看来源').click()
  const href = await dialog.getByRole('link', { name: '定位原套' }).getAttribute('href')
  for (const id of [original.character_id, original.id, member.id, member.file_id]) assert.ok(href.includes(id))
  const link = dialog.getByRole('link', { name: '定位原套' })
  await link.scrollIntoViewIfNeeded()
  const box = await link.boundingBox()
  assert.ok(box?.width > 0 && box.height > 0 && box.x >= 0 && box.x + box.width <= 390)
  await page.waitForTimeout(400)
  await page.screenshot({ path: output + '/origin.png' })
  await dialog.getByRole('radio', { name: /护理服/ }).check()
  await dialog.getByLabel('参考用途').fill('递水')
  const put = page.waitForResponse(r => r.url().endsWith('/' + detail.id) && r.request().method() === 'PUT')
  await button('保存到本次出镜').click()
  const saved = (await (await put).json()).data
  assert.deepEqual(await read(target), saved)
  const photo = { character_id: role, look_id: copy.id, look_image_id: picked.id, file_id: picked.file_id, purpose: '递水', order: 1 }
  assert.deepEqual(saved.production_objects.flatMap(row => row.uses).map(row => row.look_photo).filter(Boolean), [photo])
  const change = async (path, look, description, color) => {
    const url = path + '/looks/' + look.id
    await editLook(send, url, { description })
    const addition = await image(path, color)
    await send(url + '/uploads', { images: [addition] })
    for (const key of ['primary', 'view-default']) await selectImage(send, url, addition.upload_id, key)
    const [current] = await read(path + '/looks')
    assert.equal(current.description, description)
    assert.equal(current.images.length, look.images.length + 1)
    assert.ok(current.images.some(i => i.id === addition.upload_id && i.is_primary && i.is_view_default))
    return current
  }
  const rejected = await page.request.patch(dst + '/looks/' + original.id, {
    data: { description: '越界', expected: { description: '夜诊' } },
  })
  assert.equal(rejected.status(), 404)
  assert.deepEqual(await read(src + '/looks'), source)
  const updated = await change(src, original, '医生修改', 'orange')
  assert.deepEqual(await read(dst + '/looks'), [copy])
  const changed = await change(dst, copy, '护士修改', 'blue')
  assert.deepEqual(await read(src + '/looks'), [updated])
  assert.equal((await read(src)).default_actor_id, actor.id)
  assert.equal((await read(dst)).default_actor_id ?? null, null)
  const shared = await read(studio + '/files/' + member.file_id)
  assert.deepEqual(shared.asset_locations.map(row => row.look_image_id).sort(), [member.id, picked.id].sort())
  assert.equal(shared.usage_count, 3)
  assert.equal(shared.plan_locations.length, 1)
  assert.equal(shared.plan_locations[0].look_image_id, picked.id)
  await page.setViewportSize({ width: 1440, height: 900 })
  await open()
  await dialog.getByRole('radio', { checked: true, name: /护理服.*备选图/ }).waitFor()
  await page.screenshot({ path: output + '/reopen.png' })
  if (trace) {
    await button('查看选图依据').click()
    const basis = page.getByRole('dialog', { name: /选图依据/ })
    await basis.getByRole('button', { name: '查看来源' }).click()
    assert.equal(await basis.getByRole('link', { name: '定位原套' }).getAttribute('href'), href)
    const [originalPage] = await Promise.all([
      page.waitForEvent('popup'), basis.getByRole('link', { name: '定位原套' }).click(),
    ])
    await originalPage.getByText('文件定位', { exact: true }).waitFor({ timeout: 18000 })
    assert.equal(new URL(originalPage.url()).searchParams.get('member'), member.id)
    await originalPage.screenshot({ path: output + '/original.png' })
    await originalPage.close()
    for (const id of [member.file_id, coat.file_id, glasses.file_id]) {
      await basis.locator('.ant-image').filter({ has: page.locator('img[src*="' + id + '"]') }).first().click()
      const preview = page.locator('.ant-image-preview-img')
      await preview.waitFor()
      assert.ok((await preview.getAttribute('src')).includes(id))
      await page.screenshot({ path: output + '/preview-' + id + '.png' })
      await page.locator('.ant-image-preview-close').click()
      await preview.waitFor({ state: 'hidden' })
    }
    for (const name of ['张晨', '白褂', '眼镜']) {
      await basis.getByRole('button', { name: '查看资料 · ' + name }).click()
      await page.getByRole('dialog', { name, exact: true }).getByRole('button', { name: '返回编辑' }).click()
    }
    await page.screenshot({ path: output + '/basis.png' })
    await button('返回选图').click()
    assert.equal(await dialog.getByLabel('参考用途').inputValue(), '递水')
    assert.deepEqual(await read(target), saved)
    await send(base + '/images/' + member.id, undefined, 'DELETE')
    await button('查看选图依据').click()
    await basis.getByRole('button', { name: '查看来源' }).click()
    await basis.getByText('来源已不可用').waitFor()
    assert.equal(await basis.getByRole('link').count(), 0)
    await basis.getByRole('img', { name: '当时选图' }).evaluate(img => img.decode())
    await page.screenshot({ path: output + '/missing.png' })
    await button('返回选图').click()
    await basis.waitFor({ state: 'hidden' })
    await send(controls, { subject: ['default', 'admin'], denied_projects: ['canvas-project'] })
    try {
      const denied = page.waitForResponse(r => r.url().includes('/' + role + '/looks?'))
      await button('查看选图依据').click()
      assert.ok([403, 404].includes((await denied).status()))
      await dialog.waitFor({ state: 'hidden' })
      assert.equal(await page.getByRole('link', { name: '定位原套' }).count(), 0)
      assert.equal(await page.getByRole('img', { name: '当时选图' }).count(), 0)
      assert.doesNotMatch(await page.locator('body').innerText(), /白褂|眼镜|张晨|提示词|诊疗服/)
      await page.screenshot({ path: output + '/denied.png' })
    } finally {
      await send(controls, { subject: ['default', 'admin'] })
    }
    assert.deepEqual(await read(target), saved)
    const final = await send(controls)
    for (const key of ['analysis_calls', 'media_calls', 'direction_calls']) assert.deepEqual(final[key], before[key])
    assert.deepEqual(writes, [])
    console.log({ src, dst, original: original.id, copy: copy.id, member: member.id, photo, plan: saved.id })
    return
  }
  const remove = await page.request.delete(dst + '/looks/' + copy.id + '/images/' + picked.id)
  assert.equal(remove.status(), 409)
  assert.match(await remove.text(), /拍摄方案/)
  const release = page.waitForResponse(r => r.url().endsWith('/' + detail.id) && r.request().method() === 'PUT')
  await dialog.getByRole('button', { name: '解除引用' }).click()
  assert.deepEqual((await (await release).json()).data, await read(target))
  const after = await read(studio + '/files/' + member.file_id)
  assert.equal(after.usage_count, 2)
  assert.deepEqual(after.plan_locations, [])
  assert.deepEqual(await read(dst + '/looks'), [changed])
  assert.deepEqual(await read(src + '/looks'), [updated])
  assert.deepEqual(await send(controls), before)
  assert.deepEqual(writes, [])
  console.log({ src, dst, original: original.id, copy: copy.id, member: member.id, photo, plan: saved.id })
}
