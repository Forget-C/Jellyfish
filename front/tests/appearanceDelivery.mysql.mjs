// 样本 D、H。指定演员补图。
import { recordEvidence } from './appearance-evidence.mjs'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await storyRuntime({
  prefix: 's05a3_t26-', port: 28326, apiPort: 29326,
  env: { PORTRAIT_BROWSER_FIXTURE: '1', LOOK_ANGLE_FIXTURE: '1', CHAPTER_IDENTITY_TEST: '1' },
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
  const actor = await send(actors, { id: crypto.randomUUID(), project_id: project.id, name: '江涛', hair: '黑发', facial_features: '鼻梁有痣' })
  const role = await send(studio + '/entities/character', {
    id: crypto.randomUUID(), project_id: project.id, default_actor_id: actor.id, name: '青年林渡', description: '身份保密',
  })
  const profile = actors + '/' + actor.id
  const images = profile + '/images'
  const add = (file, view_angle) => send(images, { request_id: crypto.randomUUID(), file_id: file.id, view_angle })
  await add(red, 'FRONT')
  const alternative = await add(blue, 'FRONT')
  await add(green, 'LEFT')
  const records = [profile, images, studio + '/entities/character/' + role.id]
  const reread = () => Promise.all(records.map(path => send(path)))
  const initial = await reread()
  const open = async (name, action = '直接补图') => {
    await page.goto(origin + '/projects/' + project.id + '?tab=actors')
    await button(name).first().click()
    await page.locator('input[value="' + name + '"]').waitFor()
    await button(action).click({ timeout: 4000 })
  }
  await open('江涛', '试验外貌')
  const [trialResponse] = await Promise.all([
    page.waitForResponse(r => r.url().endsWith('/appearance-candidates') && r.request().method() === 'POST'),
    button('生成候选').click(),
  ])
  const trial = (await trialResponse.json()).data.task_id
  await page.getByText('已归档，待采用').waitFor({ timeout: 15000 })
  assert.deepEqual(await reread(), initial)
  await open('江涛')
  const submit = async (name, angle) => {
    await page.getByText(new RegExp('补入演员档案 · ' + name)).waitFor({timeout: 5000})
    await page.getByRole('combobox', { name: '视角 1' }).click()
    await page.locator('.ant-select-item-option:visible').getByText(angle, { exact: true }).click()
    const prompt = await field('最终提示词').inputValue()
    assert.ok(prompt.includes('视角：' + angle))
    const [response] = await Promise.all([
      page.waitForResponse(r => r.url().includes('/actor-portraits/') && r.request().method() === 'POST'),
      button('生成并补入档案').click(),
    ])
    assert.equal(response.status(), 201, await response.text())
    return { id: (await response.json()).data.task_id, prompt }
  }
  const read = id => send(api + '/api/v1/film/tasks/' + id + '/result')
  const check = async (task, target, view, delivered = true) => {
    await page.getByText(delivered ? '已补入原演员档案' : '已归档，尚未补入原演员档案', { exact: true }).waitFor({timeout: 18000})
    const result = await read(task.id)
    recordEvidence({task: task.id, target, output: result.outputs})
    assert.equal(result.status, 'succeeded')
    const basis = result.metadata.appearance_candidate
    assert.equal(basis.portrait_actor_id, target)
    assert.equal(basis.execution_prompt, task.prompt)
    assert.equal(basis.view.angle, view)
    assert.equal(result.outputs.length, 1)
    assert.equal(result.outputs[0].delivery_status, delivered ? 'published' : 'conflicted')
    const file = result.outputs[0].file_id
    const detail = await send(studio + '/files/' + file)
    assert.equal(detail.usage_count, delivered ? 1 : 0)
    const row = page.getByRole('status').filter({ hasText: task.id })
    await row.getByText('外部执行 · 已受理并生成').waitFor({ timeout: 4000 })
    await row.getByText('文件归档 · 已归档').waitFor({ timeout: 4000 })
    await row.getByText('输出 #1 · ' + file).waitFor({ timeout: 4000 })
    if (delivered) {
      await row.getByText('原档案成员 · ' + detail.asset_locations[0].asset_name + ' #' + detail.asset_locations[0].image_id).waitFor({ timeout: 4000 })
      await row.getByText('暂无其他可见采用去处').waitFor({ timeout: 4000 })
    } else {
      await row.getByText('原目标 · 写入冲突').waitFor({ timeout: 4000 })
      assert.equal(await row.getByText('已补入原演员档案').count(), 0)
    }
    assert.equal((await page.request.delete(studio + '/files/' + file)).status(), 409)
    return file
  }
  await button('选用档案照 ' + alternative.id).click()
  const first = await submit('江涛', '侧面')
  const file = await check(first, actor.id, 'LEFT')
  const [after, photos, casting] = await reread()
  assert.deepEqual(casting, initial[2])
  assert.equal(after.name, initial[0].name)
  assert.deepEqual(photos.items.filter(row => row.file_id !== file), initial[1].items)
  const member = photos.items.find(row => row.file_id === file)
  assert.deepEqual([member.view_angle, member.is_primary, member.is_view_default], ['LEFT', false, false])
  const { portrait_request_id: request_id } = (await read(first.id)).metadata.appearance_candidate
  assert.ok(request_id)
  const replay = { request_id, file_id: file, view_angle: 'LEFT' }
  assert.equal((await send(images, replay)).id, member.id)
  assert.equal((await page.request.post(images, { data: { ...replay, view_angle: 'BACK' } })).status(), 409)
  assert.deepEqual(await send(images), photos)
  assert.equal((await send(studio + '/files/' + file)).usage_count, 1)
  const { calls, media_calls } = await send(controls)
  assert.deepEqual(calls, [])
  assert.equal(media_calls.length, 2)
  assert.deepEqual(media_calls[1].body.images, [{ image_url: 'data:image/png;base64,' + blue.buffer.toString('base64') }])
  assert.equal(media_calls[1].body.prompt, first.prompt)
  assert.equal((await read(trial)).outputs[0].delivery_status, 'skipped')
  const tasks = (await send(api + '/api/v1/film/tasks?project_id=' + project.id)).items
  assert.equal(tasks.find(t => t.task_id === first.id).target_id, actor.id)
  assert.equal(tasks.find(t => t.task_id === first.id).target_type, 'actor_portrait')
  await page.goto(origin)
  await button('任务中心').click()
  await page.getByRole('dialog', { name: '任务中心' }).getByRole('button', { name: /历\s*史/ }).click()
  await page.getByRole('row').filter({ hasText: '演员补图' }).getByRole('button', { name: '查看结果' }).click({ timeout: 5000 })
  const dialog = page.getByRole('dialog', { name: '任务结果' })
  await dialog.getByText(first.prompt, { exact: true }).waitFor()
  await dialog.getByText('江涛 · ' + actor.id).waitFor({ timeout: 5000 })
  await dialog.getByText('已补入原演员档案').waitFor({ timeout: 5000 })

  const target = async name => send(actors, { id: crypto.randomUUID(), project_id: project.id, name })
  const empty = await target('张河')
  const raw = (id, data, projectId = project.id) => page.request.post(studio + '/generation-tasks/actor-portraits/' + id +
    (projectId ? '?project_id=' + projectId : ''), { data: { appearance: '短发', source_actor_id: id, ...data } })
  assert.equal((await raw(empty.id, { source_actor_id: actor.id })).status(), 422)
  assert.equal((await raw(empty.id, {}, null)).status(), 404)
  await send(controls, { subject: ['default', 'admin'], denied_actions: ['update'] })
  assert.equal((await raw(empty.id, {})).status(), 403)
  await send(controls, { subject: ['default', 'admin'] })
  await open(empty.name)
  await field('外貌要求').fill('卷发')
  const second = await submit(empty.name, '背面')
  const back = await check(second, empty.id, 'BACK')
  const entries = async id => (await send(actors + '/' + id + '/images')).items.filter(img => img.file_id)
  const checkFirst = async (id, expected, angle) => {
    const rows = await entries(id)
    assert.equal(rows.length, 1)
    const [row] = rows
    assert.deepEqual([row.file_id, row.view_angle, row.is_primary, row.is_view_default], [expected, angle, true, true])
  }
  await checkFirst(empty.id, back, 'BACK')
  const lost = await target('吴钧')
  await open(lost.name)
  await field('外貌要求').fill('短发')
  await send(controls, { media_hold: true })
  const third = await submit(lost.name, '正面')
  for (let i = 0; i < 100 && (await send(controls)).media_calls.length < 4; i++) await page.waitForTimeout(100)
  assert.equal((await send(controls)).media_calls.length, 4)
  const deleted = await page.request.delete(actors + '/' + lost.id)
  assert.ok(deleted.ok(), await deleted.text())
  const replacement = await target(lost.name)
  await send(controls, { media_hold: false })
  await check(third, lost.id, 'FRONT', false)
  assert.deepEqual(await entries(replacement.id), [])

  const library = await send(actors, { id: crypto.randomUUID(), name: '库演员' })
  await page.goto(origin + '/assets?tab=actor')
  await page.getByRole('link', { name: library.name, exact: true }).click()
  await button('直接补图').click()
  await field('外貌要求').fill('中年，黑发')
  const fourth = await submit(library.name, '正面')
  const cover = await check(fourth, library.id, 'FRONT')
  await checkFirst(library.id, cover, 'FRONT')
  assert.equal((await send(controls)).media_calls.length, 5)
  assert.deepEqual((await send(controls)).calls, [])
  assert.deepEqual(await reread(), [after, photos, casting])
  recordEvidence({project: project.id, trial, count: 5})
} finally { await cleanup() }
