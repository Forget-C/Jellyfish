// 样本 F、H。对指定的非主图局改，不替换其他引用。
import { recordEvidence } from './appearance-evidence.mjs'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await storyRuntime({
  prefix: 's05a3_t27-', port: 28327, apiPort: 29327,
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
  const profile = actors + '/' + actor.id
  const images = profile + '/images'
  const add = (file, view_angle) => send(images, { request_id: crypto.randomUUID(), file_id: file.id, view_angle })
  await add(red, 'FRONT')
  const alternative = await add(blue, 'FRONT')
  await add(green, 'LEFT')
  const role = await send(studio + '/entities/character', {
    id: crypto.randomUUID(), project_id: project.id, default_actor_id: actor.id, name: '青年林渡', references: [{
      role: 'identity', source_kind: 'actor', source_id: actor.id,
      source_image_id: alternative.id, file_id: blue.id, view_angle: 'FRONT',
    }],
  })
  const other = await send(actors, { id: crypto.randomUUID(), project_id: project.id, name: '张河' })
  const shared = actors + '/' + other.id + '/images'
  await send(shared, { request_id: crypto.randomUUID(), file_id: blue.id, view_angle: 'FRONT' })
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
  const edit = () => button('局部修改档案照 ' + alternative.id).click({ timeout: 4000 })
  await edit()
  const dialog = page.getByRole('dialog', { name: '局部修改图片' })
  await dialog.getByText('江涛 · ' + actor.id + ' · 正面 #' + alternative.id).waitFor({timeout: 4000})
  assert.ok((await dialog.getByRole('img', { name: '原图' }).getAttribute('src')).includes(blue.id))
  const prompt = '仅在右脸加一颗痣'
  await field('修改要求').fill(prompt)
  await dialog.getByRole('button', { name: '取消', exact: true }).click()
  assert.deepEqual((await send(controls)).media_calls, [])
  const source = { image_id: alternative.id, file_id: blue.id, view_angle: 'FRONT' }
  const endpoint = studio + '/generation-tasks/actor-portraits/'
  const tasks = api + '/api/v1/film/tasks/'
  const read = id => send(tasks + id + '/result')
  const confirm = async status => {
    const [response] = await Promise.all([
      page.waitForResponse(r => r.url().includes('/actor-portraits/') && r.request().method() === 'POST'),
      dialog.getByRole('button', { name: '生成', exact: true }).click({ timeout: 5000 }),
    ])
    assert.equal(response.status(), status, await response.text())
    return (await response.json()).data?.task_id
  }
  for (const [target, fields, status] of [
    [actor.id, { edit_source: { ...source, file_id: red.id } }, 409],
    [actor.id, { edit_source: { ...source, view_angle: 'LEFT' } }, 409],
    [other.id, {}, 409],
    [actor.id, { views: ['FRONT', 'LEFT'] }, 422],
    [actor.id, { references: [{ purpose: 'appearance', file_id: red.id }] }, 422],
    [actor.id, { style: '写实' }, 422],
  ]) {
    const response = await page.request.post(endpoint + target + '?project_id=' + project.id, {
      data: { appearance: prompt, source_actor_id: target, edit_source: source, ...fields },
    })
    assert.equal(response.status(), status, await response.text())
  }

  await edit()
  await field('修改要求').fill(prompt)
  await send(controls, { pause_worker: true })
  const cancelled = await confirm(201)
  assert.equal((await read(cancelled)).status, 'queued')
  await send(tasks + cancelled + '/cancel', {})
  await send(controls, { pause_worker: false })
  assert.equal((await read(cancelled)).status, 'cancelled')
  assert.deepEqual((await send(controls)).media_calls, [])
  assert.deepEqual(await reread(), initial)

  await open('江涛')
  await edit()
  await field('修改要求').fill(prompt)
  const unavailable_media_key = 'files/' + blue.id + '.png'
  await send(controls, { unavailable_media_key })
  await confirm(409)
  assert.deepEqual((await send(controls)).media_calls, [])
  await send(controls, { unavailable_media_key: null, media_fail_next: true })
  const failed = await confirm(201)
  await button('核对原图并重试局改').click({ timeout: 16000 })
  assert.equal((await read(failed)).status, 'failed')
  assert.deepEqual(await reread(), initial)
  assert.equal(await field('修改要求').inputValue(), prompt)
  await send(controls, { unavailable_media_key })
  await confirm(409)
  assert.equal((await send(controls)).media_calls.length, 1)
  await send(controls, { unavailable_media_key: null })
  const changed = await confirm(201)
  await page.getByText('已补入原演员档案', { exact: true }).waitFor({ timeout: 16000 })
  for (const id of [cancelled, failed, changed]) {
    const basis = (await read(id)).metadata.appearance_candidate
    assert.equal(basis.portrait_actor_id, actor.id)
    assert.deepEqual(basis.edit_source, source)
    assert.equal(basis.view.angle, 'FRONT')
    assert.equal(basis.execution_prompt, prompt)
  }
  const result = await read(changed)
  assert.equal(result.outputs.length, 1)
  assert.equal(result.outputs[0].delivery_status, 'published')
  const file = result.outputs[0].file_id
  const download = async id => (await page.request.get(studio + '/files/' + id + '/download')).body()
  const bytes = await download(file)
  assert.equal(bytes.toString('ascii', 1, 4), 'PNG')
  assert.notDeepEqual(bytes, blue.buffer)
  for (const item of [red, blue, green]) assert.deepEqual(await download(item.id), item.buffer)
  const [target, photos, casting, second] = await reread()
  assert.deepEqual(casting, initial[2])
  assert.deepEqual(second, initial[3])
  assert.equal(target.name, actor.name)
  assert.deepEqual(photos.items.filter(row => row.file_id !== file), initial[1].items)
  const rows = photos.items.filter(row => row.file_id === file)
  assert.equal(rows.length, 1)
  const [member] = rows
  assert.deepEqual([member.view_angle, member.is_primary, member.is_view_default], ['FRONT', false, false])
  const detail = await send(studio + '/files/' + file)
  assert.equal(detail.usage_count, 1)
  assert.deepEqual(detail.asset_locations.map(loc => loc.image_id), [member.id])
  for (const id of [blue.id, file]) assert.equal((await page.request.delete(studio + '/files/' + id)).status(), 409)
  await open('江涛')
  for (const row of [alternative, member]) {
    const src = await button('选用档案照 ' + row.id).locator('img').getAttribute('src')
    assert.ok(src.includes(row.file_id))
  }
  await page.goto(origin)
  await button('任务中心').click()
  await page.getByRole('dialog', { name: '任务中心' }).getByRole('button', { name: /历\s*史/ }).click()
  await page.getByRole('row').filter({ hasText: '演员补图' }).filter({ hasText: '已完成' })
    .getByRole('button', { name: '查看结果' }).click({ timeout: 5000 })
  const history = page.getByRole('dialog', { name: '任务结果' })
  await history.getByText('江涛 · ' + actor.id).waitFor({ timeout: 5000 })
  await history.getByText('已补入原演员档案').waitFor({ timeout: 5000 })
  for (const id of [blue.id, file]) await history.locator('img[src*="' + id + '"]').first().waitFor({ timeout: 5000 })
  // 已受理后原件仍可读，但成员已改角度。不得切到同角度另一张图。
  await open('张河')
  const original = second.items.find(row => row.file_id === blue.id)
  await button('局部修改档案照 ' + original.id).click()
  await field('修改要求').fill(prompt)
  await send(controls, { pause_worker: true })
  const stale = await confirm(201)
  await send(shared + '/' + original.id, {
    view_angle: 'BACK', expected: { file_id: blue.id, view_angle: 'FRONT', source_default: original.id, target_default: null },
  }, 'PATCH')
  await send(controls, { pause_worker: false })
  for (let i = 0; i < 100 && ['queued', 'running'].includes((await read(stale)).status); i++) await page.waitForTimeout(100)
  const invalid = await read(stale)
  assert.equal(invalid.status, 'failed')
  assert.deepEqual(invalid.outputs, [])
  assert.deepEqual((await send(shared)).items.filter(row => row.file_id).map(row => row.view_angle), ['BACK'])
  assert.deepEqual(await send(images), photos)
  const parameters = id => send(tasks + 'asset-images/actor/' + actor.id + '/' + id + '/parameters')
  assert.equal(await parameters(alternative.id), null)
  const saved = await parameters(member.id)
  assert.equal(saved?.task_id, changed)
  assert.equal(saved.execution_prompt, prompt)
  assert.equal(saved.view_angle, 'FRONT')
  assert.equal(saved.reference_count, 1)
  assert.equal(saved.parameters.edit_instruction, prompt)
  await send(controls, { subject: ['default', 'artist'] })
  assert.equal(await parameters(member.id), null)
  await send(controls, { subject: ['default', 'admin'] })
  const { media_calls, calls } = await send(controls)
  const expected = { path: '/v1/images/edits', body: {
    model: 'gpt-image-1', n: 1, prompt, images: [{ image_url: 'data:image/png;base64,' + blue.buffer.toString('base64') }],
  } }
  assert.deepEqual(media_calls, [expected, expected])
  assert.deepEqual(calls, [])
  recordEvidence({ project: project.id, actor: actor.id, other: other.id, source, cancelled, failed, changed, file, member: member.id, stale, count: media_calls.length, calls })
} finally { await cleanup() }
