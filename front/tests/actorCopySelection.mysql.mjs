import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

process.env.S05A_NO_GENERATION = '1'
const { api, studio, origin, device, cleanup } = await storyRuntime({
  prefix: 's05a2_t08-', port: 38408, apiPort: 39408, env: { CHAPTER_IDENTITY_TEST: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const { send } = storyboardRequests(page, api + '/test/runtime-controls')
  const project = await send(studio + '/projects', {
    id: crypto.randomUUID(), name: '选图项目', style: '真人都市',
  })
  const actors = studio + '/entities/actor'
  for (const publish of [true, false]) {
    const name = publish ? '甲演员' : '乙演员'
    const create = project_id => send(actors, { id: crypto.randomUUID(), name, project_id, age_appearance: publish ? undefined : '青年' })
    const local = await create(publish ? project.id : null)
    const images = actor => actors + '/' + actor.id + '/images'
    const rows = async actor => {
      const { items } = await send(images(actor))
      for (const slot of items.filter(item => !item.file_id)) assert.ok(!slot.is_primary && !slot.is_view_default)
      return items.filter(item => item.file_id)
    }
    const reopen = async ({ project_id }) => {
      await page.goto(origin + (project_id ? '/projects/' + project_id + '?tab=actors' : '/assets?tab=actor'))
      await page.getByRole(project_id ? 'button' : 'link', { name, exact: true }).click()
      await page.locator(`input[value="${name}"]`).waitFor()
    }
    const button = name => page.getByRole('button', { name, exact: true })
    const tasks = api + '/api/v1/film/tasks'
    const before = await send(tasks)
    const originals = new Map()
    async function add(color, label, actor = local) {
      await reopen(actor)
      const buffer = execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=' + color + ':s=96x64', '-frames:v', '1', '-f', 'image2pipe', '-c:v', 'png', 'pipe:1'])
      const chooser = page.waitForEvent('filechooser')
      await button('上传档案照').click()
      await (await chooser).setFiles({ name: '绝密任务' + color + '.png', mimeType: 'image/png', buffer })
      if (label) await page.getByText(label, { exact: true }).last().click()
      const confirmed = page.waitForResponse(r => r.url().endsWith('/images') && r.request().method() === 'POST')
      await button('确认加入档案').click()
      const response = await confirmed
      assert.ok(response.ok(), await response.text())
      const { data } = await response.json()
      originals.set(data.file_id, buffer)
      console.log(color, data.id, data.file_id, data.view_angle)
      return data
    }
    const front = await add('red', '正面')
    const other = await add('green', '正面')
    const side = await add('blue', '侧面')
    const unknown = await add('yellow')
    assert.equal(unknown.view_angle, 'UNKNOWN')
    const file = row => studio + '/files/' + row.file_id
    const sources = await rows(local)
    const details = () => Promise.all(sources.map(row => send(file(row))))
    const usage = await details()
    const openImport = async () => {
      await page.goto(origin + '/projects/' + project.id + '?tab=actors')
      await button('新建').first().click()
      await page.getByRole('button', { name: /^从资产库导入/ }).click()
      await button('选择' + name).click()
    }
    if (publish) {
      await reopen(local)
      await button('更多操作').click()
      await page.getByRole('menuitem', { name: '进入资产库' }).click()
    } else await openImport()
    const confirm = button(publish ? '确认入库' : '导入')
    const count = n => page.getByText('将复制 ' + n + ' 张档案照').waitFor({ timeout: 4000 })
    await count(4)
    await page.getByText('有效档案照 4 张').waitFor({ timeout: 3000 })
    const check = row => page.getByRole('checkbox', { name: '复制档案照 ' + row.id, exact: true })
    for (const row of sources) {
      assert.ok(await check(row).isChecked())
      await check(row).uncheck()
    }
    await count(0)
    if (!publish) {
      assert.ok(await confirm.isEnabled())
      await page.getByRole('checkbox', { name: '外观年龄' }).uncheck()
    }
    assert.ok(await confirm.isDisabled())
    const preview = page.getByAltText((publish ? '入库图片 ' : '来源图片 ') + unknown.id)
    assert.match(await preview.locator('../..').innerText(), /角度未定/)
    await preview.locator('..').click()
    await page.locator('.ant-image-preview-img').waitFor({ timeout: 4000 })
    await page.keyboard.press('ArrowLeft')
    await page.keyboard.press('Escape')
    await page.locator('.ant-image-preview-mask').waitFor({ state: 'hidden', timeout: 4000 })
    await count(0)
    assert.deepEqual(await details(), usage)
    const chosen = [front, other, unknown]
    for (const row of chosen) await check(row).check()
    assert.ok(!await check(side).isChecked())
    await count(3)
    const response = page.waitForResponse(r => r.url().endsWith(publish ? '/publish-to-library' : '/actor/image-source') && r.request().method() === 'POST')
    await confirm.click()
    const result = await response
    assert.ok(result.ok(), await result.text())
    const copy = (await result.json()).data
    assert.equal(copy.project_id, publish ? null : project.id)
    await reopen(copy)
    const copied = await rows(copy)
    assert.equal(copied.length, chosen.length)
    const matched = new Set()
    for (const row of copied) {
      const bytes = await (await page.request.get(file(row) + '/download')).body()
      const src = chosen.find(item => originals.get(item.file_id).equals(bytes))
      assert.ok(src && !matched.has(src.id))
      matched.add(src.id)
      assert.equal(row.view_angle, src.view_angle)
      assert.ok(!originals.has(row.file_id))
      const detail = await send(file(row))
      assert.ok(detail.asset_locations.some(loc => loc.asset_id === copy.id && loc.image_id === row.id))
    }
    assert.deepEqual(await details(), usage)
    if (!publish) {
      const controls = api + '/test/runtime-controls'
      await send(controls, { unavailable_media_key: 'files/' + side.file_id + '.png' })
      await openImport()
      await page.getByText('图片无法读取，不能复制').waitFor({ timeout: 5000 })
      assert.ok(await check(side).isDisabled())
      await count(3)
      for (const row of chosen) await check(row).uncheck()
      await count(0)
      await page.getByRole('textbox', { name: '名称', exact: true }).fill('仅外貌')
      const accepted = page.waitForResponse(r => r.url().endsWith('/actor/image-source') && r.request().method() === 'POST')
      await confirm.click()
      const textResult = await accepted
      assert.ok(textResult.ok(), await textResult.text())
      const textCopy = (await textResult.json()).data
      assert.equal((await send(actors + '/' + textCopy.id)).age_appearance, '青年')
      assert.deepEqual(await rows(textCopy), [])
      await send(controls, { unavailable_media_key: null })
      assert.deepEqual(await details(), usage)
    }
    assert.deepEqual(await send(tasks), before)
  }
} finally {
  await cleanup()
}
