import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

process.env.S05A_NO_GENERATION = '1'
const { api, studio, origin, device, cleanup } = await storyRuntime({
  prefix: 's05a2_t01-', port: 28201, apiPort: 29201, env: { CHAPTER_IDENTITY_TEST: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const { send } = storyboardRequests(page, api + '/test/runtime-controls')
  const project = await send(studio + '/projects', {
    id: crypto.randomUUID(), name: '演员项目', style: '真人都市',
  })
  const template = await send(studio + '/prompts', {
    category: 'actor_image', name: '项目私有模板', content: '私有输入不可传播',
  })
  const actors = studio + '/entities/actor'
  const data = { id: crypto.randomUUID(), project_id: project.id, name: '江涛', hair: '短发', facial_features: '左眉有痣', supplementary_info: '耳廓明显', tags: ['私人标签'] }
  const actor = await send(actors, { ...data, prompt_template_id: template.id })
  assert.equal(actor.prompt_template_id, template.id)
  const path = actors + '/' + actor.id
  const invalid = { description: '不可直接写派生描述' }
  const patch = await page.request.patch(path, { data: invalid })
  const post = await page.request.post(actors, { data: { ...data, id: crypto.randomUUID(), name: '无效', ...invalid } })
  assert.deepEqual([patch.status(), post.status()], [422, 422])
  assert.equal((await send(path)).hair, data.hair)
  assert.equal((await send(actors + '?project_id=' + project.id)).items.length, 1)
  const role = await send(studio + '/entities/character', {
    id: crypto.randomUUID(), name: '青年林渡', project_id: project.id, default_actor_id: actor.id,
  })
  const cast = () => send(studio + '/entities/character/' + role.id)
  assert.equal((await cast()).default_actor_id, actor.id)
  const tasks = api + '/api/v1/film/tasks'
  const before = await send(tasks)
  const publish = path + '/publish-to-library'
  const review = { expected_actor_fields: { hair: data.hair } }
  const reject = async (url, body, status) => {
    const response = await page.request.post(url, { data: body })
    assert.equal(response.status(), status, await response.text())
  }
  await reject(publish, { expected_actor_fields: { hair: '过期' } }, 409)
  await reject(publish, { expected_actor_fields: { style: '真人都市' } }, 422)
  const controls = api + '/test/runtime-controls'
  for (const user of ['admin', 'member']) {
    await send(controls, { subject: ['default', user], read_only: user === 'admin' })
    assert.equal((await send(path)).can_publish_actor, false)
    await reject(publish, review, 403)
  }
  await send(controls, { subject: ['default', 'admin'] })
  const button = name => page.getByRole('button', { name, exact: true })
  const open = async name => {
    await page.goto(origin + '/projects/' + project.id + '?tab=actors')
    await button(name).click()
    await page.locator('input[value="' + name + '"]').waitFor()
  }
  const preview = async () => {
    await button('更多操作').click()
    await page.getByRole('menuitem', { name: '进入资产库' }).click()
    await page.getByText('进入资产库 · 独立副本').waitFor()
  }
  for (const [i, extra] of [{}, { hair: '　 ' }, { tags: ['标签'] }].entries()) {
    const empty = await send(actors, { project_id: project.id, id: crypto.randomUUID(), name: '空档' + i, ...extra })
    await reject(actors + '/' + empty.id + '/publish-to-library', { expected_actor_fields: {} }, 422)
    await open(empty.name)
    await preview()
    await page.getByText('请补充有效的外貌说明或档案照。').waitFor()
    assert.ok(await button('确认入库').isDisabled())
  }
  const original = await send(path)
  await open(actor.name)
  await preview()
  await page.getByText('左眉有痣', { exact: true }).waitFor()
  await button('返回编辑').click()
  assert.deepEqual((await send(actors)).items, [])
  assert.deepEqual(await send(path), original)
  assert.equal((await cast()).default_actor_id, actor.id)
  await preview()
  await page.getByText('左眉有痣', { exact: true }).click()
  const response = page.waitForResponse(r => r.url().endsWith(new URL(publish).pathname) && r.request().method() === 'POST')
  await button('确认入库').click()
  const result = await response
  assert.equal(result.status(), 201, await result.text())
  const copy = (await result.json()).data
  assert.notEqual(copy.id, actor.id)
  assert.equal(copy.project_id, null)
  assert.doesNotMatch(JSON.stringify(await send(actors + '/' + copy.id)), /项目私有模板|私有输入不可传播|私人标签/)
  assert.equal(copy.hair, data.hair)
  assert.equal(copy.supplementary_info, data.supplementary_info)
  assert.equal(copy.facial_features, null)
  assert.deepEqual(copy.tags, [])
  assert.deepEqual(copy.references, [])
  for (const key of ['style', 'visual_style', 'prompt_template_id']) assert.equal(copy[key], null)
  await reject(publish, { ...result.request().postDataJSON(), name: '换名' }, 409)
  assert.equal((await send(publish, {})).id, copy.id)
  assert.equal((await send(actors)).items.length, 1)
  await open(actor.name)
  await page.getByRole('link', { name: '查看库中资产' }).waitFor()
  assert.deepEqual(await send(path), { ...original, library_copy_id: copy.id })
  assert.equal((await cast()).default_actor_id, actor.id)
  await page.goto(origin + '/assets?tab=actor')
  await page.getByRole('link', { name: actor.name, exact: true }).click()
  await page.locator('input[value="江涛"]').waitFor()
  assert.equal((await send(actors + '/' + copy.id)).hair, data.hair)
  const changed = await page.request.patch(actors + '/' + copy.id, {
    data: { hair: '卷发', expected_settings: { hair: data.hair } },
  })
  assert.equal(changed.status(), 200, await changed.text())
  assert.equal((await send(path)).hair, data.hair)
  assert.deepEqual(await send(tasks), before)
} finally {
  await cleanup()
}
