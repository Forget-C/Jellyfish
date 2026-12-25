import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

process.env.S05A_NO_GENERATION = '1'
const { api, studio, device, cleanup } = await storyRuntime({
  prefix: 's05a1_review-', port: 28195, apiPort: 29195, env: { CHAPTER_IDENTITY_TEST: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const { send } = storyboardRequests(page, api + '/test/runtime-controls')
  const project = await send(studio + '/projects', {
    id: crypto.randomUUID(), name: '选图项目', style: '真人都市',
  })
  const actors = studio + '/entities/actor'
  const local = await send(actors, { id: crypto.randomUUID(), name: '江涛', project_id: project.id })
  const controls = api + '/test/runtime-controls'
  const images = actors + '/' + local.id + '/images'
  const rows = async () => (await send(images)).items.filter(row => row.file_id)
  const upload = async color => {
    const buffer = execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=' + color + ':s=96x64', '-frames:v', '1', '-f', 'image2pipe', '-c:v', 'png', 'pipe:1'])
    const result = await page.request.post(studio + '/files/upload', { multipart: {
      project_id: project.id, file: { name: color + '.png', mimeType: 'image/png', buffer },
    } })
    assert.ok(result.ok(), await result.text())
    return (await result.json()).data.id
  }
  const add = file_id => send(images, { file_id, view_angle: 'FRONT' })
  const first = await add(await upload('red'))
  const blue = await upload('blue')
  const peer = (await device()).request
  const check = async (promise, status) => {
    const response = await promise
    assert.equal(response.status(), status, await response.text())
  }
  const path = images + '/' + first.id
  const before = await rows()
  for (const file_id of [null, blue]) await check(peer.patch(path, { data: { file_id } }), 409)
  assert.deepEqual(await rows(), before)
  console.log('last primary protected')
  const second = await add(blue)
  const roles = studio + '/entities/character'
  const role = roles + '/' + (await send(roles, { id: crypto.randomUUID(), project_id: project.id, name: '林渡' })).id
  const reference = photo => ({ role: 'identity', source_kind: 'actor', source_id: local.id,
    source_image_id: photo.id, file_id: photo.file_id, view_angle: 'FRONT' })
  const one = [reference(first)]
  const both = [...one, reference(second)]
  await send(role, { references: one, expected_references: [] }, 'PATCH')
  const original = (await (await peer.get(role)).json()).data.references
  await send(role, { references: both, expected_references: one }, 'PATCH')
  const usage = () => send(studio + '/files/' + blue)
  const protectedUsage = await usage()
  assert.equal(protectedUsage.usage_count, 2)
  await check(peer.patch(role, { data: { references: [], expected_references: original } }), 409)
  await check(peer.patch(role, { data: { references: [] } }), 422)
  assert.deepEqual((await send(role)).references, both)
  assert.deepEqual(await usage(), protectedUsage)
  console.log('stale and missing original rejected')
  await send(role, { references: one, expected_references: both }, 'PATCH')
  await send(controls, { unavailable_media_key: 'files/' + blue + '.png' })
  await check(peer.patch(role, { data: { references: both, expected_references: one } }), 409)
  assert.deepEqual((await send(role)).references, one)
  assert.equal((await usage()).usage_count, 1)
  console.log('missing original rejected')
  await send(controls, { unavailable_media_key: '' })
  const third = await add(await upload('green'))
  await send(controls, { unavailable_media_key: 'files/' + blue + '.png' })
  await send(path, { view_angle: 'BACK', expected: { view_angle: 'FRONT', file_id: first.file_id,
    source_default: first.id, target_default: null } }, 'PATCH')
  const defaults = async () => (await rows()).filter(row => row.view_angle === 'FRONT' && row.is_view_default).map(row => row.id)
  assert.deepEqual(await defaults(), [third.id])
  await send(images + '/' + third.id, { view_angle: 'BACK', expected: { view_angle: 'FRONT', file_id: third.file_id,
    source_default: third.id, target_default: first.id } }, 'PATCH')
  assert.deepEqual(await defaults(), [])
  assert.deepEqual((await send(role)).references, one)
  console.log('skipped missing fallback and left empty')
} finally {
  await cleanup()
}
