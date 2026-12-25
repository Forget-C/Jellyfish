import { join } from 'node:path'
import { renameSync, writeFileSync, unlinkSync } from 'node:fs'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

process.env.S05A_NO_GENERATION = '1'
const { api, studio, origin, device, output, cleanup } = await storyRuntime({
  prefix: 's05a1_t06-', port: 28106, apiPort: 29106, env: { CHAPTER_IDENTITY_TEST: '1' },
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
    const batch = ['red', 'blue', 'gold'].map(picture)
    const media = join(output, 'media')
    const uploads = []
    // 串行放行真实上传，仅蓝图第一次写入时让隔离存储不可用。
    let queue = Promise.resolve()
    await page.route('**/files/upload*', route => {
      queue = queue.then(async () => {
        const fail = route.request().postDataBuffer().includes(batch[1].buffer) && uploads.length < 3
        if (fail) {
          renameSync(media, media + '.saved')
          writeFileSync(media, '')
        }
        try {
          const response = await route.fetch()
          uploads.push(response.status())
          if (response.ok()) {
            const { data } = await response.json()
            const bytes = await (await page.request.get(studio + '/files/' + data.id + '/download')).body()
            batch.find(file => file.buffer.equals(bytes)).id = data.id
          }
          await route.fulfill({ response })
        } finally {
          if (fail) {
            unlinkSync(media)
            renameSync(media + '.saved', media)
          }
        }
      })
      return queue
    })
    await page.locator('.resource-upload-form input[type=file]').setInputFiles(batch)
    await button('重试上传').waitFor({ timeout: 10000 })
    await page.getByText('已上传 2 / 3 张').waitFor({ timeout: 5000 })
    console.log(uploads)
    assert.equal(await page.getByText('文件已归档，待确认加入演员档案').count(), 2)
    assert.equal(await page.locator('.resource-upload-item').nth(1).getByText('上传失败', { exact: true }).count(), 1)
    await button('重试上传').click()
    await page.getByText('已上传 3 / 3 张').waitFor({ timeout: 5000 })
    await button('设为主图').first().click()
    const create = async () => {
      const receipt = page.waitForResponse(r => r.url().endsWith('/actor/image-source'))
      await button('创建').click()
      return receipt
    }
    const original = join(media, batch[2].id + '.png')
    renameSync(original, original + '.offline')
    try {
      const failed = await create()
      assert.equal(failed.status(), 409, await failed.text())
      await page.locator('.resource-upload-form .ant-alert-error').waitFor()
      assert.deepEqual((await send(actors + (id ? '?project_id=' + id : ''))).items, [])
      for (const file of batch) assert.equal((await send(studio + '/files/' + file.id)).usage_count, 0)
      if (!id) await button('移除').last().click()
    } finally {
      renameSync(original + '.offline', original)
    }
    const response = await create()
    assert.equal(uploads.length, 4)
    await page.unroute('**/files/upload*')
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
    const rows = await members()
    assert.equal(rows.length, id ? 3 : 2)
    for (const [index, file] of batch.entries()) {
      const url = studio + '/files/' + file.id
      const detail = await send(url)
      assert.deepEqual(await (await page.request.get(url + '/download')).body(), file.buffer)
      assert.equal(detail.usage_count, index < rows.length ? 1 : 0)
      if (index >= rows.length) continue
      const row = rows.find(item => item.file_id === file.id)
      assert.equal(row.is_primary, index === 1)
      assert.equal(row.is_view_default, false)
      assert.equal(detail.asset_locations[0].image_id, row.id)
      assert.equal((await page.request.delete(url + (id ? '?project_id=' + id : ''))).status(), 409)
    }
    // 分次补图失败后，项目重试原件，库取消。两者均保留已成功的主图。
    const extra = picture(id ? 'purple' : 'orange')
    const chooser = page.waitForEvent('filechooser')
    await button('上传档案照').click()
    const receipt = page.waitForResponse(r => r.url().includes('/files/upload'))
    await (await chooser).setFiles(extra)
    const extraId = (await (await receipt).json()).data.id
    const url = studio + '/files/' + extraId
    const confirm = async () => {
      const result = page.waitForResponse(r => r.url().endsWith('/images') && r.request().method() === 'POST')
      await button('确认加入档案').click()
      return result
    }
    const stored = join(media, extraId + '.png')
    renameSync(stored, stored + '.offline')
    try {
      assert.equal((await confirm()).status(), 409)
      await page.getByRole('dialog').getByText(/档案照不可用/).waitFor({ timeout: 5000 })
      assert.deepEqual(await members(), rows)
      assert.equal((await send(url)).usage_count, 0)
    } finally {
      renameSync(stored + '.offline', stored)
    }
    if (id) assert.ok((await confirm()).ok())
    else await page.getByRole('dialog').getByRole('button', { name: /取\s*消/ }).click()
    await reopen()
    const final = await members()
    assert.deepEqual(final.filter(row => row.file_id !== extraId), rows)
    assert.equal(final.length, rows.length + Number(!!id))
    assert.equal((await send(url)).usage_count, id ? 1 : 0)
    assert.deepEqual(await (await page.request.get(url + '/download')).body(), extra.buffer)
    console.log(extraId, final.length)
    console.log(actor.id, rows.map(row => [row.id, row.file_id, row.view_angle]))
  }
  assert.deepEqual(await send(tasks), before)
} finally {
  await cleanup()
}
