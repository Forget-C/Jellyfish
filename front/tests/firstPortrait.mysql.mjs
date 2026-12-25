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
  await reopen(local)
  const buffer = execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=red:s=96x64', '-frames:v', '1', '-f', 'image2pipe', '-c:v', 'png', 'pipe:1'])
  const chooser = page.waitForEvent('filechooser', { timeout: 6000 })
  await Promise.all([chooser, button('上传档案照').click({ timeout: 5000 })])
  const receipt = page.waitForResponse(r => r.url().includes('/files/upload'))
  await (await chooser).setFiles({ name: 'red.png', mimeType: 'image/png', buffer })
  const { data: file } = await (await receipt).json()
  const path = studio + '/files/' + file.id
  assert.equal((await send(path)).usage_count, 0)
  assert.deepEqual(await rows(local), [])
  await page.getByText('侧面', { exact: true }).click()
  const confirmed = page.waitForResponse(r => r.url().endsWith('/images') && r.request().method() === 'POST')
  await button('确认加入档案').click()
  const response = await confirmed
  assert.ok(response.ok(), await response.text())
  await reopen(local)
  await page.getByText('侧面 · 当前预览').waitFor()
  const [member] = await rows(local)
  assert.equal(member.file_id, file.id)
  assert.equal(member.actor_id, local.id)
  assert.equal(member.view_angle, 'LEFT')
  assert.ok(member.is_primary && member.is_view_default)
  const detail = await send(path)
  assert.equal(detail.usage_count, 1)
  assert.equal(detail.asset_locations[0].image_id, member.id)
  assert.equal(detail.asset_locations[0].asset_id, local.id)
  assert.deepEqual(Object.keys(detail.projects), [project.id])
  assert.deepEqual(await (await page.request.get(path + '/download')).body(), buffer)
  assert.deepEqual(await rows(library), [])
  assert.deepEqual(await send(tasks), before)
} finally {
  await cleanup()
}
