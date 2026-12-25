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
    const pick = async () => {
      await button('从已有文件选择').click({ timeout: 4000 })
      if (!actor.project_id) assert.equal(await button('选择 red.png').count(), 0)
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
    console.log(actor.id, member.id, file.id, detail.usage_count)
  }
  assert.deepEqual(await send(tasks), before)
} finally {
  await cleanup()
}
