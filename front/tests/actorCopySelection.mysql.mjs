import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

process.env.S05A_NO_GENERATION = '1'
const { api, studio, origin, device, cleanup } = await storyRuntime({
  prefix: 's05a2_t09-', port: 38409, apiPort: 39409, env: { CHAPTER_IDENTITY_TEST: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const { send } = storyboardRequests(page, api + '/test/runtime-controls')
  const project = await send(studio + '/projects', {
    id: crypto.randomUUID(), name: '选图项目', style: '真人都市',
  })
  const actors = studio + '/entities/actor'
  for (const [publish, adjust] of [[true, false], [false, false], [true, true], [false, true]]) {
    const name = (publish ? '甲演员' : '乙演员') + (adjust ? '调整' : '保留')
    const create = project_id => send(actors, { id: crypto.randomUUID(), name, project_id, age_appearance: publish && !adjust ? undefined : '青年' })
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
    const add = async (color, label, actor = local) => {
      await reopen(actor)
      const buffer = execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=' + color + ':s=96x64', '-frames:v', '1', '-f', 'image2pipe', '-c:v', 'png', 'pipe:1'])
      const chooser = page.waitForEvent('filechooser')
      await button('上传档案照').click()
      await (await chooser).setFiles({ name: '绝密任务' + color + '.png', mimeType: 'image/png', buffer })
      const dialog = page.getByRole('dialog').filter({ has: button('确认加入档案') }).last()
      await dialog.getByText('文件已归档，待确认加入演员档案').waitFor()
      if (label) await dialog.getByText(label, { exact: true }).click()
      const confirmed = page.waitForResponse(r => r.url().endsWith('/images') && r.request().method() === 'POST')
      await button('确认加入档案').click()
      const response = await confirmed
      assert.ok(response.ok(), await response.text())
      const { data } = await response.json()
      await dialog.waitFor({ state: 'hidden' })
      originals.set(data.file_id, buffer)
      console.log(color, data.id, data.file_id, data.view_angle)
      return data
    }
    const controls = api + '/test/runtime-controls'
    const file = row => studio + '/files/' + row.file_id
    let foreign
    if (adjust) {
      await send(controls, { subject: ['other', 'admin'] })
      const actor = await create(null)
      const photo = await add('purple', '正面', actor)
      foreign = { actor, photo, detail: await send(file(photo)) }
      await send(controls, { subject: ['default', 'admin'] })
      assert.equal((await page.request.get(images(actor))).status(), 404)
      assert.equal((await page.request.get(file(photo) + '/download')).status(), 404)
      assert.ok(!(await send(actors)).items.some(item => item.id === actor.id))
    }
    const front = await add('red', '正面')
    const other = await add('green', '正面')
    const side = await add('blue', '侧面')
    const unknown = await add('yellow')
    assert.equal(unknown.view_angle, 'UNKNOWN')
    const split = publish !== adjust
    if (split) {
      const update = await page.request.patch(images(local) + '/' + other.id, { data: {
        is_primary: true, expected_choice: { file_id: other.file_id, view_angle: other.view_angle, primary: front.id },
      } })
      assert.equal(update.status(), 200, await update.text())
    }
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
    const primary = row => page.getByRole('radio', { name: '副本主图 ' + row.id, exact: true })
    const angle = row => page.getByRole('radio', { name: '副本视角默认 ' + row.id, exact: true })
    assert.ok(await primary(split ? other : front).isChecked({ timeout: 3000 }))
    assert.ok(await angle(front).isChecked())
    assert.ok(await angle(side).isChecked())
    assert.equal(await angle(unknown).count(), 0)
    for (const row of sources) {
      assert.ok(await check(row).isChecked())
      await check(row).uncheck()
    }
    await count(0)
    if (local.age_appearance) {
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
    if (publish && adjust) {
      await check(other).check()
      await count(1)
      await button('返回编辑').click()
      assert.equal((await send(actors + '/' + local.id)).library_copy_id, null)
      assert.deepEqual(await rows(local), sources)
      await button('更多操作').click()
      await page.getByRole('menuitem', { name: '进入资产库' }).click()
      await count(4)
      await check(side).uncheck()
    }
    const chosen = [front, other, unknown]
    for (const row of chosen) await check(row).check()
    assert.ok(!await check(side).isChecked())
    await count(3)
    if (adjust) {
      assert.equal(await check(foreign.photo).count(), 0)
      await check(front).uncheck()
      assert.ok(await primary(other).isChecked() && await angle(other).isChecked())
      assert.ok(await primary(front).isDisabled() && await angle(front).isDisabled())
      await check(front).check()
      await primary(unknown).check()
      assert.ok(await angle(front).isChecked())
      await angle(other).check()
      assert.ok(await primary(unknown).isChecked())
      const url = actors + (publish ? '/' + local.id + '/publish-to-library' : '/image-source')
      const snapshot = sources.filter(row => row.id !== side.id).map(({ id, file_id, view_angle, is_primary, is_view_default }) => ({
        id, file_id, view_angle, is_primary, is_view_default, copy_primary: id === unknown.id, copy_view_default: id === other.id,
      }))
      for (const [changes, status] of [
        [{ id: side.id }, 409], [{ id: foreign.photo.id }, 409],
        [{ id: foreign.photo.id, file_id: foreign.photo.file_id }, 409], [{ view_angle: 'LEFT' }, 409],
        [{ copy_primary: true }, 422], [{ copy_view_default: true }, 422],
      ]) {
        const data = { name, expected_actor_fields: {}, expected_profile_images: snapshot.map(row => row.id === front.id ? { ...row, ...changes } : row) }
        if (!publish) Object.assign(data, { id: crypto.randomUUID(), project_id: project.id, source_id: local.id })
        const denied = await page.request.post(url, { data })
        assert.equal(denied.status(), status, await denied.text())
      }
      assert.deepEqual(await rows(local), sources)
      assert.deepEqual(await details(), usage)
      await check(side).check()
      chosen.push(side)
      assert.ok(await angle(side).isChecked() && await angle(other).isChecked() && await primary(unknown).isChecked())
    }
    const response = page.waitForResponse(r => r.url().endsWith(publish ? '/publish-to-library' : '/actor/image-source') && r.request().method() === 'POST')
    await confirm.click()
    const result = await response
    assert.ok(result.ok(), await result.text())
    const copy = (await result.json()).data
    assert.equal(copy.project_id, publish ? null : project.id)
    if (publish) {
      assert.equal((await send(actors + '/' + copy.id)).age_appearance, local.age_appearance)
      await reopen(local)
      await page.getByRole('link', { name: '查看库中资产' }).waitFor()
      assert.equal((await send(actors + '/' + local.id)).library_copy_id, copy.id)
      for (const row of sources) {
        const original = await page.request.get(file(row) + '/download')
        assert.ok(original.ok())
        assert.deepEqual(await original.body(), originals.get(row.file_id))
      }
    }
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
      assert.equal(row.is_primary, src.id === (adjust ? unknown : split ? other : front).id)
      assert.equal(row.is_view_default, src.id === side.id || src.id === (adjust ? other : front).id)
      console.log(name, src.id, row.id, row.file_id, row.is_primary, row.is_view_default)
      assert.ok(!originals.has(row.file_id))
      const detail = await send(file(row))
      assert.ok(detail.asset_locations.some(loc => loc.asset_id === copy.id && loc.image_id === row.id))
    }
    assert.deepEqual(await details(), usage)
    assert.deepEqual(await rows(local), sources)
    if (!publish && !adjust) {
      let release
      const delay = new Promise(resolve => { release = resolve })
      await page.route('**/files/' + side.file_id + '/download*', async route => {
        await delay
        await route.abort()
      })
      await openImport()
      await button('再次导入').click()
      await primary(side).check()
      release()
      await page.getByText('图片无法读取，不能复制').waitFor({ timeout: 5000 })
      assert.ok(await check(side).isChecked())
      assert.ok(await primary(side).isChecked())
      assert.ok(await confirm.isDisabled())
      await check(side).uncheck()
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
    if (foreign) {
      await send(controls, { subject: ['other', 'admin'] })
      assert.deepEqual(await send(file(foreign.photo)), foreign.detail)
      assert.deepEqual((await rows(foreign.actor)).map(row => row.id), [foreign.photo.id])
      await send(controls, { subject: ['default', 'admin'] })
    }
    assert.deepEqual(await send(tasks), before)
  }
} finally {
  await cleanup()
}
