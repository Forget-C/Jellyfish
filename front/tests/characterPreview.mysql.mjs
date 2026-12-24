import assert from 'node:assert/strict'
import { storyboardRequests } from './browser-runtime.mjs'
import { storyRuntime } from './story-runtime.mjs'

const { api, studio, origin, device, cleanup } = await storyRuntime({
  env: { PORTRAIT_BROWSER_FIXTURE: '1' },
  prefix: 's05a21-', port: 15121, apiPort: 18121,
})
try {
  const page = await device({ locale: 'zh-CN', viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send: request } = storyboardRequests(page, controls)
  const send = (path, data) => request(studio + path, data)
  const project_id = crypto.randomUUID()
  await send('/projects', { id: project_id, name: '档案照核验', style: '真人都市' })
  const path = '/entities/character'
  const role = { id: crypto.randomUUID(), name: '林渡', description: '短发，绿色衬衣', project_id }
  await send(path, role)
  const entity = path + '/' + role.id
  const original = await send(entity)
  const response = await page.request.post(studio + entity + '/looks', { multipart: {
    request_id: crypto.randomUUID(), name: '晚宴', view_angle: 'BACK',
    file: { name: 'look.png', mimeType: 'image/png', buffer: await page.screenshot() },
  } })
  assert.ok(response.ok(), await response.text())
  const looks = await send(entity + '/looks')
  const render = (changes = {}) => page.request.post(studio + '/generation-prompts/assets/draft/render', {
    data: { resource: role, asset_type: 'character', model_id: 'story-image-model', look_id: looks[0].id,
      style: '动漫3D', visual_style: '动漫', view_angle: 'BACK', ...changes },
  })
  const result = await render()
  assert.ok(result.ok(), await result.text())
  const preview = (await result.json()).data
  for (const value of ['动漫3D', '正后方', '晚宴', '绿色衬衣']) assert.ok(preview.execution_prompt.includes(value))
  const wrong = { ...role, name: '另一人', id: crypto.randomUUID() }
  await send(path, wrong)
  assert.equal((await render({ resource: wrong })).status(), 404)
  const models = api + '/api/v1/llm/models'
  const { provider_id } = await request(models + '/story-image-model')
  const limited = await request(models, { id: crypto.randomUUID(), provider_id, name: 'gpt-image-1-limited',
    category: 'image', capability_profile: { image_modes: { edit: { supported: false } } } })
  const file_id = looks[0].images[0].file_id
  const references = [{ role: 'identity', file_id }]
  const supported = await render({ references })
  assert.ok(supported.ok(), await supported.text())
  const snapshot = (await supported.json()).data
  assert.equal(snapshot.recommended_media.references[0].file_id, file_id)
  assert.match(snapshot.execution_prompt, /图 1：身份参考/)
  const blocked = await render({ references, model_id: limited.id })
  assert.equal(blocked.status(), 422, await blocked.text())
  assert.match(await blocked.text(), /模型/)
  await page.goto(origin + '/projects/' + project_id + '?tab=roles')
  const button = name => page.getByRole('button', { name, exact: true })
  page.setDefaultTimeout(8000)
  await button(role.name).click()
  await button('生成图片').click()
  await page.getByText('林渡 · 档案照', { exact: true }).waitFor()
  const instruction = page.getByLabel('本次附加要求')
  await instruction.fill('蓝色背景')
  await button('预览提示词').click()
  const prompt = page.getByLabel('最终提示词')
  assert.match(await prompt.inputValue(), /蓝色背景/)
  await button('取消').click()
  await button('定妆照').click()
  await button('生成定妆照').click()
  await page.getByText('林渡 · 定妆照 · 晚宴', { exact: true }).waitFor()
  assert.equal(await instruction.inputValue(), '')
  await instruction.fill('红色背景')
  await button('预览提示词').click()
  assert.match(await prompt.inputValue(), /红色背景/)
  assert.match(await prompt.inputValue(), /晚宴/)
  await button('取消').click()
  assert.deepEqual(await send(entity), original)
  assert.deepEqual(await send(entity + '/looks'), looks)
  assert.deepEqual((await request(controls)).media_calls, [])
  console.log({ project_id, role: role.id, look: looks[0].id })
} finally {
  await cleanup()
}
