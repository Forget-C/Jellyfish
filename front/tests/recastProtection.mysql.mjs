import { assignActor } from './lookConfirmations.mjs'
import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'
process.env.S05A_NO_GENERATION = '1'
const { api, studio, origin, device, cleanup } = await storyRuntime({
  prefix: 's05a1_t17-', port: 28117, apiPort: 29117, env: { CHAPTER_IDENTITY_TEST: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const project = await send(studio + '/projects', {
    id: crypto.randomUUID(), name: crypto.randomUUID(), style: '真人都市',
  })
  const role = await send(studio + '/entities/character', {
    id: crypto.randomUUID(), project_id: project.id, name: '青年林渡',
  })
  const entity = studio + '/entities/character/' + role.id
  const url = entity + '/looks'
  // 在进入应用前生成可从颜色、编号和宽度区分的合成图。
  await page.setContent('<body style="margin:0">' + ['coral', 'cyan', 'lime', 'gold', 'pink', 'violet'].map((color, i) =>
    '<div style="height:100px;background:' + color + '">' + (i + 1) + '</div>').join('') + '</body>')
  const files = await Promise.all([80, 90, 100, 110, 120, 130].map(async (width, index) => ({
    name: width + '.png', mimeType: 'image/png',
    buffer: await page.screenshot({ clip: { x: 0, y: index * 100, width, height: 100 } }),
  })))
  const actors = await Promise.all(['江涛', '张晨'].map(name => send(studio + '/entities/actor', {
    id: crypto.randomUUID(), project_id: project.id, name,
  })))
  const tasks = api + '/api/v1/film/tasks'
  const profiles = () => Promise.all([entity, ...actors.map(actor => studio + '/entities/actor/' + actor.id)]
    .map(path => send(path + '/images')))
  const before = await send(tasks)
  const click = name => page.getByRole('button', { name, exact: true }).click()
  const open = async () => {
    await page.goto(origin + '/projects/' + project.id + '?tab=roles')
    await click('青年林渡')
  }
  page.setDefaultTimeout(9000)
  const other = await send(studio + '/entities/character', {
    id: crypto.randomUUID(), project_id: project.id, name: '林海',
  })
  const sibling = studio + '/entities/character/' + other.id
  await assignActor(send, sibling, actors[0].id)
  const cast = async (current, next) => {
    await click('默认演员 · ' + current)
    await page.getByRole('radio', { name: next?.name ?? '解除选角', exact: true }).check()
    const response = page.waitForResponse(r => r.url().endsWith('/default-actor') && r.request().method() === 'PUT')
    await click('保存选角')
    assert.ok((await response).ok())
    await open()
    await page.getByRole('button', { name: '默认演员 · ' + (next?.name ?? '未选角') }).waitFor()
  }
  const photos = []
  for (const [i, actor] of actors.entries()) {
    const upload = await page.request.post(studio + '/files/upload', {
      multipart: { project_id: project.id, file: files[i] },
    })
    assert.ok(upload.ok())
    photos.push(await send(studio + '/entities/actor/' + actor.id + '/images', {
      file_id: (await upload.json()).data.id, view_angle: 'FRONT',
    }))
  }
  const original = await profiles()
  await open()
  await cast('未选角', actors[0])
  await click('选择参考主体')
  await page.getByText('项目资源', { exact: true }).last().click()
  const category = page.getByLabel('参考主体类别')
  await page.locator('.ant-select').getByText('制作角色', { exact: true }).waitFor()
  await category.press('ArrowUp')
  await category.press('Home')
  await category.press('Enter')
  await click('选择参考资源 江涛')
  await page.getByRole('button', { name: '正面 #' + photos[0].id }).click()
  const patch = page.waitForResponse(r => r.url().endsWith(role.id) && r.request().method() === 'PATCH')
  await click('保存长期参考')
  assert.ok((await patch).ok())
  const references = (await send(entity)).references
  assert.deepEqual(references.map(r => [r.file_id, r.source_id, r.source_image_id, r.role]),
    [[photos[0].file_id, actors[0].id, photos[0].id, 'identity']])
  await open()
  await click('定妆照')
  const batches = [['工装', files.slice(2, 4)], ['晚宴', files.slice(4)]]
  for (const [i, [name, batch]] of batches.entries()) {
    await click('新建定妆照')
    await page.getByRole('textbox', { name: '套名' }).fill(name)
    await page.getByLabel('上传图片', { exact: true }).setInputFiles(batch)
    await page.getByText('已上传，尚未应用', { exact: true }).nth(batch.length - 1).waitFor()
    await page.getByRole('radio', { name: '侧面' }).last().check()
    await click('保存定妆照')
    await page.getByRole('button', { name, pressed: true }).waitFor()
    const actor = actors[i]
    await page.getByRole('button', { name: '记录实际演员' }).first().click()
    await page.getByRole('radio', { name: actor.name, exact: true }).check()
    await click('确认记录')
    await page.getByText('实际演员 · ' + actor.name, { exact: true }).waitFor()
  }
  const saved = await send(url)
  const file = id => studio + '/files/' + id
  const check = async current => {
    const state = await send(entity)
    assert.equal(state.default_actor_id, current?.id ?? null)
    assert.equal((await send(sibling)).default_actor_id, actors[0].id)
    assert.deepEqual(state.references, references)
    assert.deepEqual(await send(url), saved)
    assert.deepEqual(await profiles(), original)
    const locations = (await send(file(photos[0].file_id))).asset_locations
    assert.ok(locations.some(item => item.asset_id === role.id && item.reference_role === 'identity'))
    await page.locator('.resource-editor-fields img[src*="' + photos[0].file_id + '"]').first().waitFor()
    assert.deepEqual(await (await page.request.get(file(photos[0].file_id) + '/download')).body(), files[0].buffer)
    await click('定妆照')
    for (const [i, [name, batch]] of batches.entries()) {
      await page.locator('button[aria-pressed]').getByText(name, { exact: true }).click()
      const look = saved.find(item => item.name === name)
      assert.equal(look.images.length, batch.length)
      for (const [index, image] of look.images.entries()) {
        assert.equal(image.actual_actor?.id, index ? undefined : actors[i].id)
        await page.getByText(index ? '实际演员未记录' : '实际演员 · ' + actors[i].name, { exact: true }).waitFor()
        assert.equal((await send(file(image.file_id))).asset_locations[0].look_id, look.id)
        assert.deepEqual(await (await page.request.get(file(image.file_id) + '/download')).body(), batch[image.view_angle === 'LEFT' ? 1 : 0].buffer)
      }
    }
    await open()
  }
  await open()
  await check(actors[0])
  await cast('江涛', actors[1])
  await check(actors[1])
  await send(controls, { unavailable_media_key: 'files/' + photos[0].file_id + '.png' })
  try {
    await open()
    await page.getByText('参考图不可用，请核对或重新选择', { exact: true }).waitFor()
    assert.equal((await page.request.get(file(photos[0].file_id) + '/download')).status(), 404)
    assert.deepEqual((await send(entity)).references, references)
    assert.deepEqual(await send(url), saved)
    for (const look of saved) {
      const image = look.images.find(item => item.view_angle === 'FRONT')
      const batch = batches.find(([name]) => name === look.name)[1]
      assert.deepEqual(await (await page.request.get(file(image.file_id) + '/download')).body(), batch[0].buffer)
    }
  } finally {
    await send(controls, { unavailable_media_key: null })
  }
  await open()
  await cast('张晨', null)
  await check(null)
  assert.deepEqual(await send(tasks), before)
  console.log(project.id, role.id, references, saved.map(look => [look.name, look.images.map(image => image.file_id)]))
} finally {
  await cleanup()
}
