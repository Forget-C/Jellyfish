import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

process.env.S05A_NO_GENERATION = '1'
const { api, studio, origin, device, cleanup } = await storyRuntime({
  prefix: 's05a2_t24-', port: 38424, apiPort: 39424, env: { CHAPTER_IDENTITY_TEST: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  page.setDefaultTimeout(15000)
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const project = await send(studio + '/projects', { id: crypto.randomUUID(), name: '项目甲', style: '真人都市' })
  const actors = studio + '/entities/actor'
  const actor = await send(actors, { id: crypto.randomUUID(), project_id: project.id, name: '江涛', tags: ["古装"], style: "动漫3D", visual_style: "动漫", age_appearance: "青年", supplementary_info: "左撇子", facial_features: '左眉有痣' })
  const roles = studio + '/entities/character'
  const role = await send(roles, { id: crypto.randomUUID(), project_id: project.id, name: '少年', description: '伤疤来自旧战役', default_actor_id: actor.id })
  const other = () => Promise.all([send(roles + '/' + role.id), send(studio + '/projects/' + project.id)])
  const path = actors + '/' + actor.id
  const copy = await send(path + '/publish-to-library', { name: '江海', expected_actor_fields: { facial_features: actor.facial_features } })
  const target = actors + '/' + copy.id
  const tasks = api + '/api/v1/film/tasks'
  const before = await send(tasks)
  const snapshot = () => Promise.all([send(path), send(target)])
  const button = name => page.getByRole('button', { name, exact: true })
  await page.goto(origin + '/projects/' + project.id + '?tab=actors')
  await button(actor.name).click()
  const review = async (reverse = false) => {
    await button('更多操作').click()
    await page.getByRole('menuitem', { name: reverse ? '从入库副本更新项目' : '更新入库副本', exact: true }).click()
  }
  const patch = await page.request.patch(target, { data: {
    hair: '长发', build: '高挑', expected_settings: { hair: null, build: null },
  } })
  assert.ok(patch.ok(), await patch.text())
  const saved = await snapshot()
  const protectedData = await other()
  const row = name => page.getByRole('region', { name, exact: true })
  const choose = (field, name) => row(field).getByRole('button', { name: name === '手改' ? /^手\s*改$/ : name, exact: true }).click()
  const edit = () => choose('补充信息', '手改')
  const draft = page.getByLabel('手改补充信息')
  const reopen = async () => {
    await page.goto(origin + '/projects/' + project.id + '?tab=actors')
    await button(actor.name).click()
  }
  const admin = ['default', 'admin']
  const back = () => page.getByRole('button', { name: /^返\s*回$/ }).last().click()
  await review(true)
  await choose('体型', '采用库端值')
  await button('返回编辑').click()
  await back()
  await button(actor.name).click()
  await review(true)
  await edit()
  await draft.fill('惯用左手')
  await button('返回编辑').click()
  await back()
  await button('继续编辑').click()
  await send(controls, { subject: ['other', 'admin'] })
  const foreign = await send(studio + '/projects', { id: crypto.randomUUID(), name: project.name, style: '真人都市' })
  const twin = await send(actors, { id: crypto.randomUUID(), project_id: foreign.id, name: actor.name, hair: '短发', supplementary_info: '右撇子' })
  await send(actors + '/' + twin.id + '/publish-to-library', { name: copy.name, expected_actor_fields: { hair: twin.hair } })
  await page.goto(origin + '/projects/' + foreign.id + '?tab=actors')
  await button(actor.name).click()
  await review(true)
  await edit()
  assert.notEqual(await draft.inputValue(), '惯用左手')
  await draft.fill('另一租户输入')
  await button('返回编辑').click()
  await send(controls, { subject: ['default', 'member'] })
  await reopen()
  await review(true)
  await edit()
  assert.notEqual(await draft.inputValue(), '惯用左手')
  await send(controls, { subject: admin })
  await reopen()
  await page.locator('input[value="江涛"]').waitFor()
  await send(controls, { subject: admin, denied_actions: ['update'] })
  await review(true)
  await page.getByText('当前无法更新演员资料').waitFor()
  assert.equal(await draft.count(), 0)
  await button('返回编辑').click()
  await send(controls, { subject: admin })
  await page.route('**/entities/actor/' + copy.id, route => route.abort())
  await review(true)
  await page.getByText('加载失败', { exact: true }).waitFor()
  await page.unroute('**/entities/actor/' + copy.id)
  await button('返回编辑').click()
  assert.deepEqual(await snapshot(), saved)
  const change = await page.request.patch(path, { data: {
    supplementary_info: '戴眼镜', expected_settings: { supplementary_info: '左撇子' },
  } })
  assert.ok(change.ok(), await change.text())
  await reopen()
  await page.setViewportSize({ width: 1366, height: 440 })
  await page.locator('input[value="江涛"]').fill('名称未保存')
  const panels = '.resource-editor-body, .ant-drawer-body, .actor-detail-layout > section, .actor-detail-tabs .ant-tabs-tabpane-active'
  const offsets = await page.locator(panels).evaluateAll(nodes => nodes.map(node => {
    node.scrollTop = 85
    return node.scrollTop
  }))
  assert.ok(offsets.some(offset => offset > 0))

  await review(true)
  await page.getByText(/资料已变化，请重新核对.*补充信息/).waitFor()
  await page.getByText(/未保存的修改仍留在编辑器/).waitFor()
  await row('补充信息').getByText('补充信息 · 保留项目值').waitFor()
  await edit()
  assert.equal(await draft.inputValue(), '惯用左手')
  assert.equal((await send(path)).supplementary_info, '戴眼镜')
  await button('预览更新').click()
  await button('确认更新').click()
  await page.getByText('已更新项目演员', { exact: true }).waitFor()
  await button('返回编辑').click()
  await page.locator('input[value="名称未保存"]').waitFor()
  await page.waitForFunction(({ panels, offsets }) => {
    const nodes = Array.from(document.querySelectorAll(panels))
    return offsets.every((offset, index) => nodes[index]?.scrollTop === offset)
  }, { panels, offsets }, { timeout: 3000 })
  console.log('restored editor scroll', offsets)
  await page.setViewportSize({ width: 1440, height: 900 })
  await back()
  await page.getByText(/演员资料更新已生效/).waitFor()
  await button('放弃修改并离开').click()
  await button(actor.name).click()
  await review(true)
  await edit()
  assert.notEqual(await draft.inputValue(), '惯用左手')
  await draft.fill('待放弃')
  await button('返回编辑').click()
  await back()
  await button('放弃修改并离开').click()
  await button(actor.name).click()
  await review(true)
  await edit()
  assert.notEqual(await draft.inputValue(), '待放弃')
  const [latest, library] = await snapshot()
  assert.equal(latest.name, actor.name)
  assert.equal(latest.supplementary_info, '惯用左手')
  assert.deepEqual(library, saved[1])
  console.log(actor.id, copy.id)
  assert.deepEqual(await send(tasks), before)
  assert.deepEqual(await other(), protectedData)
} finally {
  await cleanup()
}
