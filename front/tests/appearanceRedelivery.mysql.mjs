// 样本 J、P。归档后原目标补交及另行采用。
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await storyRuntime({
  prefix: 's05a3_t41-', port: 28341, apiPort: 29341,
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
    const id = (await response.json()).data.task_id
    const request = response.request().headers()['idempotency-key']
    assert.ok(request)
    process.stdout.write(JSON.stringify({ request, id, angle }) + '\n')
    return { id, prompt }
  }
  const read = id => send(api + '/api/v1/film/tasks/' + id + '/result')
  await button('选用档案照 ' + alternative.id).click()
  await send(controls, { media_hold: true })
  const first = await submit('江涛', '侧面')
  for (let i = 0; i < 100 && !(await send(controls)).media_calls.length; i++) await page.waitForTimeout(100)
  assert.equal((await send(controls)).media_calls.length, 1)
  await send(controls, { unavailable_media_key: 'files/' + blue.id + '.png', media_hold: false })
  await page.getByText('已归档，尚未补入原演员档案').waitFor({ timeout: 18000 })
  const failed = await read(first.id)
  process.stdout.write(JSON.stringify({ first: first.id, outputs: failed.outputs }) + '\n')
  const file = failed.outputs[0].file_id
  assert.equal(failed.outputs[0].delivery_status, 'conflicted')
  await send(controls, { unavailable_media_key: null })
  assert.deepEqual(await reread(), initial)
  assert.equal((await send(studio + '/files/' + file)).usage_count, 0)
  const downloadFirst = async () => {
    const response = await page.request.get(studio + '/files/' + file + '/download')
    assert.equal(response.status(), 200)
    return response.body()
  }
  const archivedBytes = await downloadFirst()
  const history = async () => {
    await page.goto(origin)
    await button('任务中心').click()
    await page.getByRole('dialog', { name: '任务中心' }).getByRole('button', { name: /历\s*史/ }).click()
    await page.getByRole('row').filter({ hasText: '演员补图' }).getByRole('button', { name: '查看结果' }).first().click({ timeout: 5000 })
  }
  await history()
  const dialog = page.getByRole('dialog', { name: '任务结果' })
  await dialog.getByText('江涛 · ' + actor.id).waitFor({ timeout: 5000 })
  await button('恢复原交付').click({ timeout: 4000 })
  const delivery = studio + '/generation-tasks/appearance-tasks/' + first.id + '/delivery'
  const restore = async status => {
    const [response] = await Promise.all([
      page.waitForResponse(r => r.url().endsWith('/' + first.id + '/delivery') && r.request().method() === 'POST', {timeout: 5000}),
      button('确认补交').click({timeout: 4000}),
    ])
    assert.equal(response.status(), status, await response.text())
    if (status !== 200) {
      // 响应到达后仍需等页面展示失败、解除提交锁，才能切换下一轮受控权限。
      const modal = page.getByRole('dialog', { name: '恢复原交付', exact: true })
      await modal.getByRole('alert').waitFor({ timeout: 5000 })
      await modal.getByRole('button', { name: '确认补交' }).and(page.locator(':enabled:not(.ant-btn-loading)')).waitFor({ timeout: 5000 })
    }
    return (await response.json()).data
  }
  await send(controls, { subject: ['default', 'admin'], unavailable_actions: ['update'] })
  await restore(503)
  await send(controls, { subject: ['default', 'admin'], denied_actions: ['update'] })
  await restore(403)
  await send(controls, { subject: ['default', 'admin'], denied_actions: ['execute'] })
  await restore(403)
  await send(controls, { subject: ['default', 'admin'], unavailable_media_key: 'generated/' + first.id + '/0' })
  await restore(409)
  await send(controls, { subject: ['default', 'admin'], unavailable_media_key: 'files/' + blue.id + '.png' })
  await restore(409)
  await send(controls, { unavailable_media_key: null })
  assert.deepEqual(await reread(), initial)
  const independent = await device({ viewport: { width: 1280, height: 800 } })
  // 两个客户端在同一时点放行，分别由浏览器提交原请求、由独立上下文重放。
  let replay
  await page.route('**/' + first.id + '/delivery', async route => {
    replay = independent.request.post(delivery)
    await route.continue()
  }, { times: 1 })
  const receipt = await restore(200)
  assert.deepEqual((await (await replay).json()).data, receipt)
  assert.equal(receipt.file_id, file)
  assert.equal(receipt.delivery_status, 'published')
  await dialog.getByText('已补入原演员档案', { exact: true }).waitFor({timeout: 4000})
  const [, photos, casting] = await reread()
  assert.deepEqual(casting, initial[2])
  assert.deepEqual(photos.items.filter(row => row.file_id !== file), initial[1].items)
  const member = photos.items.find(row => row.file_id === file)
  assert.deepEqual([member.view_angle, member.is_primary, member.is_view_default], ['LEFT', false, false])
  assert.equal((await send(studio + '/files/' + file)).usage_count, 1)
  assert.deepEqual((await read(first.id)).outputs, [receipt])
  assert.deepEqual(await downloadFirst(), archivedBytes)
  assert.equal((await send(controls)).media_calls.length, 1)
  process.stdout.write(JSON.stringify({task: first.id, receipt, member: member.id}) + '\n')
  assert.equal((await page.request.delete(studio + '/files/' + file)).status(), 409)
  for (const subject of [['default', 'reader'], ['another', 'admin']]) {
    await send(controls, { subject })
    assert.equal((await page.request.post(delivery)).status(), 404)
  }
  await send(controls, { subject: ['default', 'admin'] })
  const target = name => send(actors, { id: crypto.randomUUID(), project_id: project.id, name })
  const old = await target('张河')
  await open(old.name)
  await field('外貌要求').fill('青年黑发')
  await send(controls, { media_hold: true })
  const second = await submit(old.name, '背面')
  for (let i = 0; i < 100 && (await send(controls)).media_calls.length < 2; i++) await page.waitForTimeout(100)
  assert.equal((await send(controls)).media_calls.length, 2)
  assert.ok((await page.request.delete(actors + '/' + old.id)).ok())
  const replacement = await target(old.name)
  await send(controls, { media_hold: false })
  await page.getByText('已归档，尚未补入原演员档案').waitFor({ timeout: 18000 })
  const lost = await read(second.id)
  const otherFile = lost.outputs[0].file_id
  const otherUrl = studio + '/files/' + otherFile
  const original = await page.request.get(otherUrl + '/download')
  assert.equal(original.status(), 200)
  const bytes = await original.body()
  assert.deepEqual([...bytes.subarray(0, 4)], [137, 80, 78, 71])
  assert.equal(lost.outputs[0].delivery_status, 'conflicted')
  const recover = id => page.request.post(studio + '/generation-tasks/appearance-tasks/' + id + '/delivery')
  assert.equal((await recover(second.id)).status(), 409)
  await history()
  await dialog.getByText('张河 · ' + old.id).waitFor({ timeout: 5000 })
  assert.equal(await button('恢复原交付').count(), 0)
  const chooseReplacement = async () => {
    await button('另行采用').click({ timeout: 4000 })
    await page.getByRole('radio', { name: new RegExp(replacement.id) }).check({ timeout: 5000 })
  }
  const replacementImages = actors + '/' + replacement.id + '/images'
  const beforeAdoption = await send(replacementImages)
  await chooseReplacement()
  const adoption = page.getByRole('dialog', { name: '另行采用', exact: true })
  await adoption.getByRole('button', { name: /取\s*消/ }).click({ timeout: 4000 })
  await adoption.waitFor({ state: 'hidden' })
  assert.deepEqual(await send(replacementImages), beforeAdoption)
  assert.equal((await send(otherUrl)).usage_count, 0)
  assert.deepEqual((await read(second.id)).outputs, lost.outputs)
  assert.equal((await send(controls)).media_calls.length, 2)
  await chooseReplacement()
  const append = actors + '/' + replacement.id + '/candidate-photos'
  const confirm = async status => {
    const [response] = await Promise.all([
      page.waitForResponse(r => r.url().endsWith('/' + replacement.id + '/candidate-photos') && r.request().method() === 'POST', {timeout: 5000}),
      button('确认补入档案').click({timeout: 4000}),
    ])
    assert.equal(response.status(), status, await response.text())
    return response.request().postDataJSON()
  }
  await send(controls, { subject: ['default', 'admin'], unavailable_actions: ['update'] })
  await confirm(503)
  await send(controls, { subject: ['default', 'admin'], denied_actions: ['update'] })
  await confirm(403)
  await send(controls, { subject: ['default', 'admin'] })
  const added = await confirm(201)
  const [newMember] = await send(append, added)
  assert.deepEqual([newMember.file_id, newMember.view_angle], [otherFile, 'BACK'])
  assert.deepEqual((await send(replacementImages)).items.filter(row => row.file_id), [newMember])
  assert.equal((await send(otherUrl)).usage_count, 1)
  assert.deepEqual(await (await page.request.get(otherUrl + '/download')).body(), bytes)
  assert.deepEqual((await read(second.id)).outputs, lost.outputs)
  await dialog.getByText('已采用至演员「张河」').waitFor({ timeout: 4000 })
  process.stdout.write(JSON.stringify({ second: second.id, old: old.id, replacement: replacement.id, otherFile, member: newMember.id }) + '\n')
  assert.equal((await page.request.post(append, {data: { ...added, request_id: crypto.randomUUID() }})).status(), 409)
  assert.equal((await page.request.delete(otherUrl)).status(), 409)
  assert.equal((await recover(second.id)).status(), 409)
  await send(controls, { pause_worker: true })
  await open(actor.name)
  const third = await submit(actor.name, '背面')
  assert.equal((await send(api + '/api/v1/film/tasks/' + third.id + '/cancel', {})).status, 'cancelled')
  assert.equal((await recover(third.id)).status(), 409)
  assert.deepEqual((await read(third.id)).outputs, [])
  await send(controls, { pause_worker: false })
  assert.deepEqual((await reread())[1], photos)
  const { media_calls, calls } = await send(controls)
  assert.deepEqual(calls, [])
  assert.deepEqual(media_calls.map(entry => entry.body.prompt), [first.prompt, second.prompt])
  assert.deepEqual(media_calls[0].body.images, [{ image_url: 'data:image/png;base64,' + blue.buffer.toString('base64') }])
  const source = api + '/api/v1/film/tasks/asset-images/actor/' + replacement.id + '/' + newMember.id + '/parameters'
  assert.equal((await send(source))?.task_id, second.id)
  await send(controls, { subject: ['default', 'reader'] })
  const hidden = await page.request.get(source)
  assert.ok(hidden.status() === 404 || (await hidden.json()).data === null)
} finally { await cleanup() }
