import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

process.env.S05A_NO_GENERATION = '1'
const { api, studio, origin, device, cleanup } = await storyRuntime({
  prefix: 's05a2_t23-', port: 38423, apiPort: 39423, env: { CHAPTER_IDENTITY_TEST: '1' },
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
  // 先等有权用户打开菜单，再切换身份，确保拒绝发生在读取对照资料时。
  await button('更多操作').click()
  const update = page.getByRole('menuitem', { name: '更新入库副本', exact: true })
  await update.waitFor()
  await send(controls, { subject: ['other', 'admin'] })
  await update.click()
  await page.getByText('加载失败', { exact: true }).waitFor()
  assert.equal(await button('批量采用').count(), 0)
  await send(controls, { subject: ['default', 'admin'] })
  await button('返回编辑').click()
  await review()
  const filter = page.getByLabel('筛选字段')
  await filter.fill('标签')
  await page.getByText('可批量处理 1 · 标签').waitFor()
  await button('批量采用').click()
  await filter.fill('')
  await choose('补充信息', '手改')
  const draft = page.getByLabel('手改补充信息')
  await draft.fill('惯用左手')
  await choose('外观年龄', '手改')
  const ageDraft = page.getByLabel('手改外观年龄')
  await ageDraft.fill('三十岁上下')
  await button('字段倒序').click()
  await button('紧凑布局').click()
  await filter.fill('体型')
  await page.getByText(/未纳入.*体型（来源为空.*标签（筛选外）|未纳入.*标签（筛选外）.*体型（来源为空/).waitFor()
  await page.getByText('标签 · 采用项目值').waitFor()
  await filter.fill('')
  assert.equal(await ageDraft.inputValue(), '三十岁上下')
  assert.equal(await draft.inputValue(), '惯用左手')
  await choose('外观年龄', '保留库端')
  await button('返回编辑').click()
  await review(true)
  await row('补充信息').getByText('补充信息 · 保留项目值').waitFor()
  await choose('补充信息', '手改')
  assert.notEqual(await draft.inputValue(), '惯用左手')
  await button('返回编辑').click()
  assert.deepEqual(await snapshot(), saved)
  // 丢失单个来源字段，其余详情和后续写入仍走真实接口。
  const detail = '**/entities/actor/' + actor.id
  await page.route(detail, async route => {
    const response = await route.fetch()
    const json = await response.json()
    delete json.data.hair
    await route.fulfill({ response, json })
  })
  await review()
  await page.getByText(/资料不可读.*发型/).waitFor()
  assert.equal(await row('发型发色').count(), 0)
  await row('补充信息').getByText('补充信息 · 保留库端').waitFor()
  await choose('补充信息', '手改')
  assert.equal(await draft.inputValue(), '惯用左手')
  await button('批量采用').click()
  await button('批量保留').click()
  await row('标签').getByText('标签 · 保留库端').waitFor()
  await button('批量采用').click()
  await choose('外观年龄', '手改')
  await page.getByLabel('手改外观年龄').fill('长'.repeat(201))
  await filter.fill('发型')
  await button('预览更新').click()
  await page.getByText('外观年龄 · 最多 200').waitFor()
  await button('显示全部字段').click()
  await choose('外观年龄', '保留库端')
  await filter.fill('发型')
  await button('预览更新').click()
  await page.getByText('更新后 · 江海 · 惯用左手').waitFor()
  await page.unroute(detail)
  const response = page.waitForResponse(r => r.url().endsWith('/update-library-copy'))
  await button('确认更新').click()
  const result = await response
  assert.ok(result.ok(), await result.text())
  await page.getByText('已更新入库副本').waitFor()
  const [source, changed] = await snapshot()
  assert.deepEqual(source, saved[0])
  const expected = { ...saved[1], tags: ['古装'], supplementary_info: '惯用左手', style: '动漫3D', visual_style: '动漫' }
  for (const key of Object.keys(expected).filter(k => !['updated_at', 'description'].includes(k))) {
    assert.deepEqual(changed[key], expected[key], key)
  }
  const body = result.request().postDataJSON()
  assert.deepEqual(Object.keys(body.values).sort(), ['style', 'supplementary_info', 'tags', 'visual_style'])
  await button('返回编辑').click()
  await review()
  await page.getByText(/两侧内容相同.*补充信息/).waitFor()
  assert.deepEqual(await snapshot(), [source, changed])
  assert.deepEqual(await send(tasks), before)
  assert.deepEqual(await other(), protectedData)
  console.log(actor.id, copy.id, body)
} finally {
  await cleanup()
}
