import { assignActor } from './lookConfirmations.mjs'
import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

process.env.S05A_NO_GENERATION = '1'
const { api, studio, origin, device, cleanup } = await storyRuntime({
  prefix: 's05a4_t07-', port: 25072, apiPort: 25073,
})
try {
  const page = await device({ viewport: { width: 1366, height: 768 } })
  const { send } = storyboardRequests(page, api + '/test/runtime-controls')
  const project = await send(studio + '/projects', { id: crypto.randomUUID(), name: '现场', style: '真人都市' })
  const actors = studio + '/entities/actor'
  const roles = studio + '/entities/character'
  const original = await send(actors, { id: crypto.randomUUID(), project_id: project.id, name: '江涛', hair: '黑发' })
  const role = roles + '/' + (await send(roles, { id: crypto.randomUUID(), project_id: project.id,
    name: '林渡', description: '角色要求', default_actor_id: original.id })).id
  const button = name => page.getByRole('button', { name, exact: true })
  const open = async current => {
    await page.goto(origin + '/projects/' + project.id + '?tab=roles')
    await button('林渡').or(button('青年林渡')).first().waitFor()
    if (!await button('林渡').isVisible()) await button('下一页').click()
    await button('林渡').click()
    await button('默认演员 · ' + current).click()
  }
  const other = await send(roles, { id: crypto.randomUUID(), project_id: project.id,
    name: '青年林渡', default_actor_id: original.id })
  const looks = role + '/looks'
  const file = { name: 'portrait.png', mimeType: 'image/png', buffer: await page.screenshot() }
  const upload = await page.request.post(looks + '/uploads', { multipart: { file } })
  const look = await send(looks + '/confirm-uploads', { name: '工装', request_id: crypto.randomUUID(),
    images: [{ upload_id: (await upload.json()).data, view_angle: 'FRONT' }] })
  await send(looks + '/' + look.id + '/images/' + look.images[0].id + '/actor', { actor_id: original.id }, 'PUT')
  const before = await send(looks)
  const current = async () => (await send(role)).default_actor_id
  await open(original.name)
  await button('手动创建演员').click({ timeout: 5000 })
  const form = page.getByRole('dialog', { name: '新建演员', exact: true })
  const create = async name => {
    await form.getByRole('textbox', { name: '名称', exact: true }).fill(name)
    const [response] = await Promise.all([
      page.waitForResponse(r => r.url().endsWith('/entities/actor') && r.request().method() === 'POST'),
      form.getByRole('button', { name: '保存设定', exact: true }).click(),
    ])
    return response
  }
  assert.equal((await create(original.name)).status(), 409)
  await form.getByText('当前范围内已存在同名对象', { exact: true }).first().waitFor()
  assert.equal(await current(), original.id)
  const manual = (await (await create('江海')).json()).data
  await page.getByText(/已建档.*江海.*取消/).waitFor()
  assert.notEqual(manual.id, original.id)
  assert.equal(manual.project_id, project.id)
  assert.equal(await current(), original.id)
  await page.getByRole('radio', { name: manual.name }).waitFor()
  await page.keyboard.press('Escape')
  await page.setViewportSize({ width: 390, height: 844 })
  await open(original.name)
  assert.equal(await current(), original.id)
  await button('上传照片建档').click({ timeout: 5000 })
  const photos = page.getByRole('dialog', { name: '上传图片创建', exact: true })
  await photos.getByRole('textbox', { name: '名称', exact: true }).fill('江川')
  await photos.locator('input[type=file]').setInputFiles(file)
  const [created] = await Promise.all([
    page.waitForResponse(r => r.url().endsWith('/actor/image-source')),
    photos.getByRole('button', { name: '创建', exact: true }).click(),
  ])
  assert.ok(created.ok(), await created.text())
  const id = created.request().postDataJSON().id
  await page.getByText(/已建档.*江川.*取消/).waitFor()
  assert.equal(await current(), original.id)
  await assignActor(send, role, manual.id)
  await button('保存选角').click()
  await page.getByText(/江川.*已建档.*核对/).waitFor()
  assert.equal(await current(), manual.id)
  await button('核对后保存').click()
  await button('默认演员 · 江川').waitFor()
  await open('江川')
  assert.equal(await current(), id)
  assert.equal((await send(actors + '?project_id=' + project.id)).pagination.total, 3)
  const members = (await send(actors + '/' + id + '/images')).items.filter(row => row.file_id)
  assert.equal(members.length, 1)
  assert.deepEqual(await (await page.request.get(studio + '/files/' + members[0].file_id + '/download')).body(), file.buffer)
  assert.equal((await send(actors + '/' + original.id)).hair, '黑发')
  assert.equal((await send(roles + '/' + other.id)).default_actor_id, original.id)
  assert.deepEqual(await send(looks), before)
  process.stdout.write(JSON.stringify({ role, manual: manual.id, uploaded: id, image: members[0].file_id }) + '\n')
} finally {
  await cleanup()
}
