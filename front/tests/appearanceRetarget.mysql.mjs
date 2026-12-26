// 样本 G、J。将同一归档原件另投演员或另建，保留第一次采用及原任务。
import { recordEvidence } from './appearance-evidence.mjs'
import assert from 'node:assert/strict'
import { appearanceSelection } from './appearance-selection.mjs'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await storyRuntime({
  prefix: 's05a3_t21-', port: 28321, apiPort: 29321,
  env: { PORTRAIT_BROWSER_FIXTURE: '1', CHAPTER_IDENTITY_TEST: '1', CANDIDATE_VIEWS: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const project = await send(studio + '/projects', { id: crypto.randomUUID(), name: '江边', style: '真人都市' })
  const button = name => page.getByRole('button', { name, exact: true })
  const actors = studio + '/entities/actor'
  const actor = await send(actors, { id: crypto.randomUUID(), project_id: project.id, name: '江涛' })
  const entry = origin + '/projects/' + project.id + '?tab=actors'
  await page.goto(entry)
  await button('新建').first().click()
  await page.getByRole('button', { name: /^智能创建/ }).click()
  const { submit, status } = appearanceSelection({ page, api, studio, send, button })
  const [photo] = await submit('卷发', ['正面'])
  const result = api + '/api/v1/film/tasks/' + photo.task + '/result'
  const original = await send(result)
  const file = studio + '/files/' + photo.file
  const bytes = await (await page.request.get(file + '/download')).body()
  await button('选用这张图片').click()
  const create = actors + '/image-source'
  const createActor = async name => {
    await page.getByRole('textbox', { name: '演员姓名' }).fill(name)
    const pending = page.waitForResponse(r => r.url().endsWith('/entities/actor/image-source') && r.request().method() === 'POST')
    await button('确认创建演员').click()
    const response = await pending
    assert.equal(response.status(), 201, await response.text())
    return response.request().postDataJSON()
  }
  const first = await createActor('江河')
  const images = async id => (await send(actors + '/' + id + '/images')).items.filter(row => row.file_id)
  const initial = await images(first.id)
  const role = await send(studio + '/entities/character', {
    id: crypto.randomUUID(), project_id: project.id, default_actor_id: first.id, name: '青年林渡',
  })
  const roleUrl = studio + '/entities/character/' + role.id
  const before = await send(roleUrl)
  const reopen = async (compare = false) => {
    await page.goto(entry + '&candidateTask=' + photo.task)
    await status(photo.task).getByText('已采用至演员「江河」').waitFor({ timeout: 5000 })
    if (compare) {
      await button('放到左侧').click()
      await page.getByRole('group', { name: '左侧' }).getByRole('button', { name: '另行采用' }).click({ timeout: 4000 })
    } else await button('另行采用').click({ timeout: 4000 })
  }
  await reopen()
  await button('补入已有档案').click()
  await page.getByRole('radio', { name: /江涛/ }).check()
  await page.getByText('补入演员「江涛」，仅补空缺，保留已有主图和视角默认图。').waitFor()
  const append = actors + '/' + actor.id + '/candidate-photos'
  const confirm = async expected => {
    const pending = page.waitForResponse(r => r.url().endsWith('/' + actor.id + '/candidate-photos') && r.request().method() === 'POST')
    await button('确认补入档案').click()
    const response = await pending
    assert.equal(response.status(), expected, await response.text())
    return response.request().postDataJSON()
  }
  const owner = ['default', 'admin']
  await send(controls, { subject: owner, denied_actions: ['read'] })
  const declined = await confirm(409)
  await send(controls, { subject: owner, denied_actions: ['update'] })
  await confirm(403)
  await send(controls, { subject: owner, unavailable_media_key: 'generated/' + photo.task + '/0' })
  await confirm(409)
  assert.deepEqual(await images(actor.id), [])
  await send(controls, { unavailable_media_key: null })
  const added = await confirm(201)
  assert.deepEqual(added, declined)
  const [member] = await images(actor.id)
  assert.equal(member.file_id, photo.file)
  assert.equal((await send(append, added))[0].id, member.id)
  const post = async (url, data) => (await page.request.post(url, { data })).status()
  assert.equal(await post(actors + '/' + first.id + '/candidate-photos', added), 409)
  const other = await send(studio + '/projects', { id: crypto.randomUUID(), name: '另一项目', style: '真人都市' })
  const target = await send(actors, { id: crypto.randomUUID(), project_id: other.id, name: '江海' })
  const outside = actors + '/' + target.id + '/candidate-photos'
  assert.equal(await post(outside, { ...added, request_id: crypto.randomUUID(), project_id: other.id }), 409)
  assert.deepEqual(await images(target.id), [])
  await send(controls, { subject: ['another', 'admin'] })
  assert.equal((await page.request.get(result)).status(), 404)
  assert.equal((await page.request.get(file + '/download')).status(), 404)
  assert.equal(await post(append, { ...added, request_id: crypto.randomUUID() }), 404)
  await send(controls, { subject: owner })
  await reopen(true)
  await status(photo.task).getByText('已采用至演员「江涛」').waitFor({ timeout: 5000 })
  assert.equal(await button('确认创建演员').isDisabled(), true)
  const list = async () => (await send(actors + '?project_id=' + project.id)).items.map(item => item.id).sort()
  assert.deepEqual(await list(), [first.id, actor.id].sort())
  const second = await createActor('江山')
  assert.notEqual(second.id, first.id)
  assert.deepEqual(second.images, first.images)
  assert.equal((await send(create, second)).id, second.id)
  assert.equal((await send(create, first)).id, first.id)
  assert.equal(await post(create, { ...second, name: '江川' }), 409)
  const ids = [first.id, actor.id, second.id].sort()
  assert.deepEqual(await list(), ids)
  assert.deepEqual(await images(first.id), initial)
  assert.deepEqual(await images(actor.id), [member])
  assert.deepEqual((await images(second.id)).map(row => row.file_id), [photo.file])
  assert.deepEqual(await send(roleUrl), before)
  assert.deepEqual((await send(file)).asset_locations.map(row => row.asset_id).sort(), ids)
  assert.deepEqual(await (await page.request.get(file + '/download')).body(), bytes)
  const current = await send(result)
  assert.deepEqual(current.metadata.appearance_candidate, original.metadata.appearance_candidate)
  assert.deepEqual(current.outputs, original.outputs)
  const tasks = await send(api + '/api/v1/film/tasks?project_id=' + project.id)
  assert.deepEqual(tasks.items.map(row => [row.task_id, row.target_type, row.target_id]),
    [[photo.task, 'appearance_candidate', project.id]])
  await page.goto(origin)
  await button('任务中心').click()
  await page.getByRole('dialog', { name: '任务中心' }).getByRole('button', { name: /历\s*史/ }).click()
  const history = page.getByRole('dialog', { name: '任务历史' })
  await history.getByRole('row').filter({ hasText: '江边' }).getByRole('button', { name: '查看结果' }).click()
  const dialog = page.getByRole('dialog', { name: '任务结果' })
  for (const name of ['江河', '江涛', '江山']) await dialog.getByText('已采用至演员「' + name + '」').waitFor({ timeout: 5000 })
  assert.equal(await button('另行采用').count(), 0)
  const { media_calls, calls } = await send(controls)
  assert.deepEqual(calls, [])
  assert.deepEqual(media_calls.map(row => row.body.n), [1])
  recordEvidence({ project: project.id, first: first.id, actor: actor.id, second: second.id, receipt: added.request_id,
    member: member.id, media: media_calls.length, calls })
} finally {
  await cleanup()
}
