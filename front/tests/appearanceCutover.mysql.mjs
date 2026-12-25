// 样本 K。原详情快捷入口只允许新目标，原模板仍可经公开接口预览。
import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await storyRuntime({
  prefix: 's05a3_t46-', port: 28346, apiPort: 29346,
  env: { PORTRAIT_BROWSER_FIXTURE: '1', LOOK_ANGLE_FIXTURE: '1', CHAPTER_IDENTITY_TEST: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const project = await send(studio + '/projects', { id: crypto.randomUUID(), name: '潮汐', visual_style: '动漫', style: '动漫3D' })
  const button = name => page.getByRole('button', { name, exact: true })
  const templates = studio + '/prompts'
  const template = content => send(templates, { category: 'actor_image', name: crypto.randomUUID(), content })
  const good = await template('私人模板 {{purpose}} {{description}} {{visual_style}} {{style}} {{view_angle}} {{reference_instruction}} {{additional_instruction}}')
  const bad = await template('旧预设 {{description}}')
  const actors = studio + '/entities/actor'
  const create = (name, prompt_template_id) => send(actors, {
    id: crypto.randomUUID(), project_id: project.id, name, hair: '银发', prompt_template_id,
  })
  await send(templates + '/' + good.id, { is_default: true }, 'PATCH')
  const other = await create('程山')
  const actor = await create('江涛', good.id)
  const invalid = await create('吴钧', bad.id)
  const role = await send(studio + '/entities/character', { id: crypto.randomUUID(), project_id: project.id, name: '林渡', default_actor_id: actor.id })
  const profile = studio + '/entities/character/' + role.id + '/images'
  const gallery = actors + '/' + actor.id + '/images'
  const before = await send(gallery)
  const slot = before.items[0].id
  const old = studio + '/generation-tasks/'
  const data = { model_id: 'story-image-model', execution_prompt: '银发', operation_input: { kind: 'image_generation', target_ratio: '1:1' } }
  await page.goto(origin + '/projects/' + project.id + '?tab=actors')
  await button(actor.name).first().click()
  await button('生成图片').click({ timeout: 8000 })
  await button('生成候选').waitFor({ timeout: 4000 })
  for (const [target, status] of [['actors/' + actor.id, 409], ['characters/' + role.id, 404], ['assets/actor/' + actor.id, 422]]) {
    const path = old + target + '/slots/' + slot + '/tasks'
    const headers = { 'Idempotency-Key': crypto.randomUUID() }
    for (const options of [{}, { headers }, { headers }]) {
      const response = await page.request.post(path, { data, ...options })
      assert.equal(response.status(), status, await response.text())
    }
  }
  assert.deepEqual((await send(controls)).media_calls, [])
  assert.deepEqual(await send(gallery), before)
  assert.deepEqual((await send(profile)).items, [])
  const prompt = page.getByRole('textbox', { name: '外貌模板', exact: true })
  await button('取用原模板').click()
  await page.getByText(/私人模板/).first().waitFor({ timeout: 5000 })
  await button('用正面预览文字替换外貌模板').click()
  assert.match(await prompt.inputValue(), /私人模板.*银发/s)
  await page.getByRole('textbox', { name: '外貌要求', exact: true }).fill('长发')
  const [response] = await Promise.all([
    page.waitForResponse(r => r.url().endsWith('/appearance-candidates') && r.request().method() === 'POST'),
    button('生成候选').click(),
  ])
  assert.equal(response.status(), 201, await response.text())
  const { task_id } = (await response.json()).data
  await page.getByText('已归档，待采用').waitFor({ timeout: 15000 })
  const result = await send(api + '/api/v1/film/tasks/' + task_id + '/result')
  assert.match(result.metadata.appearance_candidate.execution_prompt, /私人模板.*银发/s)
  assert.equal(result.outputs[0].delivery_status, 'skipped')
  await page.goto(origin + '/projects/' + project.id + '?tab=actors')
  await button(invalid.name).first().click()
  await button('试验外貌').click()
  await button('取用原模板').click()
  await page.getByText(/模板变量契约不完整.*view_angle/).first().waitFor({ timeout: 5000 })
  await page.goto(origin + '/projects/' + project.id + '?tab=actors')
  await button(other.name).first().click()
  await button('直接补图').click()
  await button('取用原模板').click()
  await page.getByText(/私人模板/).first().waitFor({ timeout: 5000 })
  assert.doesNotMatch(await prompt.inputValue(), /私人模板/)
  for (const original of [good, bad]) assert.equal((await send(templates + '/' + original.id)).content, original.content)
  assert.deepEqual(await send(gallery), before)
  assert.deepEqual((await send(profile)).items, [])
  const { media_calls, calls } = await send(controls)
  assert.equal(media_calls.length, 1)
  assert.deepEqual(calls, [])
  assert.equal(media_calls[0].body.prompt, result.metadata.appearance_candidate.execution_prompt)
  // 在独立的明确操作中补入该图，再从原相册快捷键局改。
  const file_id = result.outputs[0].file_id
  const library = await send(actors, { id: crypto.randomUUID(), name: '库内演员' })
  const denied = await page.request.post(studio + '/generation-tasks/actor-portraits/' + library.id, {
    data: { source_actor_id: library.id, appearance: '试用', references: [{ file_id, purpose: 'appearance' }] },
  })
  assert.equal(denied.status(), 403, await denied.text())
  const member = await send(gallery, { request_id: crypto.randomUUID(), file_id, view_angle: 'FRONT' })
  await page.goto(origin + '/projects/' + project.id + '?tab=actors')
  await button(actor.name).first().click()
  await button('查看全部（1）').click({ timeout: 5000 })
  await button('局部修改正面图片 1').click()
  const dialog = page.getByRole('dialog', { name: '局部修改图片' })
  await dialog.getByText('江涛 · ' + actor.id + ' · 正面 #' + member.id).waitFor({ timeout: 4000 })
  await page.getByRole('textbox', { name: '修改要求' }).fill('加上眼镜')
  const [edit] = await Promise.all([
    page.waitForResponse(r => r.url().includes('/actor-portraits/') && r.request().method() === 'POST'),
    dialog.getByRole('button', { name: '生成', exact: true }).click(),
  ])
  assert.equal(edit.status(), 201, await edit.text())
  const editId = (await edit.json()).data.task_id
  await page.getByText('已补入原演员档案', { exact: true }).waitFor({ timeout: 15000 })
  const changed = await send(api + '/api/v1/film/tasks/' + editId + '/result')
  assert.equal(changed.metadata.appearance_candidate.portrait_actor_id, actor.id)
  assert.equal(changed.metadata.appearance_candidate.edit_source.image_id, member.id)
  const photos = (await send(gallery)).items.filter(row => row.file_id)
  assert.equal(photos.length, 2)
  assert.equal(photos.find(row => row.is_primary).file_id, file_id)
  assert.equal(photos.find(row => row.file_id !== file_id).file_id, changed.outputs[0].file_id)
  assert.deepEqual((await send(profile)).items, [])
  const final = await send(controls)
  assert.equal(final.media_calls.length, 2)
  assert.equal(final.media_calls[1].body.prompt, '加上眼镜')
  assert.deepEqual(final.calls, [])
  process.stdout.write(JSON.stringify({ task_id, file_id, editId, member: member.id, good: good.id, bad: bad.id }) + '\n')
} finally { await cleanup() }
