// E、F、G。同一创建内按实际输出辨认迟到原图、第二批侧面和局改图。
import assert from 'node:assert/strict'
import { appearanceSelection } from './appearance-selection.mjs'
import { defaultPrompt } from './appearancePrompt.mjs'
import { storyboardRequests } from './browser-runtime.mjs'
import { storyRuntime } from './story-runtime.mjs'

const { api, studio, origin, device, cleanup } = await storyRuntime({
  prefix: 's05a3_t49-', port: 28349, apiPort: 29349,
  env: { PORTRAIT_BROWSER_FIXTURE: '1', CHAPTER_IDENTITY_TEST: '1', LOOK_ANGLE_FIXTURE: '1' },
})
try {
  const report = value => process.stdout.write(JSON.stringify(value) + '\n')
  const viewport = { width: 1440, height: 900 }
  let page = await device({ viewport })
  const controls = api + '/test/runtime-controls'
  const { send, track } = storyboardRequests(page, controls)
  const project = await send(studio + '/projects', { id: crypto.randomUUID(), name: '潮汐', style: '真人都市' })
  const actors = studio + '/entities/actor'
  const other = await send(actors, { id: crypto.randomUUID(), project_id: project.id, name: '江河' })
  const entry = origin + '/projects/' + project.id + '?tab=actors'
  const button = (name, root = page) => root.getByRole('button', { name, exact: true })
  const { submit, choose } = appearanceSelection({ page, api, studio, send, button })
  const result = task => send(api + '/api/v1/film/tasks/' + task + '/result')
  const row = task => page.getByRole('status').filter({ hasText: '任务编号 · ' + task })
  const post = async (name, path, expected = 201, root = page) => {
    const pending = page.waitForResponse(r => r.url().endsWith(path) && r.request().method() === 'POST')
    await button(name, root).click({ timeout: 5000 })
    const response = await pending
    assert.equal(response.status(), expected, await response.text())
    return response
  }
  const download = async file => {
    const response = await page.request.get(studio + '/files/' + file + '/download')
    assert.equal(response.status(), 200)
    return response.body()
  }
  const original = async (task, width) => {
    await row(task).getByText('已归档，待采用').waitFor({ timeout: 15000 })
    const { outputs, metadata: { appearance_candidate: basis } } = await result(task)
    assert.equal(outputs.length, 1)
    const file = outputs[0].file_id
    const bytes = await download(file)
    assert.equal(bytes.readUInt32BE(16), width)
    report({ task, file, width, batch: basis.batch_id, creation: basis.creation_id })
    return { task, file, bytes, outputs, basis }
  }
  await page.goto(entry)
  await button('新建').first().click()
  await page.getByRole('button', { name: /^智能创建/ }).click()
  const frontPrompt = defaultPrompt('卷发') + '\n视角：正面'
  const sidePrompt = defaultPrompt('短发') + '\n视角：侧面'
  await send(controls, { media_hold_prompts: [frontPrompt] })
  await page.getByRole('textbox', { name: '外貌要求' }).fill('卷发')
  await page.getByRole('combobox', { name: '视角 1' }).click()
  await page.locator('.ant-select-item-option:visible').getByText('正面', { exact: true }).click()
  const first = (await (await post('生成候选', '/appearance-candidates')).json()).data
  for (let i = 0; i < 100 && !(await send(controls)).media_calls.length; i++) await page.waitForTimeout(100)
  assert.equal((await send(controls)).media_calls[0].body.prompt, frontPrompt)
  await button('继续调整').click()
  const [second] = await submit('短发', ['侧面'])
  const side = await original(second.task, 82)
  assert.equal((await result(first.task_id)).status, 'running')
  await button('放到右侧').click()
  await send(controls, { media_hold_prompts: [] })
  await button('第 1 批 · 1 张').click()
  const front = await original(first.task_id, 81)
  await button('放到左侧').click()
  const left = page.getByRole('group', { name: '左侧', exact: true })
  const right = page.getByRole('group', { name: '右侧', exact: true })
  const check = async (cell, photo) => {
    assert.ok((await cell.getByRole('img', { name: '对比照片' }).getAttribute('src')).includes(photo.file))
  }
  await check(right, side)
  await check(left, front)
  const edit = '仅把卷发改为银色'
  const dialog = page.getByRole('dialog', { name: '局部修改图片' })
  await button('局部修改', right).click()
  await button('取消', dialog).click()
  await dialog.waitFor({ state: 'hidden' })
  assert.equal((await send(controls)).media_calls.length, 2)
  await button('局部修改', left).click()
  await page.getByRole('textbox', { name: '修改要求' }).fill(edit)
  const changed = (await (await post('生成', '/appearance-candidates', 201, dialog)).json()).data
  const silver = await original(changed.task_id, 83)
  const photos = [front, side, silver]
  assert.deepEqual(photos.map(photo => photo.basis.creation_id), Array(3).fill(first.creation_id))
  assert.equal(new Set(photos.map(photo => photo.basis.batch_id)).size, 3)
  assert.deepEqual(silver.basis.edit_source, { task_id: front.task, ordinal: 0, file_id: front.file })
  const receipts = async () => {
    const { media_calls, calls } = await send(controls)
    assert.deepEqual(calls, [])
    assert.deepEqual(media_calls, [...[frontPrompt, sidePrompt].map(prompt => ({
      path: '/v1/images/generations', body: { model: 'gpt-image-1', prompt, n: 1, response_format: 'url' },
    })), { path: '/v1/images/edits', body: {
      model: 'gpt-image-1', prompt: edit, n: 1, images: [{ image_url: 'data:image/png;base64,' + front.bytes.toString('base64') }],
    } }])
  }
  await receipts()
  await button('放到右侧', row(silver.task)).click()
  for (const [cell, photo] of [[left, front], [right, silver]]) {
    await check(cell, photo)
    await button('放大', cell).press('Enter')
    const image = page.locator('.ant-image-preview-img')
    assert.ok((await image.getAttribute('src', { timeout: 4000 })).includes(photo.file))
    await page.keyboard.press('Escape')
    await image.waitFor({ state: 'hidden', timeout: 4000 })
    await button('选用此图', cell).click()
    await button('生成与选择').click()
  }
  await choose(2, side)
  await page.getByText('已选 3 张照片，共同创建一位演员。').waitFor({ timeout: 5000 })
  await receipts()
  const name = page.getByRole('textbox', { name: '演员姓名' })
  await name.fill('江涛')
  const setFront = async () => {
    await row(silver.task).getByRole('combobox', { name: '档案照视角' }).click()
    await page.locator('.ant-select-item-option:visible').getByText('正面', { exact: true }).click()
  }
  await setFront()
  await button('设为主图', row(side.task)).click()
  for (const photo of photos) {
    const img = row(photo.task).getByRole('img', { name: '外貌候选' })
    assert.ok((await img.getAttribute('src')).includes(photo.file))
    await img.evaluate(node => node.decode())
  }
  // 失效原图已用于局改，但不可把它当作正式档案照或静默丢弃。
  await send(controls, { unavailable_media_key: 'generated/' + front.task + '/0' })
  const blocked = await post('确认创建演员', '/actor/image-source', 409)
  assert.deepEqual(blocked.request().postDataJSON().images.map(x => x.file_id), [front.file, silver.file, side.file])
  await page.getByText('档案照 1 无法采用，本次未建档。', { exact: false }).waitFor({ timeout: 4000 })
  const people = async () => (await send(actors + '?project_id=' + project.id)).items.map(x => x.id).sort()
  report({ blocked: blocked.status(), failedGroup: blocked.request().postDataJSON().images })
  assert.deepEqual(await people(), [other.id])
  for (const photo of photos) assert.deepEqual((await send(studio + '/files/' + photo.file)).asset_locations, [])
  await button('取消选择', row(front.task)).click()
  await button('核对建档').click()
  assert.equal(await name.inputValue(), '江涛')
  await page.getByText('已选 2 张照片，共同创建一位演员。').waitFor({ timeout: 4000 })
  await row(side.task).getByText('主图', { exact: true }).waitFor()
  await receipts()
  const saved = await post('确认创建演员', '/actor/image-source')
  const actor = (await saved.json()).data
  const payload = saved.request().postDataJSON()
  assert.deepEqual(payload.images, [
    { file_id: silver.file, view_angle: 'FRONT' }, { file_id: side.file, view_angle: 'LEFT' },
  ])
  assert.equal(payload.primary_file_id, side.file)
  await send(controls, { unavailable_media_key: null })
  const members = async id => (await send(actors + '/' + id + '/images')).items.filter(item => item.file_id)
  const initial = await members(actor.id)
  assert.equal(initial.length, 2)
  const verify = (list, photo, angle, primary) => {
    const item = list.find(member => member.file_id === photo.file)
    assert.equal(item.view_angle, angle)
    assert.equal(item.is_primary, primary)
    assert.equal(item.is_view_default, true)
    return item.id
  }
  const frontId = verify(initial, silver, 'FRONT', false)
  const sideId = verify(initial, side, 'LEFT', true)
  const reopen = async () => {
    await page.context().close()
    page = await device({ viewport })
    track(page)
    await page.goto(entry)
  }
  const history = async (task, action) => {
    await button('任务中心').click()
    await page.getByRole('dialog', { name: '任务中心' }).getByRole('button', { name: /历\s*史/ }).click()
    const list = page.getByRole('dialog', { name: '任务历史' })
    await button(action, list.locator('tr[data-row-key="' + task + '"]')).click({ timeout: 5000 })
  }
  await reopen()
  await history(silver.task, '查看')
  await row(silver.task).getByText('已采用至演员「江涛」').waitFor({ timeout: 5000 })
  await button('另行采用', row(silver.task)).click()
  await button('补入已有档案').click()
  await page.getByRole('radio', { name: /江河/ }).check()
  await setFront()
  assert.deepEqual(await members(other.id), [])
  await post('确认补入档案', '/' + other.id + '/candidate-photos')
  await reopen()
  await button('江涛').first().click()
  await button('查看原任务').first().click({ timeout: 5000 })
  const detail = () => page.getByRole('dialog', { name: '任务结果' })
  await detail().getByText('#' + side.task).waitFor({ timeout: 5000 })
  await reopen()
  await history(silver.task, '查看结果')
  for (const person of ['江涛', '江河']) {
    await detail().getByText('已采用至演员「' + person + '」').waitFor({ timeout: 5000 })
  }
  await reopen()
  await history(front.task, '查看')
  await row(front.task).getByText('已归档，待采用').waitFor({ timeout: 5000 })
  assert.ok(await button('选用这张图片', row(front.task)).isEnabled())
  assert.deepEqual(await people(), [actor.id, other.id].sort())
  assert.deepEqual(await members(actor.id), initial)
  const appended = await members(other.id)
  assert.equal(appended.length, 1)
  const appendedId = verify(appended, silver, 'FRONT', true)
  for (const [photo, ids] of [[front, []], [side, [sideId]], [silver, [frontId, appendedId]]]) {
    const current = await result(photo.task)
    assert.deepEqual(current.metadata.appearance_candidate, photo.basis)
    assert.deepEqual(current.outputs, photo.outputs)
    assert.deepEqual(await download(photo.file), photo.bytes)
    const file = await send(studio + '/files/' + photo.file)
    assert.deepEqual(file.asset_locations.map(item => item.image_id).sort(), ids.sort())
    assert.equal(file.usage_count, ids.length + 1)
  }
  await receipts()
  report({ project: project.id, actor: actor.id, other: other.id, frontId, sideId, appendedId, media: 3, text: 0 })
} finally {
  await cleanup()
}
