import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

process.env.S05A_NO_GENERATION = '1'
const { api, studio, origin, device, cleanup } = await storyRuntime({
  prefix: 's05a2_t19-', port: 38419, apiPort: 39419, env: { CHAPTER_IDENTITY_TEST: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  page.setDefaultTimeout(15000)
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const project = await send(studio + '/projects', { id: crypto.randomUUID(), name: '项目甲', style: '真人都市' })
  const actors = studio + '/entities/actor'
  const actor = await send(actors, { id: crypto.randomUUID(), project_id: project.id, name: '江涛', hair: '黑发', facial_features: '左眉有痣' })
  const path = actors + '/' + actor.id
  const copy = await send(path + '/publish-to-library', { name: '江海', expected_actor_fields: { facial_features: actor.facial_features } })
  const target = actors + '/' + copy.id
  const update = path + '/update-library-copy'
  const tasks = api + '/api/v1/film/tasks'
  const before = await send(tasks)
  const snapshot = () => Promise.all([send(path), send(target)])
  const face = name => page.getByRole('region', { name: '五官特征', exact: true }).getByRole('button', { name, exact: true })
  const button = name => page.getByRole('button', { name, exact: true })
  await page.goto(origin + '/projects/' + project.id + '?tab=actors')
  await button(actor.name).click()
  const review = async () => {
    await button('更多操作').click()
    await page.getByRole('menuitem', { name: '更新入库副本' }).click()
  }
  const gate = Promise.withResolvers()
  await page.route('**/entities/actor/' + copy.id, async route => {
    await gate.promise
    await route.continue()
  }, { times: 1 })
  await review()
  await page.getByText('加载中', { exact: true }).waitFor()
  gate.resolve()
  await page.getByText('两侧内容相同').waitFor()
  await button('返回编辑').click()
  await send(controls, { subject: ['other', 'admin'] })
  await review()
  await page.getByText('加载失败', { exact: true }).waitFor()
  assert.equal(await page.getByText('两侧内容相同').count(), 0)
  await send(controls, { subject: ['default', 'admin'] })
  await button('返回编辑').click()
  const patch = async (url, old, value) => {
    const result = await page.request.patch(url, { data: { facial_features: value, expected_settings: { facial_features: old } } })
    assert.ok(result.ok(), await result.text())
  }
  await patch(path, actor.facial_features, '右眉有痣')
  const saved = await snapshot()
  await review()
  assert.equal(await face('保留库端').getAttribute('aria-pressed'), 'true')
  await button('预览更新').click()
  await page.getByText('没有选中变化').waitFor()
  await face('采用项目值').click()
  await button('预览更新').click()
  await button('返回编辑').click()
  assert.deepEqual(await snapshot(), saved)
  await review()
  await face('采用项目值').click()
  await button('预览更新').click()
  const response = page.waitForResponse(r => r.url().endsWith('/update-library-copy'))
  await button('确认更新').click()
  const result = await response
  assert.ok(result.ok(), await result.text())
  const body = result.request().postDataJSON()
  await page.getByText('已更新入库副本').waitFor()
  const [source, changed] = await snapshot()
  assert.deepEqual(source, saved[0])
  assert.equal(changed.facial_features, '右眉有痣')
  for (const key of Object.keys(saved[1]).filter(k => !['facial_features', 'description', 'updated_at'].includes(k))) {
    assert.deepEqual(changed[key], saved[1][key], key)
  }
  const check = async (data, status) => {
    const res = await page.request.post(update, { data })
    assert.equal(res.status(), status, await res.text())
  }
  await patch(target, '右眉有痣', '眉尾浅疤')
  const latest = await snapshot()
  await check(body, 200)
  await check({ ...body, expected_target: { facial_features: '眉尾浅疤' } }, 409)
  const fresh = { ...body, request_id: crypto.randomUUID() }
  await check(fresh, 409)
  await check({ ...fresh, expected_target: { facial_features: '眉尾浅疤' }, expected_source: { facial_features: '旧值' } }, 409)
  await check({ ...fresh, target_id: actor.id }, 409)
  await check({ ...fresh, values: { facial_features: ' ' } }, 422)
  for (const user of ['admin', 'member']) {
    await send(controls, { subject: ['default', user], read_only: user === 'admin' })
    await check({ ...fresh, expected_target: { facial_features: '眉尾浅疤' } }, 403)
  }
  await send(controls, { subject: ['default', 'admin'] })
  assert.deepEqual(await snapshot(), latest)
  assert.deepEqual(await send(tasks), before)
  console.log('项目、库、回执', actor.id, copy.id, body.request_id)
} finally {
  await cleanup()
}
