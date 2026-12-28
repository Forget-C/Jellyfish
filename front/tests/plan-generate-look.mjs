import assert from 'node:assert/strict'
import { actorPhotos } from './lookActorPhotos.mjs'

export async function checkGeneration({ recover, replay, stop, url, project_id, page, api, studio, read, send, device, project, output, button, first, role, usual, candidate, looks, controls }) {
  const { photo, bytes } = actorPhotos(await device(), studio, send)
  const main = await photo(usual, 'purple', 'FRONT')
  const side = await photo(candidate, 'orange', 'LEFT')
  const before = await send(controls)
  const open = () => button(/选用定妆照.*林渡/).first().click()
  await open()
  await button('新建定妆照').click()
  await page.getByLabel('套名').fill('深海')
  let empty, preparation
  if (replay) {
    const saved = await replay.lose(button('保存待制作套'), /\/looks\/prepare$/, data => ({ ...data, name: '改名' }))
    preparation = saved
    empty = saved.receipt
    assert.deepEqual((await read(looks + '?include_pending=true')).filter(row => row.name === '深海'), [empty])
    await replay.reopen(first.plan, 'empty')
    await open()
    await button('生成新造型').waitFor()
  } else {
    const created = page.waitForResponse(r => r.url().endsWith('/looks/prepare'))
    await button('保存待制作套').click()
    empty = (await (await created).json()).data
  }
  await button('生成新造型').click({ timeout: 5000 })
  page.setDefaultTimeout(9000)
  const dialog = page.locator('.asset-generation-dialog')
  const generate = dialog.getByRole('button', { name: '生成', exact: true })
  await dialog.getByText('项目默认演员 · 张晨 · ' + usual.id).waitFor()
  await dialog.getByText('本方案演员 · 江涛 · ' + candidate.id).waitFor()
  await button('本次演员 · 张晨').waitFor()
  await button('移除参考：张晨').waitFor()
  assert.ok(await generate.isDisabled())
  await button('预览提示词').click()
  const prompt = page.getByLabel('最终提示词')
  await prompt.waitFor()
  await dialog.getByText('项目默认演员 · 张晨 · ' + usual.id).scrollIntoViewIfNeeded()
  await page.screenshot({ path: output + '/actors.png' })
  await page.setViewportSize({ width: 390, height: 844 })
  await dialog.getByText(/共 1 张，费用按提供方计费/).scrollIntoViewIfNeeded()
  await page.screenshot({ path: output + '/narrow.png' })
  await dialog.getByRole('button', { name: '取消', exact: true }).click()
  await dialog.waitFor({ state: 'hidden' })
  await page.setViewportSize({ width: 1440, height: 900 })
  assert.deepEqual((await send(controls)).media_calls, before.media_calls)
  await button('生成新造型').click()
  await button('移除参考：张晨').waitFor()
  await button('预览提示词').click()
  const old = await prompt.inputValue()
  const character = studio + '/entities/character/' + role
  await send(character, { description: '金色袖扣', expected_settings: { description: (await read(character)).description } }, 'PATCH')
  const submit = async () => {
    const response = page.waitForResponse(r => r.url().endsWith('/' + empty.id + '/tasks'))
    await generate.click()
    return response
  }
  const rejected = await submit()
  assert.equal(rejected.status(), 409, await rejected.text())
  assert.deepEqual((await send(controls)).media_calls, before.media_calls)
  await dialog.getByRole('button', { name: '取消', exact: true }).click()
  await dialog.waitFor({ state: 'hidden' })
  await button('生成新造型').click()
  await button('移除参考：张晨').waitFor()
  await button('添加参考图片').click()
  await page.getByRole('menuitem', { name: '选择参考服装' }).click()
  await button('上传参考图').waitFor()
  const upload = page.waitForResponse(r => r.url().includes('/files/upload'))
  const buffer = bytes.get(side.file_id)
  await page.locator('.resource-reference-page input[type=file]').setInputFiles({ name: 'coat.png', mimeType: 'image/png', buffer })
  const uploaded = (await (await upload).json()).data.id
  await button('应用参考').click()
  await button('前移 2').click()
  await page.getByLabel('本次附加要求').fill('蓝色背景')
  if (recover) {
    const { checkOutputs } = await import('./plan-recover-outputs.mjs')
    return checkOutputs({ page, api, studio, read, send, output, button, first, looks, controls, empty,
      generate, project, open, uploaded, before, dialog })
  }
  const preview = page.waitForResponse(r => r.url().endsWith('/generation-prompts/assets/draft/render'))
  await button('预览提示词').click()
  await prompt.waitFor()
  await page.getByText('生成参数', { exact: true }).first().click()
  const final = await prompt.inputValue()
  const rendered = (await (await preview).json()).data
  console.log(JSON.stringify({ rendered }))
  assert.equal(final, rendered.execution_prompt)
  assert.match(final, /图 1：服装参考/)
  assert.match(final, /图 2：身份参考/)
  assert.match(final, /金色袖扣/)
  assert.match(final, /蓝色背景/)
  await page.screenshot({ path: output + '/preview.png' })
  if (stop) {
    const { checkStops } = await import('./plan-stop-look.mjs')
    return checkStops({ page, api, studio, read, send, output, button, first, looks, controls,
      preview: (await preview).request().postDataJSON(), empty, submit, final, project_id, url, open, rendered, main, uploaded })
  }
  let input, receipt
  if (replay) {
    const recovered = await replay.generate({ generate, controls, first, api, looks, send, before })
    if (!recovered) return
    input = recovered.data
    receipt = recovered.receipt
  } else {
    const response = await submit()
    assert.ok(response.ok(), await response.text())
    input = response.request().postDataJSON()
    receipt = (await response.json()).data
    await page.getByText('生成成功', { exact: true }).first().waitFor({ timeout: 30000 })
  }
  console.log(JSON.stringify({ old, final, input, receipt }))
  const fresh = await read(looks + '?include_pending=true')
  const look = fresh.find(row => row.id === empty.id)
  const result = await read(api + '/api/v1/film/tasks/' + receipt.task_id + '/result')
  console.log(JSON.stringify({ look, result }))
  assert.equal(result.status, 'succeeded')
  assert.equal(result.outputs[0].delivery_status, 'published')
  assert.equal(look.images.length, 1)
  assert.equal(look.tasks.length, 1)
  const [task] = look.tasks
  const [image] = look.images
  assert.equal(result.outputs[0].file_id, image.file_id)
  assert.equal(task.task_id, receipt.task_id)
  assert.equal(task.delivery_status, 'published')
  assert.equal(task.archived_file_id, image.file_id)
  assert.deepEqual((await read(studio + '/files/' + image.file_id)).plan_locations, [])
  assert.equal(task.generation.file_id, image.file_id)
  assert.deepEqual(task.generation.references, result.look_basis.references)
  assert.equal(result.look_basis.execution_prompt, final)
  assert.equal(result.look_basis.actual_actor.id, usual.id)
  assert.equal(result.look_basis.character_id, role)
  assert.equal(result.look_basis.look_id, empty.id)
  assert.equal(result.look_basis.count, 1)
  assert.deepEqual(result.look_basis.reference_file_ids, [uploaded, main.file_id])
  assert.equal(image.actual_actor.id, usual.id)
  assert.deepEqual(input.references.map(row => [row.file_id, row.role]), [[uploaded, 'costume'], [main.file_id, 'identity']])
  assert.deepEqual(task.generation.references.map(row => [row.file_id, row.role]), input.references.map(row => [row.file_id, row.role]))
  assert.equal(input.expected_render_id, rendered.render_id)
  assert.equal(input.actual_actor_id, usual.id)
  assert.equal(input.model_id, 'story-image-model')
  assert.equal(task.generation.execution_prompt, final)
  const calls = (await send(controls)).media_calls.slice(before.media_calls.length)
  assert.equal(calls.length, 1)
  const { body } = calls[0]
  assert.equal(body.prompt, final)
  assert.equal(body.model, 'gpt-image-1')
  assert.equal(body.n, 1)
  assert.equal(body.images.length, 2)
  for (const [index, original] of [buffer, bytes.get(main.file_id)].entries()) {
    assert.deepEqual(Buffer.from(body.images[index].image_url.split(',')[1], 'base64'), original)
  }
  assert.deepEqual(await read(first.target), first.plan)
  assert.equal(fresh.length, 2)
  assert.deepEqual(fresh.find(row => row.id !== look.id).tasks ?? [], [])
  await page.goto('about:blank')
  await page.goto(project + '?tab=chapters&canvases=' + first.plan.chapter_id)
  await button(first.plan.name).click()
  const claim = button('接管方案')
  const enabled = page.locator('button[aria-label^="选用定妆照"]:enabled')
  await claim.or(enabled).first().waitFor()
  if (await claim.isVisible()) await claim.click()
  await open()
  await page.getByRole('radio', { name: /深海/ }).check()
  await page.getByLabel('参考用途').fill('海报造型')
  if (replay) return replay.apply({ first, studio, image, controls, send, before, preparation, looks })
  const saved = page.waitForResponse(r => r.request().method() === 'PUT' && r.url() === first.target)
  await button('保留此图用于当前选角').click()
  const plan = (await (await saved).json()).data
  assert.deepEqual(await read(first.target), plan)
  assert.equal(plan.production_objects.flatMap(row => row.uses).find(row => row.look_photo).look_photo.file_id, image.file_id)
  const file = await read(studio + '/files/' + image.file_id)
  assert.deepEqual(file.plan_locations.map(row => row.plan_id), [plan.id])
  console.log(JSON.stringify({ plan, file }))
  await button('返回画布列表').click()
  await button(plan.name).click()
  await page.getByText(/海报造型/).first().waitFor({ state: 'attached' })
  await page.screenshot({ path: output + '/adopted.png' })
  if (process.argv.includes('--trace')) {
    await open()
    await button('查看选图依据').click()
    const basis = page.getByRole('dialog', { name: /选图依据/ })
    await basis.getByRole('button', { name: '查看资料 · 张晨' }).first().waitFor()
    await basis.getByRole('button', { name: '生成参数与提示词' }).click()
    const taskDialog = page.getByRole('dialog', { name: '任务结果' })
    await taskDialog.getByText(final, { exact: true }).first().waitFor()
    await page.screenshot({ path: output + '/task.png' })
    await page.keyboard.press('Escape')
    await taskDialog.waitFor({ state: 'hidden' })
    await button('返回选图').click()
    assert.equal(await page.getByLabel('参考用途').inputValue(), '海报造型')
    assert.deepEqual(await read(first.target), plan)
  }
  await page.goto(project + '?tab=roles')
  await button('青年林渡').click()
  await button('定妆照').click()
  await button('深海').and(page.locator('button[aria-pressed]')).click()
  await page.locator('img[src*="' + image.file_id + '"]').first().evaluate(img => img.decode())
  await page.screenshot({ path: output + '/project.png' })
  const after = await send(controls)
  assert.deepEqual(after.media_calls.slice(before.media_calls.length), calls)
  assert.deepEqual(after.analysis_calls, before.analysis_calls)
  assert.deepEqual(after.calls, before.calls)
}
