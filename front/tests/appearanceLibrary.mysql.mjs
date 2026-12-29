// 样本 B。采用只公开获准的库成员，不连带公开候选或任务。
import { deniedCandidateAdoption } from './appearance-private-adoption.mjs'
import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'
import { defaultPrompt } from './appearancePrompt.mjs'

const { api, studio, origin, device, cleanup } = await storyRuntime({
  prefix: 's05a3_t05-', port: 28305, apiPort: 29305,
  env: { PORTRAIT_BROWSER_FIXTURE: '1', CHAPTER_IDENTITY_TEST: '1' },
})
try {
  let page = await device({ viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send, track } = storyboardRequests(page, controls)
  const project = await send(studio + '/projects', { id: crypto.randomUUID(), name: '潮汐', style: '真人都市' })
  const button = name => page.getByRole('button', { name, exact: true })
  const openLibrary = async () => {
    await page.goto(origin + '/assets?tab=actor')
    await button('新建演员').first().click()
    await page.getByRole('button', { name: /^智能创建/ }).click({ timeout: 5000 })
    await page.getByText(/资产库.*候选.*1 张辨识图/).waitFor({ timeout: 5000 })
  }
  await page.goto(origin + '/projects/' + project.id + '?tab=actors')
  await button('新建').first().waitFor()
  await openLibrary()
  const appearance = '年轻男子，圆脸，短发'
  await page.getByRole('textbox', { name: '外貌要求' }).fill(appearance)
  const submission = page.waitForResponse(r => r.url().endsWith('/appearance-candidates') && r.request().method() === 'POST')
  await button('生成候选').click()
  const response = await submission
  assert.equal(response.status(), 201, await response.text())
  const { data: originalReceipt } = await response.json()
  const { task_id } = originalReceipt
  await page.getByText('已归档，待采用', { exact: true }).waitFor()
  const tasks = api + '/api/v1/film/tasks'
  const resultUrl = tasks + '/' + task_id + '/result'
  const result = await send(resultUrl)
  assert.equal(result.status, 'succeeded')
  assert.equal(result.metadata.appearance_candidate.project_id, null)
  assert.equal(result.initiator_user_id, 'admin')
  const { items } = await send(tasks)
  assert.deepEqual(items.map(row => [row.task_id, row.target_type, row.target_id, row.project_id]),
    [[task_id, 'library_appearance_candidate', 'default', null]])
  assert.deepEqual((await send(tasks + '?project_id=' + project.id)).items, [])
  const fileId = result.outputs[0].file_id
  const file = studio + '/files/' + fileId
  const detail = await send(file)
  assert.deepEqual(detail.projects, {})
  assert.equal(detail.usage_status, 'in_use')
  assert.deepEqual(detail.asset_locations, [])
  const original = await page.request.get(file + '/download')
  assert.equal(original.status(), 200)
  const bytes = await original.body()
  assert.equal(bytes.subarray(1, 4).toString(), 'PNG')
  assert.deepEqual((await send(studio + '/entities/actor')).items, [])
  const reopen = async () => {
    await page.context().close()
    page = await device({ viewport: { width: 1440, height: 900 } })
    track(page)
  }
  await button('外貌要求').click()
  await page.getByRole('textbox', { name: '外貌要求' }).fill('未提交的灰眉')
  await page.getByText('已暂存到本浏览器，清除数据或换设备后无法恢复。').waitFor()
  await reopen()
  await openLibrary()
  await button('找回已提交的候选').click()
  await page.getByRole('button', { name: new RegExp(task_id) }).click({ timeout: 5000 })
  await page.getByText('已归档，待采用', { exact: true }).waitFor()
  assert.equal(await page.getByRole('textbox', { name: '外貌要求' }).inputValue(), appearance)
  await reopen()
  await page.goto(origin)
  await button('任务中心').click()
  await page.getByRole('dialog', { name: '任务中心' }).getByRole('button', { name: /历\s*史/ }).click()
  const history = page.getByRole('dialog', { name: '任务历史' })
  const row = history.getByRole('row').filter({ hasText: '外貌候选' }).filter({ hasText: '资产库' })
  await row.getByRole('button', { name: '查看结果' }).click({ timeout: 5000 })
  const dialog = page.getByRole('dialog', { name: '任务结果' })
  await dialog.locator('li img').waitFor()
  assert.equal(await dialog.locator('li img').getAttribute('data-preview-file-id'), fileId)
  await reopen()
  const endpoint = studio + '/generation-tasks/library/appearance-candidates'
  const owner = ['default', 'admin']
  const key = response.request().headers()['idempotency-key']
  assert.ok(key)
  const replay = () => page.request.post(endpoint, {
    data: response.request().postDataJSON(), headers: { 'Idempotency-Key': key },
  })
  const previous = await replay()
  assert.equal(previous.status(), 201, await previous.text())
  assert.deepEqual((await previous.json()).data, { ...originalReceipt, reused: true, status: 'succeeded' })
  const visible = async () => (await send(studio + '/files')).items.some(row => row.id === fileId)
  const checkOriginal = async () => {
    assert.equal(await visible(), true)
    assert.equal((await send(file)).id, fileId)
    assert.deepEqual(await (await page.request.get(file + '/download')).body(), bytes)
  }
  await checkOriginal()
  for (const action of ['execute', 'create']) {
    await send(controls, { subject: owner, denied_actions: [action] })
    assert.equal((await page.request.post(endpoint, { data: { appearance } })).status(), 403)
  }
  await send(controls, { subject: ['default', 'library-manager'] })
  assert.equal((await replay()).status(), 409)
  await checkOriginal()
  assert.deepEqual((await send(tasks)).items, [])
  assert.equal((await page.request.get(resultUrl)).status(), 404)
  for (const subject of [['default', 'artist'], ['another', 'admin']]) {
    await send(controls, { subject })
    assert.equal(await visible(), false)
    assert.deepEqual((await send(tasks)).items, [])
    for (const url of [file, file + '/download', resultUrl]) {
      const denied = await page.request.get(url)
      assert.ok([403, 404].includes(denied.status()), url + ' ' + denied.status())
    }
    const data = { id: crypto.randomUUID(), name: '无权采用', images: [{ file_id: fileId, view_angle: 'FRONT' }] }
    const adopt = await page.request.post(studio + '/entities/actor/image-source', { data })
    assert.ok([403, 404].includes(adopt.status()), await adopt.text())
    if (subject[0] === 'default') {
      const repeat = await page.request.post(endpoint, { data: response.request().postDataJSON() })
      assert.equal(repeat.status(), 403)
    }
    assert.equal((await page.request.post(endpoint, { data: { appearance, task_id, target_id: 'default' } })).status(), 422)
    assert.deepEqual((await send(studio + '/entities/actor')).items, [])
  }
  await send(controls, { subject: owner })
  assert.equal((await page.request.delete(file)).status(), 409)
  await checkOriginal()
  assert.deepEqual((await send(tasks)).items.map(task => task.task_id), [task_id])
  assert.deepEqual((await send(studio + '/entities/actor')).items, [])
  const share = await page.request.put(file + '/projects/' + project.id + '?request_id=' + crypto.randomUUID())
  const adoptProject = await page.request.post(studio + '/entities/actor/image-source', { data: {
    id: crypto.randomUUID(), project_id: project.id, name: '错投项目', images: [{ file_id: fileId, view_angle: 'FRONT' }],
  } })
  assert.deepEqual([share.status(), adoptProject.status()], [403, 403])
  assert.deepEqual((await send(file)).projects, {})
  const { media_calls, calls } = await send(controls)
  assert.deepEqual(calls, [])
  assert.equal(media_calls.length, 1)
  assert.equal(media_calls[0].body.prompt, defaultPrompt(appearance))
  process.stdout.write(JSON.stringify({ task_id, fileId, project: project.id, media: media_calls[0].body, calls }) + '\n')
  await openLibrary()
  await button('找回已提交的候选').click()
  await page.getByRole('button', { name: new RegExp(task_id) }).click()
  await button('继续调整').click({ timeout: 4000 })
  const secondPrompt = '雪夜，方脸，短发'
  await page.getByRole('textbox', { name: '外貌要求' }).fill(secondPrompt)
  const next = page.waitForResponse(r => r.url().endsWith('/library/appearance-candidates') && r.request().method() === 'POST')
  await button('生成候选').click()
  const second = (await (await next).json()).data.task_id
  await page.getByText('已归档，待采用', { exact: true }).waitFor()
  const secondUrl = tasks + '/' + second + '/result'
  const secondResult = await send(secondUrl)
  const secondId = secondResult.outputs[0].file_id
  const creation = result.metadata.appearance_candidate.creation_id
  assert.match(creation, /^[a-f0-9]{32}$/)
  assert.equal(secondResult.metadata.appearance_candidate.creation_id, creation)
  const rounds = studio + '/generation-tasks/appearance-candidates/' + creation + '/rounds'
  assert.deepEqual((await send(rounds)).map(row => row.task_ids), [[second], [task_id]])
  process.stdout.write(JSON.stringify({ creation, first: task_id, second }) + '\n')
  const secondFile = studio + '/files/' + secondId
  const secondBytes = await (await page.request.get(secondFile + '/download')).body()
  assert.notDeepEqual(bytes, secondBytes)
  await button('选用这张图片').click({ timeout: 4000 })
  await button('取消选择').click()
  const artist = ['default', 'artist']
  const actors = studio + '/entities/actor'
  const deniedRead = async url => {
    const r = await page.request.get(url)
    assert.ok([403, 404].includes(r.status()), url + ' ' + r.status())
  }
  await send(controls, { subject: artist })
  await deniedRead(rounds)
  await deniedRead(file + '/download')
  await deniedRead(secondFile + '/download')
  assert.deepEqual((await send(actors)).items, [])
  await send(controls, { subject: owner })
  await button('选用这张图片').click()
  await page.getByRole('textbox', { name: '演员姓名' }).fill('江涛')
  await page.getByRole('textbox', { name: '外貌补充信息（可选）' }).fill('短发')
  await page.getByRole('combobox', { name: '档案照视角' }).click()
  await page.locator('.ant-select-item-option').getByText('正面', { exact: true }).click()
  const create = actors + '/image-source'
  const saving = page.waitForResponse(r => r.url().endsWith('/entities/actor/image-source') && r.request().method() === 'POST')
  await button('确认创建演员').click()
  const saved = await saving
  assert.equal(saved.status(), 201, await saved.text())
  const actor = (await saved.json()).data
  assert.equal(actor.origin, 'created')
  const payload = saved.request().postDataJSON()
  assert.deepEqual(payload.images, [{ file_id: secondId, view_angle: 'FRONT' }])
  assert.equal((await send(create, payload)).id, actor.id)
  await reopen()
  await page.goto(origin + '/assets?tab=actor')
  await page.getByText('江涛', { exact: true }).first().waitFor({ timeout: 5000 })
  const asset = actors + '/' + actor.id
  const checkLibrary = async (initiator = false) => {
    assert.deepEqual((await send(actors)).items.map(item => item.id), [actor.id])
    const profile = await send(asset)
    assert.equal(profile.project_id, null)
    assert.equal(profile.name, '江涛')
    assert.equal(profile.supplementary_info, '短发')
    assert.equal(profile.description, '短发')
    assert.ok(!profile.style)
    const members = (await send(asset + '/images')).items
    assert.deepEqual(members.map(m => [m.file_id, m.view_angle, m.is_primary, m.is_view_default]),
      [[secondId, 'FRONT', true, true]])
    const source = tasks + '/asset-images/actor/' + actor.id + '/' + members[0].id + '/parameters'
    if (initiator) assert.equal((await send(source))?.task_id, second)
    else {
      const hidden = await page.request.get(source)
      assert.ok(hidden.status() === 404 || (hidden.status() === 200 && (await hidden.json()).data === null))
    }
    const adopted = await send(secondFile)
    if (!initiator) assert.deepEqual(adopted.task_locations, [])
    assert.equal(adopted.usage_status, 'in_use')
    assert.equal(adopted.visible_usage_count, initiator ? 2 : 1)
    assert.deepEqual(adopted.asset_locations.map(m => [m.asset_id, m.image_id]), [[actor.id, members[0].id]])
    assert.deepEqual(await (await page.request.get(secondFile + '/download')).body(), secondBytes)
    for (const row of [profile, members, adopted, (await send(studio + '/files')).items]) {
      for (const hidden of [appearance, secondPrompt, creation]) assert.ok(!JSON.stringify(row).includes(hidden))
    }
  }
  process.stdout.write(JSON.stringify({ member: (await send(asset + '/images')).items[0].id }) + '\n')
  await checkLibrary(true)
  assert.equal((await send(secondFile)).usage_count, 2)
  assert.equal((await page.request.delete(secondFile)).status(), 409)
  assert.deepEqual((await send(actors + '?project_id=' + project.id)).items, [])
  assert.deepEqual((await send(studio + '/entities/character?project_id=' + project.id)).items, [])
  for (const subject of [artist, ['default', 'reader'], ['default', 'library-manager'], ['another', 'admin']]) {
    await send(controls, { subject })
    const adoption = await deniedCandidateAdoption(page, asset, null, task_id, fileId)
    process.stdout.write(JSON.stringify({ subject, adoption, media: (await send(controls)).media_calls.length }) + '\n')
    await deniedRead(rounds)
    await deniedRead(rounds + '?project_id=' + project.id)
    await deniedRead(resultUrl)
    await deniedRead(secondUrl)
    assert.deepEqual((await send(tasks)).items, [])
    for (const id of [task_id, second]) {
      const retry = await page.request.post(studio + '/generation-tasks/appearance-tasks/' + id + '/retry')
      assert.equal(retry.status(), 404)
    }
    const more = await page.request.post(endpoint, { data: { appearance: '另一批', creation_id: creation } })
    assert.equal(more.status(), 404)
    process.stdout.write(JSON.stringify({ subject, more: more.status(), tasks: 'private' }) + '\n')
    if (subject[0] === 'another') {
      for (const url of [asset, asset + '/images', file, secondFile, secondFile + '/download']) await deniedRead(url)
      assert.deepEqual((await send(actors)).items, [])
      continue
    }
    await checkLibrary()
    if (subject[1] !== 'library-manager') {
      await deniedRead(file)
      await deniedRead(file + '/download')
      assert.equal(await visible(), false)
      assert.equal((await page.request.post(create, { data: payload })).status(), 403)
      assert.equal((await page.request.post(endpoint, { data: { appearance: secondPrompt } })).status(), 403)
    } else {
      await checkOriginal()
      await openLibrary()
      await button('找回已提交的候选').click()
      await page.getByText('资产库暂无候选任务').waitFor({ timeout: 5000 })
      assert.equal(await page.getByRole('textbox', { name: '外貌要求' }).inputValue(), '')
    }
  }
  await send(controls, { subject: owner })
  await checkOriginal()
  assert.equal((await send(file)).usage_status, 'in_use')
  assert.equal((await send(resultUrl)).outputs[0].file_id, fileId)
  assert.equal((await send(secondUrl)).outputs[0].file_id, secondId)
  const recorded = await send(controls)
  assert.deepEqual(recorded.calls, [])
  assert.deepEqual(recorded.media_calls.map(c => [c.body.prompt, c.body.n]), [[defaultPrompt(appearance), 1], [defaultPrompt(secondPrompt), 1]])
  process.stdout.write(JSON.stringify({ second, secondId, actor: actor.id, media: recorded.media_calls.length }) + '\n')
} finally {
  await cleanup()
}
