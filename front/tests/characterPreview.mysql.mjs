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
  let looks = await send(entity + '/looks')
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
  await request(controls, { unavailable_media_key: 'files/' + file_id + '.png' })
  assert.equal((await render({ references })).status(), 400)
  await request(controls, { unavailable_media_key: null })
  assert.equal((await render({ references: [{ file_id, role: 'layout' }] })).status(), 400)
  const otherProject = await send('/projects', { id: crypto.randomUUID(), name: '隔离项目', style: '真人都市' })
  const foreign = { ...role, project_id: otherProject.id, id: crypto.randomUUID() }
  await send(path, foreign)
  assert.equal((await render({ resource: foreign, references, look_id: null })).status(), 403)
  const imageRole = { id: crypto.randomUUID(), name: '图片来源', project_id }
  await send(path + '/image-source', { ...imageRole, images: [{ file_id, view_angle: 'BACK' }] })
  const noSubject = await render({ resource: imageRole, look_id: null, references: [] })
  assert.equal(noSubject.status(), 422, await noSubject.text())
  assert.match(await noSubject.text(), /主体/)
  await request(studio + entity + '/looks/' + looks[0].id, { references, costume: '金色袖扣', expected: { references: [], costume: null } }, 'PATCH')
  const second = await page.request.post(studio + entity + '/looks', { multipart: {
    request_id: crypto.randomUUID(), name: '巡演', view_angle: 'LEFT',
    file: { name: 'stage.png', mimeType: 'image/png', buffer: await page.screenshot({
      clip: { x: 0, y: 0, width: 64, height: 80 },
    }) },
  } })
  assert.ok(second.ok(), await second.text())
  looks = await send(entity + '/looks')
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
  await button('晚宴').and(page.locator('button[aria-pressed]')).click()
  await button('生成定妆照').click()
  await page.getByText('林渡 · 定妆照 · 晚宴', { exact: true }).waitFor()
  assert.equal(await instruction.inputValue(), '')
  await instruction.fill('红色背景')
  await button('预览提示词').click()
  assert.match(await prompt.inputValue(), /红色背景/)
  assert.match(await prompt.inputValue(), /晚宴/)
  assert.match(await prompt.inputValue(), /金色袖扣/)
  assert.match(await prompt.inputValue(), /图 1：身份参考/)
  await page.getByLabel('图片模型', { exact: true }).click()
  await page.getByText('gpt-image-1-limited', { exact: true }).click()
  await page.getByText(/所选模型不支持本次输入/).waitFor()
  assert.equal(await prompt.count(), 0)
  await button('取消').click()
  await button('定妆照').click()
  await button('巡演').and(page.locator('button[aria-pressed]')).click()
  await button('生成定妆照').click()
  await page.getByText('林渡 · 定妆照 · 巡演', { exact: true }).waitFor()
  assert.equal(await instruction.inputValue(), '')
  await page.getByText('gpt-image-1', { exact: true }).first().waitFor()
  await button('预览提示词').click()
  assert.match(await prompt.inputValue(), /巡演/)
  assert.doesNotMatch(await prompt.inputValue(), /金色袖扣|身份参考|红色背景/)
  await button('取消').click()
  assert.deepEqual(await send(entity), original)
  assert.deepEqual(await send(entity + '/looks'), looks)
  await page.goto(origin + '/projects/' + project_id + '?tab=roles')
  await button(wrong.name).click()
  await page.getByLabel('角色设定', { exact: true }).fill('未保存的蓝色衬衣')
  await button('生成图片').click()
  assert.equal(await instruction.inputValue(), '')
  await instruction.fill('保留黑色帽子')
  await button('预览提示词').click()
  assert.match(await prompt.inputValue(), /未保存的蓝色衬衣/)
  const target = studio + path + '/' + wrong.id
  assert.ok((await page.request.delete(target + '?review=' + (await request(target + '/removal')).review)).ok())
  const writes = []
  page.on('request', r => { if (r.method() !== 'GET') writes.push([r.method(), new URL(r.url()).pathname]) })
  await button('保存并生成').click()
  await page.getByText(/生成提交失败，请核对详情后重试/).waitFor()
  assert.equal(await instruction.inputValue(), '保留黑色帽子')
  assert.deepEqual(writes, [['PATCH', new URL(target).pathname]])
  await button('取消').click()
  assert.equal(await page.getByLabel('角色设定', { exact: true }).inputValue(), '未保存的蓝色衬衣')
  assert.deepEqual((await request(controls)).media_calls, [])
  console.log({ project_id, role: role.id, looks: looks.map(look => look.id) })
} finally {
  await cleanup()
}
