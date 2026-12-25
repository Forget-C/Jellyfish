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
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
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
    const batch = ['red', 'blue', 'gold', 'green'].map(picture)
    const uploads = []
    const collect = response => {
      if (response.url().includes('/files/upload')) uploads.push(response.json().then(body => body.data))
    }
    page.on('response', collect)
    await page.locator('.resource-upload-form input[type=file]').setInputFiles(batch)
    await page.getByText('已上传 4 / 4 张').waitFor({ timeout: 8000 })
    page.off('response', collect)
    const archived = await Promise.all(uploads)
    assert.equal(archived.length, batch.length)
    for (const row of archived) {
      const bytes = await (await page.request.get(studio + '/files/' + row.id + '/download')).body()
      batch.find(file => file.buffer.equals(bytes)).id = row.id
    }
    for (let i = 0; i < 3; i++) {
      await page.locator('.resource-upload-item .ant-select').nth(i).click()
      await page.locator('.ant-select-item-option-content:visible').filter({ hasText: i < 2 ? '正面' : '侧面' }).click({ timeout: 4000 })
      await page.locator('.ant-select-item-option-content:visible').first().waitFor({ state: 'hidden' })
    }
    await button('设为主图').nth(1).click()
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
    const members = async () => (await send(path + '/images')).items.filter(item => item.file_id)
    const snapshot = await members()
    await enter()
    await page.getByText('4 张档案照').waitFor({ timeout: 5000 })
    const primary = snapshot.find(row => row.is_primary)
    assert.equal(primary.file_id, batch[2].id)
    await page.locator('article img[src*="' + primary.file_id + '"]').waitFor()
    await send(controls, { unavailable_media_key: 'files/' + primary.file_id + '.png' })
    try {
      await enter()
      await page.getByText('3 张档案照').waitFor({ timeout: 6000 })
      await page.getByText('部分档案照不可用').waitFor()
      await page.getByText('暂无封面').waitFor()
    } finally {
      await send(controls, { unavailable_media_key: null })
    }
    if (!id) await page.setViewportSize({ width: 768, height: 820 })
    await reopen()
    if (!id) await page.getByRole('tab', { name: '图片', exact: true }).click()
    for (const file of batch) {
      const row = snapshot.find(item => item.file_id === file.id)
      const angle = ({ FRONT: '正面', LEFT: '侧面', UNKNOWN: '角度未定' })[row.view_angle]
      await button('预览' + angle + '图片 ' + row.id).click()
      await button('查看多角度图片').click()
      const gallery = page.getByRole('dialog').filter({ hasText: '江涛 · 图片集合' })
      const card = gallery.locator('.actor-picture-card').filter({ has: page.locator('img[src*="' + file.id + '"]') })
      await card.getByRole('button', { name: /^放大/ }).click({ timeout: 5000 })
      await page.locator('.ant-image-preview-img[src*="' + file.id + '"]').waitFor({ timeout: 4000 })
      const caption = ['江涛', angle, row.is_primary && '主图', row.is_view_default && '视角默认'].filter(Boolean).join(' · ')
      await page.getByText(caption, { exact: true }).waitFor({ timeout: 4000 })
      await page.keyboard.press('Escape')
      await page.locator('.ant-image-preview-img').waitFor({ state: 'hidden' })
      await page.keyboard.press('Escape')
    }
    await reopen()
    assert.deepEqual(await members(), snapshot)
    for (const file of batch) {
      const url = studio + '/files/' + file.id
      const detail = await send(url)
      assert.equal(detail.usage_count, 1)
      assert.equal(detail.asset_locations[0].asset_id, actor.id)
      assert.equal(detail.asset_locations[0].project_id, id)
      assert.deepEqual(await (await page.request.get(url + '/download')).body(), file.buffer)
    }
    const emptyName = '另一个无图演员 · Alex Example with a very long profile name'
    await send(actors, { id: crypto.randomUUID(), project_id: id, name: emptyName, tags: ['虚拟'] })
    await enter()
    const empty = page.getByRole('article').filter({ hasText: '另一个无图演员' })
    await empty.getByText('0 张档案照').waitFor()
    await empty.getByText('虚拟').waitFor()
    await empty.getByText('暂无封面').waitFor()
    await send(controls, { subject: ['other', 'admin'] })
    try {
      assert.equal((await page.request.get(path + '/images')).status(), 404)
      assert.equal((await page.request.get(studio + '/files/' + primary.file_id + '/download')).status(), 404)
      await enter()
      if (id) await page.getByText('项目不存在', { exact: true }).waitFor({ timeout: 7000 })
      else await button('新建演员').first().waitFor()
      assert.doesNotMatch(await page.locator('body').innerText(), /江涛/)
    } finally {
      await send(controls, { subject: ['default', 'admin'] })
    }
    if (!id) {
      await page.evaluate(() => localStorage.setItem('jellyfish_language', 'en-US'))
      await enter()
      await empty.getByText('0 portraits').waitFor({ timeout: 6000 })
      await page.getByRole('link', { name: emptyName, exact: true }).click()
      await page.locator('input[value="' + emptyName + '"]').waitFor()
      await page.getByRole('tab', { name: 'Image', exact: true }).click()
      await page.getByText('No profile photos yet. Add a photo.').waitFor({ timeout: 6000 })
    }
    console.log(actor.id, snapshot.map(row => [row.id, row.file_id, row.view_angle]))
  }
  assert.deepEqual(await send(tasks), before)
} finally {
  await cleanup()
}
