import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

process.env.S05A_NO_GENERATION = '1'
const { api, studio, origin, device, cleanup } = await storyRuntime({
  prefix: 's05a2_t22-', port: 38422, apiPort: 39422, env: { CHAPTER_IDENTITY_TEST: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  page.setDefaultTimeout(15000)
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const project = await send(studio + '/projects', { id: crypto.randomUUID(), name: '项目甲', style: '真人都市' })
  const template = await send(studio + '/prompts', {
    category: 'actor_image', name: '项目私有模板', content: '私有输入不可传播',
  })
  const actors = studio + '/entities/actor'
  const actor = await send(actors, { id: crypto.randomUUID(), project_id: project.id, prompt_template_id: template.id, name: '江涛', tags: ["古装"], style: "动漫3D", visual_style: "动漫", age_appearance: "青年", supplementary_info: "左撇子", facial_features: '左眉有痣' })
  assert.equal(actor.prompt_template_id, template.id)
  const roles = studio + '/entities/character'
  const role = await send(roles, { id: crypto.randomUUID(), project_id: project.id, name: '少年', description: '伤疤来自旧战役', default_actor_id: actor.id })
  const other = () => Promise.all([send(roles + '/' + role.id), send(studio + '/projects/' + project.id)])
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
  const protectedData = await other()
  const row = name => page.getByRole('region', { name, exact: true })
  const choose = (field, name) => row(field).getByRole('button', { name: name === '手改' ? /^手\s*改$/ : name, exact: true }).click()
  await review()
  await row('发型发色').getByText('来源为空，保留目标值').waitFor()
  await choose('体型', '明确清空')
  await choose('标签', '手改')
  await row('标签').getByRole('textbox', { name: '手改标签' }).fill(' 新标签\n新标签\n')
  await choose('补充信息', '手改')
  await page.getByLabel('手改补充信息').fill('惯用左手')
  await choose('外观年龄', '手改')
  await page.getByLabel('手改外观年龄').fill('长'.repeat(201))
  await button('预览更新').click()
  await page.getByText('外观年龄 · 最多 200').waitFor()
  assert.deepEqual(await snapshot(), saved)
  await choose('外观年龄', '保留库端')
  await choose('题材风格', '采用项目值')
  await choose('画面表现形式', '采用项目值')
  await button('预览更新').click()
  await button('取消预览').click()
  assert.equal(await page.getByLabel('手改补充信息').inputValue(), '惯用左手')
  await button('预览更新').click()
  const response = page.waitForResponse(r => r.url().endsWith('/update-library-copy'))
  await button('确认更新').click()
  const result = await response
  assert.ok(result.ok(), await result.text())
  await page.getByText('已更新入库副本').waitFor()
  await button('返回编辑').click()
  await review()
  await page.getByText('有未提交的手改内容，请选择手改核对 · 外观年龄', { exact: true }).waitFor({ timeout: 4000 })
  const [source, changed] = await snapshot()
  assert.deepEqual(source, saved[0])
  const expected = { ...saved[1], build: null, tags: ['新标签'], supplementary_info: '惯用左手', style: '动漫3D', visual_style: '动漫' }
  for (const key of Object.keys(expected).filter(k => !['updated_at', 'description'].includes(k))) {
    assert.deepEqual(changed[key], expected[key], key)
  }
  const body = result.request().postDataJSON()
  for (const values of [{ name: '改名' }, { age_appearance: '长'.repeat(201) }, { hair: '' }, { style: '未知' }]) {
    const [key] = Object.keys(values)
    const res = await page.request.post(update, { data: {
      target_id: copy.id, request_id: crypto.randomUUID(), values,
      expected_source: { [key]: source[key] }, expected_target: { [key]: changed[key] },
    } })
    assert.equal(res.status(), 422, await res.text())
  }
  assert.deepEqual(await snapshot(), [source, changed])
  assert.deepEqual(await send(tasks), before)
  assert.deepEqual(await other(), protectedData)
  console.log(actor.id, copy.id, body)
} finally {
  await cleanup()
}
