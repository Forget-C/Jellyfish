import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

process.env.S05A_NO_GENERATION = '1'
const { api, studio, origin, device, cleanup } = await storyRuntime({
  prefix: 's05a1_t05-', port: 28105, apiPort: 29105, env: { CHAPTER_IDENTITY_TEST: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const { send } = storyboardRequests(page, api + '/test/runtime-controls')
  const project = await send(studio + '/projects', {
    id: crypto.randomUUID(), name: '多图项目', style: '真人都市',
  })
  const actors = studio + '/entities/actor'
  const button = name => page.getByRole('button', { name, exact: true })
  const tasks = api + '/api/v1/film/tasks'
  const before = await send(tasks)
  for (const id of [project.id, null]) {
    const enter = () => page.goto(origin + (id ? '/projects/' + id + '?tab=actors' : '/assets?tab=actor'))
    await enter()
    await button(id ? '新建' : '新建演员').first().click()
    await page.getByRole('button', { name: /^上传图片/ }).click({ timeout: 4000 })
    const field = name => page.getByRole('textbox', { name, exact: true })
    await field('名称').fill('江涛')
    if (id) await field('补充信息').fill('半身')
    const picture = color => ({
      name: color + '.png', mimeType: 'image/png',
      buffer: execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=' + color + ':s=96x64', '-frames:v', '1', '-f', 'image2pipe', '-c:v', 'png', 'pipe:1']),
    })
    const batch = ['red', 'blue', 'gold', 'green', 'pink'].map(picture)
    const uploads = []
    const collect = response => {
      if (response.url().includes('/files/upload')) uploads.push(response.json().then(body => body.data))
    }
    page.on('response', collect)
    await page.locator('.resource-upload-form input[type=file]').setInputFiles(batch)
    await page.getByText('已上传 5 / 5 张').waitFor({ timeout: 8000 })
    page.off('response', collect)
    const archived = await Promise.all(uploads)
    assert.equal(archived.length, batch.length)
    for (const row of archived) {
      const bytes = await (await page.request.get(studio + '/files/' + row.id + '/download')).body()
      batch.find(file => file.buffer.equals(bytes)).id = row.id
    }
    for (const [i, file] of batch.entries()) {
      await page.getByText(file.name, { exact: true }).click()
      await page.locator('.ant-image-preview-img[src*="' + file.id + '"]').waitFor({ timeout: 4000 })
      await page.keyboard.press('Escape')
      if (i < 3) {
        await page.locator('.resource-upload-item .ant-select').nth(i).click()
        await page.locator('.ant-select-item-option-content:visible').filter({ hasText: i < 2 ? '正面' : '侧面' }).click({ timeout: 4000 })
      }
    }
    await button('移除').last().click()
    await button('设为主图').first().click()
    const creation = page.waitForResponse(r => r.url().endsWith('/actor/image-source'))
    await button('创建').click()
    const response = await creation
    assert.equal(response.status(), 201, await response.text())
    const { data: actor } = await response.json()
    const path = actors + '/' + actor.id
    const reopen = async () => {
      await enter()
      await page.getByRole(id ? 'button' : 'link', { name: '江涛', exact: true }).click()
      await page.locator('input[value="江涛"]').waitFor()
      assert.equal((await send(path)).supplementary_info, id ? '半身' : '')
      const list = await send(actors + (id ? '?project_id=' + id : ''))
      assert.deepEqual(list.items.map(item => item.id), [actor.id])
    }
    await reopen()
    const members = async () => (await send(path + '/images')).items.filter(item => item.file_id)
    assert.equal((await members()).length, 4)
    for (const [color, label] of [['white', null], ['orange', '正面'], ['purple', '背面']]) {
      const file = picture(color)
      const chooser = page.waitForEvent('filechooser')
      await button('上传档案照').click({ timeout: 6000 })
      const receipt = page.waitForResponse(r => r.url().includes('/files/upload'))
      await (await chooser).setFiles(file)
      file.id = (await (await receipt).json()).data.id
      batch.push(file)
      const dialog = page.getByRole('dialog').filter({ hasText: '确认加入档案' })
      if (!label) await dialog.getByRole('button', { name: /取\s*消/ }).click()
      else {
        await dialog.getByText(label, { exact: true }).click()
        const added = page.waitForResponse(r => r.url().endsWith('/images') && r.request().method() === 'POST')
        await button('确认加入档案').click()
        const result = await added
        assert.ok(result.ok(), await result.text())
      }
      await reopen()
    }
    const rows = await members()
    assert.equal(rows.length, 6)
    for (const [i, file] of batch.entries()) {
      const angle = ['FRONT', 'FRONT', 'LEFT', 'UNKNOWN', null, null, 'FRONT', 'BACK'][i]
      const row = rows.find(item => item.file_id === file.id)
      const url = studio + '/files/' + file.id
      const detail = await send(url)
      assert.equal(detail.usage_count, angle ? 1 : 0)
      assert.deepEqual(await (await page.request.get(url + '/download')).body(), file.buffer)
      if (!angle) { assert.equal(row, undefined); continue }
      assert.equal(row.actor_id, actor.id)
      assert.equal(row.view_angle, angle)
      assert.equal(row.is_primary, i === 1)
      assert.equal(row.is_view_default, [0, 2, 7].includes(i))
      assert.equal(detail.asset_locations[0].image_id, row.id)
      assert.equal(detail.asset_locations[0].asset_id, actor.id)
      assert.equal(detail.asset_locations[0].project_id, id)
      assert.equal((await page.request.delete(url + (id ? '?project_id=' + id : ''))).status(), 409)
    }
    console.log(actor.id, rows.map(row => [row.id, row.file_id, row.view_angle]))
  }
  assert.deepEqual(await send(tasks), before)
} finally {
  await cleanup()
}
