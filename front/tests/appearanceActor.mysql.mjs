// 样本 D、H。已有演员试验仅产出候选。
import { recordEvidence } from './appearance-evidence.mjs'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await storyRuntime({
  prefix: 's05a3_t14-', port: 28314, apiPort: 29314,
  env: { PORTRAIT_BROWSER_FIXTURE: '1', CHAPTER_IDENTITY_TEST: '1' },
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
  const front = await add(red, 'FRONT')
  const alternative = await add(blue, 'FRONT')
  await add(green, 'LEFT')
  const records = [profile, images, studio + '/entities/character/' + role.id]
  const reread = () => Promise.all(records.map(path => send(path)))
  const initial = await reread()
  const open = async name => {
    await page.goto(origin + '/projects/' + project.id + '?tab=actors')
    await button(name).first().click()
    await page.locator('input[value="' + name + '"]').waitFor()
    await button('试验外貌').click({ timeout: 4000 })
  }
  await open('江涛')
  await page.getByText('参考演员 · 江涛').waitFor({ timeout: 4000 })
  const reference = page.getByRole('img', { name: '参考图 1', exact: true })
  assert.ok((await reference.getAttribute('src')).includes(front.file_id))
  await button('选用档案照 ' + alternative.id).click()
  assert.ok((await reference.getAttribute('src')).includes(blue.id))
  await button('取用演员特征').click()
  assert.match(await field('演员基础特征').inputValue(), /鼻梁有痣/)
  await field('演员基础特征').fill('鼻梁有痣')
  await field('角色表现要求').fill('青年林渡，十八岁')
  await field('外貌要求').fill('保持五官辨识度')
  await field('本次建议').fill('浅色短发')
  const prompt = await field('最终提示词').inputValue()
  assert.match(prompt, /保持五官辨识度.*鼻梁有痣.*青年林渡，十八岁.*浅色短发.*参考图 1：外貌/s)
  assert.doesNotMatch(prompt, /黑发|身份保密|江涛/)
  assert.deepEqual(await reread(), initial)

  const empty = await send(actors, { id: crypto.randomUUID(), project_id: project.id, name: '张河' })
  const library = await send(actors, { id: crypto.randomUUID(), name: '库演员' })
  const endpoint = studio + '/generation-tasks/projects/' + project.id + '/appearance-candidates'
  const attempt = async (source_actor_id, file_id, status) => {
    const response = await page.request.post(endpoint, { data: {
      appearance: '短发', source_actor_id, references: [{ file_id, purpose: 'appearance', source_image_id: alternative.id }],
    } })
    assert.equal(response.status(), status, await response.text())
  }
  await attempt(undefined, blue.id, 422)
  await attempt(library.id, blue.id, 404)
  await attempt(empty.id, blue.id, 409)
  await attempt(actor.id, red.id, 409)
  await send(controls, { unavailable_media_key: 'files/' + blue.id + '.png' })
  const submit = () => Promise.all([
    page.waitForResponse(r => r.url().endsWith('/appearance-candidates') && r.request().method() === 'POST'),
    button('生成候选').click(),
  ])
  const [failed] = await submit()
  assert.equal(failed.status(), 409, await failed.text())
  await page.getByText(/失效图片请重新选择/).waitFor({ timeout: 4000 })
  assert.deepEqual((await send(controls)).media_calls, [])
  assert.equal(await field('最终提示词').inputValue(), prompt)
  await send(controls, { unavailable_media_key: null })
  const [response] = await submit()
  assert.equal(response.status(), 201, await response.text())
  const { data: { task_id } } = await response.json()
  await page.getByText('已归档，待采用', { exact: true }).waitFor({timeout: 15000})
  const url = api + '/api/v1/film/tasks/' + task_id + '/result'
  const result = await send(url)
  assert.equal(result.metadata.appearance_candidate.execution_prompt, prompt)
  assert.deepEqual(result.metadata.appearance_candidate.references, [{ file_id: blue.id, purpose: 'appearance' }])
  assert.deepEqual(result.metadata.appearance_candidate.actor, { id: actor.id, name: '江涛', image_ids: [alternative.id] })
  const { calls, media_calls } = await send(controls)
  assert.deepEqual(calls, [])
  assert.equal(media_calls.length, 1)
  const [{ path, body }] = media_calls
  assert.equal(path, '/v1/images/edits')
  assert.equal(body.prompt, prompt)
  assert.deepEqual(body.images, [blue].map(file => ({ image_url: 'data:image/png;base64,' + file.buffer.toString('base64') })))

  const output = result.outputs[0].file_id
  const region = name => page.getByRole('region', { name, exact: true })
  const album = region('正式相册')
  await album.waitFor({ timeout: 4000 })
  const photos = await album.getByRole('img').evaluateAll(images => images.map(image => image.src))
  assert.equal(photos.length, 3)
  assert.ok([red, blue, green].every(file => photos.some(url => url.includes(file.id))))
  assert.ok((await region('外貌候选').getByRole('img').getAttribute('src')).includes(output))
  await region('任务执行记录').getByText('任务编号 · ' + task_id).waitFor({ timeout: 4000 })
  assert.equal((await send(studio + '/files/' + output)).usage_status, 'history')
  await open('江涛')
  assert.deepEqual(await reread(), initial)
  await page.goto(origin)
  await button('任务中心').click()
  await page.getByRole('dialog', { name: '任务中心' }).getByRole('button', { name: /历\s*史/ }).click()
  await page.getByRole('row').filter({ hasText: '外貌候选' }).getByRole('button', { name: '查看结果' }).click()
  const dialog = page.getByRole('dialog', { name: '任务结果' })
  await dialog.getByText(prompt, { exact: true }).waitFor()

  await dialog.getByText('江涛 · ' + actor.id).waitFor({ timeout: 5000 })
  assert.ok((await dialog.getByRole('img', { name: '参考图 1', exact: true }).getAttribute('src')).includes(blue.id))
  await open('张河')
  await page.getByText(/暂无档案照，可填写外貌要求/).waitFor()
  assert.equal(await reference.count(), 0)
  assert.equal(await field('外貌要求').inputValue(), '')
  await field('外貌要求').fill('短发')
  const [textOnly] = await submit()
  assert.equal(textOnly.status(), 201, await textOnly.text())
  await page.getByText('已归档，待采用', { exact: true }).waitFor({ timeout: 15000 })
  const final = await send(controls)
  assert.deepEqual(final.calls, [])
  assert.equal(final.media_calls.length, 2)
  assert.equal(final.media_calls[1].path, '/v1/images/generations')
  assert.ok(!final.media_calls[1].body.images?.length)
  assert.deepEqual(await reread(), initial)
  const purple = await upload('purple', null)
  const libraryImages = actors + '/' + library.id + '/images'
  const photo = await send(libraryImages, { request_id: crypto.randomUUID(), file_id: purple.id, view_angle: 'FRONT' })
  const libraryBefore = await send(libraryImages)
  await page.goto(origin + '/assets?tab=actor')
  await page.getByRole('link', { name: '库演员', exact: true }).click()
  await button('试验外貌').click()
  await page.getByText(/资产库.*候选.*1 张辨识图/).waitFor()
  assert.ok((await reference.getAttribute('src')).includes(purple.id))
  await button('移除参考图 1').click()
  assert.equal(await field('外貌要求').inputValue(), '')
  await button('选用档案照 ' + photo.id).click()
  const [libraryResponse] = await submit()
  assert.equal(libraryResponse.status(), 201, await libraryResponse.text())
  await page.getByText('已归档，待采用', { exact: true }).waitFor({ timeout: 15000 })
  const libraryTask = (await libraryResponse.json()).data.task_id
  const basis = (await send(api + '/api/v1/film/tasks/' + libraryTask + '/result')).metadata.appearance_candidate
  assert.equal(basis.project_id, null)
  assert.equal(basis.actor.id, library.id)
  assert.deepEqual(await send(libraryImages), libraryBefore)
  const totals = await send(controls)
  assert.deepEqual(totals.calls, [])
  assert.equal(totals.media_calls.length, 3)
  assert.deepEqual(totals.media_calls[2].body.images, [{ image_url: 'data:image/png;base64,' + purple.buffer.toString('base64') }])
  recordEvidence({ libraryTask, project: project.id, task_id, output, actor: result.metadata.appearance_candidate.actor, prompt, path, count: totals.media_calls.length })
  // J。暂停领取后才更改演员和角色，再从历史预览两次单张新任务。
  await send(controls, { pause_worker: true })
  await open('江涛')
  await button('取用演员特征').click()
  await field('角色表现要求').fill('十八岁')
  await field('本次建议').fill('带一颗痣')
  const frozen = await field('最终提示词').inputValue()
  const [queued] = await submit()
  assert.equal(queued.status(), 201)
  const source = (await queued.json()).data
  const taskRead = id => send(api + '/api/v1/film/tasks/' + id + '/result')
  const original = await taskRead(source.task_id)
  assert.equal(original.status, 'queued')
  await page.goto(origin)
  await send(profile, { hair: '银发', expected_settings: { hair: '黑发' } }, 'PATCH')
  await send(records[2], { description: '二十岁', expected_settings: { description: '身份保密' } }, 'PATCH')
  await send(images + '/' + alternative.id, {
    is_primary: true, is_view_default: true,
    expected_choice: { file_id: blue.id, view_angle: 'FRONT', primary: front.id, view_default: front.id },
  }, 'PATCH')
  const edited = await reread()
  assert.equal((await send(controls)).media_calls.length, 3)
  // S05a.2 03.2：已归档候选和执行中任务都必须留在原演员一侧。
  await send(controls, { media_hold: true, pause_worker: false })
  try {
    for (let i = 0; i < 120 && (await taskRead(source.task_id)).status === 'queued'; i++) await page.waitForTimeout(100)
    assert.equal((await taskRead(source.task_id)).status, 'running')
    const prior = await taskRead(task_id)
    assert.equal(prior.outputs[0].file_id, output)
    for (const photos of [[], [{ id: alternative.id, file_id: blue.id, view_angle: 'FRONT', is_primary: true, is_view_default: true }]]) {
      const copy = await send(profile + '/derive', {
        id: crypto.randomUUID(), name: '衍生' + photos.length, project_id: project.id,
        hair: '银发', expected_actor_fields: { hair: '银发' }, expected_profile_images: photos,
      })
      assert.equal(copy.derived_from_id, actor.id)
      assert.deepEqual(copy.references, [])
      const members = await send(actors + '/' + copy.id + '/images')
      for (const slot of members.items.filter(row => !row.file_id)) assert.ok(!slot.is_primary && !slot.is_view_default)
      assert.deepEqual(members.items.filter(row => row.file_id).map(row => row.file_id), photos.map(row => row.file_id))
      assert.deepEqual(await taskRead(task_id), prior)
      const live = await taskRead(source.task_id)
      assert.equal(live.status, 'running')
      assert.equal(live.metadata.appearance_candidate.actor.id, actor.id)
      assert.deepEqual(await reread(), edited)
    }
  } finally { await send(controls, { media_hold: false }) }
  const wait = async id => {
    for (let i = 0; i < 120 && (await taskRead(id)).status !== 'succeeded'; i++) await page.waitForTimeout(150)
    const task = await taskRead(id)
    assert.equal(task.status, 'succeeded')
    assert.equal(task.initiator_user_id, original.initiator_user_id)
    assert.equal(task.metadata.appearance_candidate.creation_id, source.creation_id)
    assert.equal(task.metadata.appearance_candidate.project_id, project.id)
    assert.equal(task.outputs[0].delivery_status, 'skipped')
    return task
  }
  const resumed = await wait(source.task_id)
  assert.equal(resumed.metadata.appearance_candidate.execution_prompt, frozen)
  await button('任务中心').click()
  await page.getByRole('dialog', { name: '任务中心' }).getByRole('button', { name: /历\s*史/ }).click()
  await page.getByRole('row').filter({ hasText: '外貌候选' }).filter({ hasText: '潮汐' }).first().getByRole('button', { name: '查看结果' }).click()
  await dialog.getByText(frozen, {exact:true}).waitFor({timeout:5000})
  const preview = page.getByRole('dialog', { name: '新任务预览' })
  const regenerate = async (label, text, file) => {
    await dialog.getByRole('button', {name:label}).click()
    await preview.getByText(text, {exact:true}).waitFor({timeout:5000})
    assert.ok((await preview.getByRole('img', {name:'参考图 1'}).getAttribute('src')).includes(file.id))
    const [reply] = await Promise.all([
      page.waitForResponse(r => r.url().endsWith('/appearance-candidates') && r.request().method() === 'POST'),
      preview.getByRole('button', {name:'确认生成新任务'}).click(),
    ])
    assert.equal(reply.status(), 201, await reply.text())
    const id = (await reply.json()).data.task_id
    return wait(id)
  }
  const classic = await regenerate('按原参数再生', frozen, red)
  const updated = frozen.replace('黑发', '银发').replace('本次建议：带一颗痣\n', '')
  const current = await regenerate('按最新资料再生', updated, blue)
  assert.equal(new Set([resumed,classic,current].map(task => task.task_id)).size, 3)
  assert.deepEqual(await taskRead(source.task_id), resumed)
  assert.deepEqual(await reread(), edited)
  const end = await send(controls)
  assert.equal(end.media_calls.length, 6)
  assert.deepEqual(end.calls, [])
  const [prior, repeat, latest] = end.media_calls.slice(3).map(row => row.body)
  assert.equal(prior.prompt, frozen)
  assert.deepEqual(prior.images, [{ image_url: 'data:image/png;base64,' + red.buffer.toString('base64') }])
  assert.deepEqual(repeat, prior)
  assert.deepEqual(latest, {...prior, prompt:updated, images:[{image_url:'data:image/png;base64,' + blue.buffer.toString('base64')}]})
  recordEvidence({resumed:resumed.task_id, classic:classic.task_id, current:current.task_id, images:end.media_calls.length})
} finally {
  await cleanup()
}
