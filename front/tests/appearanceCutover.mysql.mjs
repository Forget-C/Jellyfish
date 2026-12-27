// 样本 K。原详情快捷入口只允许新目标，原模板仍可经公开接口预览。
import { execFileSync } from 'node:child_process'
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
  const generate = button('生成候选')
  await page.getByRole('textbox', { name: '外貌要求', exact: true }).fill('长发')
  const original = await prompt.inputValue()
  await button('取用原模板').click()
  await page.getByText(/私人模板/).first().waitFor({ timeout: 5000 })
  assert.equal(await generate.isDisabled(), true)
  await button('取消取用').click()
  assert.equal(await prompt.inputValue(), original)
  assert.equal(await generate.isEnabled(), true)
  await button('取用原模板').click()
  const apply = button('用正面预览文字替换外貌模板')
  await apply.waitFor()
  await send(controls, { subject: ['default', 'admin'], denied_projects: [project.id] })
  const [revoked] = await Promise.all([
    page.waitForResponse(r => r.url().endsWith('/assets/draft/render')),
    apply.click(),
  ])
  assert.equal(revoked.status(), 403)
  assert.doesNotMatch(await revoked.text(), /私人模板/)
  await send(controls, { subject: ['default', 'admin'], denied_projects: [] })
  await page.goto(origin + '/projects/' + project.id + '?tab=actors')
  await button(actor.name).first().click()
  await button('生成图片').click({ timeout: 8000 })
  await page.getByRole('textbox', { name: '外貌要求', exact: true }).fill('长发')
  await button('取用原模板').click()
  await apply.waitFor()
  const revised = await send(templates + '/' + good.id, { content: good.content + ' 第二版' }, 'PATCH')
  await apply.click()
  await page.getByText(/模板已变更/).first().waitFor({ timeout: 5000 })
  assert.equal(await prompt.inputValue(), original)
  assert.equal(await generate.isDisabled(), true)
  await button('取用原模板').click()
  await apply.click()
  await page.waitForFunction(() => document.querySelector('textarea[aria-label="外貌模板"]')?.value.includes('第二版'))
  assert.deepEqual((await send(controls)).media_calls, [])
  assert.match(await prompt.inputValue(), /私人模板.*银发/s)
  await page.getByRole('textbox', { name: '外貌要求', exact: true }).fill('长发，微卷')
  const endpoint = studio + '/generation-tasks/projects/' + project.id + '/appearance-candidates'
  const oldAngle = await page.request.post(endpoint, { data: { appearance: '长发', views: ['RIGHT'] } })
  assert.equal(oldAngle.status(), 422)
  assert.match(await oldAngle.text(), /views/)
  const upload = async (color, project_id = project.id) => {
    const buffer = execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=' + color + ':s=96x64', '-frames:v', '1', '-f', 'image2pipe', '-c:v', 'png', 'pipe:1'])
    const response = await page.request.post(studio + '/files/upload', { multipart: {
      file: { name: color + '.png', mimeType: 'image/png', buffer }, project_id,
    } })
    const { data } = await response.json()
    assert.ok(data?.id, await response.text())
    return { id: data.id, buffer }
  }
  const red = await upload('red'), blue = await upload('blue')
  await button('添加参考图').click({ timeout: 4000 })
  const pick = file => page.locator('.file-library-image-picker button:has(img[src*="' + file.id + '"])').click({ timeout: 4000 })
  await pick(red)
  await pick(blue)
  await button('上移参考图 2').click()
  await page.getByRole('combobox', { name: '参考图 1 用途' }).click()
  await page.locator('.ant-select-item-option').getByText('造型', { exact: true }).click()
  const expected = await page.getByRole('textbox', { name: '最终提示词' }).inputValue()
  assert.match(expected, /第二版/)
  await send(controls, { unavailable_media_key: 'files/' + blue.id + '.png' })
  const [missing] = await Promise.all([
    page.waitForResponse(r => r.url().endsWith('/appearance-candidates') && r.request().method() === 'POST'),
    generate.click(),
  ])
  assert.equal(missing.status(), 409, await missing.text())
  await page.getByText(/失效图片请重新选择/).waitFor({ timeout: 5000 })
  assert.deepEqual((await send(controls)).media_calls, [])
  await send(controls, { unavailable_media_key: null })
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
  await page.getByRole('textbox', { name: '外貌要求', exact: true }).fill('卷发')
  assert.equal(await generate.isDisabled(), true)
  await button('取消取用').click()
  assert.equal(await generate.isEnabled(), true)
  await page.goto(origin + '/projects/' + project.id + '?tab=actors')
  await button(other.name).first().click()
  await button('直接补图').click()
  await button('取用原模板').click()
  await page.getByText(/私人模板/).first().waitFor({ timeout: 5000 })
  assert.doesNotMatch(await prompt.inputValue(), /私人模板/)
  for (const saved of [revised, bad]) assert.deepEqual(await send(templates + '/' + saved.id), saved)
  assert.deepEqual(await send(gallery), before)
  assert.deepEqual((await send(profile)).items, [])
  const { media_calls, calls } = await send(controls)
  assert.equal(media_calls.length, 1)
  assert.equal(media_calls[0].body.prompt, expected)
  assert.deepEqual(result.metadata.appearance_candidate.references, [
    { file_id: blue.id, purpose: 'look' }, { file_id: red.id, purpose: 'appearance' },
  ])
  assert.deepEqual(media_calls[0].body.images, [blue, red].map(file => ({
    image_url: 'data:image/png;base64,' + file.buffer.toString('base64'),
  })))
  assert.deepEqual(calls, [])
  assert.equal(media_calls[0].body.prompt, result.metadata.appearance_candidate.execution_prompt)
  // 在独立的明确操作中补入该图，再从原相册快捷键局改。
  const file_id = result.outputs[0].file_id
  const library = await send(actors, { id: crypto.randomUUID(), name: '库内演员', hair: '黑发', prompt_template_id: good.id })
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
  // 同一租户模板在库内使用库演员的事实，不能携带项目输入。
  await page.goto(origin + '/assets?tab=actor')
  await page.getByRole('link', { name: library.name, exact: true }).click()
  await button('试验外貌').click()
  await page.getByRole('textbox', { name: '外貌要求', exact: true }).fill('短发')
  await button('取用原模板').click()
  await apply.click()
  await page.waitForFunction(() => document.querySelector('textarea[aria-label="外貌模板"]')?.value.includes('第二版'))
  const libraryPrompt = await page.getByRole('textbox', { name: '最终提示词' }).inputValue()
  assert.match(libraryPrompt, /黑发/)
  assert.doesNotMatch(libraryPrompt, /银发|微卷/)
  assert.equal((await send(controls)).media_calls.length, 2)
  const [trial] = await Promise.all([
    page.waitForResponse(r => r.url().endsWith('/appearance-candidates') && r.request().method() === 'POST'),
    generate.click(),
  ])
  assert.equal(trial.status(), 201, await trial.text())
  const libraryTask = (await trial.json()).data.task_id
  await page.getByText('已归档，待采用').waitFor({ timeout: 15000 })
  const basis = (await send(api + '/api/v1/film/tasks/' + libraryTask + '/result')).metadata.appearance_candidate
  assert.equal(basis.project_id, null)
  assert.equal(basis.actor.id, library.id)
  assert.equal(basis.execution_prompt, libraryPrompt)
  const totals = await send(controls)
  assert.equal(totals.media_calls.length, 3)
  assert.equal(totals.media_calls[2].body.prompt, libraryPrompt)
  assert.deepEqual(totals.calls, [])
  assert.deepEqual(await send(templates + '/' + revised.id), revised)
  process.stdout.write(JSON.stringify({ libraryTask, task_id, file_id, editId, member: member.id, good: good.id, bad: bad.id }) + '\n')
} finally { await cleanup() }
