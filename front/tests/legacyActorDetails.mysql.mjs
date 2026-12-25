import { assignActor } from './lookConfirmations.mjs'
import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

process.env.S05A_NO_GENERATION = '1'
const { api, studio, origin, device, cleanup } = await storyRuntime({
  prefix: 's05a1_t03-', port: 28103, apiPort: 29103, env: { CANVAS_TEST_LEGACY_ACTOR: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const { send } = storyboardRequests(page, api + '/test/runtime-controls')
  const tasks = await send(api + '/api/v1/film/tasks')
  const actors = studio + '/entities/actor'
  const actor = actors + '/legacy-upload'
  await page.setContent('<body style="background:orange;font-size:40px">正面</body>')
  const buffer = await page.screenshot({ clip: { x: 0, y: 0, width: 300, height: 200 } })
  const upload = await page.request.post(studio + '/files/upload', { multipart: {
    file: { name: 'orange.png', mimeType: 'image/png', buffer },
  } })
  assert.ok(upload.ok(), await upload.text())
  const file_id = (await upload.json()).data.id
  const image = await send(actor + '/images', { file_id, view_angle: 'FRONT', is_primary: true })
  const render = studio + '/generation-prompts/assets/'
  const prompt = async () => (await send(render + 'actor/legacy-upload/slots/' + image.id + '/render',
    { visual_style: '动漫', style: '国漫' })).execution_prompt
  assert.doesNotMatch(await prompt(), /旧档蓝痣|四十七岁/)
  const draft = async () => (await send(render + 'draft/render', {
    asset_type: 'actor', view_angle: 'FRONT', resource: { id: 'legacy-upload', name: '上传旧档' },
    visual_style: '动漫', style: '国漫',
  })).execution_prompt
  assert.doesNotMatch(await draft(), /旧档蓝痣|四十七岁/)
  const button = name => page.getByRole('button', { name, exact: true })
  const field = name => page.getByRole('textbox', { name, exact: true })
  const reopen = async name => {
    await page.goto(origin + '/assets?tab=actor')
    await page.getByRole('link', { name, exact: true }).click()
    await page.locator('input[value="' + name + '"]').waitFor()
  }
  await reopen('上传旧档')
  await button('查看多角度图片').waitFor()
  assert.equal(await field('补充信息').inputValue(), '旧档蓝痣')
  assert.ok(await field('补充信息').isDisabled())
  const pending = page.getByText('外貌资料尚未生效，确认并保存后才会用于生成。', { exact: true })
  await pending.waitFor({ timeout: 2500 })
  const initial = await send(actor)
  assert.equal(initial.details_editable, false)
  await button('编辑详情').click()
  await page.getByRole('button', { name: /取\s*消/ }).click()
  assert.equal((await page.request.patch(actor, { data: { name: '仅改名' } })).status(), 403)
  assert.deepEqual(await send(actor), initial)

  const ordinary = await send(actors, { id: crypto.randomUUID(), name: '普通演员', hair: '黑发' })
  const project = await send(studio + '/projects', {
    id: crypto.randomUUID(), name: '追溯验证', style: '真人都市',
  })
  const characters = studio + '/entities/character'
  const role = characters + '/legacy-role'
  await send(characters, { id: 'legacy-role', name: '林渡', project_id: project.id, description: '青年' })
  await page.goto(origin + '/projects/' + project.id + '?tab=roles')
  await button('林渡').click()
  await button('选择参考主体').click()
  await button('选择参考资源 上传旧档').click()
  await button('正面 #' + image.id).click()
  await button('查看已选').click()
  await page.locator('.resource-reference-page img[src*="' + file_id + '"]').waitFor()
  await button('返回表单').click()
  assert.deepEqual((await send(role)).references, [])
  assert.equal((await send(role)).default_actor_id, null)
  assert.deepEqual(await send(actor), initial)
  await reopen(ordinary.name)
  assert.equal(await field('发型发色').inputValue(), '黑发')
  assert.ok(await field('发型发色').isEnabled())
  await reopen(initial.name)
  const chooser = page.waitForEvent('filechooser')
  await button('上传档案照').click()
  const side = await page.evaluate(() => {
    const canvas = document.createElement('canvas')
    const ctx = canvas.getContext('2d')
    ctx.fillStyle = 'blue'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    return canvas.toDataURL().split(',')[1]
  })
  const blue = Buffer.from(side, 'base64')
  await (await chooser).setFiles({ name: 'blue.png', mimeType: 'image/png', buffer: blue })
  await page.getByRole('dialog').getByText('侧面', { exact: true }).click()
  const added = page.waitForResponse(r => r.url().endsWith('/legacy-upload/images') && r.request().method() === 'POST')
  await button('确认加入档案').click()
  const response = await added
  assert.ok(response.ok(), await response.text())
  const member = (await response.json()).data
  assert.equal(member.actor_id, initial.id)
  assert.equal(member.view_angle, 'LEFT')
  assert.deepEqual(await (await page.request.get(studio + '/files/' + member.file_id + '/download')).body(), blue)
  await reopen(initial.name)
  await pending.waitFor()
  assert.equal((await send(actor)).details_editable, false)
  assert.doesNotMatch(await prompt(), /旧档蓝痣|四十七岁/)
  await button('编辑详情').click()
  await button('继续编辑').click()
  await field('名称').fill(ordinary.name)
  await field('补充信息').fill('确认后绿痣')
  const save = async () => {
    const result = page.waitForResponse(r => r.url().endsWith(new URL(actor).pathname) && r.request().method() === 'PATCH')
    await button('保存设定').click()
    return result
  }
  assert.equal((await save()).status(), 409)
  assert.equal(await field('补充信息').inputValue(), '确认后绿痣')
  assert.deepEqual(await send(actor), initial)
  assert.doesNotMatch(await prompt(), /旧档蓝痣|四十七岁|确认后绿痣/)
  await field('名称').fill('确认演员')
  assert.equal((await save()).status(), 200)
  await reopen('确认演员')
  assert.equal(await field('补充信息').inputValue(), '确认后绿痣')
  assert.ok(await field('补充信息').isEnabled())
  assert.equal(await pending.count(), 0)
  const confirmed = await send(actor)
  assert.equal(confirmed.details_editable, true)
  assert.equal(confirmed.age_appearance, '四十七岁')
  const rendered = await send(render + 'actor/legacy-upload/slots/' + image.id + '/render', {})
  assert.match(rendered.execution_prompt, /四十七岁[\s\S]*确认后绿痣/)
  assert.doesNotMatch(rendered.execution_prompt, /旧档蓝痣/)
  await field('名称').fill('确认后改名')
  assert.equal((await save()).status(), 200)
  await reopen('确认后改名')
  assert.equal((await send(actor)).details_editable, true)
  assert.equal((await send(actor)).supplementary_info, '确认后绿痣')
  assert.deepEqual(await (await page.request.get(studio + '/files/' + file_id + '/download')).body(), buffer)

  const converted = actors + '/legacy-converted'
  await send(converted + '/images', { file_id, view_angle: 'FRONT', is_primary: true })
  const images = async path => (await send(path + '/images')).items
  const cast = await send(actors, { id: crypto.randomUUID(), name: '现任演员', project_id: project.id })
  await reopen('转化旧档')
  await page.getByText('从角色转化 · 详情只读', { exact: true }).waitFor()
  await pending.waitFor()
  await button('添加详情').click()
  await button('继续编辑').click()
  assert.equal((await send(converted)).details_editable, false)
  await page.reload()
  await pending.waitFor()
  const original = await send(converted)
  assert.equal(original.source_character_id, 'legacy-role')
  const oldImages = await images(converted)
  const castImages = await images(actors + '/' + cast.id)
  const { name, description } = await send(role)
  await send(role, { name: '林渡改名', description: '已改写的设定', expected_settings: { name, description } }, 'PATCH')
  await assignActor(send, role, cast.id)
  await reopen('转化旧档')
  await pending.waitFor()
  assert.equal((await page.request.patch(converted, { data: { hair: '不应生效' } })).status(), 403)
  assert.deepEqual(await send(converted), original)
  assert.deepEqual(await images(converted), oldImages)
  assert.deepEqual(await images(actors + '/' + cast.id), castImages)
  assert.equal((await send(role)).default_actor_id, cast.id)
  assert.equal((await send(role)).description, '已改写的设定')
  assert.deepEqual(await send(api + '/api/v1/film/tasks'), tasks)
} finally { await cleanup() }
