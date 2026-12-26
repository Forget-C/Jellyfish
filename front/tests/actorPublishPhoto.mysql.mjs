import assert from 'node:assert/strict'
import { readdir } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

process.env.S05A_NO_GENERATION = '1'
const { api, studio, origin, output, device, cleanup } = await storyRuntime({
  prefix: 's05a2_t06-', port: 38406, apiPort: 39406, env: { CHAPTER_IDENTITY_TEST: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const { send } = storyboardRequests(page, api + '/test/runtime-controls')
  const project = await send(studio + '/projects', {
    id: crypto.randomUUID(), name: '选图项目', style: '真人都市',
  })
  const other = await send(studio + '/projects', {
    id: crypto.randomUUID(), name: '另一个项目', style: '真人都市',
  })
  const actors = studio + '/entities/actor'
  const create = project_id => send(actors, { id: crypto.randomUUID(), name: '江涛', project_id })
  const local = await create(project.id)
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
  const publish = path + '/publish-to-library'
  const file = row => studio + '/files/' + row.file_id
  const source = await send(file(front))
  await reopen(local)
  await button('更多操作').click()
  await page.getByRole('menuitem', { name: '进入资产库' }).click({ timeout: 3000 })
  await page.getByText('将复制 1 张档案照').waitFor({ timeout: 3000 })
  const preview = page.getByAltText('入库图片 ' + front.id)
  await preview.evaluate(img => img.decode())
  assert.match(await preview.locator('../..').innerText(), /正面/)
  assert.equal(await preview.evaluate(img => img.naturalWidth), 96)
  const media = async () => (await readdir(output + '/media')).sort()
  const originalFiles = await media()
  assert.equal(source.usage_count, 1)
  const controls = api + '/test/runtime-controls'
  const { id, file_id, view_angle, is_primary, is_view_default } = front
  const member = { id, file_id, view_angle, is_primary, is_view_default }
  const reject = async (status, image = member) => {
    const data = { expected_actor_fields: {}, expected_profile_images: [image] }
    const rejected = await page.request.post(publish, { data })
    assert.equal(rejected.status(), status, await rejected.text())
  }
  const roles = studio + '/entities/character'
  const crossProject = await page.request.post(roles, { data: {
    id: crypto.randomUUID(), project_id: other.id, name: '船长', default_actor_id: local.id,
  } })
  assert.equal(crossProject.status(), 422, await crossProject.text())
  assert.deepEqual((await send(roles + '?project_id=' + other.id)).items, [])
  for (const [user, read_only] of [['member', false], ['admin', true]]) {
    await send(controls, { subject: ['default', user], read_only })
    assert.equal((await send(path)).can_publish_actor, false)
    assert.deepEqual(await (await page.request.get(file(front) + '/download')).body(), originals.get(file_id))
    await reopen(local)
    if (read_only) assert.equal(await button('更多操作').count(), 0)
    else {
      await button('更多操作').click()
      await page.getByRole('menuitem', { name: '衍生演员' }).waitFor()
    }
    assert.equal(await page.getByRole('menuitem', { name: '进入资产库' }).count(), 0)
    await reject(403)
  }
  await send(controls, { subject: ['default', 'admin'] })
  await reopen(local)
  await button('更多操作').click()
  await page.getByRole('menuitem', { name: '进入资产库' }).click()
  await page.getByText('将复制 1 张档案照').waitFor()
  await reject(409, { ...member, view_angle: 'BACK' })
  await send(controls, { subject: ['default', 'member'], denied_projects: [project.id] })
  await reject(403)
  await send(controls, { subject: ['default', 'admin'], unavailable_media_key: 'files/' + file_id + '.png' })
  await reject(409)
  await send(controls, { unavailable_media_key: null, fail_media_upload: true })
  await reject(503)
  await send(controls, { fail_media_upload: false })
  assert.deepEqual(await media(), originalFiles)
  assert.deepEqual((await send(actors)).items, [])
  assert.equal((await send(path)).library_copy_id, null)
  assert.deepEqual(await send(file(front)), source)
  const response = page.waitForResponse(r => r.url().endsWith('/publish-to-library') && r.request().method() === 'POST')
  await button('确认入库').click()
  const result = await response
  assert.equal(result.status(), 201, await result.text())
  const copy = (await result.json()).data
  assert.equal(copy.details_editable, true)
  assert.equal(copy.project_id, null)
  assert.equal(copy.source_id, local.id)
  assert.equal((await send(path)).library_copy_id, copy.id)
  await reopen(copy)
  const [photo] = await rows(copy)
  assert.notEqual(photo.id, front.id)
  assert.notEqual(photo.file_id, front.file_id)
  assert.ok(photo.is_primary && photo.is_view_default && photo.view_angle === 'FRONT')
  assert.deepEqual(await send(file(front)), source)
  const detail = await send(file(photo))
  assert.equal(detail.usage_count, 1)
  assert.doesNotMatch(JSON.stringify(detail), /绝密任务/)
  for (const row of [front, photo]) {
    assert.deepEqual(await (await page.request.get(file(row) + '/download')).body(), originals.get(front.file_id))
  }
  assert.equal((await send(publish, result.request().postDataJSON())).id, copy.id)
  assert.deepEqual(await rows(copy), [photo])
  assert.deepEqual(await media(), [...originalFiles, photo.file_id + '.png'].sort())
  assert.deepEqual(await send(tasks), before)
  await send(controls, { subject: ['default', 'member'], denied_projects: [project.id] })
  assert.equal((await page.request.get(file(front) + '/download')).status(), 404)
  assert.equal((await send(actors + '/' + copy.id)).source_id, null)
  assert.deepEqual(await (await page.request.get(file(photo) + '/download')).body(), originals.get(file_id))
  assert.doesNotMatch(JSON.stringify(await send(file(photo))), new RegExp('绝密任务|' + project.id + '|' + local.id))
  console.log('copy', copy.id, photo.id, photo.file_id, source.usage_count, detail.usage_count)
} finally {
  await cleanup()
}
