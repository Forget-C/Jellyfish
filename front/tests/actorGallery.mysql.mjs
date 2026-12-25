import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

process.env.S05A_NO_GENERATION = '1'
const { api, studio, origin, device, cleanup } = await storyRuntime({
  prefix: 's05a1_t14-', port: 28114, apiPort: 29114, env: { CHAPTER_IDENTITY_TEST: '1' },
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
    const snapshot = await members()
    await enter()
    await page.getByText('4 张档案照').waitFor({timeout:5000})
    await reopen()
    for (const file of batch.slice(0,4)) {
      const row = snapshot.find(item => item.file_id === file.id)
      await button('预览' + ({ FRONT:'正面', LEFT:'侧面', UNKNOWN:'角度未定' })[row.view_angle] + '图片 ' + row.id).click()
      await button('查看多角度图片').click()
      const gallery = page.getByRole('dialog').filter({hasText:'江涛 · 图片集合'})
      await gallery.locator('img[src*="'+file.id+'"]').first().waitFor({timeout:4000})
      await page.keyboard.press('Escape')
    }
    await reopen()
    assert.deepEqual(await members(), snapshot)
    for (const file of batch.slice(0,4)) {
      const url = studio + '/files/' + file.id
      assert.equal((await send(url)).usage_count, 1)
      assert.deepEqual(await (await page.request.get(url + '/download')).body(), file.buffer)
    }
  }
  assert.deepEqual(await send(tasks), before)
} finally {
  await cleanup()
}
