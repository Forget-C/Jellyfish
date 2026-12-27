import { retryReceipt } from './personReceipt.mjs'
// 样本 E/G：按指定目标补入候选，核对成员与原任务。
import { recordEvidence } from './appearance-evidence.mjs'
import { appearanceSelection } from './appearance-selection.mjs'
import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await storyRuntime({
  prefix: 's05a3_t20-', port: 28320, apiPort: 29320,
  env: { PORTRAIT_BROWSER_FIXTURE: '1', CHAPTER_IDENTITY_TEST: '1', CANDIDATE_VIEWS: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const peer = await device({ viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send, track } = storyboardRequests(page, controls)
  const project = await send(studio + '/projects', { id: crypto.randomUUID(), name: '江边', style: '真人都市' })
  const button = name => page.getByRole('button', { name, exact: true })
  const actors = studio + '/entities/actor'
  const actor = await send(actors, { id: crypto.randomUUID(), project_id: project.id, name: '江涛' })
  const outsider = await send(actors, { id: crypto.randomUUID(), project_id: project.id, name: '江河' })
  const profile = actors + '/' + actor.id
  const all = async () => (await send(profile + '/images')).items
  const initial = await all()
  const images = async () => (await all()).filter(row => row.file_id)
  const otherImages = actors + '/' + outsider.id + '/images'
  const otherInitial = await send(otherImages)
  assert.deepEqual(await images(), [])
  const file = photo => studio + '/files/' + photo.file
  const entry = origin + '/projects/' + project.id + '?tab=actors'
  await page.goto(entry)
  await button('新建').first().click()
  await page.getByRole('button', { name: /^智能创建/ }).click()
  const { submit, status, choose } = appearanceSelection({ page, api, studio, send, button })
  const [front, spare] = await submit('卷发', ['正面', '背面'])
  await button('继续调整').click()
  const [side, alternate] = await submit('短发', ['侧面', '正面'])
  await choose(1, front)
  await button('补入已有档案').click({ timeout: 4000 })
  const pick = async () => {
    await page.getByRole('radio', { name: /江涛/ }).check({ timeout: 5000 })
    await page.getByText('补入演员「江涛」，仅补空缺，保留已有主图和视角默认图。').waitFor({ timeout: 5000 })
  }
  await pick()
  await status(front.task).getByText('补为主图').waitFor()
  await status(front.task).getByText('补为视角默认图').waitFor()
  await button('取消选择').click()
  assert.deepEqual(await all(), initial)
  assert.equal((await send(file(front))).usage_status, 'history')
  await choose(1, front)
  await button('补入已有档案').click()
  await pick()
  const append = profile + '/candidate-photos'
  const confirm = async expected => {
    const pending = page.waitForResponse(r => r.url().endsWith('/' + actor.id + '/candidate-photos') && r.request().method() === 'POST', { timeout: 8000 })
    await button('确认补入档案').click()
    const response = await pending
    assert.equal(response.status(), expected, await response.text())
    return response.request().postDataJSON()
  }
  await send(controls, { subject: ['default', 'admin'], denied_actions: ['update'] })
  await confirm(403)
  await send(controls, { subject: ['default', 'admin'] })
  assert.deepEqual(await images(), [])
  const first = await confirm(201)
  const [member] = await images()
  assert.equal(member.file_id, front.file)
  assert.equal(member.is_primary, true)
  assert.equal(member.is_view_default, true)
  assert.equal((await send(append, first))[0].id, member.id)
  const post = async (data, url = append) => (await page.request.post(url, { data })).status()
  assert.equal(await post(first, actors + '/' + outsider.id + '/candidate-photos'), 409)
  assert.equal(await post({ ...first, request_id: crypto.randomUUID(), project_id: null }), 404)
  assert.equal(await post({ ...first, request_id: crypto.randomUUID(), images: [] }), 422)
  assert.equal(await post({ ...first, request_id: crypto.randomUUID(), images: [...first.images, ...first.images] }), 422)
  assert.equal(await post({ ...first, request_id: crypto.randomUUID(), images: [{ ...first.images[0], file_id: spare.file }] }), 409)
  assert.equal(await post(first, actors + '/' + crypto.randomUUID() + '/candidate-photos'), 404)
  await send(controls, { subject: ['default', 'admin'], denied_actions: ['read'] })
  assert.equal(await post(first), 409)
  await send(controls, { subject: ['default', 'admin'] })
  const changedCase = { ...first, request_id: crypto.randomUUID() }
  if (actor.id !== actor.id.toUpperCase()) assert.equal(await post(changedCase, actors + '/' + actor.id.toUpperCase() + '/candidate-photos'), 404)
  if (front.task !== front.task.toUpperCase()) assert.equal(await post({ ...changedCase, images: [{ ...first.images[0], task_id: front.task.toUpperCase() }] }), 409)
  const stale = await send(actors, { id: crypto.randomUUID(), project_id: project.id, name: '旧演员' })
  const staleUrl = actors + '/' + stale.id
  const removal = await send(staleUrl + '/removal')
  const removed = await page.request.delete(staleUrl + '?review=' + removal.review)
  assert.ok(removed.ok(), await removed.text())
  const replacement = await send(actors, { id: crypto.randomUUID(), project_id: project.id, name: '旧演员' })
  assert.equal(await post({ ...first, request_id: crypto.randomUUID() }, staleUrl + '/candidate-photos'), 404)
  assert.ok((await send(actors + '/' + replacement.id + '/images')).items.every(row => !row.file_id))
  const role = await send(studio + '/entities/character', {
    id: crypto.randomUUID(), project_id: project.id, default_actor_id: actor.id, name: '青年林渡',
    references: [{ role: 'identity', source_kind: 'actor', source_id: actor.id, source_image_id: member.id,
      file_id: member.file_id, view_angle: 'FRONT' }],
  })
  const roleUrl = studio + '/entities/character/' + role.id
  const before = await send(roleUrl)
  assert.equal(before.references[0].source_image_id, member.id)
  const original = await send(api + '/api/v1/film/tasks/' + front.task + '/result')
  await page.goto(entry + '&candidateTask=' + side.task)
  await choose(2, side)
  await button('生成与选择').click()
  await choose(2, alternate)
  await button('补入已有档案').click()
  await pick()
  await status(side.task).getByText('补为视角默认图').waitFor()
  assert.equal(await page.getByText('补为主图').count(), 0)
  assert.equal(await status(alternate.task).getByText('补为视角默认图').count(), 0)
  await send(controls, { unavailable_media_key: 'generated/' + alternate.task + '/0' })
  await page.route('**/candidate-photos', async route => {
    const [response, other] = await Promise.all([route.fetch(),
      peer.request.post(append, { data: route.request().postDataJSON() })])
    assert.equal(other.status(), 409, await other.text())
    await route.fulfill({ response })
  }, { times: 1 })
  const failed = await confirm(409)
  assert.deepEqual(await images(), [member])
  assert.equal((await send(file(side))).usage_status, 'history')
  await send(controls, { unavailable_media_key: null })
  await retryReceipt(page, peer, api, '**/candidate-photos', data => data.map(row => row.id))
  const both = await confirm(201)
  assert.deepEqual(both, failed)
  const replay = await send(append, both)
  assert.equal(replay.length, 2)
  assert.equal(await post({ ...both, images: [...both.images].reverse() }), 409)
  assert.equal(await post({ ...both, images: both.images.slice(1) }), 409)
  await page.context().close()
  const fresh = await device({ viewport: { width: 1440, height: 900 } })
  track(fresh)
  await fresh.goto(entry)
  await fresh.getByRole('button', { name: '江涛', exact: true }).first().click({ timeout: 5000 })
  await fresh.locator('input[value="江涛"]').waitFor()
  const after = await images()
  assert.equal(after.length, 3)
  assert.equal((await all()).length, initial.length + 3)
  assert.deepEqual(after.find(row => row.id === member.id), member)
  assert.deepEqual(await send(roleUrl), before)
  const current = await send(api + '/api/v1/film/tasks/' + front.task + '/result')
  assert.deepEqual(current.metadata.appearance_candidate, original.metadata.appearance_candidate)
  assert.deepEqual(current.outputs, original.outputs)
  assert.deepEqual(await send(otherImages), otherInitial)
  for (const [photo, angle, primary, preferred] of [[front, 'FRONT', true, true], [side, 'LEFT', false, true], [alternate, 'FRONT', false, false]]) {
    const row = after.find(image => image.file_id === photo.file)
    assert.deepEqual([row.view_angle, row.is_primary, row.is_view_default], [angle, primary, preferred])
    const detail = await send(file(photo))
    assert.equal(detail.usage_count, photo === front ? 2 : 1)
    assert.equal(detail.asset_locations[0].asset_id, actor.id)
    assert.equal(detail.asset_locations[0].image_id, row.id)
    assert.equal((await send(api + '/api/v1/film/tasks/' + photo.task + '/result')).outputs[0].file_id, photo.file)
    assert.equal((await fresh.request.delete(file(photo))).status(), 409)
  }
  await fresh.goto(entry + '&candidateTask=' + spare.task)
  await fresh.getByRole('status').filter({ hasText: front.task }).getByText('已采用至演员「江涛」').waitFor({ timeout: 5000 })
  await fresh.getByRole('status').filter({ hasText: spare.task }).getByRole('button', { name: '选用这张图片' }).waitFor()
  assert.equal((await send(file(spare))).usage_status, 'history')
  await fresh.goto(origin)
  await fresh.getByRole('button', { name: '任务中心', exact: true }).click()
  await fresh.getByRole('dialog', { name: '任务中心' }).getByRole('button', { name: /历\s*史/ }).click()
  const history = fresh.getByRole('dialog', { name: '任务历史' })
  const rows = history.getByRole('row').filter({ hasText: '江边' }).filter({ hasText: '外貌候选' })
  await rows.first().getByRole('button', { name: '查看结果' }).click()
  const dialog = fresh.getByRole('dialog', { name: '任务结果' })
  await dialog.getByText('已采用至演员「江涛」').waitFor({ timeout: 5000 })
  assert.ok([side.file, alternate.file].includes(await dialog.locator('li img').getAttribute('data-preview-file-id')))
  const { media_calls, calls } = await send(controls)
  assert.deepEqual(calls, [])
  assert.deepEqual(media_calls.map(row => row.body.n), [1, 1, 1, 1])
  recordEvidence({ project: project.id, actor: actor.id, members: after.map(item => item.id), media: media_calls.length, calls })
} finally {
  await cleanup()
}
