import { reviewedPhotos } from './actorPhotoReview.mjs'
import { assignActor } from './lookConfirmations.mjs'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

process.env.S05A_NO_GENERATION = '1'
const { api, studio, origin, device, cleanup } = await storyRuntime({
  prefix: 's05a1_t27-', port: 28127, apiPort: 29127, env: { CHAPTER_IDENTITY_TEST: '1', LOOK_ANGLE_FIXTURE: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const { send } = storyboardRequests(page, api + '/test/runtime-controls')
  const project = await send(studio + '/projects', {
    id: crypto.randomUUID(), name: '选图项目', style: '真人都市',
  })
  const actors = studio + '/entities/actor'
  const create = project_id => send(actors, { id: crypto.randomUUID(), name: '江涛', project_id })
  const local = await create(project.id)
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
    await (await chooser).setFiles({ name: color + '.png', mimeType: 'image/png', buffer })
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
  const alternative = await add('green', '正面')
  const a = await add('blue', '侧面')
  const role = await send(studio + '/entities/character', {
    id: crypto.randomUUID(), project_id: project.id, name: '林渡',
    references: [{ role: 'identity', source_kind: 'actor', source_id: local.id,
      source_image_id: alternative.id, file_id: alternative.file_id, view_angle: 'FRONT' }],
  })
  assert.equal(role.references[0].source_image_id, alternative.id)
  const entity = studio + '/entities/character/' + role.id
  const looks = entity + '/looks'
  const upload = await page.request.post(looks + '/uploads', { multipart: {
    file: { name: 'look.png', mimeType: 'image/png', buffer: originals.get(a.file_id) },
  } })
  assert.ok(upload.ok(), await upload.text())
  await send(looks + '/confirm-uploads', { name: '工装', request_id: crypto.randomUUID(),
    images: [{ upload_id: (await upload.json()).data, view_angle: 'FRONT' }] })
  assert.deepEqual(await send(tasks), before)
  const controls = api + '/test/runtime-controls'
  await send(controls, { pause_worker: true })
  const look = (await send(looks))[0]
  const input = { request_id: crypto.randomUUID(), model_id: 'story-image-model', view_angle: 'LEFT',
    references: [{ source_kind: 'actor', source_id: local.id, source_image_id: alternative.id,
      file_id: alternative.file_id, role: 'identity', view_angle: 'FRONT' }] }
  const target = looks + '/' + look.id + '/tasks'
  const accepted = await send(target, input)
  const records = async () => Promise.all([tasks, entity, looks + '?include_pending=true'].map(url => send(url)))
  const pending = await records()
  assert.ok(pending[2][0].tasks.some(task => task.task_id === accepted.task_id))
  for (const withPhotos of [false, true]) {
    const child = await send(actors + '/' + local.id + '/derive', {
      id: crypto.randomUUID(), project_id: project.id, name: withPhotos ? '有图衍生' : '文字衍生',
      expected_profile_images: withPhotos ? reviewedPhotos(await send(actors + '/' + local.id + '/images')) : [],
    })
    const path = actors + '/' + child.id
    assert.equal((await send(path)).derived_from_id, local.id)
    assert.deepEqual((await send(path)).references, [])
    assert.equal((await send(path + '/images')).items.filter(row => row.file_id).length, withPhotos ? 2 : 0)
    assert.deepEqual(await records(), pending)
    const { review } = await send(path + '/removal')
    const removed = await page.request.delete(path + '?review=' + review)
    if (withPhotos) {
      // 原件仍用于待执行任务，共用图的衍生使用也受保护。
      assert.equal(removed.status(), 409, await removed.text())
      assert.match(await removed.text(), /在途任务/)
      assert.equal((await send(path)).derived_from_id, local.id)
    } else assert.ok(removed.ok(), await removed.text())
  }
  const open = async name => {
    await page.goto(origin + '/projects/' + project.id + '?tab=actors')
    await page.getByRole('button', { name: name + '更多操作' }).click()
    await page.getByRole('menuitem', { name: '删除项目对象' }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByText('重新核对删除范围').waitFor({ timeout: 6000 })
    return dialog
  }
  const blocked = await open(local.name)
  assert.match(await blocked.innerText(), /2 项图片关联/)
  assert.match(await blocked.innerText(), /在途任务/)
  assert.match(await blocked.innerText(), /长期参考.*林渡/)
  assert.ok(await blocked.getByRole('button', { name: '删除项目对象' }).isDisabled())
  await page.keyboard.press('Escape')
  const protectedActor = actors + '/' + local.id
  const review = (await send(protectedActor + '/removal')).review
  assert.equal((await page.request.delete(protectedActor + '?review=' + review)).status(), 409)
  const protectedFile = studio + '/files/' + alternative.file_id
  const usage = await send(protectedFile)
  assert.equal(usage.task_locations[0].task_id, accepted.task_id)
  const actor = await send(actors, { id: crypto.randomUUID(), project_id: project.id, name: '吴凡' })
  const path = actors + '/' + actor.id
  const second = await send(studio + '/entities/character', {
    id: crypto.randomUUID(), project_id: project.id, name: '林海',
  })
  const other = studio + '/entities/character/' + second.id
  const cast = (url, id) => assignActor(send, url, id)
  await cast(entity, actor.id)
  await cast(other, actor.id)
  const inspect = () => send(path + '/removal')
  const two = await inspect()
  assert.deepEqual(two.roles.sort(), ['林海', '林渡'].sort())
  const release = async name => {
    await page.goto(origin + '/projects/' + project.id + '?tab=roles')
    await button(name).click()
    await button('默认演员 · ' + actor.name).click()
    await page.getByRole('radio', { name: '解除选角', exact: true }).check()
    await button('保存选角').click()
    await button('默认演员 · 未选角').waitFor()
  }
  await release(second.name)
  const one = await open(actor.name)
  await one.getByText(role.name, { exact: true }).waitFor()
  assert.ok(await one.getByRole('button', { name: '删除项目对象' }).isDisabled())
  await page.keyboard.press('Escape')
  assert.deepEqual((await inspect()).roles, [role.name])
  assert.equal((await page.request.delete(path)).status(), 409)
  await release(role.name)
  assert.equal((await page.request.delete(path + '?review=' + two.review)).status(), 409)
  const image = look.images[0]
  await send(looks + '/' + look.id + '/images/' + image.id + '/actor', { actor_id: actor.id }, 'PUT')
  const stale = await open(actor.name)
  const client = await device({ viewport: { width: 1280, height: 800 } })
  const added = await client.request.post(path + '/images', { data: { file_id: a.file_id, view_angle: 'LEFT' } })
  assert.ok(added.ok(), await added.text())
  const confirm = async (dialog, status) => {
    const result = page.waitForResponse(r => r.url().includes(actor.id + '?review=') && r.request().method() === 'DELETE')
    await dialog.getByRole('button', { name: '删除项目对象' }).click()
    const response = await result
    assert.equal(response.status(), status, await response.text())
  }
  await confirm(stale, 409)
  const copy = await send(path + '/publish-to-library', {
    expected_profile_images: reviewedPhotos(await send(path + '/images')),
    name: actor.name })
  const scope = await inspect()
  await send(controls, { subject: ['default', 'member'], denied_projects: [project.id] })
  assert.equal((await page.request.get(path + '/removal')).status(), 403)
  assert.equal((await page.request.delete(path + '?review=' + scope.review)).status(), 403)
  await send(controls, { subject: ['default', 'admin'] })
  const preserved = () => Promise.all([entity, other, looks, actors + '/' + copy.id, actors + '/' + copy.id + '/images'].map(url => send(url)))
  const snapshot = await preserved()
  assert.equal(snapshot[2][0].images[0].actual_actor.id, actor.id)
  const file = studio + '/files/' + a.file_id
  const previous = await send(file)
  await confirm(await open(actor.name), 200)
  await page.reload()
  await page.getByRole('button', { name: local.name, exact: true }).waitFor()
  assert.equal(await page.getByRole('button', { name: actor.name, exact: true }).count(), 0)
  assert.equal((await page.request.get(path)).status(), 404)
  assert.deepEqual(await preserved(), snapshot)
  assert.deepEqual(await send(protectedFile), usage)
  const current = await send(file)
  assert.equal(current.usage_count, previous.usage_count - 1)
  assert.deepEqual(current.projects, previous.projects)
  console.log(project.id, accepted.task_id, previous.usage_count, current.usage_count, current.projects)
  for (const id of [a.file_id, image.file_id, snapshot[4].items.find(row => row.file_id).file_id]) {
    assert.deepEqual(await (await page.request.get(studio + '/files/' + id + '/download')).body(), originals.get(a.file_id))
  }
} finally { await cleanup() }
