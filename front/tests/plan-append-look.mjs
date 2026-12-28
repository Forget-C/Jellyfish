import assert from 'node:assert/strict'
import { assignActor, editLook } from './lookConfirmations.mjs'
import { actorPhotos } from './lookActorPhotos.mjs'

export async function checkAppend({ race, twin, switchCast, late, page, api, studio, read, send, device, output, button, first, role, usual, candidate, looks, controls, photo, url }) {
  const character = studio + '/entities/character/' + role
  await assignActor(send, character, candidate.id)
  const { picture, photo: portrait } = actorPhotos(await device(), studio, send)
  await portrait(usual, 'purple', 'FRONT')
  const stage = async (color, actor, view_angle = 'FRONT') => {
    const file = await picture(color, color)
    const response = await page.request.post(looks + '/uploads', { multipart: { file } })
    assert.ok(response.ok(), await response.text())
    return { upload_id: (await response.json()).data, view_angle, actual_actor_id: actor.id }
  }
  const save = (name, images) => send(looks + '/confirm-uploads', { name, images, request_id: crypto.randomUUID() })
  const old = await save('工装', [await stage('green', candidate), await stage('orange', candidate, 'LEFT')])
  if (race) Object.assign(old, await send(looks + '/' + old.id + '/uploads', { images: [await stage('pink', candidate, 'LEFT')] }))
  if (switchCast) {
    await editLook(send, looks + '/' + old.id, { description: '巡夜工装', costume: '夹克', props: '眼镜', hair_makeup: '短发' })
    if (!(await read(looks)).some(row => row.name === '试妆')) await save('试妆', [await stage('gold', {})])
  }
  const mixed = await save('多人', [await stage('blue', candidate), await stage('red', usual)])
  assert.equal((await read(character)).default_actor_id, candidate.id)
  const open = () => button(/选用定妆照.*林渡/).first().click()
  await open()
  await page.getByRole('radio', { name: /工装.*正面/ }).check()
  await page.getByLabel('参考用途').fill('旧工装')
  const saved = page.waitForResponse(r => r.request().method() === 'PUT' && r.url() === first.target)
  await button('保存到本次出镜').click()
  const fixed = await saved
  let plan = (await fixed.json()).data
  await assignActor(send, character, usual.id)
  assert.equal((await read(character)).default_actor_id, usual.id)
  assert.deepEqual(await read(first.target), plan)
  let actorName = candidate.name
  if (!late && !switchCast) {
    const actor = studio + '/entities/actor/' + candidate.id
    const renamed = await send(actor, { name: '江涛甲', expected_settings: { name: candidate.name } }, 'PATCH')
    actorName = renamed.name
    assert.equal(renamed.id, candidate.id)
    assert.equal(actorName, '江涛甲')
    assert.equal((await read(actor)).name, '江涛甲')
    assert.deepEqual(await read(first.target), plan)
    const current = await read(looks)
    for (const look of [old, mixed]) {
      assert.deepEqual(current.find(row => row.id === look.id).images, look.images)
    }
    console.log(JSON.stringify({ renamed, old, mixed }))
  }
  if (switchCast) plan = await switchCast(plan)
  console.log(JSON.stringify({ plan }))
  await open()
  page.setDefaultTimeout(7000)
  const append = name => page.locator('section.mb-3')
    .filter({ has: page.getByText(name, { exact: true }).and(page.locator('strong')) })
    .getByRole('button', { name: '原套补图', exact: true }).click()
  await append(old.name)
  const dialog = page.locator('.asset-generation-dialog')
  const generate = dialog.getByRole('button', { name: '生成', exact: true })
  await button('本次演员 · ' + actorName).waitFor()
  await button('移除参考：' + actorName).waitFor()
  const angles = page.getByRole('group', { name: '本次生成角度' })
  await angles.getByText('侧面', { exact: true }).click()
  await angles.getByText('正面', { exact: true }).click()
  await page.screenshot({ path: output + '/old.png' })
  const list = () => read(looks + '?include_pending=true')
  const initialCalls = (await send(controls)).media_calls.length
  const submit = async (target, ref, basisRole, actor, angle) => {
    const before = await list()
    const count = (await send(controls)).media_calls.length
    const preview = page.waitForResponse(r => r.url().endsWith('/generation-prompts/assets/draft/render'))
    await button('预览提示词').click()
    const rendered = (await (await preview).json()).data
    const prompt = await page.getByLabel('最终提示词').inputValue()
    assert.equal(prompt, rendered.execution_prompt)
    await page.screenshot({ path: output + '/' + target.name + '.png' })
    const pending = page.waitForResponse(r => r.url().endsWith('/' + target.id + '/tasks'))
    if (late || race) await send(controls, { media_hold: true })
    await generate.click()
    const response = await pending
    assert.ok(response.ok(), await response.text())
    const input = response.request().postDataJSON()
    const { task_id } = (await response.json()).data
    if (race) {
      const { interleave } = await import('./plan-cast-race.mjs')
      plan = await interleave({ page, send, read, controls, count, prompt, fixed, plan, character, usual, twin, candidate, looks, target, device })
    }
    if (late) {
      const { changeDuringDelivery } = await import('./plan-late-look.mjs')
      plan = await changeDuringDelivery({ submission: response, device, page, api, studio, send, read, plan, controls, count, task_id, first, candidate, usual, portrait, url, open, button, output, prompt })
    } else await page.getByText('生成成功', { exact: true }).first().waitFor({ timeout: 30000 })
    const fresh = await list()
    const look = fresh.find(row => row.id === target.id)
    const result = await read(api + '/api/v1/film/tasks/' + task_id + '/result')
    console.log(JSON.stringify({ before, fresh, result, input, rendered }))
    const basis = result.look_basis
    assert.equal(input.expected_render_id, rendered.render_id)
    assert.equal(input.actual_actor_id, actor ?? null)
    assert.equal(basis.action, 'append')
    assert.equal(basis.view_angle, angle)
    const originalImage = target.images.find(row => row.file_id === ref)
    assert.deepEqual(basis.supplement_sources, originalImage ? [{ image_id: originalImage.id, actor_id: actor ?? null }] : [])
    assert.equal(basis.look_id, target.id)
    assert.equal(basis.actual_actor?.id, actor)
    assert.equal(basis.execution_prompt, prompt)
    assert.deepEqual(basis.references.map(row => [row.file_id, row.role]), [[ref, basisRole]])
    assert.equal(result.status, 'succeeded')
    assert.equal(result.outputs[0].delivery_status, 'published')
    const image = look.images.find(row => row.file_id === result.outputs[0].file_id)
    if (race) {
      assert.equal(image.is_primary, false)
      assert.equal(image.is_view_default, false)
      assert.equal(new Set(look.images.map(row => row.file_id)).size, look.images.length)
    }
    assert.equal(image.view_angle, angle)
    assert.equal(image.actual_actor?.id, actor)
    assert.equal(look.tasks.find(row => row.task_id === task_id).archived_file_id, image.file_id)
    assert.equal(look.images.length, target.images.length + 1)
    for (const row of target.images) assert.deepEqual(look.images.find(item => item.id === row.id), row)
    for (const row of before.filter(item => item.id !== target.id)) assert.deepEqual(fresh.find(item => item.id === row.id), row)
    assert.deepEqual(await read(first.target), plan)
    const { media_calls } = await send(controls)
    assert.equal(media_calls.length, count + 1)
    const { body } = media_calls.at(-1)
    assert.equal(body.prompt, prompt)
    assert.equal(body.images.length, 1)
    const original = await page.request.get(studio + '/files/' + ref + '/download')
    assert.deepEqual(Buffer.from(body.images[0].image_url.split(',')[1], 'base64'), await original.body())
    await page.goto('about:blank')
    await page.goto(url)
    await button(plan.name).click()
    const claim = button('接管方案')
    const enabled = page.locator('button[aria-label^="选用定妆照"]:enabled')
    await claim.or(enabled).first().waitFor()
    if (await claim.isVisible()) await claim.click()
    if (race) {
      await page.getByText('项目默认演员 · ' + twin.name + ' · ' + twin.id).first().waitFor()
      for (const [scope, actor] of [['本场选角', plan.production_objects.flatMap(o => o.uses).find(u => u.scene_cast).scene_cast],
        ['本次动作选角', plan.production_objects.flatMap(o => o.uses).find(u => u.action_cast).action_cast]]) {
        await page.getByText(scope + ' · ' + actor.character_name + ' · ' + actor.actor_name + ' · ' + actor.actor_id).first().waitFor()
      }
      await page.screenshot({ path: output + '/cast.png' })
    }
    await open()
    await page.locator('figure img[src*="' + image.file_id + '"]').first().evaluate(img => img.decode())
    const changed = late && ['select', 'takeover', 'member'].includes(process.env.LATE_CASE)
    const selected = changed
      ? page.locator('figure').filter({ hasText: '多人' }).filter({ hasText: candidate.id }).getByRole('radio')
      : page.getByRole('radio', { name: /工装.*正面/ })
    assert.ok(await selected.isChecked())
    if (race) {
      await page.screenshot({ path: output + '/returned.png' })
      assert.equal((await send(response.url(), input)).task_id, task_id)
      assert.deepEqual(await list(), fresh)
      assert.equal((await send(controls)).media_calls.length, count + 1)
      assert.equal(result.outputs.length, 1)
      assert.ok((await page.request.get(studio + '/files/' + image.file_id + '/download')).ok())
    }
    if (late) {
      await page.screenshot({ path: output + '/returned.png' })
      assert.equal(basis.character_id, role)
      const charges = (await send(controls)).image_charges
      assert.equal(charges.length, count + 1)
      assert.equal(charges.at(-1).images, 1)
      const delivery = await send(response.url() + '/' + task_id + '/delivery?file_id=' + image.file_id, {})
      console.log(JSON.stringify({ delivery, charges }))
      assert.equal(delivery.file_id, image.file_id)
      assert.equal(delivery.delivery_status, 'published')
      const replay = await send(response.url(), input)
      assert.equal(replay.task_id, task_id)
      assert.deepEqual(await list(), fresh)
      assert.deepEqual(await read(first.target), plan)
      const after = await send(controls)
      assert.equal(after.media_calls.length, count + 1)
      assert.deepEqual(after.image_charges, charges)
      const reread = await read(api + '/api/v1/film/tasks/' + task_id + '/result')
      assert.deepEqual(reread.usage, result.usage)
      assert.deepEqual(reread.outputs, result.outputs)
    }
  }
  await submit(old, photo.file, 'identity', candidate.id, 'LEFT')
  if (late || race) return
  const source = label => dialog.getByRole('checkbox', { name: '补图来源 · ' + label })
  await page.setViewportSize({ width: 390, height: 844 })
  await append(mixed.name)
  await button('本次演员 · 未选角').waitFor()
  const warning = dialog.getByText('请选择补图来源或明确本次演员')
  await warning.waitFor()
  await source(candidate.name).check()
  await source('张晨').check()
  await warning.waitFor()
  assert.ok(await generate.isDisabled())
  await warning.scrollIntoViewIfNeeded()
  await page.screenshot({ path: output + '/narrow.png' })
  await source('张晨').uncheck()
  await button('本次演员 · ' + actorName).waitFor()
  await submit(mixed, mixed.images.find(row => row.actual_actor.id === candidate.id).file_id, 'design', candidate.id, 'FRONT')
  const unknown = (await list()).find(row => row.name === '试妆')
  await append(unknown.name)
  await source('实际演员未记录').check()
  await warning.waitFor()
  await button('本次演员 · 未选角').waitFor()
  assert.ok(await generate.isDisabled())
  await button('本次留空').click()
  await submit(unknown, unknown.images[0].file_id, 'design', undefined, 'FRONT')
  assert.equal((await read(character)).default_actor_id, usual.id)
  assert.equal((await send(controls)).media_calls.length, initialCalls + 3)
}
