import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

process.env.S05A_NO_GENERATION = '1'
const { api, studio, origin, device, cleanup } = await storyRuntime({
  prefix: 's05a1_t18-', port: 28118, apiPort: 29118, env: { CHAPTER_IDENTITY_TEST: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const { send } = storyboardRequests(page, api + '/test/runtime-controls')
  const project = await send(studio + '/projects', {
    id: crypto.randomUUID(), name: '选图项目', style: '真人都市',
  })
  const actors = studio + '/entities/actor'
  const local = await send(actors, { id: crypto.randomUUID(), name: '江涛', project_id: project.id })
  const rows = async () => (await send(actors + '/' + local.id + '/images')).items.filter(item => item.file_id)
  const reopen = async () => {
    await page.goto(origin + '/projects/' + project.id + '?tab=actors')
    await button('江涛').click()
    await page.locator('input[value="江涛"]').waitFor()
  }
  const button = name => page.getByRole('button', { name, exact: true })
  const tasks = api + '/api/v1/film/tasks'
  const identities = studio + '/projects/' + project.id + '/story-identities'
  const originalIdentities = await send(identities)
  const before = await send(tasks)
  const originals = new Map()
  async function add(color, label) {
    await reopen()
    const buffer = execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=' + color + ':s=96x64', '-frames:v', '1', '-f', 'image2pipe', '-c:v', 'png', 'pipe:1'])
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), button('上传档案照').click()])
    await chooser.setFiles({ name: color + '.png', mimeType: 'image/png', buffer })
    await page.getByText(label, { exact: true }).last().click()
    const confirmed = page.waitForResponse(r => r.url().endsWith('/images') && r.request().method() === 'POST')
    await button('确认加入档案').click()
    const response = await confirmed
    assert.ok(response.ok(), await response.text())
    const { data } = await response.json()
    await page.getByText('文件已归档，待确认加入演员档案').waitFor({ state: 'hidden' })
    await button('预览' + label + '图片 ' + data.id).waitFor()
    originals.set(data.file_id, buffer)
    console.log(color, data.id, data.file_id, data.view_angle)
    return data
  }
  page.setDefaultTimeout(12000)
  const first = await add('red', '正面')
  const photo = await add('green', '正面')
  const side = await add('blue', '侧面')
  assert.ok(first.is_view_default && !photo.is_view_default && !photo.is_primary)
  const role = await send(studio + '/entities/character', {
    id: crypto.randomUUID(), project_id: project.id, name: '林渡',
  })
  const url = studio + '/entities/character/' + role.id
  const roles = origin + '/projects/' + project.id + '?tab=roles'
  const reference = { role: 'identity', source_kind: 'actor', source_id: local.id,
    source_image_id: photo.id, file_id: photo.file_id, view_angle: 'FRONT' }
  const open = async () => {
    await page.goto(roles)
    await button('林渡').click()
    await button('选择参考主体').waitFor({ timeout: 6000 })
  }
  const save = async () => {
    const result = page.waitForResponse(r => r.url().endsWith(new URL(url).pathname) && r.request().method() === 'PATCH')
    await button('保存长期参考').click()
    const response = await result
    assert.ok(response.ok(), await response.text())
    await button('保存长期参考').waitFor({ state: 'hidden' })
  }
  await open()
  await button('选择参考主体').click()
  const picker = page.locator('.resource-reference-page')
  await picker.getByText('项目资源', { exact: true }).first().click()
  await button('选择参考资源 林渡').waitFor()
  await page.getByLabel('参考主体类别').click()
  await page.locator('.ant-select-item-option').getByText('演员', { exact: true }).click()
  await button('选择参考资源 江涛').click()
  await page.getByRole('button', { name: '正面 #' + photo.id }).click()
  await save()
  assert.deepEqual((await send(url)).references, [reference])
  const file = studio + '/files/' + photo.file_id
  const usage = (await send(file)).asset_locations
  assert.deepEqual(usage.map(row => [row.kind, row.asset_id, row.image_id, row.source_image_id, row.reference_role]), [
    ['actor', local.id, photo.id, null, null],
    ['character', role.id, null, photo.id, 'identity'],
  ])
  const download = async url => {
    const response = await page.request.get(url + '/download')
    assert.equal(response.status(), 200)
    return response.body()
  }
  const original = await download(file)
  assert.deepEqual(original, originals.get(photo.file_id))
  const change = async (member, action) => {
    await reopen()
    await button(member === side ? '预览侧面图片 ' + side.id : '预览正面图片 ' + photo.id).click()
    await button('查看多角度图片').click()
    const [response] = await Promise.all([
      page.waitForResponse(r => r.url().endsWith('/images/' + member.id) && r.request().method() === 'PATCH'), action(),
    ])
    assert.equal(response.status(), 200, await response.text())
    assert.deepEqual((await send(url)).references, [reference])
    assert.deepEqual((await send(file)).asset_locations, usage)
  }
  await change(side, () => button('设为主图侧面图片 1').click())
  await change(photo, () => button('设为正面默认图 ' + photo.id).click())
  assert.ok((await rows()).find(row => row.id === photo.id).is_view_default)
  await change(photo, async () => {
    await button('校正视角 ' + photo.id).click()
    await page.getByRole('menuitem', { name: '背面', exact: true }).click()
  })
  const corrected = await rows()
  assert.deepEqual(corrected.filter(row => row.is_primary).map(row => row.id), [side.id])
  assert.equal(corrected.find(row => row.id === photo.id).view_angle, 'BACK')
  assert.equal(corrected.find(row => row.view_angle === 'FRONT' && row.is_view_default).id, first.id)
  await open()
  await page.locator('section img[src*="' + photo.file_id + '"]').first().waitFor()
  await button('选择参考服装').click()
  await button('上传参考图').waitFor()
  const upload = page.waitForResponse(r => r.url().includes('/files/upload'))
  // 在合成对照图上添加橙色方块，不触发局部修改任务。
  const buffer = execFileSync('ffmpeg', ['-v', 'error', '-i', 'pipe:0', '-vf',
    'drawbox=x=0:y=0:w=32:h=32:color=orange:t=fill', '-frames:v', '1', '-f', 'image2pipe', '-c:v', 'png', 'pipe:1'],
  { input: original })
  assert.notDeepEqual(buffer, original)
  await page.locator('.resource-reference-page input[type=file]').setInputFiles({ name: 'edited.png', mimeType: 'image/png', buffer })
  const uploaded = (await (await upload).json()).data.id
  const costume = { role: 'costume', file_id: uploaded, source_kind: null, source_id: null, source_image_id: null, view_angle: null }
  await save()
  await open()
  assert.deepEqual((await send(url)).references, [reference, costume])
  for (const mismatch of [{ view_angle: 'LEFT' }, { source_image_id: first.id }, { file_id: first.file_id }, { role: 'style' }]) {
    const response = await page.request.patch(url, { data: { expected_references: [reference, costume], references: [{ ...reference, ...mismatch }] } })
    assert.equal(response.status(), 400, await response.text())
  }
  assert.deepEqual((await send(url)).references, [reference, costume])
  assert.deepEqual((await send(file)).asset_locations, usage)
  assert.notEqual(uploaded, photo.file_id)
  assert.deepEqual(await download(studio + '/files/' + uploaded), buffer)
  assert.deepEqual(await download(file), original)
  assert.deepEqual(await send(tasks), before)
  assert.deepEqual(await send(identities), originalIdentities)
  console.log(project.id, reference, costume)
} finally {
  await cleanup()
}
