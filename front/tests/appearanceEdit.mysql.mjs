// 样本 F。用第一批图片局改，第二批建档选择不进入请求。
import { recordEvidence } from './appearance-evidence.mjs'
import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'
import { defaultPrompt } from './appearancePrompt.mjs'

const { api, studio, origin, device, cleanup } = await storyRuntime({
  prefix: 's05a3_t25-', port: 28325, apiPort: 29325,
  env: { PORTRAIT_BROWSER_FIXTURE: '1', CHAPTER_IDENTITY_TEST: '1', LOOK_ANGLE_FIXTURE: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const project = await send(studio + '/projects', { id: crypto.randomUUID(), name: '潮汐', style: '真人都市' })
  const button = name => page.getByRole('button', { name, exact: true })
  const field = name => page.getByRole('textbox', { name, exact: true })
  const result = id => send(api + '/api/v1/film/tasks/' + id + '/result')
  const download = async id => {
    const response = await page.request.get(studio + '/files/' + id + '/download')
    assert.equal(response.status(), 200)
    return response.body()
  }
  const submit = async (status = 201) => {
    const request = page.waitForResponse(r => r.url().endsWith('/appearance-candidates') && r.request().method() === 'POST')
    await button('生成候选').click()
    const response = await request
    assert.equal(response.status(), status, await response.text())
    if (status !== 201) return
    const { data } = await response.json()
    await page.getByRole('status').filter({ hasText: data.task_id }).getByText('已归档，待采用').waitFor({ timeout: 15000 })
    const task = await result(data.task_id)
    const file = task.outputs[0].file_id
    const bytes = await download(file)
    recordEvidence({ project: project.id, ...data, file, width: bytes.readUInt32BE(16) })
    return { ...data, file, bytes, basis: task.metadata.appearance_candidate }
  }
  await page.goto(origin + '/projects/' + project.id + '?tab=actors')
  await button('新建').first().click()
  await page.getByRole('button', { name: /^智能创建/ }).click()
  await field('外貌要求').fill('卷发')
  const first = await submit()
  await button('放到左侧').click()
  await button('继续调整').click()
  await field('外貌要求').fill('短发')
  const second = await submit()
  assert.notDeepEqual(first.bytes, second.bytes)
  assert.deepEqual(second.basis.references, [])
  await button('选用这张图片').click()
  await button('生成与选择').click()
  const old = page.getByRole('group', { name: '左侧', exact: true })
  const edit = () => old.getByRole('button', { name: '局部修改', exact: true }).click({ timeout: 4000 })
  // 另一浏览器明确采用第一批。之后的局改不应更换正式成员。
  const other = await device({ viewport: { width: 1440, height: 900 } })
  await other.goto(origin + '/projects/' + project.id + '?tab=actors&candidateTask=' + first.task_id)
  await other.getByRole('button', { name: '选用这张图片' }).click({ timeout: 8000 })
  await other.getByRole('textbox', { name: '演员姓名' }).fill('江涛')
  const save = other.waitForResponse(r => r.url().endsWith('/actor/image-source') && r.request().method() === 'POST')
  await other.getByRole('button', { name: '确认创建演员' }).click()
  const saved = await save
  assert.equal(saved.status(), 201, await saved.text())
  const actor = (await saved.json()).data
  await other.context().close()
  const members = async () => (await send(studio + '/entities/actor/' + actor.id + '/images')).items
  const before = await members()
  assert.deepEqual(before.map(item => item.file_id), [first.file])
  assert.equal(before[0].is_primary, true)
  await edit()
  await field('修改要求').fill('仅将发色改成银色')
  await button('取消').click()
  assert.equal((await send(controls)).media_calls.length, 2)
  const prompt = '仅将发色改成银色'
  const dialog = page.getByRole('dialog', { name: '局部修改图片' })
  await edit()
  assert.ok((await dialog.getByRole('img', { name: '原图' }).getAttribute('src')).includes(first.file))
  await field('修改要求').fill(prompt)
  const confirm = async status => {
    const request = page.waitForResponse(r => r.url().endsWith('/appearance-candidates') && r.request().method() === 'POST')
    await dialog.getByRole('button', { name: '生成', exact: true }).click({ timeout: 5000 })
    const response = await request
    assert.equal(response.status(), status, await response.text())
    if (status === 201) return (await response.json()).data.task_id
    await dialog.getByRole('alert').waitFor({ timeout: 4000 })
  }
  const source = { task_id: first.task_id, ordinal: 0, file_id: first.file }
  const endpoint = studio + '/generation-tasks/projects/' + project.id + '/appearance-candidates'
  for (const [fields, status] of [
    [{ edit_source: { ...source, file_id: second.file } }, 409],
    [{ edit_source: { ...source, ordinal: 1 } }, 409],
    [{ creation_id: second.task_id }, 404],
    [{ references: [{ purpose: 'appearance', file_id: second.file }] }, 422],
    [{ views: ['FRONT', 'LEFT'] }, 422],
    [{ style: '都市' }, 422],
  ]) {
    const response = await page.request.post(endpoint, { data: { creation_id: first.creation_id, appearance: prompt, edit_source: source, ...fields } })
    assert.equal(response.status(), status, await response.text())
  }
  const capability = async supported => {
    const response = await page.request.patch(api + '/api/v1/llm/models/story-image-model', {
      data: { capability_profile: { image_modes: { edit: { supported } } } },
    })
    assert.ok(response.ok(), await response.text())
  }
  await capability(false)
  await confirm(422)
  await button('取消').click()
  await edit()
  await dialog.getByText('当前模型不支持局部修改').waitFor({ timeout: 4000 })
  assert.equal(await dialog.getByRole('button', { name: '生成', exact: true }).isDisabled(), true)
  await button('取消').click()
  await capability(true)
  await edit()
  await field('修改要求').fill(prompt)
  const unavailable_media_key = 'generated/' + first.task_id + '/0'
  await send(controls, { unavailable_media_key })
  await confirm(409)
  assert.equal((await send(controls)).media_calls.length, 2)
  await send(controls, { unavailable_media_key: null, media_fail_next: true })
  const failed = await confirm(201)
  const row = id => page.locator('div[role=status]').filter({ hasText: '任务编号 · ' + id })
  await row(failed).getByRole('button', { name: '核对原图并重试局改' }).click({ timeout: 15000 })
  assert.equal((await result(failed)).status, 'failed')
  assert.deepEqual(await members(), before)
  assert.equal(await field('修改要求').inputValue(), prompt)
  assert.ok((await dialog.getByRole('img', { name: '原图' }).getAttribute('src')).includes(first.file))
  await send(controls, { unavailable_media_key })
  await confirm(409)
  assert.equal((await send(controls)).media_calls.length, 3)
  await send(controls, { unavailable_media_key: null, media_hold: true })
  const changed = await confirm(201)
  await row(changed).getByText('等待生成和归档').waitFor({ timeout: 5000 })
  await button('核对建档').click()
  assert.ok((await page.getByRole('img', { name: '外貌候选', exact: true }).getAttribute('src')).includes(second.file))
  await send(controls, { media_hold: false })
  await button('生成与选择').click()
  await row(changed).getByText('已归档，待采用').waitFor({ timeout: 15000 })
  const task = await result(changed)
  const file = task.outputs[0].file_id
  const bytes = await download(file)
  assert.notDeepEqual(bytes, first.bytes)
  for (const id of [failed, changed]) {
    const { metadata: { appearance_candidate: basis } } = await result(id)
    assert.equal(basis.creation_id, first.creation_id)
    assert.deepEqual(basis.edit_source, source)
    assert.equal(basis.execution_prompt, prompt)
    assert.deepEqual(basis.references, [{ purpose: 'appearance', file_id: first.file }])
  }
  for (const image of [first, second, { task_id: changed, file, bytes }]) {
    assert.equal((await result(image.task_id)).outputs[0].file_id, image.file)
    assert.deepEqual(await download(image.file), image.bytes)
    const locations = (await send(studio + '/files/' + image.file)).asset_locations
    assert.deepEqual(locations.map(location => location.image_id), image === first ? [before[0].id] : [])
  }
  assert.deepEqual((await send(studio + '/entities/actor?project_id=' + project.id)).items.map(item => item.id), [actor.id])
  assert.deepEqual(await members(), before)
  await page.setViewportSize({ width: 375, height: 740 })
  await row(changed).getByRole('button', { name: '局部修改' }).click()
  assert.ok((await dialog.getByRole('img', { name: '原图' }).getAttribute('src')).includes(file))
  assert.ok(await dialog.evaluate(node => node.scrollWidth <= node.clientWidth + 1))
  await dialog.getByRole('button', { name: '取消', exact: true }).focus()
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'hidden', timeout: 4000 })
  await button('外貌要求').click({ timeout: 4000 })
  assert.equal(await field('外貌要求').inputValue(), '')
  const { media_calls, calls } = await send(controls)
  const received = { path: '/v1/images/edits', body: {
    model: 'gpt-image-1', n: 1, prompt, images: [{ image_url: 'data:image/png;base64,' + first.bytes.toString('base64') }],
  } }
  assert.deepEqual(media_calls, [...['卷发', '短发'].map(text => ({
    path: '/v1/images/generations', body: { model: 'gpt-image-1', prompt: defaultPrompt(text), n: 1, response_format: 'url' },
  })), received, received])
  assert.deepEqual(calls, [])
  recordEvidence({ source, actor: actor.id, member: before[0].id, failed, changed, file, width: bytes.readUInt32BE(16), media: media_calls.length, calls })
} finally {
  await cleanup()
}
