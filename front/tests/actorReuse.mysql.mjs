import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

process.env.S05A_NO_GENERATION = '1'
const { api, studio, origin, device, cleanup } = await storyRuntime({
  prefix: 's05a1_t07-', port: 28107, apiPort: 29107, env: { CHAPTER_IDENTITY_TEST: '1' },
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
  for (const [actor, color] of [[local, 'red'], [library, 'blue']]) {
    const source = await send(actors, { id: crypto.randomUUID(), name: '原演员', project_id: actor.project_id })
    const buffer = execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=' + color + ':s=96x64', '-frames:v', '1', '-f', 'image2pipe', '-c:v', 'png', 'pipe:1'])
    const receipt = await page.request.post(studio + '/files/upload', { multipart: {
      ...(actor.project_id && { project_id: actor.project_id }),
      file: { name: color + '.png', mimeType: 'image/png', buffer },
    } })
    const { data: file } = await receipt.json()
    const path = studio + '/files/' + file.id
    const original = await send(images(source), { file_id: file.id })
    const prior = await send(path)
    assert.equal(prior.usage_count, 1)
    await reopen(actor)
    const controls = api + '/test/runtime-controls'
    const denied = async (target, fileId, expected) => {
      const response = await page.request.post(images(target), { data: { file_id: fileId } })
      assert.equal(response.status(), expected, await response.text())
      console.log('拒绝', expected)
    }
    if (actor.project_id) {
      const audio = execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1', '-f', 'wav', 'pipe:1'])
      const uploaded = await page.request.post(studio + '/files/upload', { multipart: {
        file: { name: 'tone.wav', mimeType: 'audio/wav', buffer: audio },
      } })
      const { data: tone } = await uploaded.json()
      await denied(actor, tone.id, 422)
      assert.equal((await send(studio + '/files/' + tone.id)).usage_count, 0)
      const other = await send(studio + '/projects', { id: crypto.randomUUID(), name: '隔离项目', style: '真人都市' })
      const outsider = await create(other.id)
      assert.deepEqual(await (await page.request.get(path + '/download')).body(), buffer)
      await denied(outsider, file.id, 403)
      await denied(library, file.id, 403)
      assert.deepEqual(await rows(outsider), [])
      await send(controls, { subject: ['other', 'admin'] })
      const foreign = await create(null)
      await denied(foreign, file.id, 404)
      assert.deepEqual(await rows(foreign), [])
      await send(controls, { subject: ['default', 'admin'] })
      await send(controls, { unavailable_media_key: 'files/' + file.id + '.png' })
      await denied(actor, file.id, 409)
      await send(controls, { unavailable_media_key: '' })
    } else {
      await send(controls, { subject: ['default', 'member'] })
      assert.deepEqual(await (await page.request.get(path + '/download')).body(), buffer)
      await denied(actor, file.id, 403)
      await send(controls, { subject: ['default', 'admin'] })
    }
    const pick = async () => {
      await button('从已有文件选择').click({ timeout: 4000 })
      await button('选择 ' + file.name).waitFor({ timeout: 5000 })
      if (!actor.project_id) assert.equal(await button('选择 red.png').count(), 0)
      const preview = page.getByRole('dialog').getByRole('img', { name: file.name })
      await preview.waitFor()
      assert.ok(await preview.evaluate(async img => { await img.decode(); return img.naturalWidth }))
      await button('选择 ' + file.name).click({ timeout: 4000 })
      await page.getByRole('dialog').locator('img').first().waitFor()
    }
    await pick()
    await page.getByRole('dialog').getByRole('button', { name: /取.*消/ }).click()
    assert.deepEqual(await send(path), prior)
    assert.deepEqual(await rows(actor), [])
    await pick()
    await page.getByText('正面', { exact: true }).last().click()
    const confirmed = page.waitForResponse(r => r.url().endsWith('/images') && r.request().method() === 'POST')
    await button('确认加入档案').click()
    const response = await confirmed
    assert.ok(response.ok(), await response.text())
    await reopen(actor)
    await page.getByText('正面 · 当前预览').waitFor()
    const [member] = await rows(actor)
    assert.equal(member.file_id, file.id)
    assert.deepEqual(await rows(source), [original])
    const detail = await send(path)
    assert.equal(detail.usage_count, 2)
    assert.ok(detail.asset_locations.some(loc => loc.asset_id === actor.id && loc.image_id === member.id))
    assert.deepEqual(detail.projects, prior.projects)
    assert.deepEqual(await (await page.request.get(path + '/download')).body(), buffer)
    assert.equal((await page.request.delete(path + (actor.project_id ? '?project_id=' + actor.project_id : ''))).status(), 409)
    await page.goto(origin + (actor.project_id ? '/projects/' + actor.project_id + '?tab=files' : '/files'))
    await button('预览' + file.name).click({ timeout: 6000 })
    const modal = page.getByRole('dialog')
    for (const name of [/江涛/, /原演员/]) await modal.getByRole('link', { name }).waitFor({ timeout: 5000 })
    console.log(actor.id, member.id, file.id, detail.usage_count)
  }
  assert.deepEqual(await send(tasks), before)
} finally {
  await cleanup()
}
