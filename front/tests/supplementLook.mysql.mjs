import { actorPhotos } from './lookActorPhotos.mjs'
import { selectImage, assignActor } from './lookConfirmations.mjs'
import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await storyRuntime({
  env: { PORTRAIT_BROWSER_FIXTURE: '1', CHAPTER_IDENTITY_TEST: '1' },
  prefix: 's05a4_t30-', port: 25302, apiPort: 25303,
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const { bytes, photo, picture } = actorPhotos(page, studio, send)
  const project = () => send(studio + '/projects', {
    id: crypto.randomUUID(), name: crypto.randomUUID(), style: '真人都市',
  })
  const { id } = await project()
  const entities = studio + '/entities/'
  const actors = entities + 'actor'
  const create = (name, project_id) => send(actors, { id: crypto.randomUUID(), name, project_id })
  const original = await create('江涛', id)
  const replacement = await create('张晨', id)
  const green = await photo(original, 'green', 'FRONT')
  const blue = await photo(replacement, 'blue', 'FRONT')
  const role = await send(entities + 'character', { id: crypto.randomUUID(), project_id: id,
    name: '林渡', description: '巡夜人', default_actor_id: original.id })
  const entity = entities + 'character/' + role.id
  const looks = entity + '/looks'
  const upload = async (color, view_angle) => {
    const file = await picture(view_angle, color)
    const response = await page.request.post(looks + '/uploads', { multipart: { file } })
    assert.ok(response.ok(), await response.text())
    return { upload_id: (await response.json()).data, view_angle, actual_actor_id: original.id }
  }
  const save = (name, images) => send(looks + '/confirm-uploads', { name, images, request_id: crypto.randomUUID() })
  // 单图建套可保留历史右侧角度，追加正面后再明确主图。
  const added = await page.request.post(looks, { multipart: {
    name: '工装', request_id: crypto.randomUUID(), view_angle: 'RIGHT', file: await picture('右侧', 'pink'),
  } })
  assert.ok(added.ok(), await added.text())
  const right = (await added.json()).data
  const url = looks + '/' + right.id
  await send(url + '/images/' + right.images[0].id + '/actor', { actor_id: original.id }, 'PUT')
  const front = await upload('cyan', 'FRONT')
  await send(url + '/uploads', { images: [front] })
  const work = await selectImage(send, url, front.upload_id, 'primary')
  const dinner = await save('晚宴', [await upload('gold', 'FRONT')])
  const borrower = await send(entities + 'character', { id: crypto.randomUUID(), project_id: id, name: '叶青' })
  const borrowed = entities + 'character/' + borrower.id + '/looks/borrowed'
  const chosen = right.images[0]
  await send(borrowed, { source_character_id: role.id, look_id: work.id, image_id: chosen.id,
    file_id: chosen.file_id, purpose: '袖口细节' })
  const fixed = await send(borrowed)
  assert.equal(fixed[0].file_id, chosen.file_id)
  await assignActor(send, entity, replacement.id)
  const missingActor = await page.request.post(url + '/tasks', { data: {
    request_id: crypto.randomUUID(), model_id: 'story-image-model', view_angle: 'LEFT',
  } })
  assert.equal(missingActor.status(), 422, await missingActor.text())
  const previewRequest = {
    asset_type: 'character', look_id: work.id, actual_actor_id: null, model_id: 'story-image-model', view_angle: 'LEFT',
    resource: { id: role.id, name: role.name, project_id: id, description: role.description,
      references: [{ file_id: green.file_id, role: 'identity' }] },
  }
  const render = studio + '/generation-prompts/assets/draft/render'
  const omitted = await send(render, previewRequest)
  assert.deepEqual(omitted.recommended_media.references, [])
  const preview = await send(render, {
    ...previewRequest,
    references: [{ file_id: chosen.file_id, role: 'design' }],
  })
  assert.deepEqual(preview.recommended_media.references.map(item => item.file_id), [chosen.file_id])
  const submit = { model_id: 'story-image-model', view_angle: 'LEFT', expected_render_id: preview.render_id,
    references: [{ file_id: chosen.file_id, role: 'design' }] }
  for (const change of [
    { actual_actor_id: replacement.id },
    { actual_actor_id: null, supplement_sources: [{ image_id: chosen.id, actor_id: original.id }] },
  ]) {
    const stale = await page.request.post(url + '/tasks', { data: { ...submit, ...change, request_id: crypto.randomUUID() } })
    assert.equal(stale.status(), 409, await stale.text())
  }
  assert.deepEqual((await send(controls)).media_calls, [])
  assert.deepEqual((await send(controls)).calls, [])
  assert.ok((await send(looks + '?include_pending=true')).every(row => !row.tasks.length))
  const button = name => page.getByRole('button', { name, exact: true })
  page.setDefaultTimeout(15000)
  page.setDefaultNavigationTimeout(90000)
  await page.goto(origin + '/projects/' + id + '?tab=roles')
  await button(role.name).click()
  await button('定妆照').click()
  await page.locator('button[aria-pressed]').getByText('工装', { exact: true }).click()
  await button('生成定妆照').click()
  await button('本次演员 · 江涛').waitFor()
  await page.getByText('沿用整套演员 · 当前选角为张晨', { exact: true }).waitFor()
  await button('移除参考：江涛').waitFor()
  const angles = page.getByRole('group', { name: '本次生成角度' })
  await angles.getByText('侧面', { exact: true }).click()
  await angles.getByText('正面', { exact: true }).click()
  const generate = async (name, actor, image, angle, index) => {
    await button('本次演员 · ' + actor.name).waitFor()
    await button('移除参考：' + actor.name).waitFor()
    await page.getByLabel('本次附加要求').fill('保留银扣')
    await button('预览提示词').click()
    const prompt = await page.getByLabel('最终提示词').inputValue()
    for (const part of [name, '巡夜人', '保留银扣']) assert.ok(prompt.includes(part), prompt)
    assert.equal((await send(controls)).media_calls.length, index)
    const pending = page.waitForResponse(r => r.url().includes(role.id + '/looks/') && r.url().endsWith('/tasks'))
    await button('生成').last().click()
    const accepted = await pending
    assert.ok(accepted.ok(), await accepted.text())
    const input = accepted.request().postDataJSON()
    const refs = [{ file_id: image.file_id, source_kind: 'actor', source_id: actor.id,
      source_image_id: image.id, role: 'identity', view_angle: 'FRONT' }]
    assert.deepEqual(input.references, refs)
    assert.equal(input.actual_actor_id, actor.id)
    assert.equal(input.model_id, 'story-image-model')
    assert.equal(input.view_angle, angle)
    const task = (await accepted.json()).data.task_id
    await page.getByText('生成成功', { exact: true }).first().waitFor({ timeout: 30000 })
    if (name === '工装') {
      await button('生成定妆照').click()
      assert.equal(await page.getByLabel('本次附加要求').inputValue(), '')
      await button('移除参考：江涛').waitFor()
    }
    await page.reload()
    await button(role.name).click()
    await button('定妆照').click()
    const rows = await send(looks + '?include_pending=true')
    const target = rows.find(row => row.name === name)
    assert.ok(accepted.url().endsWith('/' + target.id + '/tasks'))
    assert.equal(target.tasks.length, 1)
    const [job] = target.tasks
    assert.equal(job.task_id, task)
    assert.equal(job.view_angle, angle)
    assert.equal(job.delivery_status, 'published')
    const record = job.generation
    assert.deepEqual(record.references, refs)
    assert.equal(record.execution_prompt, prompt)
    const member = target.images.find(row => row.view_angle === angle)
    assert.equal(member.file_id, record.file_id)
    assert.deepEqual(member.actual_actor, record.actual_actor)
    assert.equal(member.actual_actor.id, actor.id)
    assert.equal((await send(entity)).default_actor_id, replacement.id)
    const { media_calls, calls } = await send(controls)
    assert.deepEqual(calls, [])
    assert.equal(media_calls.length, index + 1)
    const { body } = media_calls[index]
    assert.equal(body.prompt, prompt)
    assert.equal(body.model, record.model_name)
    assert.equal(body.model, 'gpt-image-1')
    assert.equal(body.n, 1)
    assert.equal(body.images.length, 1)
    assert.ok(Buffer.from(body.images[0].image_url.split(',')[1], 'base64').equals(bytes.get(image.file_id)))
    process.stdout.write(JSON.stringify({ input, prompt, body, rows, fixed }) + '\n')
    assert.deepEqual(await send(borrowed), fixed)
    assert.equal(rows.length, index + 2)
    assert.deepEqual(rows.find(row => row.id === dinner.id).images, dinner.images)
    return rows.find(row => row.id === work.id)
  }
  const updated = await generate('工装', original, green, 'LEFT', 0)
  assert.equal(updated.images.length, 3)
  for (const old of work.images) assert.deepEqual(updated.images.find(row => row.id === old.id), old)
  assert.ok(updated.images.every(row => row.actual_actor.id === original.id))
  await button('生成新套').click()
  await page.getByLabel('新套名称').fill('雨夜')
  await button('保存并配置生成').click()
  assert.deepEqual(await generate('雨夜', replacement, blue, 'FRONT', 1), updated)
  // 同一单人套连续补图。首次明确选择长期参考及借图，第二次不能带回。
  const lasting = { file_id: blue.file_id, role: 'identity', source_kind: 'actor', source_id: replacement.id,
    source_image_id: blue.id, view_angle: 'FRONT' }
  await send(entity, { expected_references: [], references: [lasting] }, 'PATCH')
  const loanFile = await picture('衣领', 'silver')
  const loanResponse = await page.request.post(entities + 'character/' + borrower.id + '/looks', { multipart: {
    name: '披风', request_id: crypto.randomUUID(), view_angle: 'FRONT', file: loanFile,
  } })
  assert.ok(loanResponse.ok(), await loanResponse.text())
  const loan = (await loanResponse.json()).data
  const collar = loan.images[0]
  await send(looks + '/borrowed', { source_character_id: borrower.id, look_id: loan.id, image_id: collar.id,
    file_id: collar.file_id, purpose: '领口走线' })
  await page.reload()
  await button(role.name).click()
  await button('定妆照').click()
  await page.locator('button[aria-pressed]').getByText('工装', { exact: true }).click()
  const history = page.getByText('生成成功', { exact: true })
  const reference = page.getByRole('checkbox', { name: /张晨|长期参考/ })
  const loanBox = page.getByRole('checkbox', { name: /领口走线/ })
  await button('生成定妆照').click()
  await button('移除参考：江涛').waitFor()
  await reference.check()
  await loanBox.check()
  await page.getByLabel('本次角色要求').fill('取消后不再带入')
  await button('取消').last().click()
  await button('定妆照').click()
  await page.locator('button[aria-pressed]').getByText('工装', { exact: true }).click()
  for (const initial of [true, false]) {
    await button('生成定妆照').click()
    await button('移除参考：江涛').waitFor()
    assert.equal(await page.getByLabel('本次角色要求').inputValue(), '')
    assert.equal(await reference.isChecked(), false)
    assert.equal(await loanBox.isChecked(), false)
    if (initial) {
      await reference.check()
      await loanBox.check()
      await page.getByLabel('本次角色要求').fill('仅本次使用')
    }
    await button('预览提示词').click()
    const prompt = await page.getByLabel('最终提示词').inputValue()
    assert.equal((await send(controls)).media_calls.length, initial ? 2 : 3)
    assert.equal((await send(looks + '?include_pending=true')).find(row => row.id === work.id).tasks.length, initial ? 1 : 2)
    const receipt = page.waitForResponse(r => r.url().endsWith('/' + work.id + '/tasks'))
    await button('生成').last().click()
    const accepted = await receipt
    assert.ok(accepted.ok(), await accepted.text())
    await history.nth(initial ? 1 : 2).waitFor({ timeout: 30000 })
    const input = accepted.request().postDataJSON()
    const { body } = (await send(controls)).media_calls.at(-1)
    assert.equal(body.prompt, prompt)
    assert.deepEqual((await send(controls)).calls, [])
    if (initial) assert.deepEqual(Buffer.from(body.images[2].image_url.split(',')[1], 'base64'), loanFile.buffer)
    const expected = initial ? [green.file_id, blue.file_id, collar.file_id] : [green.file_id]
    assert.deepEqual(input.references.map(item => item.file_id), expected)
    assert.equal(body.images.length, expected.length)
    assert.equal(body.prompt.includes('领口走线'), initial)
    assert.equal(body.prompt.includes('仅本次使用'), initial)
    process.stdout.write(JSON.stringify({ input, body }) + '\n')
  }
} finally { await cleanup() }
