import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

process.env.S05A_NO_GENERATION = '1'
const { api, studio, origin, device, cleanup } = await storyRuntime({
  prefix: 's05a2_t33-', port: 38433, apiPort: 39433, env: { CHAPTER_IDENTITY_TEST: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  page.setDefaultTimeout(15000)
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const project = await send(studio + '/projects', { id: crypto.randomUUID(), name: '项目甲', style: '真人都市' })
  const actors = studio + '/entities/actor'
  const actor = await send(actors, { id: crypto.randomUUID(), project_id: project.id, name: '江涛', tags: ["古装"], style: "动漫3D", visual_style: "动漫", age_appearance: "青年", supplementary_info: "左撇子", facial_features: '左眉有痣' })
  const path = actors + '/' + actor.id
  const copy = await send(path + '/publish-to-library', { name: '江海', expected_actor_fields: { facial_features: actor.facial_features } })
  const target = actors + '/' + copy.id
  const update = path + '/update-library-copy'
  const tasks = api + '/api/v1/film/tasks'
  const before = await send(tasks)
  const snapshot = () => Promise.all([send(path), send(target)])
  const button = name => page.getByRole('button', { name, exact: true })
  await page.goto(origin + '/projects/' + project.id + '?tab=actors')
  await button(actor.name).click()
  const review = async () => {
    await button('更多操作').click()
    await page.getByRole('menuitem', { name: '更新入库副本' }).click()
  }
  const patch = await page.request.patch(target, { data: {
    hair: '长发', build: '高挑', expected_settings: { hair: null, build: null },
  } })
  assert.ok(patch.ok(), await patch.text())
  const saved = await snapshot()
  const row = name => page.getByRole('region', { name, exact: true })
  const choose = (field, name) => row(field).getByRole('button', { name: name === '手改' ? /^手\s*改$/ : name, exact: true }).click()
  const peer = await device({})
  assert.notEqual(page.context(), peer.context())
  const change = async (url, field, previous, value) => {
    const result = await peer.request.patch(url, { data: {
      [field]: value, expected_settings: { [field]: previous },
    } })
    assert.ok(result.ok(), await result.text())
    console.log(url, field, previous, value, result.status())
  }
  const submit = async status => {
    const response = page.waitForResponse(r => r.url().endsWith('/update-library-copy'))
    await button('确认更新').click()
    const result = await response
    assert.equal(result.status(), status, await result.text())
    const body = result.request().postDataJSON()
    if (status === 200) assert.deepEqual((await result.json()).data, {
      request_id: body.request_id, target_id: copy.id, appended_ids: {},
    })
    console.log(status, body)
    return body
  }
  const draft = page.getByLabel('手改补充信息')
  await review()
  await choose('外观年龄', '采用项目值')
  await choose('体型', '明确清空')
  await choose('补充信息', '手改')
  await draft.fill('惯用左手')
  let stale
  for (const [url, field, previous, value, label] of [
    [path, 'age_appearance', '青年', '中年', '外观年龄'],
    [target, 'supplementary_info', '', '戴眼镜', '补充信息'],
    [target, 'build', '高挑', '健壮', '体型'],
  ]) {
    await button('预览更新').click()
    await change(url, field, previous, value)
    const latest = await snapshot()
    stale = await submit(409)
    assert.deepEqual(await snapshot(), latest)
    await page.getByText(/资料已变化，请重新核对/).first().waitFor()
    await page.getByText('上次选择 · 补充信息 · 手改', { exact: false }).waitFor()
    assert.ok((await row(label).locator('textarea[readonly]').evaluateAll(nodes => nodes.map(node => node.value))).includes(label + '\n' + value))
    assert.equal(await draft.inputValue(), '惯用左手')
    await row('体型').getByText('体型 · 明确清空').waitFor()
    await row('外观年龄').getByText('外观年龄 · 采用项目值').waitFor()
  }
  await button('返回编辑').click()
  const [source, library] = await snapshot()
  assert.equal(library.build, '健壮')
  assert.equal(library.supplementary_info, '戴眼镜')
  assert.equal(library.age_appearance, saved[1].age_appearance)
  await review()
  await choose('补充信息', '手改')
  assert.equal(await draft.inputValue(), '惯用左手')
  await choose('外观年龄', '采用项目值')
  await choose('体型', '明确清空')
  await button('预览更新').click()
  await change(target, 'hair', '长发', '短发')
  const accepted = await submit(200)
  assert.deepEqual(accepted.values, { age_appearance: '中年', supplementary_info: '惯用左手' })
  assert.deepEqual(accepted.clear, ['build'])
  await page.getByText('已更新入库副本').waitFor()
  const [finalSource, finalTarget] = await snapshot()
  assert.deepEqual(finalSource, source)
  const expected = { ...library, ...accepted.values, hair: '短发', build: null }
  for (const key of Object.keys(expected).filter(k => !['updated_at', 'description'].includes(k))) {
    assert.deepEqual(finalTarget[key], expected[key], key)
  }
  assert.equal((await page.request.post(update, { data: stale })).status(), 409)
  assert.deepEqual(await snapshot(), [finalSource, finalTarget])
  assert.deepEqual(await send(tasks), before)
} finally {
  await cleanup()
}
