import assert from 'node:assert/strict'
import { editLook } from './lookConfirmations.mjs'

export async function checkReuse({ page, send, origin, api, studio, samples, project_id, other, role }) {
  const controls = api + '/test/runtime-controls'
  await send(controls, { subject: ['default', 'admin'], denied_projects: [], pause_worker: false })
  const entry = origin + '/projects/' + project_id + '?tab='
  const actors = studio + '/entities/actor'
  const files = studio + '/files/'
  const [first, second] = samples.map(item => item.member.file_id)
  const button = name => page.getByRole('button', { name, exact: true })
  const pick = id => page.locator('.file-library-image-picker button:has(img[src*="' + id + '"])').click()
  const warning = () => page.getByText(/可能保留角色造型/).waitFor({ timeout: 4000 })
  page.setDefaultTimeout(9000)
  await page.setViewportSize({ width: 1440, height: 900 })
  const initial = await send(files + first)
  await page.goto(entry + 'files')
  await page.locator('[data-file-id="' + first + '"]').getByRole('button', { name: /预览/ }).click()
  await page.getByRole('dialog').getByText(/未使用/).first().waitFor()
  assert.deepEqual(await send(files + first), initial)
  const oldImages = await send(role + '/images')
  const currentActors = actors + '?project_id=' + project_id
  const library = await send(actors)
  const tasks = api + '/api/v1/film/tasks?project_id=' + project_id
  const history = await send(tasks)
  const denied = async target => {
    const result = await page.request.post(actors + '/image-source', {
      data: { id: crypto.randomUUID(), name: '未经许可', project_id: target, images: [{ file_id: first, view_angle: 'BACK' }] },
    })
    assert.equal(result.status(), 403, await result.text())
  }
  await denied(other)
  await send(controls, { subject: ['default', 'reader'] })
  assert.deepEqual(await (await page.request.get(files + first + '/download')).body(), samples[0].bytes)
  await denied(project_id)
  await send(controls, { subject: ['default', 'admin'] })
  await page.goto(entry + 'files')
  await button('批量选择').click()
  await page.getByRole('checkbox', { name: '选择' + initial.name }).check()
  await button('批量下载（1）').waitFor()
  assert.deepEqual(await send(files + first), initial)
  await page.goto(entry + 'actors')
  await button('新建').first().click()
  await page.getByRole('button', { name: /^从已有文件选择/ }).click()
  await pick(first)
  await page.getByText(first, { exact: true }).waitFor()
  await warning()
  await page.getByRole('textbox', { name: '演员姓名' }).fill('草稿')
  assert.deepEqual(await send(files + first), initial)
  await button('取消选择').click()
  assert.deepEqual(await send(files + first), initial)
  assert.deepEqual((await send(currentActors)).items, [])
  await pick(first)
  await page.getByRole('textbox', { name: '演员姓名' }).fill('江雪')
  const confirm = async (name, suffix) => {
    const receipt = page.waitForResponse(r => r.request().method() === 'POST' && r.url().endsWith(suffix))
    await button(name).click()
    const response = await receipt
    assert.ok(response.ok(), await response.text())
    return (await response.json()).data
  }
  const actor = await confirm('确认创建演员', '/actor/image-source')
  assert.equal(actor.project_id, project_id)
  await page.goto(entry + 'actors')
  await button('江雪').click()
  await button('从已有文件选择').click()
  const prior = await send(files + second)
  await button('选择 ' + prior.name).click()
  await warning()
  const path = actors + '/' + actor.id + '/images'
  assert.deepEqual(await send(files + second), prior)
  await confirm('确认加入档案', '/' + actor.id + '/images')
  const photos = (await send(path)).items.filter(item => item.file_id)
  assert.deepEqual(photos.map(item => item.file_id).sort(), [first, second].sort())
  await page.goto(entry + 'roles')
  await button('林渡').click()
  await button('定妆照').click()
  await button('新建定妆照').click()
  await page.getByRole('textbox', { name: '套名' }).fill('雨装')
  await button('从文件管理选择').click()
  await pick(first)
  const look = await confirm('保存定妆照', '/confirm-uploads')
  assert.equal(look.images[0].file_id, first)
  assert.equal(look.images[0].actual_actor, null)
  await page.goto(entry + 'actors')
  await button('新建').first().click()
  await page.getByRole('button', { name: /^智能创建/ }).click()
  await button('添加参考图').click()
  await pick(second)
  await button('移除参考图 1').waitFor()
  assert.equal((await send(files + second)).usage_count, 1)
  await button('移除参考图 1').click()
  await editLook(send, role + '/looks/' + look.id, { references: [{ file_id: second, role: 'identity' }] })
  const saved = (await send(role + '/looks')).find(item => item.id === look.id)
  assert.equal(saved.references[0].file_id, second)
  assert.equal(saved.images[0].file_id, first)
  for (const { member: { file_id }, bytes } of samples) {
    const current = await send(files + file_id)
    assert.equal(current.usage_count, 2)
    assert.deepEqual(current.task_locations, (file_id === first ? initial : prior).task_locations)
    const photo = photos.find(item => item.file_id === file_id)
    assert.ok(current.asset_locations.some(item => item.asset_id === actor.id && item.image_id === photo.id))
    assert.ok(current.asset_locations.some(item => item.look_id === look.id &&
      (file_id === first ? item.look_image_id === look.images[0].id : item.reference_role === 'identity')))
    assert.deepEqual(await (await page.request.get(files + file_id + '/download')).body(), bytes)
  }
  await page.goto(entry + 'files')
  await page.locator('[data-file-id="' + first + '"]').getByRole('button', { name: /预览/ }).click()
  await page.getByRole('link', { name: /林渡.*定妆照.*雨装/ }).waitFor()
  await page.getByRole('link', { name: /江雪/ }).waitFor()
  assert.equal((await send(role)).default_actor_id, null)
  assert.deepEqual(await send(role + '/images'), oldImages)
  assert.deepEqual((await send(currentActors)).items.map(item => item.id), [actor.id])
  assert.deepEqual(await send(actors), library)
  assert.deepEqual(await send(tasks), history)
  process.stdout.write(JSON.stringify({ actor: actor.id, look: look.id, first, second }) + '\n')
}
