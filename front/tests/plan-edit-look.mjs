import assert from 'node:assert/strict'
import { actorPhotos } from './lookActorPhotos.mjs'

export async function checkEdit({ page, api, studio, read, send, device, output, button, first, role, usual, candidate, looks, controls, url, prepare }) {
  const { picture } = actorPhotos(await device(), studio, send)
  const stage = async (color, actor) => {
    const file = await picture(color, color)
    const response = await page.request.post(looks + '/uploads', { multipart: { file } })
    assert.ok(response.ok(), await response.text())
    return { upload_id: (await response.json()).data, view_angle: 'FRONT', actual_actor_id: actor.id }
  }
  const look = await send(looks + '/confirm-uploads', { name: '礼服', request_id: crypto.randomUUID(),
    images: [await stage('green', usual), await stage('orange', candidate)] })
  const source = look.images.find(row => !row.is_primary)
  assert.equal(source.actual_actor.id, candidate.id)
  assert.ok(look.images.some(row => row.is_primary && row.is_view_default))
  const figure = file => page.locator('figure').filter({ has: page.locator('img[src*="' + file + '"]') })
  const open = () => button(/选用定妆照.*林渡/).first().click()
  const original = figure(source.file_id)
  const select = async row => {
    await open()
    await original.getByRole('radio').check()
    await page.getByLabel('参考用途').fill('礼服试穿')
    const saved = page.waitForResponse(r => r.request().method() === 'PUT' && r.url() === row.target)
    await button('保存到本次出镜').click()
    row.plan = (await (await saved).json()).data
    const use = row.plan.production_objects.flatMap(o => o.uses).find(u => u.look_photo)
    assert.equal(use.look_photo.look_image_id, source.id)
    assert.equal(use.look_photo.file_id, source.file_id)
    assert.deepEqual(await read(row.target), row.plan)
    await original.waitFor({ state: 'hidden' })
  }
  await select(first)
  const second = await prepare('乙方案')
  await select(second)
  console.log(JSON.stringify({ first, second, look }))
  const verifyUses = async () => {
    for (const row of [first, second]) assert.deepEqual(await read(row.target), row.plan)
  }
  await open()
  page.setDefaultTimeout(8000)
  const edit = original.getByRole('button', { name: /局部修改/ })
  await page.screenshot({ path: output + '/selected.png' })
  await edit.click()
  const dialog = page.locator('.asset-generation-dialog')
  const calls = async () => (await send(controls)).media_calls
  const list = () => read(looks + '?include_pending=true')
  const before = await list()
  const count = (await calls()).length
  const bytes = async file => {
    const response = await page.request.get(studio + '/files/' + file + '/download')
    assert.ok(response.ok())
    return response.body()
  }
  const originals = await Promise.all(look.images.map(row => bytes(row.file_id)))
  const instruction = '左肩加银扣'
  const preview = async () => {
    await dialog.getByText(/定妆照 · 礼服/).waitFor()
    await dialog.locator('img[src*="' + source.file_id + '"]').first().evaluate(img => img.decode())
    await page.getByLabel('修改要求').fill(instruction)
    const response = page.waitForResponse(r => r.url().endsWith('/generation-prompts/assets/draft/render'))
    await button('预览提示词').click()
    const rendered = (await (await response).json()).data
    assert.equal(await page.getByLabel('最终提示词').inputValue(), rendered.execution_prompt)
    assert.match(rendered.execution_prompt, /左肩加银扣/)
    assert.equal((await calls()).length, count)
    return rendered
  }
  await preview()
  await page.screenshot({ path: output + '/preview.png' })
  await dialog.getByRole('button', { name: '取消' }).click()
  await dialog.waitFor({ state: 'hidden' })
  await verifyUses()
  assert.deepEqual(await list(), before)
  await page.setViewportSize({ width: 390, height: 844 })
  await edit.click()
  const rendered = await preview()
  await page.screenshot({ path: output + '/narrow.png' })
  const accepted = page.waitForResponse(r => r.url().endsWith('/' + look.id + '/tasks'))
  await dialog.getByRole('button', { name: '生成', exact: true }).click()
  const response = await accepted
  assert.ok(response.ok(), await response.text())
  const input = response.request().postDataJSON()
  const { task_id } = (await response.json()).data
  assert.equal(input.expected_render_id, rendered.render_id)
  assert.equal(input.mode, 'edit')
  assert.equal(input.look_image_id, source.id)
  assert.equal(input.edit_instruction, instruction)
  await page.getByText('生成成功', { exact: true }).first().waitFor({ timeout: 30000 })
  await page.goto('about:blank')
  await page.goto(url)
  await button(second.plan.name).click()
  const claim = button('接管方案')
  await claim.or(page.locator('button[aria-label^="选用定妆照"]:enabled')).first().waitFor()
  if (await claim.isVisible()) await claim.click()
  await open()
  const fresh = await list()
  const result = await read(api + '/api/v1/film/tasks/' + task_id + '/result')
  console.log(JSON.stringify({ fresh, result, rendered, input }))
  const basis = result.look_basis
  assert.equal(basis.character_id, role)
  assert.equal(basis.look_id, look.id)
  assert.equal(basis.look_image_id, source.id)
  assert.deepEqual(basis.reference_file_ids, [source.file_id])
  assert.equal(basis.action, 'edit')
  assert.equal(basis.actual_actor.id, candidate.id)
  assert.equal(basis.execution_prompt, rendered.execution_prompt)
  assert.equal(result.status, 'succeeded')
  assert.equal(result.outputs[0].delivery_status, 'published')
  const updated = fresh.find(row => row.id === look.id)
  const image = updated.images.find(row => row.file_id === result.outputs[0].file_id)
  assert.equal(updated.tasks.find(row => row.task_id === task_id).archived_file_id, image.file_id)
  assert.equal(image.view_angle, source.view_angle)
  assert.equal(image.actual_actor.id, candidate.id)
  assert.equal(updated.images.length, look.images.length + 1)
  assert.ok(!image.is_primary && !image.is_view_default)
  for (const [i, row] of look.images.entries()) {
    assert.deepEqual(updated.images.find(item => item.id === row.id), row)
    assert.notEqual(image.file_id, row.file_id)
    assert.deepEqual(await bytes(row.file_id), originals[i])
  }
  await verifyUses()
  assert.ok(await original.getByRole('radio').isChecked())
  await figure(image.file_id).locator('img').first().evaluate(img => img.decode())
  await page.screenshot({ path: output + '/returned.png' })
  const received = await calls()
  assert.equal(received.length, count + 1)
  const { body } = received.at(-1)
  assert.equal(body.prompt, rendered.execution_prompt)
  assert.equal(body.images.length, 1)
  assert.deepEqual(Buffer.from(body.images[0].image_url.split(',')[1], 'base64'), originals[look.images.indexOf(source)])
}
