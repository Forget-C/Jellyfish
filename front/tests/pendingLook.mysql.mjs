import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

process.env.S05A_NO_GENERATION = '1'
const port = Number(process.env.PROFILE_LOOK_PORT ?? 24602)
const { api, studio, origin, device, cleanup } = await storyRuntime({
  prefix: 's05a4_pending-', port, apiPort: port + 1, env: { CHAPTER_IDENTITY_TEST: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const { send } = storyboardRequests(page, api + '/test/runtime-controls')
  const id = crypto.randomUUID()
  await send(studio + '/projects', { id, name: id, style: '真人都市' })
  const home = () => page.goto(origin + '/projects/' + id + '?tab=roles')
  const click = name => page.getByRole('button', { name, exact: true }).click({ timeout: 7000 })
  const save = async (path, action) => {
    const pending = page.waitForResponse(r => r.url().endsWith(path) && r.request().method() === 'POST')
    await click(action)
    const result = await pending
    assert.ok(result.ok(), await result.text())
    return (await result.json()).data
  }
  await home()
  const creations = []
  page.on('request', request => {
    if (request.method() === 'POST' && request.url().endsWith('/entities/character')) creations.push(request.url())
  })
  await click('新建制作角色')
  await page.getByRole('button', { name: /^填写设定/ }).click()
  await page.getByRole('textbox', { name: '名称', exact: true }).fill('林渡')
  assert.equal(await page.getByRole('button', { name: '新建定妆照' }).count(), 0)
  assert.deepEqual(creations, [])
  const role = await save('/character', '保存设定')
  assert.equal(creations.length, 1)
  const entity = studio + '/entities/character/' + role.id
  const url = entity + '/looks'
  const checkUnassigned = async () => {
    assert.equal((await send(entity)).default_actor_id, null)
    assert.deepEqual((await send(studio + '/entities/actor?project_id=' + id)).items, [])
  }
  await checkUnassigned()
  await click('定妆照')
  await click('新建空套')
  await page.getByRole('textbox', { name: '新套名称' }).fill('工装')
  const look = await save('/prepare', '保存待制作套')
  assert.deepEqual(await send(url), [])
  await home()
  await click('林渡')
  await click('定妆照')
  await page.getByText('待制作', { exact: true }).first().waitFor({ timeout: 5000 })
  assert.equal(await page.getByRole('button', { name: '设为常用造型' }).count(), 0)
  assert.equal((await send(url + '?include_pending=true'))[0].id, look.id)
  await click('上传首图')
  const file = { name: 'good.png', mimeType: 'image/png', buffer: await page.screenshot() }
  const input = page.getByLabel('上传图片', { exact: true })
  await input.setInputFiles([file, { ...file, name: 'bad.png', buffer: Buffer.from('invalid') }])
  await page.getByText('已上传，尚未应用', { exact: true }).waitFor()
  const failed = page.locator('fieldset').filter({ hasText: 'bad.png' })
  await failed.getByText('上传失败', { exact: true }).waitFor()
  assert.deepEqual(await send(url), [])
  await failed.getByRole('button', { name: /移\s*除/ }).click()
  const saved = await save('/' + look.id + '/uploads', '保存定妆照')
  assert.equal(saved.id, look.id)
  assert.equal(saved.images.length, 1)
  assert.equal(saved.images[0].is_primary, true)
  assert.equal(saved.images[0].is_view_default, true)
  assert.deepEqual(await send(url), [saved])
  await checkUnassigned()
  await click('新建定妆照')
  await page.getByRole('textbox', { name: '套名' }).fill('雨夜')
  await input.setInputFiles(file)
  const direct = await save('/looks', '保存定妆照')
  assert.notEqual(direct.id, saved.id)
  await home()
  await click('林渡')
  const looks = await send(url + '?include_pending=true')
  assert.equal(looks.length, 2)
  for (const item of looks) {
    assert.equal(item.character_id, role.id)
    assert.equal(item.images.length, 1)
    const [image] = item.images
    assert.equal(image.actual_actor, null)
    assert.equal(image.source, 'upload')
    const original = await page.request.get(studio + '/files/' + image.file_id + '/download')
    assert.ok((await original.body()).equals(file.buffer))
    await page.locator('button[aria-pressed]').filter({ hasText: item.name }).click()
    await page.locator('figure img[alt="' + item.name + '"]').evaluate(image => image.decode())
    await page.getByText(/实际演员未记录/).first().waitFor()
  }
  await checkUnassigned()
  console.log(role.id, saved.id, direct.id)
} finally {
  await cleanup()
}
