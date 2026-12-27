import { reopenJourney } from './personJourneyReopen.mjs'
import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

process.env.S05A_NO_GENERATION = '1'
const { api, studio, origin, device, cleanup } = await storyRuntime({
  prefix: 's05a6_t02-', port: 28602, apiPort: 29602, env: { CHAPTER_IDENTITY_TEST: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const { send } = storyboardRequests(page, api + '/test/runtime-controls')
  const { id } = await send(studio + '/projects', { id: crypto.randomUUID(), name: '甲', style: '真人都市' })
  for (const path of ['/chapters', '/entities/actor', '/entities/character']) {
    assert.deepEqual((await send(studio + path + '?project_id=' + id)).items, [])
  }
  const enter = tab => page.goto(origin + '/projects/' + id + '?tab=' + tab)
  const button = name => page.getByRole('button', { name, exact: true })
  const click = name => button(name).click()
  const write = async (suffix, action, method = 'POST') => {
    const saved = page.waitForResponse(r => r.url().endsWith(suffix) && r.request().method() === method)
    await click(action)
    const response = await saved
    assert.ok(response.ok(), await response.text())
    return (await response.json()).data
  }
  const create = async (action, name, kind) => {
    await button(action).first().click()
    await page.getByRole('button', { name: /^填写设定/ }).click()
    await page.getByRole('textbox', { name: '名称', exact: true }).fill(name)
    return write('/' + kind, '保存设定')
  }
  const files = []
  for (const color of ['red', 'blue', 'gold', 'green']) {
    await page.setContent('<body style="background:' + color + '">' + color + '</body>')
    const buffer = await page.screenshot({ clip: { x: 0, y: 0, width: 100, height: 100 } })
    files.push({ name: color + '.png', mimeType: 'image/png', buffer })
  }
  await enter('actors')
  const actor = await create('新建', '江涛', 'actor')
  const photos = studio + '/entities/actor/' + actor.id + '/images'
  const members = async () => (await send(photos)).items.filter(row => row.file_id)
  assert.deepEqual(await members(), [])
  const choose = async file => {
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), click('上传档案照')])
    await chooser.setFiles(file)
    return page.getByRole('dialog').filter({ has: button('确认加入档案') }).last()
  }
  const add = async (file, label) => {
    const dialog = await choose(file)
    await dialog.getByText('文件已归档，待确认加入演员档案').waitFor()
    await dialog.getByText(label, { exact: true }).click({ timeout: 3000 })
    const row = await write('/images', '确认加入档案')
    await button('预览' + label + '图片 ' + row.id).waitFor()
    await dialog.waitFor({ state: 'hidden' })
    return row
  }
  const reopen = async () => {
    await enter('actors')
    await click('江涛')
  }
  await reopen()
  const front = await add(files[0], '正面')
  assert.ok(front.is_primary && front.is_view_default)
  await reopen()
  const right = await add(files[1], '右侧')
  await reopen()
  const selected = await add(files[2], '右侧')
  const gallery = async () => {
    await reopen()
    await click('预览右侧图片 ' + right.id)
    await click('查看多角度图片')
  }
  const setDefault = row => write('/images/' + row.id, '设为右侧默认图 ' + row.id, 'PATCH')
  await gallery()
  await setDefault(selected)
  await gallery()
  await setDefault(right)
  await gallery()
  await write('/images/' + right.id, '设为主图右侧图片 1', 'PATCH')
  const verify = async (main, side, back) => {
    const rows = await members()
    const expected = [front, right, selected, ...(back ? [back] : [])]
    assert.equal(rows.length, expected.length)
    for (const [index, photo] of expected.entries()) {
      const row = rows.find(item => item.id === photo.id)
      assert.equal(row.actor_id, actor.id)
      assert.equal(row.file_id, photo.file_id)
      assert.equal(row.view_angle, ['FRONT', 'RIGHT', 'RIGHT', 'BACK'][index])
      assert.equal(row.is_primary, photo.id === main.id)
      assert.equal(row.is_view_default, photo !== right && photo !== selected || photo === side)
      const path = studio + '/files/' + row.file_id
      assert.deepEqual(await (await page.request.get(path + '/download')).body(), files[index].buffer)
      assert.ok((await send(path)).asset_locations.some(loc => loc.asset_id === actor.id && loc.image_id === photo.id))
    }
  }
  await verify(right, right)
  await reopen()
  const rejected = page.waitForResponse(r => r.url().endsWith('/files/upload') && r.request().method() === 'POST')
  const failed = await choose({ ...files[3], name: 'unsupported.bmp' })
  assert.equal((await rejected).status(), 400)
  await failed.getByText(/不支持的文件类型.*bmp/).waitFor()
  assert.ok(await button('确认加入档案').isDisabled())
  await failed.getByRole('button', { name: /取\s*消/ }).click()
  await verify(right, right)
  await reopen()
  const back = await add(files[3], '背面')
  await page.getByText('档案照已保存', { exact: true }).first().waitFor()
  await verify(right, right, back)
  await enter('roles')
  const role = await create('新建制作角色', '林渡', 'character')
  const entity = studio + '/entities/character/' + role.id
  await enter('roles')
  await click('林渡')
  await click('默认演员 · 未选角')
  await page.getByRole('radio', { name: '江涛', exact: true }).check()
  await write('/default-actor', '保存选角', 'PUT')
  await click('用档案照 #' + selected.id + ' 建套')
  const modal = page.getByRole('dialog', { name: '档案照建套' })
  await modal.getByText('林渡 · 江涛').waitFor()
  await modal.getByRole('textbox').fill('工装')
  const look = await write('/from-profile', '确认建套')
  assert.equal(look.images.length, 1)
  const [image] = look.images
  assert.equal(image.actual_actor.id, actor.id)
  assert.equal(image.actual_actor.profile_image_id, selected.id)
  assert.equal(image.view_angle, 'RIGHT')
  assert.equal(image.file_id, selected.file_id)
  const checkLook = async () => {
    await enter('roles')
    await click('林渡')
    await click('定妆照')
    await page.getByText('实际演员 · 江涛', { exact: true }).waitFor()
    assert.equal((await send(entity)).default_actor_id, actor.id)
    assert.deepEqual(await send(entity + '/looks'), [look])
    assert.deepEqual((await send(entity + '/images')).items, [])
    await enter('files')
    const detail = await send(studio + '/files/' + image.file_id)
    assert.equal(detail.usage_count, 2)
    assert.ok(detail.asset_locations.some(loc => loc.asset_id === role.id && loc.look_id === look.id && loc.look_image_id === image.id))
    await page.locator('[data-file-id="' + image.file_id + '"]').getByRole('button', { name: '预览' + detail.name }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('link', { name: /林渡.*定妆照.*工装/ }).waitFor()
    await dialog.getByRole('link', { name: /江涛.*图片/ }).waitFor()
  }
  await checkLook()
  await reopen()
  await click('预览正面图片 ' + front.id)
  await click('查看多角度图片')
  await write('/images/' + front.id, '设为主图正面图片 1', 'PATCH')
  await reopen()
  await button('预览右侧图片 ' + selected.id).waitFor()
  await verify(front, right, back)
  await checkLook()
  assert.deepEqual((await send(api + '/api/v1/film/tasks')).items, [])
  console.log(id, actor.id, role.id, look.id, image.id, (await members()).map(row => [row.id, row.file_id, row.view_angle]))
  await reopenJourney({
    pages: [page], device, api, studio, actors: [[actor, await members()]], role: await send(entity), looks: [look],
  })
} finally {
  await cleanup()
}
