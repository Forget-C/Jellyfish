import { assignActor } from './lookConfirmations.mjs'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

process.env.S05A_NO_GENERATION = '1'
const { api, studio, origin, device, cleanup } = await storyRuntime({
  prefix: 's05a1_t28-', port: 28128, apiPort: 29128, env: { CHAPTER_IDENTITY_TEST: '1', LOOK_ANGLE_FIXTURE: '1' },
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
  await assignActor(send, entity, local.id)
  const open = async name => {
    await page.goto(origin + '/projects/' + project.id + '?tab=roles')
    await button(name + '更多操作').click()
    await page.getByRole('menuitem', { name: '删除角色' }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByText('重新核对删除范围').waitFor({ timeout: 6000 })
    return dialog
  }
  const dialog = await open(role.name)
  assert.match(await dialog.innerText(), /江涛/)
  assert.match(await dialog.innerText(), /长期参考/)
  assert.ok((await dialog.innerText()).includes(alternative.file_id))
  await page.keyboard.press('Escape')
  assert.deepEqual((await send(entity)).references, role.references)
  const other = await send(studio + '/entities/character', {
    id: crypto.randomUUID(), project_id: project.id, name: '林海',
  })
  const second = studio + '/entities/character/' + other.id
  await assignActor(send, second, local.id)
  const upload = await page.request.post(looks + '/uploads', { multipart: {
    file: { name: 'look.png', mimeType: 'image/png', buffer: originals.get(a.file_id) },
  } })
  assert.ok(upload.ok(), await upload.text())
  await send(looks + '/confirm-uploads', { name: '工装', request_id: crypto.randomUUID(),
    images: [{ upload_id: (await upload.json()).data, view_angle: 'FRONT' }] })
  const [work] = await send(looks)
  const image = work.images[0]
  const night = await send(looks + '/' + work.id + '/derive', {
    target_character_id: other.id, name: '夜班', request_id: crypto.randomUUID(),
    images: [{ image_id: image.id, file_id: image.file_id }],
  })
  await send(second + '/looks/borrowed', {
    source_character_id: role.id, look_id: work.id, image_id: image.id, file_id: image.file_id, purpose: '袖口细节',
  })
  const blocked = await open(role.name)
  assert.match(await blocked.innerText(), /工装.*林海/)
  assert.ok(await blocked.getByRole('button', { name: '删除角色' }).isDisabled())
  const review = async () => (await send(entity + '/removal')).review
  const remove = token => page.request.delete(entity + '?review=' + token)
  const old = await review()
  assert.equal((await remove(old)).status(), 409)
  await page.keyboard.press('Escape')
  const edit = async name => {
    await page.goto(origin + '/projects/' + project.id + '?tab=roles')
    await button(name).click()
    await button('定妆照').click()
  }
  await edit(other.name)
  await button('解除借用').click()
  await button('确认解除').click()
  await button('解除借用').waitFor({ state: 'hidden' })
  assert.deepEqual(await send(second + '/looks/borrowed'), [])
  await edit(role.name)
  await page.locator('button[aria-pressed]').getByText('工装', { exact: true }).click()
  await button('移除整套').click()
  const removed = page.waitForResponse(r => r.url().endsWith('/' + work.id + '/remove'))
  await button('确认移除整套').click()
  assert.equal((await removed).status(), 200)
  assert.deepEqual(await send(looks), [])
  assert.deepEqual(await send(second + '/looks'), [night])
  assert.equal((await remove(old)).status(), 409)
  const stale = await open(role.name)
  const client = await device({ viewport: { width: 1280, height: 800 } })
  const extra = { role: 'style', source_kind: 'actor', source_id: local.id, source_image_id: a.id,
    file_id: a.file_id, view_angle: a.view_angle }
  const changed = await client.request.patch(entity, { data: { expected_references: role.references, references: [...role.references, extra] } })
  assert.ok(changed.ok(), await changed.text())
  const confirm = async (panel, status) => {
    const result = page.waitForResponse(r => r.request().method() === 'DELETE' && r.url().includes(role.id + '?review='))
    await panel.getByRole('button', { name: '删除角色' }).click()
    const response = await result
    assert.equal(response.status(), status, await response.text())
  }
  await confirm(stale, 409)
  assert.equal((await send(entity)).references.length, 2)
  const current = await review()
  const controls = api + '/test/runtime-controls'
  await send(controls, { subject: ['default', 'member'], denied_projects: [project.id] })
  assert.equal((await page.request.get(entity + '/removal')).status(), 403)
  assert.equal((await remove(current)).status(), 403)
  await send(controls, { subject: ['default', 'admin'] })
  const actor = actors + '/' + local.id
  const file = id => studio + '/files/' + id
  const preserved = () => Promise.all([second, second + '/looks', actor + '/images', file(image.file_id)].map(url => send(url)))
  const snapshot = await preserved()
  const files = [alternative.file_id, a.file_id]
  const prior = await Promise.all(files.map(id => send(file(id))))
  const latest = await open(role.name)
  assert.ok((await latest.innerText()).includes(a.file_id))
  await confirm(latest, 200)
  await page.reload()
  await button(other.name).waitFor()
  assert.equal(await button(role.name).count(), 0)
  assert.equal((await page.request.get(entity)).status(), 404)
  assert.deepEqual((await send(actor + '/removal')).roles, [other.name])
  assert.deepEqual(await preserved(), snapshot)
  for (const [index, id] of files.entries()) {
    const detail = await send(file(id))
    assert.deepEqual(detail.projects, prior[index].projects)
    assert.equal(detail.usage_count, prior[index].usage_count - 1)
    assert.deepEqual(await (await page.request.get(file(id) + '/download')).body(), originals.get(id))
  }
  assert.deepEqual(await (await page.request.get(file(image.file_id) + '/download')).body(), originals.get(a.file_id))
  assert.deepEqual(await send(tasks), before)
  console.log(project.id, role.id, night.id, image.file_id)
  const library = await create(null)
  const shared = await add('yellow', '正面', library)
  const references = [{ role: 'identity', source_kind: 'actor', source_id: library.id,
    source_image_id: shared.id, file_id: shared.file_id, view_angle: 'FRONT' }]
  const restricted = await send(studio + '/projects', {
    id: crypto.randomUUID(), name: '受限项目', style: '真人都市',
  })
  const hidden = await send(studio + '/entities/character', {
    id: crypto.randomUUID(), project_id: restricted.id, name: '受限角色',
  })
  const hiddenLooks = studio + '/entities/character/' + hidden.id + '/looks'
  const pending = await send(hiddenLooks + '/prepare', { name: '受限套别', request_id: crypto.randomUUID() })
  const protectedRole = await send(studio + '/entities/character', {
    id: crypto.randomUUID(), project_id: project.id, name: '周宁', references,
  })
  const protectedUrl = studio + '/entities/character/' + protectedRole.id
  await send(controls, { pause_worker: true })
  const accepted = await send(hiddenLooks + '/' + pending.id + '/tasks', {
    request_id: crypto.randomUUID(), model_id: 'story-image-model', view_angle: 'LEFT',
    references,
  })
  const usage = await send(file(shared.file_id))
  assert.equal(usage.task_locations[0].task_id, accepted.task_id)
  await send(controls, { subject: ['default', 'member'], denied_projects: [restricted.id] })
  assert.equal((await page.request.get(hiddenLooks)).status(), 403)
  const active = await open(protectedRole.name)
  assert.match(await active.innerText(), /在途任务/)
  assert.ok(!(await active.innerText()).includes(accepted.task_id))
  assert.doesNotMatch(await active.innerText(), /受限/)
  const impact = await send(protectedUrl + '/removal')
  assert.equal((await page.request.delete(protectedUrl + '?review=' + impact.review)).status(), 409)
  assert.ok(!JSON.stringify(impact).includes(accepted.task_id))
  await send(controls, { subject: ['default', 'admin'] })
  assert.deepEqual(await send(file(shared.file_id)), usage)
  console.log('protected', accepted.task_id)
} finally { await cleanup() }
