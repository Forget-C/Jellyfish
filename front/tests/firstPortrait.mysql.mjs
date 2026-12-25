import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

process.env.S05A_NO_GENERATION = '1'
const { api, studio, origin, device, cleanup } = await storyRuntime({
  prefix: 's05a1_t04-', port: 28104, apiPort: 29104, env: { CHAPTER_IDENTITY_TEST: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const { send } = storyboardRequests(page, api + '/test/runtime-controls')
  const project = await send(studio + '/projects', {
    id: crypto.randomUUID(), name: '首图项目', style: '真人都市',
  })
  const actors = studio + '/entities/actor'
  const create = project_id => send(actors, { id: crypto.randomUUID(), name: '江涛', project_id })
  const local = await create(project.id)
  const library = await create(null)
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
  async function portrait(actor, color, label, angle) {
    await reopen(actor)
    const buffer = execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=' + color + ':s=96x64', '-frames:v', '1', '-f', 'image2pipe', '-c:v', 'png', 'pipe:1'])
    const chooser = page.waitForEvent('filechooser', { timeout: 6000 })
    await Promise.all([chooser, button('上传档案照').click({ timeout: 5000 })])
    const receipt = page.waitForResponse(r => r.url().includes('/files/upload'))
    await (await chooser).setFiles({ name: color + '.png', mimeType: 'image/png', buffer })
    const { data: file } = await (await receipt).json()
    const path = studio + '/files/' + file.id
    assert.equal((await send(path)).usage_count, 0)
    assert.deepEqual(await rows(actor), [])
    await page.getByText(label, { exact: true }).click({ timeout: 4000 })
    const confirmed = page.waitForResponse(r => r.url().endsWith('/images') && r.request().method() === 'POST')
    await button('确认加入档案').click()
    const response = await confirmed
    assert.ok(response.ok(), await response.text())
    await reopen(actor)
    await page.getByText(label + ' · 当前预览').waitFor()
    const [member] = await rows(actor)
    assert.equal(member.file_id, file.id)
    assert.equal(member.actor_id, actor.id)
    assert.equal(member.view_angle, angle)
    assert.ok(member.is_primary)
    assert.equal(member.is_view_default, angle !== 'UNKNOWN')
    const detail = await send(path)
    assert.equal(detail.usage_count, 1)
    assert.equal(detail.asset_locations[0].image_id, member.id)
    assert.equal(detail.asset_locations[0].asset_id, actor.id)
    assert.deepEqual(Object.keys(detail.projects), actor.project_id ? [project.id] : [])
    const deletion = await page.request.delete(path + (actor.project_id ? '?project_id=' + actor.project_id : ''))
    assert.equal(deletion.status(), 409, await deletion.text())
    assert.deepEqual(await (await page.request.get(path + '/download')).body(), buffer)
    assert.equal(detail.asset_locations[0].project_id, actor.project_id ?? null)
    assert.equal(detail.usage_status, 'in_use')
    assert.equal(detail.generation_task_id ?? null, null)
    assert.equal((await rows(actor)).length, 1)
    console.log(actor.id, file.id, member.id, member.view_angle, detail.usage_count)
    return member
  }
  const side = await portrait(local, 'red', '侧面', 'LEFT')
  assert.deepEqual(await rows(library), [])
  const wrongProject = await page.request.post(images(library), { data: { file_id: side.file_id } })
  assert.equal(wrongProject.status(), 403, await wrongProject.text())
  assert.equal((await send(studio + '/files/' + side.file_id)).usage_count, 1)
  const audio = execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1', '-f', 'wav', 'pipe:1'])
  const uploaded = await page.request.post(studio + '/files/upload', { multipart: {
    file: { name: 'tone.wav', mimeType: 'audio/wav', buffer: audio },
  } })
  assert.ok(uploaded.ok(), await uploaded.text())
  const { data: tone } = await uploaded.json()
  const rejected = await page.request.post(images(library), { data: { file_id: tone.id } })
  assert.equal(rejected.status(), 422)
  assert.equal((await send(studio + '/files/' + tone.id)).usage_count, 0)
  assert.deepEqual(await rows(library), [])
  const disguised = await page.request.post(studio + '/files/upload', { multipart: {
    file: { name: 'tone.png', mimeType: 'image/png', buffer: audio },
  } })
  assert.ok(disguised.ok(), await disguised.text())
  const { data: fake } = await disguised.json()
  const invalidImage = await page.request.post(images(library), { data: { file_id: fake.id } })
  assert.equal(invalidImage.status(), 422, await invalidImage.text())
  assert.equal((await send(studio + '/files/' + fake.id)).usage_count, 0)
  assert.deepEqual(await rows(library), [])
  const unknown = await portrait(library, 'blue', '角度未定', 'UNKNOWN')
  const change = await page.request.patch(images(library) + '/' + unknown.id, { data: { is_view_default: true } })
  assert.equal(change.status(), 422)
  const invalid = await page.request.post(images(library), {
    data: { file_id: unknown.file_id, view_angle: 'UNKNOWN', is_view_default: true },
  })
  assert.equal(invalid.status(), 422)
  assert.deepEqual(await rows(library), [unknown])
  assert.deepEqual(await rows(local), [side])
  assert.deepEqual(await send(tasks), before)
} finally {
  await cleanup()
}
