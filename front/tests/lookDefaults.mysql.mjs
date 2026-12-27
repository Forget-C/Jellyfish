import { selectImage } from './lookConfirmations.mjs'
import { rename } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

const { studio, origin, output, device, cleanup } = await storyRuntime({
  prefix: 'jellyfish-s05a10-', port: 15110, apiPort: 18110,
})
try {
  const page = await device({ hasTouch: true, viewport: { width: 1440, height: 900 } })
  const { send } = storyboardRequests(page)
  const project = await send(studio + '/projects', {
    id: crypto.randomUUID(), name: crypto.randomUUID(), style: '真人都市',
  })
  const role = await send(studio + '/entities/character', {
    id: crypto.randomUUID(), project_id: project.id, name: '林渡',
  })
  const entity = studio + '/entities/character/' + role.id
  const url = entity + '/looks'
  // 在进入应用前生成可从颜色、编号和宽度区分的合成图。
  await page.setContent('<body style="margin:0">' + ['coral', 'cyan', 'lime', 'gold', 'pink'].map((color, i) =>
    '<div style="height:100px;background:' + color + '">' + (i + 1) + '</div>').join('') + '</body>')
  const files = await Promise.all([80, 90, 100, 110, 120].map(async (width, index) => ({
    name: width + '.png', mimeType: 'image/png',
    buffer: await page.screenshot({ clip: { x: 0, y: index * 100, width, height: 100 } }),
  })))
  const upload = async (file, status = 200) => {
    const response = await page.request.post(url + '/uploads', { multipart: { file } })
    assert.equal(response.status(), status, await response.text())
    return (await response.json()).data
  }
  const second = await upload(files[1])
  assert.deepEqual(await send(url), [])
  const first = await upload(files[0])
  const third = await upload(files[2])
  const confirm = url + '/confirm-uploads'
  const batch = {
    name: '工装', request_id: crypto.randomUUID(),
    images: [
      { upload_id: first, view_angle: 'FRONT' },
      { upload_id: second, view_angle: 'FRONT' },
      { upload_id: third, view_angle: 'LEFT' },
    ],
  }
  const other = await send(studio + '/entities/character', {
    id: crypto.randomUUID(), project_id: project.id, name: '周青',
  })
  const otherUrl = studio + '/entities/character/' + other.id + '/looks'
  assert.equal((await page.request.post(otherUrl + '/confirm-uploads', { data: batch })).status(), 404)
  assert.deepEqual(await send(otherUrl), [])
  const saved = await send(confirm, batch)
  const target = url + '/' + saved.id
  const select = async (id, choice, status = 200, base = target) => {
    if (status === 200) return selectImage(send, base, id, choice)
    const response = await page.request.put(base + '/images/' + id + '/selection/' + choice, {
      data: { expected_angle: 'FRONT', expected_image_id: third },
    })
    assert.equal(response.status(), status, await response.text())
  }
  const read = async () => (await send(url)).find(item => item.id === saved.id)
  const check = async (cover, front) => {
    const { images } = await read()
    assert.deepEqual(images.filter(i => i.is_primary).map(i => i.id), [cover])
    assert.deepEqual(images.filter(i => i.is_view_default).map(i => i.id).sort(), [front, third].sort())
  }
  await select(third, 'primary')
  await check(third, first)
  await select(second, 'view-default')
  await check(third, second)
  await select(crypto.randomUUID(), 'primary', 404)
  await select(first, 'primary', 404, otherUrl + '/' + saved.id)
  await select(first, 'bad', 422)
  const dinner = await send(confirm, { name: '晚宴', request_id: crypto.randomUUID(),
    images: [{ upload_id: await upload(files[4]), view_angle: 'BACK' }] })
  await select(dinner.images[0].id, 'primary', 404)
  await check(third, second)
  for (const [index, view_angle] of ['FRONT', 'LEFT'].entries()) {
    const res = await page.request.post(studio + '/files/upload', { multipart: { file: files[index] } })
    await send(entity + '/images', { file_id: (await res.json()).data.id, view_angle })
  }
  const profile = await send(entity + '/images')
  await select(first, 'primary')
  await select(first, 'view-default')
  const button = name => page.getByRole('button', { name, exact: true })
  const open = async () => {
    await page.goto(origin + '/projects/' + project.id + '?tab=roles')
    await button('林渡').click()
    await button('定妆照').click()
    await page.locator('button[aria-pressed]').getByText('工装', { exact: true }).click()
  }
  await open()
  const row = id => page.getByRole('group').filter({ has: page.locator('img[src*="' +
    saved.images.find(image => image.id === id).file_id + '"]') })
  const cover = row(third).getByRole('button', { name: /设为主图/ })
  const front = row(second).getByRole('button', { name: /设为正面默认图/ })
  await cover.waitFor({ timeout: 3000 })
  await cover.click()
  await row(third).getByText('主图', { exact: true }).waitFor()
  await check(third, first)
  await front.press('Enter')
  await row(second).getByText('视角默认').waitFor()
  await check(third, second)
  // 存储暂时失效，同时另一客户端已改主图，失败后应重读而非保留旧标签。
  await select(second, 'primary')
  const media = output + '/media'
  const retry = row(first).getByRole('button', { name: '设为主图' })
  await rename(media, media + '-away')
  try {
    const response = page.waitForResponse(r => r.url().endsWith('/selection/primary'))
    await retry.tap()
    assert.equal((await response).status(), 409)
    await row(second).getByText('主图', { exact: true }).waitFor()
    await check(second, second)
  } finally {
    await rename(media + '-away', media)
  }
  await retry.tap()
  await row(first).getByText('主图', { exact: true }).waitFor()
  await check(first, second)
  await cover.click()
  await row(third).getByText('主图', { exact: true }).waitFor()
  await row(first).getByRole('button', { name: '工装' }).press('Enter')
  const preview = page.locator('img.ant-image-preview-img')
  await preview.waitFor()
  const src = await preview.getAttribute('src')
  assert.ok(src.includes(saved.images.find(image => image.id === first).file_id))
  await page.keyboard.press(saved.images.at(-1).id === first ? 'ArrowLeft' : 'ArrowRight')
  await page.waitForFunction(old => {
    const image = document.querySelector('img.ant-image-preview-img')
    return image?.naturalWidth && image.getAttribute('src') !== old
  }, src)
  await page.keyboard.press('Escape')
  await preview.waitFor({ state: 'hidden' })
  await check(third, second)
  const extra = await upload(files[3])
  await send(target + '/uploads', { images: [{ upload_id: extra, view_angle: 'FRONT' }] })
  await open()
  await row(third).getByText('主图', { exact: true }).waitFor()
  await row(second).getByText('视角默认').waitFor()
  await check(third, second)
  const reopened = await read()
  assert.equal(reopened.images.length, 4)
  for (const [index, id] of [first, second, third, extra].entries()) {
    const member = reopened.images.find(image => image.id === id)
    assert.equal(member.view_angle, index === 2 ? 'LEFT' : 'FRONT')
    const download = await page.request.get(studio + '/files/' + member.file_id + '/download')
    assert.deepEqual(await download.body(), files[index].buffer)
  }
  assert.deepEqual(await send(entity + '/images'), profile)
  assert.deepEqual((await send(url)).find(item => item.id === dinner.id), dinner)
  await button('返回档案照').click()
  const field = page.getByRole('textbox', { name: '角色设定', exact: true })
  await field.fill('未保存编辑')
  await button('定妆照').click()
  await page.locator('button[aria-pressed]').getByText('工装', { exact: true }).click()
  assert.ok(await retry.isDisabled())
  await button('返回档案照').click()
  assert.equal(await field.inputValue(), '未保存编辑')
  console.log({ role: role.id, cover: third, front: second, look: await read() })
} finally {
  await cleanup()
}
