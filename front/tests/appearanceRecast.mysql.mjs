// 样本 H。受控提供方已收到原件后，另一端修改资料、改默认并换角。
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await storyRuntime({
  prefix: 's05a3_t28-', port: 28328, apiPort: 29328,
  env: { PORTRAIT_BROWSER_FIXTURE: '1', LOOK_ANGLE_FIXTURE: '1', RECORD_IMAGE_DIGEST: '1', CHAPTER_IDENTITY_TEST: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const project = await send(studio + '/projects', { id: crypto.randomUUID(), name: '潮汐', visual_style: '动漫', style: '动漫3D' })
  const button = name => page.getByRole('button', { name, exact: true })
  const field = name => page.getByRole('textbox', { name, exact: true })
  const upload = async (color, project_id = project.id) => {
    const buffer = execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=' + color + ':s=96x64', '-frames:v', '1', '-f', 'image2pipe', '-c:v', 'png', 'pipe:1'])
    const response = await page.request.post(studio + '/files/upload', { multipart: {
      file: { name: color + '.png', mimeType: 'image/png', buffer }, ...(project_id && { project_id }),
    } })
    const { data } = await response.json()
    assert.ok(data?.id, await response.text())
    return { id: data.id, buffer }
  }
  const red = await upload('red'), blue = await upload('blue'), green = await upload('green')

  const actors = studio + '/entities/actor'
  const templates = studio + '/prompts'
  const template = await send(templates, {
    category: 'actor_image', name: '江涛档案',
    content: '第一版 {{purpose}} {{description}} {{visual_style}} {{style}} {{view_angle}} {{reference_instruction}} {{additional_instruction}}',
  })
  const templatePath = templates + '/' + template.id
  const saved = await send(templatePath, { is_default: true }, 'PATCH')
  const actor = await send(actors, { prompt_template_id: template.id, id: crypto.randomUUID(), project_id: project.id, name: '江涛', hair: '黑发', facial_features: '鼻梁有痣' })
  const profile = actors + '/' + actor.id
  const images = profile + '/images'
  const add = (file, view_angle) => send(images, { request_id: crypto.randomUUID(), file_id: file.id, view_angle })
  const primary = await add(red, 'FRONT')
  const alternative = await add(blue, 'FRONT')
  await add(green, 'LEFT')
  const role = await send(studio + '/entities/character', {
    id: crypto.randomUUID(), project_id: project.id, default_actor_id: actor.id, name: '青年林渡', description: '十八岁', references: [{
      role: 'identity', source_kind: 'actor', source_id: actor.id,
      source_image_id: alternative.id, file_id: blue.id, view_angle: 'FRONT',
    }],
  })
  const other = await send(actors, { id: crypto.randomUUID(), project_id: project.id, name: '张晨' })
  const shared = actors + '/' + other.id + '/images'
  const second = await send(shared, { request_id: crypto.randomUUID(), file_id: green.id, view_angle: 'FRONT' })
  const records = [profile, images, studio + '/entities/character/' + role.id, shared]
  const reread = () => Promise.all(records.map(path => send(path)))
  const initial = await reread()
  const open = async (name) => {
    await page.goto(origin + '/projects/' + project.id + '?tab=actors')
    await button(name).first().click()
    await page.locator('input[value="' + name + '"]').waitFor()
    await button('直接补图').click({ timeout: 4000 })
  }
  assert.equal(initial[2].references[0].source_image_id, alternative.id)
  await open('江涛')
  const roles = records[2]
  const peer = await device({ viewport: { width: 1024, height: 768 } })
  const { send: change } = storyboardRequests(peer, controls)
  const cover = async () => (await send(studio + '/entities/character?project_id=' + project.id)).items[0].role_cover
  assert.ok((await cover()).url.includes(red.id))
  await send(controls, { media_hold: true })
  await button('取用演员特征').click()
  await button('取用原模板').click()
  const [render] = await Promise.all([
    page.waitForResponse(r => r.url().endsWith('/assets/draft/render')),
    button('用正面预览文字替换外貌模板').click(),
  ])
  const snapshot = (await render.json()).data
  assert.equal(snapshot.template_id, template.id)
  assert.equal(snapshot.template_version, saved.version)
  await page.waitForFunction(() => document.querySelector('textarea[aria-label="外貌模板"]')?.value.includes('第一版'))
  assert.equal(await field('外貌模板').inputValue(), snapshot.execution_prompt)
  await field('角色表现要求').fill('十八岁')
  await page.getByRole('combobox', { name: '视角 1' }).click()
  await page.locator('.ant-select-item-option:visible').getByText('侧面', { exact: true }).click()
  const prompt = await field('最终提示词').inputValue()
  assert.match(prompt, /黑发.*十八岁/s)
  assert.ok((await page.getByRole('img', { name: '参考图 1', exact: true }).getAttribute('src')).includes(red.id))
  const [response] = await Promise.all([
    page.waitForResponse(r => r.url().includes('/actor-portraits/') && r.request().method() === 'POST'),
    button('生成并补入档案').click(),
  ])
  assert.equal(response.status(), 201, await response.text())
  const { task_id } = (await response.json()).data
  const read = () => send(api + '/api/v1/film/tasks/' + task_id + '/result')
  for (let i = 0; i < 100 && !(await send(controls)).media_calls.length; i++) await page.waitForTimeout(100)
  const [request] = (await send(controls)).media_calls
  assert.equal(request.body.prompt, prompt)
  assert.deepEqual(request.body.images, [{ image_url: 'data:image/png;base64,' + red.buffer.toString('base64') }])
  assert.equal((await read()).status, 'running')
  const revised = await change(templatePath, { content: template.content.replace('第一版', '第二版') }, 'PATCH')
  assert.ok(revised.version > saved.version)
  await change(profile, { hair: '银发', expected_settings: { hair: '黑发' } }, 'PATCH')
  await change(roles, { description: '二十岁', expected_settings: { description: '十八岁' } }, 'PATCH')
  await change(images + '/' + alternative.id, {
    is_primary: true, is_view_default: true,
    expected_choice: { file_id: blue.id, view_angle: 'FRONT', primary: primary.id, view_default: primary.id },
  }, 'PATCH')
  assert.ok((await cover()).url.includes(blue.id))
  await change(roles + '/default-actor', { actor_id: other.id, expected_actor_id: actor.id }, 'PUT')
  const before = await reread()
  assert.ok((await cover()).url.includes(green.id))
  assert.equal(before[0].hair, '银发')
  assert.equal(before[2].description, '二十岁')
  assert.equal(before[2].default_actor_id, other.id)
  assert.equal(before[1].items.find(row => row.is_primary).id, alternative.id)
  assert.deepEqual(before[2].references, initial[2].references)
  assert.equal((await read()).status, 'running')
  await send(controls, { media_hold: false })
  await page.getByText('已补入原演员档案', { exact: true }).waitFor({timeout: 18000})
  const result = await read()
  const basis = result.metadata.appearance_candidate
  assert.deepEqual(basis.portrait_changes.defaults.sort(), ['FRONT', 'primary'])
  assert.equal(basis.portrait_changes.roles[0].current_actor, other.name)
  assert.equal(basis.portrait_changes.roles[0].description, '二十岁')
  assert.ok(!JSON.stringify(basis).includes('portrait_basis'))
  assert.equal(basis.portrait_actor_id, actor.id)
  assert.equal(basis.execution_prompt, prompt)
  assert.equal(basis.direction.portrait_template, snapshot.execution_prompt.trim())
  assert.deepEqual(basis.references, [{ file_id: red.id, purpose: 'appearance' }])
  const [output] = result.outputs
  assert.equal(output.delivery_status, 'published')
  const [after, album, casting, newcomer] = await reread()
  assert.equal(after.hair, '银发')
  assert.deepEqual(casting, before[2])
  assert.deepEqual(newcomer, initial[3])
  assert.deepEqual(album.items.filter(m => m.file_id !== output.file_id), before[1].items)
  assert.equal(album.items.find(m => m.file_id === output.file_id).view_angle, 'LEFT')
  const bytes = await (await page.request.get(studio + '/files/' + output.file_id + '/download')).body()
  const digest = createHash('sha256').update(bytes).digest('hex')
  assert.equal(digest, (await send(controls)).media_calls[0].digest)
  const delivery = studio + '/generation-tasks/appearance-tasks/' + task_id + '/delivery'
  assert.deepEqual(await send(delivery, {}), output)
  assert.deepEqual(await reread(), [after, album, casting, newcomer])
  assert.deepEqual((await send(roles + '/images')).items, [])
  const record = data => process.stdout.write(JSON.stringify(data) + '\n')
  record({ task_id, digest, output, project: project.id, original: actor.id, current: other.id })
  await page.goto(origin)
  await button('任务中心').click()
  await page.getByRole('dialog', { name: '任务中心' }).getByRole('button', { name: /历\s*史/ }).click()
  await page.getByRole('row').filter({ hasText: '演员补图' }).getByRole('button', { name: '查看结果' }).click({ timeout: 5000 })
  const dialog = page.getByRole('dialog', { name: '任务结果' })
  await dialog.getByText(prompt, { exact: true }).waitFor()
  await dialog.getByText(/青年林渡.*当前人选.*张晨/).waitFor({timeout: 4000})
  await dialog.getByText(/演员外貌已变化.*银发/s).waitFor({timeout: 4000})
  await dialog.getByText(/角色文字已变化/).waitFor({timeout: 4000})
  await dialog.getByText(/主图已变化/).waitFor({timeout: 4000})
  assert.equal((await send(controls)).media_calls.length, 1)
  assert.deepEqual((await send(controls)).calls, [])
  // 样本 J 从原任务核对，明确提交前不得发送。
  await page.setViewportSize({ width: 375, height: 768 })
  await dialog.getByRole('button', { name: '按原参数再生' }).click({ timeout: 4000 })
  const preview = page.getByRole('dialog', { name: '新任务预览' })
  await preview.getByText(prompt, { exact: true }).waitFor({ timeout: 4000 })
  assert.equal((await send(controls)).media_calls.length, 1)
  const repeat = name => dialog.getByRole('button', { name, exact: true }).click({ timeout: 4000 })
  const originalKey = response.request().headers()['idempotency-key']
  assert.ok(originalKey)
  const keys = new Set([originalKey])
  const confirm = async status => {
    const receipt = page.waitForResponse(r => r.url().includes('/actor-portraits/') && r.request().method() === 'POST')
    await preview.getByRole('button', { name: '确认生成新任务' }).click()
    const submission = await receipt
    assert.equal(submission.status(), status, await submission.text())
    if (status !== 201) return
    const id = (await submission.json()).data.task_id
    const key = submission.request().headers()['idempotency-key']
    assert.ok(key && !keys.has(key))
    keys.add(key)
    const replay = await page.request.post(submission.url(), {
      data: submission.request().postDataJSON(), headers: { 'Idempotency-Key': key },
    })
    assert.equal(replay.status(), 201, await replay.text())
    assert.equal((await replay.json()).data.task_id, id)
    assert.equal((await replay.json()).data.reused, true)
    await dialog.getByText('已提交新任务 · ' + id).waitFor({timeout: 4000})
    const get = () => send(api + '/api/v1/film/tasks/' + id + '/result')
    for (let i = 0; i < 100 && (await get()).status !== 'succeeded'; i++) await page.waitForTimeout(150)
    const task = await get()
    assert.equal(task.status, 'succeeded')
    assert.equal(task.initiator_user_id, result.initiator_user_id)
    assert.equal(task.metadata.appearance_candidate.project_id, project.id)
    assert.equal(task.metadata.appearance_candidate.portrait_actor_id, actor.id)
    assert.equal(task.outputs[0].delivery_status, 'published')
    return task
  }
  await send(controls, { subject: ['default', 'admin'], denied_actions: ['update'] })
  await confirm(403)
  await send(controls, { subject: ['default', 'admin'] })
  await preview.getByRole('button', { name: /取\s*消/ }).click()
  const capability = async supported => {
    const response = await page.request.patch(api + '/api/v1/llm/models/story-image-model', {
      data: { capability_profile: { image_modes: { edit: { supported } } } },
    })
    assert.ok(response.ok(), await response.text())
  }
  await capability(false)
  await repeat('按原参数再生')
  await preview.getByText(/当前模型不支持/).waitFor({timeout: 4000})
  assert.ok(await preview.getByRole('button', {name:'确认生成新任务'}).isDisabled())
  await preview.getByRole('button', {name:/取\s*消/}).click()
  await capability(true)
  await send(controls, { unavailable_media_key: 'files/' + red.id + '.png' })
  for (const action of ['按原参数再生', '按最新资料再生']) {
    await repeat(action)
    const missing = action === '按原参数再生' ? /参考图 1 不可用，请回到创建入口重新选择。/ : /失效图片请回到创建或补图入口重新选择。/
    await dialog.getByText(missing).waitFor({timeout: 4000})
    assert.equal(await preview.count(), 0)
  }
  assert.equal((await send(controls)).media_calls.length, 1)
  await send(controls, { unavailable_media_key: null })
  await repeat('按原参数再生')
  await preview.getByText(prompt, {exact:true}).waitFor({timeout:4000})
  assert.ok((await preview.getByRole('img', {name:'参考图 1'}).getAttribute('src')).includes(red.id))
  const original = await confirm(201)
  await repeat('按最新资料再生')
  await preview.getByRole('button', { name: '二十岁' }).click({timeout: 4000})
  const latestPrompt = prompt.replace('黑发','银发').replace('十八岁', '二十岁')
  await preview.getByText(latestPrompt, {exact:true}).waitFor({timeout:4000})
  assert.ok((await preview.getByRole('img', {name:'参考图 1'}).getAttribute('src')).includes(blue.id))
  assert.equal((await send(controls)).media_calls.length, 2)
  assert.ok(await preview.evaluate(node => node.scrollWidth <= node.clientWidth))
  assert.equal(await dialog.getByRole('button', { name: '确认生成新任务' }).count(), 0)
  const latest = await confirm(201)
  await page.setViewportSize({ width: 1440, height: 900 })
  assert.equal(new Set([task_id, original.task_id, latest.task_id]).size, 3)
  const {media_calls: requests, calls} = await send(controls)
  assert.deepEqual(calls, [])
  assert.equal(requests.length, 3)
  assert.deepEqual(requests[1].body, request.body)
  assert.deepEqual(requests[2].body, {...request.body, prompt:latestPrompt, images:[{image_url:'data:image/png;base64,' + blue.buffer.toString('base64')}]})
  // 任务只保存当时取用的文字。重新读取三张结果，核实未静默改用新模板。
  for (const task of [result, original, latest]) {
    const reopened = await send(api + '/api/v1/film/tasks/' + task.task_id + '/result')
    assert.deepEqual(reopened.outputs, task.outputs)
    const facts = reopened.metadata.appearance_candidate
    assert.equal(facts.direction.portrait_template, basis.direction.portrait_template)
    assert.equal(facts.execution_prompt, task.metadata.appearance_candidate.execution_prompt)
  }
  assert.deepEqual(await send(templatePath), revised)
  assert.equal((await send(controls)).media_calls.length, 3)
  record({ template: template.id, versions: [saved.version, revised.version], red: red.id, blue: blue.id, latestPrompt })
  const restored = await read()
  assert.deepEqual(restored.outputs, result.outputs)
  assert.deepEqual(restored.metadata, result.metadata)
  const [current, updated, character, unmodified] = await reread()
  assert.deepEqual(character, casting)
  assert.deepEqual(unmodified, newcomer)
  assert.equal(current.hair, after.hair)
  const added = [original, latest].map(task => task.outputs[0].file_id)
  assert.deepEqual(updated.items.filter(row => !added.includes(row.file_id)), album.items)
  assert.equal(updated.items.length, album.items.length + 2)
  for (const [index, task] of [result, original, latest].entries()) {
    const file = task.outputs[0].file_id
    const download = await page.request.get(studio + '/files/' + file + '/download')
    assert.equal(download.status(), 200)
    assert.equal((await download.body()).readUInt32BE(16), 81 + index)
    assert.equal(requests[index].body.prompt, task.metadata.appearance_candidate.execution_prompt)
    record({ request: [...keys][index], task: task.task_id, file, ordinal: index + 1 })
  }
  // 已发送后原演员仍有效，但局改指定的原成员已移至另一视角。
  await open(other.name)
  await button('局部修改档案照 ' + second.id).click()
  await field('修改要求').fill('去掉耳饰')
  await send(controls, { media_hold: true })
  const [edit] = await Promise.all([
    page.waitForResponse(r => r.url().includes('/actor-portraits/') && r.request().method() === 'POST'),
    page.getByRole('dialog', { name: '局部修改图片' }).getByRole('button', { name: '生成', exact: true }).click(),
  ])
  assert.equal(edit.status(), 201)
  const editTask = (await edit.json()).data.task_id
  for (let i = 0; i < 100 && (await send(controls)).media_calls.length < 4; i++) await page.waitForTimeout(100)
  const editRequest = (await send(controls)).media_calls[3]
  assert.equal(editRequest.body.prompt, '去掉耳饰')
  assert.deepEqual(editRequest.body.images, [{ image_url: 'data:image/png;base64,' + green.buffer.toString('base64') }])
  await change(shared + '/' + second.id, {
    view_angle: 'BACK', expected: { file_id: green.id, view_angle: 'FRONT', source_default: second.id, target_default: null },
  }, 'PATCH')
  const reclassified = await send(shared)
  await send(controls, { media_hold: false })
  await page.getByAltText('补图结果').waitFor({ timeout: 18000 })
  const stale = await send(api + '/api/v1/film/tasks/' + editTask + '/result')
  assert.equal(stale.outputs[0].delivery_status, 'conflicted')
  assert.deepEqual(await send(shared), reclassified)
  assert.equal((await send(studio + '/files/' + stale.outputs[0].file_id)).usage_count, 0)
  assert.equal((await send(controls)).media_calls.length, 4)
  assert.deepEqual((await send(controls)).calls, [])
  record({ request: edit.request().headers()['idempotency-key'], editTask, stale: stale.outputs[0] })
} finally { await cleanup() }
