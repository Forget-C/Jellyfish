import assert from 'node:assert/strict'
import { readdir } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

process.env.S05A_NO_GENERATION = '1'
const { api, studio, origin, output, device, cleanup } = await storyRuntime({
  prefix: 's05a2_t07-', port: 38407, apiPort: 39407, env: { CHAPTER_IDENTITY_TEST: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const { send } = storyboardRequests(page, api + '/test/runtime-controls')
  const project = await send(studio + '/projects', {
    id: crypto.randomUUID(), name: '选图项目', style: '真人都市',
  })
  const actors = studio + '/entities/actor'
  const create = project_id => send(actors, { id: crypto.randomUUID(), name: '江涛', project_id })
  const local = await create(null)
  const images = actor => actors + '/' + actor.id + '/images'
  const rows = async actor => {
    const { items } = await send(images(actor))
    for (const slot of items.filter(item => !item.file_id)) assert.ok(!slot.is_primary && !slot.is_view_default)
    return items.filter(item => item.file_id)
  }
  const reopen = async ({ project_id }) => {
    await page.goto(origin + (project_id ? '/projects/' + project_id + '?tab=actors' : '/assets?tab=actor'))
    await page.getByRole(project_id ? 'button' : 'link', { name: '江涛', exact: true }).click()
    await page.locator('input[value="江涛"]').waitFor()
  }
  const button = name => page.getByRole('button', { name, exact: true })
  const tasks = api + '/api/v1/film/tasks'
  const before = await send(tasks)
  const originals = new Map()
  async function add(color, label, actor = local) {
    await reopen(actor)
    const buffer = execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=' + color + ':s=96x64', '-frames:v', '1', '-f', 'image2pipe', '-c:v', 'png', 'pipe:1'])
    const chooser = page.waitForEvent('filechooser')
    await button('上传档案照').click()
    await (await chooser).setFiles({ name: '绝密任务' + color + '.png', mimeType: 'image/png', buffer })
    await page.getByText(label, { exact: true }).last().click()
    const confirmed = page.waitForResponse(r => r.url().endsWith('/images') && r.request().method() === 'POST')
    await button('确认加入档案').click()
    const response = await confirmed
    assert.ok(response.ok(), await response.text())
    const { data } = await response.json()
    originals.set(data.file_id, buffer)
    console.log(color, data.id, data.file_id, data.view_angle)
    return data
  }
  const front = await add('red', '正面')
  const path = actors + '/' + local.id
  const endpoint = actors + '/image-source'
  const controls = api + '/test/runtime-controls'
  const file = row => studio + '/files/' + row.file_id
  const media = async () => (await readdir(output + '/media')).sort()
  const originalFiles = await media()
  const source = await send(file(front))
  const { id, file_id, view_angle, is_primary, is_view_default } = front
  const member = { id, file_id, view_angle, is_primary, is_view_default }
  const draft = { id: crypto.randomUUID(), project_id: project.id, name: '江涛', source_id: local.id,
    expected_actor_fields: {}, expected_profile_images: [member] }
  const reject = async (data, status) => {
    const result = await page.request.post(endpoint, { data })
    assert.equal(result.status(), status, await result.text())
  }
  const characters = studio + '/entities/character?project_id=' + project.id
  const list = actors + '?project_id=' + project.id
  await page.goto(origin + '/projects/' + project.id + '?tab=actors')
  await button('新建').first().click()
  await page.getByRole('button', { name: /^从资产库导入/ }).click()
  await button('选择江涛').click()
  const preview = page.getByAltText('来源图片 ' + id)
  await preview.evaluate(img => img.decode())
  assert.match(await preview.locator('xpath=ancestor::figure').innerText(), /正面/)
  await reject({ ...draft, expected_profile_images: [] }, 422)
  await reject({ ...draft, expected_profile_images: [{ ...member, view_angle: 'BACK' }] }, 409)
  await reject({ id: draft.id, name: draft.name, project_id: project.id, images: [{ file_id, view_angle }] }, 403)
  await send(controls, { subject: ['default', 'member'], denied_projects: [project.id] })
  await reject(draft, 403)
  await send(controls, { subject: ['default', 'admin'], fail_media_upload: true })
  await reject(draft, 503)
  await send(controls, { fail_media_upload: false })
  assert.deepEqual((await send(list)).items, [])
  assert.deepEqual(await media(), originalFiles)
  await page.getByText('将复制 1 张档案照').waitFor({ timeout: 3000 })
  await page.getByText('导入到「选图项目」，外貌资料独立保存。').waitFor({ timeout: 3000 })
  const response = page.waitForResponse(r => r.url().endsWith('/actor/image-source') && r.request().method() === 'POST')
  await button('导入').click()
  const result = await response
  assert.ok(result.ok(), await result.text())
  const body = result.request().postDataJSON()
  assert.deepEqual(body.expected_profile_images, [{ ...member, copy_primary: true, copy_view_default: true }])
  const copy = (await result.json()).data
  assert.equal(copy.project_id, project.id)
  assert.equal(copy.source_id, local.id)
  await reopen(copy)
  const [photo] = await rows(copy)
  assert.notEqual(photo.id, id)
  assert.notEqual(photo.file_id, file_id)
  assert.ok(photo.is_primary && photo.is_view_default && photo.view_angle === 'FRONT')
  const detail = await send(file(photo))
  assert.equal(detail.usage_count, 1)
  assert.equal(source.usage_count, 1)
  assert.ok(detail.asset_locations.some(loc => loc.project_id === project.id && loc.asset_id === copy.id && loc.image_id === photo.id))
  assert.equal((await send(endpoint, body)).id, copy.id)
  assert.deepEqual(await rows(copy), [photo])
  assert.deepEqual(await media(), [...originalFiles, photo.file_id + '.png'].sort())
  assert.equal((await page.request.post(images(copy), { data: { file_id, view_angle } })).status(), 403)
  const correct = async (from, to) => {
    const edited = await page.request.patch(images(copy) + '/' + photo.id, { data: {
      view_angle: to, expected: { file_id: photo.file_id, view_angle: from, source_default: photo.id, target_default: null },
    } })
    assert.ok(edited.ok(), await edited.text())
    assert.equal((await rows(copy))[0].view_angle, to)
  }
  await correct('FRONT', 'LEFT')
  assert.deepEqual(await rows(local), [front])
  assert.deepEqual(await send(file(front)), source)
  await send(controls, { subject: ['default', 'member'] })
  assert.deepEqual(await (await page.request.get(file(front) + '/download')).body(), originals.get(file_id))
  await send(controls, { subject: ['default', 'admin'] })
  const { review } = await send(path + '/removal')
  const removed = await page.request.delete(path + '?review=' + review)
  assert.ok(removed.ok(), await removed.text())
  // 原件仍存在。成员失去库端使用所授予的文件访问权，上传者仍可下载。
  assert.deepEqual(await (await page.request.get(file(front) + '/download')).body(), originals.get(file_id))
  await send(controls, { subject: ['default', 'member'] })
  assert.equal((await page.request.get(path)).status(), 404)
  assert.equal((await page.request.get(file(front) + '/download')).status(), 404)
  await reopen(copy)
  assert.deepEqual(await (await page.request.get(file(photo) + '/download')).body(), originals.get(file_id))
  await correct('LEFT', 'BACK')
  assert.deepEqual((await send(characters)).items, [])
  assert.deepEqual(await send(tasks), before)
  console.log('copy', copy.id, photo.id, photo.file_id, source.usage_count, detail.usage_count)
} finally {
  await cleanup()
}
