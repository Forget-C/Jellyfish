import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'
process.env.S05A_NO_GENERATION = '1'
const { api, studio, origin, device, cleanup } = await storyRuntime({
  prefix: 's05a1_t16-', port: 28116, apiPort: 29116, env: { CHAPTER_IDENTITY_TEST: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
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
  const actors = await Promise.all(['江涛', '吴凡'].map(name => send(studio + '/entities/actor', {
    id: crypto.randomUUID(), project_id: project.id, name,
  })))
  const tasks = api + '/api/v1/film/tasks'
  const profiles = () => Promise.all([entity, ...actors.map(actor => studio + '/entities/actor/' + actor.id)]
    .map(path => send(path + '/images')))
  const original = await profiles()
  const before = await send(tasks)
  const click = name => page.getByRole('button', { name, exact: true }).click()
  const open = async () => {
    await page.goto(origin + '/projects/' + project.id + '?tab=roles')
    await click('林渡')
    await click('定妆照')
  }
  await open()
  const batches = [['工装', files.slice(0, 3)], ['晚宴', files.slice(3)]]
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
  assert.equal(saved.length, 2)
  await open()
  for (const [i, [name, batch]] of batches.entries()) {
    await page.locator('button[aria-pressed]').getByText(name, { exact: true }).click()
    const look = saved.find(item => item.name === name)
    assert.equal(look.images.length, batch.length)
    for (const [index, image] of look.images.entries()) {
      const file = studio + '/files/' + image.file_id
      const content = await (await page.request.get(file + '/download')).body()
      const position = batch.findIndex(item => item.buffer.equals(content))
      assert.ok(position >= 0)
      const side = position === batch.length - 1
      assert.equal(image.view_angle, side ? 'LEFT' : 'FRONT')
      assert.equal(image.is_primary, !position)
      assert.equal(image.is_view_default, !position || side)
      assert.equal(image.actual_actor?.id, index ? undefined : actors[i].id)
      const detail = await send(file)
      assert.equal(detail.usage_count, 1)
      assert.equal(detail.asset_locations[0].look_id, look.id)
      const member = (side ? '侧面' : '正面') + '图片 ' + (index + 1)
      const group = page.getByRole('group', { name: member, exact: true })
      await group.getByText(index ? '实际演员未记录' : '实际演员 · ' + actors[i].name, { exact: true }).waitFor()
      if (index === 1) await group.getByRole('button', { name, exact: true }).press('Enter')
      else await group.getByRole('button', { name: /^放大/ }).click({ timeout: 4000 })
      await page.locator('.ant-image-preview-img[src*="' + image.file_id + '"]').waitFor()
      await page.getByText(['林渡', name, member, !position && '主图', (!position || side) && '视角默认'].filter(Boolean).join(' · '), { exact: true }).waitFor()
      await page.keyboard.press('Escape')
      await page.locator('.ant-image-preview-img').waitFor({ state: 'hidden' })
      assert.equal((await page.request.delete(file)).status(), 409)
    }
  }
  assert.deepEqual(await send(url), saved)
  assert.equal((await send(entity)).default_actor_id ?? null, null)
  assert.deepEqual(await profiles(), original)
  await send(controls, { subject: ['other', 'admin'] })
  try {
    assert.equal((await page.request.get(url)).status(), 404)
    for (const look of saved) {
      const file = studio + '/files/' + look.images[0].file_id
      assert.equal((await page.request.get(file + '/download')).status(), 404)
    }
  } finally {
    await send(controls, { subject: ['default', 'admin'] })
  }
  assert.deepEqual(await send(tasks), before)
  console.log(saved.map(item => [item.name, item.images.map(image => image.file_id)]))
} finally {
  await cleanup()
}
