import { assignActor } from './lookConfirmations.mjs'
import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await storyRuntime({
  env: { PORTRAIT_BROWSER_FIXTURE: '1', CHAPTER_IDENTITY_TEST: '1' },
  prefix: 's05a4_t32-', port: 25322, apiPort: 25323,
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const bytes = new Map()
  const project = () => send(studio + '/projects', {
    id: crypto.randomUUID(), name: crypto.randomUUID(), style: '真人都市',
  })
  const { id } = await project()
  const entities = studio + '/entities/'
  const picture = async (name, color) => {
    await page.setContent(`<body style="background:${color};font-size:40px">${name}</body>`)
    return { name: name + '.png', mimeType: 'image/png', buffer: await page.screenshot({ clip: { x: 0, y: 0, width: 300, height: 200 } }) }
  }
  const actors = entities + 'actor'
  const create = (name, project_id) => send(actors, { id: crypto.randomUUID(), name, project_id })
  const original = await create('江涛', id)
  const replacement = await create('张晨', id)
  const role = await send(entities + 'character', { id: crypto.randomUUID(), project_id: id,
    name: '林渡', description: '巡夜人', default_actor_id: original.id })
  const entity = entities + 'character/' + role.id
  const looks = entity + '/looks'
  const upload = async (color, view_angle) => {
    const file = await picture(view_angle, color)

    const response = await page.request.post(looks + '/uploads', { multipart: { file } })
    assert.ok(response.ok(), await response.text())
    const upload_id = (await response.json()).data
    bytes.set(upload_id, file.buffer)
    return { upload_id, view_angle, actual_actor_id: original.id }
  }
  const save = (name, images) => send(looks + '/confirm-uploads', { name, images, request_id: crypto.randomUUID() })
  // 单图建套可保留历史右侧角度，追加正面后再明确主图。
  const pink = await picture('右侧', 'pink')
  const added = await page.request.post(looks, { multipart: {
    name: '工装', request_id: crypto.randomUUID(), view_angle: 'RIGHT', file: pink,
  } })
  assert.ok(added.ok(), await added.text())
  const right = (await added.json()).data
  bytes.set(right.images[0].file_id, pink.buffer)
  const url = looks + '/' + right.id
  await send(url + '/images/' + right.images[0].id + '/actor', { actor_id: original.id }, 'PUT')
  const front = await upload('cyan', 'FRONT')
  const alternate = await upload('purple', 'FRONT')
  const unknown = await upload('orange', 'LEFT')
  delete unknown.actual_actor_id
  await send(url + '/uploads', { images: [front, alternate, unknown] })
  await send(url + '/images/' + front.upload_id + '/selection/primary', {}, 'PUT')
  const work = await send(url + '/images/' + front.upload_id + '/selection/view-default', {}, 'PUT')
  const dinner = await save('晚宴', [await upload('gold', 'FRONT')])
  const borrower = await send(entities + 'character', { id: crypto.randomUUID(), project_id: id, name: '叶青' })
  const borrowed = entities + 'character/' + borrower.id + '/looks/borrowed'
  const chosen = right.images[0]
  await send(borrowed, { source_character_id: role.id, look_id: work.id, image_id: chosen.id,
    file_id: chosen.file_id, purpose: '袖口细节' })
  const fixed = await send(borrowed)
  assert.equal(fixed[0].file_id, chosen.file_id)
  await assignActor(send, entity, replacement.id)
  const button = name => page.getByRole('button', { name, exact: true })
  page.setDefaultTimeout(10000)
  await page.goto(origin + '/projects/' + id + '?tab=roles')
  await button(role.name).click()
  await button('定妆照').click()
  await page.locator('button[aria-pressed]').getByText('工装', { exact: true }).click()
  const edit = async (source, label, file, index) => {
    const group = page.getByRole('group').filter({ has: page.locator('img[src*="' + source.file_id + '"]') })
    await group.getByRole('button', { name: '局部修改', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: '局部修改图片' })
    await dialog.locator('img[src*="' + source.file_id + '"]').waitFor()
    await dialog.getByText(label, { exact: true }).waitFor()
    await dialog.getByText(source.actual_actor ? '实际演员 · 江涛' : '实际演员未记录', { exact: true }).waitFor()
    assert.equal(await dialog.getByRole('button', { name: /本次演员/ }).count(), 0)
    await page.getByLabel('修改要求').fill('右肩加银扣')
    await page.getByLabel('保持内容').fill('保留袖口')
    await button('预览提示词').click()
    const prompt = await page.getByLabel('最终提示词').inputValue()
    for (const text of ['右肩加银扣', '保留袖口']) assert.ok(prompt.includes(text), prompt)
    const tasks = url + '/tasks'
    const pending = page.waitForResponse(r => r.url().endsWith(work.id + '/tasks'))
    let before = (await send(looks)).find(row => row.id === work.id)
    await send(controls, { media_hold: !index })
    await button('生成').last().click()
    const accepted = await pending
    assert.ok(accepted.ok(), await accepted.text())
    const input = accepted.request().postDataJSON()
    assert.equal(input.look_image_id, source.id)
    assert.equal(input.actual_actor_id, source.actual_actor?.id ?? null)
    assert.equal(input.view_angle, source.view_angle)
    assert.equal(input.model_id, 'story-image-model')
    assert.deepEqual(input.references, [{ file_id: source.file_id, role: 'design' }])
    const task = (await accepted.json()).data.task_id
    for (let i = 0; i < 200 && (await send(controls)).media_calls.length <= index; i++) await page.waitForTimeout(100)
    const runtime = await send(controls)
    assert.equal(runtime.media_calls.length, index + 1)
    const { body } = runtime.media_calls[index]
    assert.equal(body.prompt, prompt)
    assert.equal(body.model, 'gpt-image-1')
    assert.equal(body.n, 1)
    assert.equal(body.images.length, 1)
    assert.deepEqual(Buffer.from(body.images[0].image_url.split(',')[1], 'base64'), file)
    if (!index) {
      await page.locator('button[aria-pressed]').getByText('晚宴', { exact: true }).click()
      assert.ok(before.images.find(row => row.id === front.upload_id).is_view_default)
      assert.match(prompt, /巡夜人/)
      assert.match(prompt, /右侧面/)
      before = await send(url + '/images/' + alternate.upload_id + '/selection/view-default', {}, 'PUT')
      assert.ok(before.images.find(row => row.id === alternate.upload_id).is_view_default)
      await send(entity, { description: '夜班交接', expected_settings: { description: '巡夜人' } }, 'PATCH')
    }
    await send(controls, { media_hold: false })
    for (let i = 0; i < 100; i++) {
      const rows = await send(looks + '?include_pending=true')
      if (rows.find(row => row.id === work.id).tasks.find(job => job.task_id === task)?.status === 'succeeded') break
      await page.waitForTimeout(200)
    }
    const forged = await page.request.post(tasks, { data: {
      ...input, actual_actor_id: replacement.id, request_id: crypto.randomUUID(),
    } })
    assert.equal(forged.status(), 409, await forged.text())
    await page.reload()
    await button(role.name).click()
    await button('定妆照').click()
    await page.locator('button[aria-pressed]').getByText('工装', { exact: true }).click()
    const rows = await send(looks + '?include_pending=true')
    assert.equal(rows.length, 2)
    assert.deepEqual(rows.find(row => row.id === dinner.id).images, dinner.images)
    const target = rows.find(row => row.id === work.id)
    const job = target.tasks.find(row => row.task_id === task)
    process.stdout.write(JSON.stringify({ input, prompt, body, before, rows, fixed, task }) + '\n')
    assert.equal(job.status, 'succeeded')
    assert.equal(job.delivery_status, 'published')
    assert.equal(job.view_angle, source.view_angle)
    assert.equal(job.generation.execution_prompt, prompt)
    assert.equal(job.generation.model_name, body.model)
    assert.equal(job.generation.look_image_id, source.id)
    assert.deepEqual(job.generation.references, [{ ...input.references[0],
      source_kind: null, source_id: null, source_image_id: null, view_angle: null }])
    assert.deepEqual(job.generation.actual_actor, source.actual_actor)
    assert.equal(target.images.length, before.images.length + 1)
    for (const old of before.images) assert.deepEqual(target.images.find(row => row.id === old.id), old)
    const result = target.images.find(row => row.file_id === job.generation.file_id)
    assert.notEqual(result.file_id, source.file_id)
    assert.equal(result.view_angle, source.view_angle)
    assert.deepEqual(result.actual_actor, source.actual_actor)
    assert.deepEqual(await send(borrowed), fixed)
    assert.equal((await send(entity)).default_actor_id, replacement.id)
    await page.locator('img[src*="' + result.file_id + '"]').first().waitFor()
  }
  const known = work.images.find(row => row.id === chosen.id)
  assert.equal(known.is_primary, false)
  assert.equal(known.actual_actor.id, original.id)
  await edit(known, '右侧', bytes.get(known.file_id), 0)
  await edit(work.images.find(row => row.id === unknown.upload_id), '侧面', bytes.get(unknown.upload_id), 1)
  const final = await send(controls)
  assert.equal(final.media_calls.length, 2)
  assert.deepEqual(final.calls, [])
} finally { await cleanup() }
