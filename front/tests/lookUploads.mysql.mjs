import { chmod, stat } from 'node:fs/promises'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

const { studio, origin, output, device, cleanup } = await storyRuntime({
  prefix: 'jellyfish-s05a09-', port: 15109, apiPort: 18109,
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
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
  await upload({ ...files[0], buffer: Buffer.from('broken') }, 422)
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
  const verify = async (look, expected) => {
    assert.equal(look.images.length, expected.length)
    const results = []
    for (const image of look.images) {
      const content = await (await page.request.get(studio + '/files/' + image.file_id + '/download')).body()
      const index = files.findIndex(file => content.equals(file.buffer))
      assert.ok(index >= 0)
      results[index] = [image.view_angle, image.is_primary, image.is_view_default]
    }
    assert.deepEqual(results, expected)
  }
  const initial = [['FRONT', true, true], ['FRONT', false, false], ['LEFT', false, true]]
  await verify(saved, initial)
  assert.deepEqual(await send(confirm, batch), saved)
  assert.deepEqual(await send(url), [saved])
  const append = url + '/' + saved.id + '/uploads'
  const additions = { images: [
    { upload_id: await upload(files[3]), view_angle: 'FRONT' },
    { upload_id: await upload(files[4]), view_angle: 'BACK' },
  ] }
  const extra = await send(append, additions)
  const expected = [...initial, ['FRONT', false, false], ['BACK', false, true]]
  await verify(extra, expected)
  assert.deepEqual(await send(append, additions), extra)
  assert.deepEqual(await send(url), [extra])
  for (const images of [[], additions.images.slice(0, 1).concat(additions.images[0]), [{ upload_id: first, view_angle: 'other' }]]) {
    assert.equal((await page.request.post(append, { data: { images } })).status(), 422)
  }
  assert.equal((await page.request.post(append, { data: { images: [
    { upload_id: await upload(files[0]), view_angle: 'TOP' },
    { upload_id: crypto.randomUUID(), view_angle: 'BACK' },
  ] } })).status(), 404)
  assert.deepEqual(await send(url), [extra])
  for (const image of extra.images) {
    assert.equal((await page.request.delete(studio + '/files/' + image.file_id)).status(), 409)
  }
  const posts = []
  page.on('request', request => {
    if (request.method() === 'POST') posts.push(new URL(request.url()).pathname)
  })
  await page.goto(origin + '/projects/' + project.id + '?tab=roles')
  const click = name => page.getByRole('button', { name, exact: true }).click()
  await click('林渡')
  await click('定妆照')
  await click('新建定妆照')
  const input = page.getByLabel('上传图片', { exact: true })
  const name = page.getByRole('textbox', { name: '套名' })
  await name.fill('晚宴')
  const ready = page.getByText('已上传，尚未应用', { exact: true })
  const media = join(output, 'media')
  const mode = (await stat(media)).mode
  await chmod(media, 0o500)
  try {
    await input.setInputFiles(files.slice(0, 2))
    await page.getByRole('button', { name: '重试上传' }).nth(1).waitFor()
  } finally {
    await chmod(media, mode)
  }
  // 从第三张到第一张依次完成，默认选择仍须遵循确认清单。
  await input.setInputFiles(files[2])
  await ready.first().waitFor()
  await page.getByRole('button', { name: '重试上传' }).nth(1).click()
  await ready.nth(1).waitFor()
  await page.getByRole('radio', { name: '侧面' }).nth(2).check()
  assert.equal(await name.inputValue(), '晚宴')
  assert.equal(await ready.count(), 2)
  assert.deepEqual(await send(url), [extra])
  await click('重试上传')
  await ready.nth(2).waitFor()
  for (const [index, file] of files.slice(0, 3).entries()) {
    const image = page.getByRole('img', { name: file.name, exact: true })
    await image.waitFor()
    assert.equal(await image.evaluate(img => img.naturalWidth), [80, 90, 100][index])
  }
  await input.setInputFiles({ ...files[0], buffer: Buffer.from('broken') })
  await page.getByText(/请选择可读取/).waitFor()
  await page.getByRole('button', { name: /移\s*除/ }).last().click()
  await click('保存定妆照')
  await page.getByRole('button', { name: '晚宴', pressed: true }).waitFor()
  const created = (await send(url)).find(look => look.name === '晚宴')
  await verify(created, initial)
  await click('追加图片')
  await input.setInputFiles(files.slice(3))
  await ready.nth(1).waitFor()
  await page.getByRole('radio', { name: '背面' }).nth(1).check()
  await click('保存定妆照')
  await page.getByRole('button', { name: '晚宴', pressed: true }).waitFor()
  const reopened = (await send(url)).find(look => look.id === created.id)
  await verify(reopened, expected)
  assert.equal(posts.length, 10)
  assert.ok(posts.every(path => path.startsWith(new URL(url).pathname + '/')))
  console.log({ saved, extra, reopened, posts })
} finally {
  await cleanup()
}
