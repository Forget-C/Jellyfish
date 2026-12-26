import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

process.env.S05A_NO_GENERATION = '1'
const port = Number(process.env.PROFILE_LOOK_PORT ?? 25172)
const { api, studio, origin, device, cleanup } = await storyRuntime({
  prefix: 's05a4_choices-', port, apiPort: port + 1, env: { CHAPTER_IDENTITY_TEST: '1' },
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
  const url = studio + '/entities/character/' + role.id + '/looks'
  await click('定妆照')
  await click('新建定妆照')
  await page.getByRole('textbox', { name: '套名' }).fill('工装 · 半身与特写')
  const files = await Promise.all(['red', 'blue', 'green', 'yellow'].map(async color => ({
    name: color + '.png', mimeType: 'image/png',
    buffer: Buffer.from(await page.evaluate(fill => {
      const canvas = document.createElement('canvas')
      const ctx = canvas.getContext('2d')
      ctx.fillStyle = fill
      ctx.fillRect(0, 0, canvas.width, canvas.height)
      return canvas.toDataURL().split(',')[1]
    }, color), 'base64'),
  })))
  const input = page.getByLabel('上传图片', { exact: true })
  await input.setInputFiles(files[0])
  await page.getByRole('radio', { name: '角度未定' }).check({ timeout: 5000 })
  const first = await save('/looks', '保存定妆照')
  assert.equal(first.images[0].view_angle, 'UNKNOWN')
  assert.equal(first.images[0].is_primary, true)
  assert.equal(first.images[0].is_view_default, false)
  const base = url + '/' + first.id
  const unknown = first.images[0]
  const selection = base + '/images/' + unknown.id + '/selection/view-default'
  assert.equal((await page.request.put(selection, { data: { expected_angle: 'UNKNOWN', expected_image_id: null } })).status(), 409)
  assert.equal((await page.request.post(base + '/uploads', {
    data: { images: [{ upload_id: crypto.randomUUID(), view_angle: 'HALF_BODY' }] },
  })).status(), 422)
  await click('追加图片')
  await input.setInputFiles(files.slice(1))
  for (const file of files.slice(1, 3)) {
    await page.locator('fieldset').filter({ hasText: file.name }).getByRole('radio', { name: '右侧' }).check({ timeout: 5000 })
  }
  await page.getByText('已上传，尚未应用', { exact: true }).nth(2).waitFor()
  const saved = await save('/uploads', '保存定妆照')
  assert.equal(saved.images.length, 4)
  const original = async image => (await page.request.get(studio + '/files/' + image.file_id + '/download')).body()
  const bytes = await Promise.all(saved.images.map(original))
  const [red, blue, green, yellow] = files.map(file => saved.images[bytes.findIndex(data => data.equals(file.buffer))])
  assert.equal(red.id, unknown.id)
  assert.deepEqual([red, blue, green, yellow].map(image => image.view_angle), ['UNKNOWN', 'RIGHT', 'RIGHT', 'FRONT'])
  const choices = (look, main, right, front = yellow) => {
    assert.deepEqual(look.images.filter(image => image.is_primary).map(image => image.id), [main.id])
    assert.deepEqual(look.images.filter(image => image.is_view_default).map(image => image.id).sort(), [right.id, front.id].sort())
  }
  choices(saved, red, blue)
  const group = image => page.getByRole('group', { name: /图片 \d+$/ }).nth(saved.images.indexOf(image))
  const choose = async (image, action, choice) => {
    const pending = page.waitForResponse(r => r.url().endsWith('/images/' + image.id + '/selection/' + choice))
    await group(image).getByRole('button', { name: action }).click({ timeout: 5000 })
    const response = await pending
    assert.ok(response.ok(), await response.text())
    return (await response.json()).data
  }
  choices(await choose(yellow, '设为主图', 'primary'), yellow, blue)
  choices(await choose(green, '设为右侧默认图', 'view-default'), yellow, green)
  await click('衍生新套')
  await page.getByRole('textbox', { name: '新套名称' }).fill('半身')
  for (const image of [blue, red]) {
    const index = saved.images.indexOf(image) + 1
    await page.getByRole('checkbox', { name: new RegExp('图片 ' + index + '$') }).check()
  }
  const derived = await save('/derive', '保存新套')
  assert.equal(derived.images.length, 2)
  const copy = derived.images.find(image => image.file_id === blue.file_id)
  assert.ok((await original(copy)).equals(files[1].buffer))
  assert.equal(derived.images.find(image => image.file_id === red.file_id).is_view_default, false)
  const reopen = async () => {
    await home()
    await click('林渡')
    await click('定妆照')
    await page.getByRole('dialog').locator('button[aria-pressed]').filter({ hasText: first.name }).click()
    return (await send(url)).find(item => item.id === first.id)
  }
  choices(await reopen(), yellow, green)
  choices(await choose(blue, '设为主图', 'primary'), blue, green)
  choices(await reopen(), blue, green)
  await group(blue).getByText('主图', { exact: true }).waitFor()
  await group(green).getByText('视角默认', { exact: true }).waitFor()
  assert.equal(await group(red).getByRole('button', { name: /默认图/ }).count(), 0)
  choices(await choose(blue, '设为右侧默认图', 'view-default'), blue, blue)
  const correct = async (image, angle) => {
    await group(image).getByLabel('校正视角').selectOption(angle, { timeout: 5000 })
    const pending = page.waitForResponse(r => r.url().endsWith('/images/' + image.id + '/angle'))
    await group(image).getByRole('button', { name: '确认校正' }).click()
    const result = await pending
    assert.ok(result.ok(), await result.text())
    return (await result.json()).data
  }
  const peer = await send(studio + '/entities/character', {
    id: crypto.randomUUID(), project_id: id, name: '借用角色',
  })
  const loan = studio + '/entities/character/' + peer.id + '/looks/borrowed'
  await send(loan, { source_character_id: role.id, look_id: first.id, image_id: green.id, file_id: green.file_id, purpose: '袖口' })
  const borrowed = await send(loan)
  assert.equal(borrowed[0].file_id, green.file_id)
  for (const angle of ['BACK', 'UNKNOWN']) {
    const changed = await correct(red, angle)
    assert.equal(changed.images.find(row => row.id === red.id).is_view_default, angle === 'BACK')
  }
  const moved = await correct(blue, 'FRONT')
  choices(moved, blue, green)
  assert.equal(moved.images.find(image => image.id === blue.id).view_angle, 'FRONT')
  assert.equal(moved.images.find(image => image.id === blue.id).file_id, blue.file_id)
  const stale = { expected_angle: 'RIGHT', view_angle: 'FRONT', previous_default_id: blue.id, destination_default_id: yellow.id }
  const angleUrl = base + '/images/' + blue.id + '/angle'
  assert.equal((await page.request.put(angleUrl, { data: stale })).status(), 409)
  assert.equal((await page.request.put(angleUrl, { data: { ...stale, view_angle: 'HALF_BODY' } })).status(), 422)
  const undetermined = await correct(yellow, 'UNKNOWN')
  choices(undetermined, blue, green, blue)
  assert.equal(undetermined.images.find(image => image.id === yellow.id).view_angle, 'UNKNOWN')
  const remove = async (image, status) => {
    const member = page.getByRole('group', { name: /图片 \d+$/ }).filter({ has: page.locator('img[src*="' + image.file_id + '"]') })
    await member.getByRole('button', { name: '移除图片' }).click({ timeout: 5000 })
    const pending = page.waitForResponse(r => r.url().endsWith('/images/' + image.id) && r.request().method() === 'DELETE')
    await click('确认移除')
    const result = await pending
    assert.equal(result.status(), status, await result.text())
    if (result.ok()) await member.waitFor({ state: 'detached' })
  }
  await remove(green, 409)
  await page.getByText(/图片仍被借用.*借用角色.*袖口/).first().waitFor({ timeout: 5000 })
  assert.deepEqual((await reopen()).images, undetermined.images)
  await remove(blue, 200)
  const remaining = await reopen()
  assert.equal(remaining.images.length, 3)
  assert.deepEqual(remaining.images.filter(i => i.is_primary).map(i => i.id), [saved.images.find(i => i.id !== blue.id).id])
  assert.deepEqual(remaining.images.filter(i => i.is_view_default).map(i => i.id), [green.id])
  assert.deepEqual(remaining.images.map(i => i.id), saved.images.filter(i => i.id !== blue.id).map(i => i.id))
  await page.getByRole('dialog').locator('button[aria-pressed]').filter({ hasText: derived.name }).filter({ hasNotText: first.name }).click()
  await page.getByRole('dialog').locator('img[src*="' + blue.file_id + '"]').first().waitFor()
  assert.deepEqual((await send(url)).find(item => item.id === derived.id).images, derived.images)
  assert.ok((await original(copy)).equals(files[1].buffer))
  await home()
  await click(peer.name)
  await click('定妆照')
  await page.getByText('袖口', { exact: true }).waitFor({ timeout: 5000 })
  await page.getByRole('dialog').locator('img[src*="' + green.file_id + '"]').first().waitFor({ timeout: 5000 })
  assert.deepEqual(await send(loan), borrowed)
  assert.ok((await original(green)).equals(files[2].buffer))
  console.log('remaining', JSON.stringify(remaining.images), 'borrowed', JSON.stringify(borrowed))
  console.log(first.id, derived.id, blue.file_id, green.file_id)
} finally {
  await cleanup()
}
