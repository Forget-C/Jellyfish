import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'

export async function checkPrepareLook({ page, read, send, controls, target, detail, role, button, output, writes, character, original, studio }) {
  const url = character + '/' + role + '/looks'
  const capture = async name => {
    await page.waitForTimeout(500) // 仅截图时等待弹窗动画结束。
    await page.screenshot({ path: output + '/' + name + '.png' })
  }
  assert.equal(original.default_actor_id ?? null, null)
  const before = await send(controls)
  page.setDefaultTimeout(5000)
  const open = () => button(/选用定妆照.*#1 护士/).first().click()
  const dialog = page.getByRole('dialog', { name: /选用定妆照/ })
  const action = name => dialog.getByRole('button', { name, exact: true })
  await open()
  await action('新建定妆照').click()
  assert.ok(await action('保存待制作套').isDisabled())
  await dialog.getByLabel('套名').fill('夜班')
  const created = page.waitForResponse(r => r.url().endsWith('/looks/prepare'))
  await action('保存待制作套').click()
  const empty = (await (await created).json()).data
  assert.equal(empty.name, '夜班')
  assert.equal(empty.character_id, role)
  assert.deepEqual(empty.images, [])
  assert.deepEqual(await read(url + '?include_pending=true'), [empty])
  assert.deepEqual(await read(url), [])
  await dialog.getByText('待制作', { exact: true }).waitFor()
  assert.ok(await action('保存到本次出镜').isDisabled())
  assert.deepEqual(await read(target), detail)
  await page.setViewportSize({ width: 390, height: 844 })
  await action('上传首图').click()
  const upload = page.getByRole('dialog', { name: /上传首图/ })
  const buffer = execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=teal:s=64x96',
    '-frames:v', '1', '-f', 'image2pipe', '-c:v', 'png', 'pipe:1'])
  await upload.getByLabel('上传图片').setInputFiles([
    { name: 'night.png', mimeType: 'image/png', buffer },
    { name: 'invalid.png', mimeType: 'image/png', buffer: Buffer.from('invalid') },
  ])
  await upload.getByText('上传失败', { exact: true }).waitFor()
  await upload.getByText('已上传，尚未应用').waitFor()
  assert.deepEqual(await read(url), [])
  await capture('partial')
  await upload.locator('fieldset').filter({ hasText: 'invalid.png' }).getByRole('button', { name: /移.*除/ }).click()
  const appended = page.waitForResponse(r => r.url().endsWith('/' + empty.id + '/uploads'))
  await upload.getByRole('button', { name: '保存定妆照' }).click()
  const look = (await (await appended).json()).data
  assert.equal(look.id, empty.id)
  assert.equal(look.images.length, 1)
  assert.deepEqual(await read(url), [look])
  assert.equal(look.images[0].actual_actor ?? null, null)
  assert.deepEqual(await read(target), detail)
  await dialog.getByRole('radio', { name: /夜班/ }).waitFor()
  assert.ok(await action('保存到本次出镜').isDisabled())
  const [image] = look.images
  const file = studio + '/files/' + image.file_id
  assert.deepEqual(await (await page.request.get(file + '/download')).body(), buffer)
  const select = async purpose => {
    await dialog.getByRole('radio', { name: /夜班/ }).check()
    await dialog.getByLabel('参考用途').fill(purpose)
  }
  await select('预览')
  await action(/取.*消/).click()
  assert.deepEqual(await read(target), detail)
  const put = () => page.waitForResponse(r => r.request().method() === 'PUT' && r.url().includes('/shooting-plans/'))
  const apply = async purpose => {
    await open()
    await select(purpose)
    await capture(purpose)
    const receipt = put()
    await action('保存到本次出镜').click()
    const response = await receipt
    assert.ok(response.ok(), await response.text())
    const saved = (await response.json()).data
    assert.deepEqual(await read(response.url()), saved)
    const used = saved.production_objects.flatMap(row => row.uses).filter(row => row.look_photo)
    assert.deepEqual(used.map(row => [row.scene_id, row.participant_id, row.item_id, row.look_photo]), [
      ['s1', 'p1', 'i1', { character_id: role, look_id: empty.id, look_image_id: image.id, file_id: image.file_id, purpose, order: 1 }],
    ])
    return saved
  }
  const first = await apply('递水立绘')
  await button('返回画布列表').click()
  await button(first.name).click()
  await page.getByText(/递水立绘/).first().waitFor({ state: 'attached' })
  await page.setViewportSize({ width: 1280, height: 860 })
  await button('返回画布列表').click()
  await button('新建拍摄方案').click()
  const draft = put()
  await button('保存方案').click()
  assert.ok((await draft).ok())
  await button(/选用制作角色.*#1 护士/).first().click()
  await page.getByText('急诊服', { exact: true }).click()
  const modal = page.getByRole('dialog').filter({ has: page.getByPlaceholder('搜索制作角色') })
  await modal.getByRole('radio', { name: /护士.*急诊服/ }).check()
  const assigned = put()
  await button('本场选用').click()
  assert.ok((await assigned).ok())
  const second = await apply('夜班参考')
  assert.notEqual(first.id, second.id)
  assert.deepEqual(await read(target), first)
  assert.deepEqual((await read(file)).plan_locations.map(row => row.plan_id).sort(), [first.id, second.id].sort())
  assert.equal((await read(character + '/' + role)).default_actor_id ?? null, null)
  await page.goto(new URL('/projects/canvas-project?tab=roles', page.url()).href)
  await button('护士').click()
  await button('定妆照').click()
  await page.getByText(/夜班/).first().waitFor()
  await page.locator('img[src*="' + image.file_id + '"]').first().evaluate(img => img.decode())
  await capture('project')
  assert.deepEqual(await read(url), [look])
  const after = await send(controls)
  for (const key of ['analysis_calls', 'direction_calls', 'media_calls']) assert.deepEqual(after[key], before[key])
  assert.deepEqual(writes, [])
  console.log(first.id, second.id, role, look.id, image)
}
