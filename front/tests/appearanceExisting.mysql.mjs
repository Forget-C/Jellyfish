// 样本 G：从文件选择一张已归档图片，核对原位置、正式使用与跨范围保护。
import { recordEvidence } from './appearance-evidence.mjs'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await storyRuntime({
  prefix: 's05a3_t08-', port: 28308, apiPort: 29308,
  env: { PORTRAIT_BROWSER_FIXTURE: '1', CHAPTER_IDENTITY_TEST: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const project = await send(studio + '/projects', { id: crypto.randomUUID(), name: '潮汐', style: '真人都市' })
  const button = name => page.getByRole('button', { name, exact: true })
  const actors = studio + '/entities/actor'
  const create = actors + '/image-source'
  const roles = studio + '/entities/character'
  const role = await send(roles, { id: crypto.randomUUID(), name: '林渡', project_id: project.id })
  for (const id of [null, project.id]) {
    const library = await send(actors)
    const enter = () => page.goto(origin + (id ? '/projects/' + id + '?tab=actors' : '/assets?tab=actor'))
    const choose = async name => {
      await enter()
      await button(id ? '新建' : '新建演员').first().click()
      await page.getByRole('button', { name }).click({ timeout: 5000 })
    }
    await choose(/^填写设定/)
    await page.getByRole('textbox', { name: '名称', exact: true }).fill('拟定')
    assert.equal(await button('生成候选').count(), 0)
    await button('生成图片').click()
    await button('生成候选').waitFor({ timeout: 4000 })
    assert.deepEqual((await send(actors + (id ? '?project_id=' + id : ''))).items, [])
    assert.deepEqual((await send(controls)).media_calls, [])
    await choose(/^上传图片/)
    await page.getByRole('textbox', { name: '名称', exact: true }).fill('原档案')
    assert.ok(await button('创建').isDisabled())
    const picture = {
      name: id ? 'project.png' : 'library.png', mimeType: 'image/png',
      buffer: execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=' + (id ? 'red' : 'blue') + ':s=96x64', '-frames:v', '1', '-f', 'image2pipe', '-c:v', 'png', 'pipe:1']),
    }
    const uploaded = page.waitForResponse(r => r.url().includes('/files/upload'))
    await page.locator('.resource-upload-form input[type=file]').setInputFiles(picture)
    const { data: file } = await (await uploaded).json()
    await page.getByText('已上传 1 / 1 张').waitFor()
    const saved = page.waitForResponse(r => r.url().endsWith('/actor/image-source'))
    await button('创建').click()
    const { data: source } = await (await saved).json()
    const path = studio + '/files/' + file.id
    const initial = await send(path)
    assert.equal(initial.asset_locations[0].asset_id, source.id)
    const attempt = async (project_id, file_id) => page.request.post(create, {
      data: { id: crypto.randomUUID(), name: '非法建档', project_id, images: [{ file_id, view_angle: 'FRONT' }] },
    })
    assert.equal((await attempt(id, crypto.randomUUID().replaceAll('-', ''))).status(), 404)
    const invalid = await page.request.post(studio + '/files/upload', { multipart: {
      file: { ...picture, buffer: Buffer.from('invalid') }, ...(id && { project_id: id }),
    } })
    const bad = (await invalid.json()).data
    assert.ok(bad?.id, await invalid.text())
    assert.equal((await attempt(id, bad.id)).status(), 422)
    await send(controls, id ? { subject: ['default', 'admin'], denied_projects: [id] } : { subject: ['default', 'artist'] })
    assert.equal((await attempt(id, file.id)).status(), 403)
    await send(controls, { subject: ['default', 'admin'] })
    const crossed = await attempt(id ? null : project.id, file.id)
    assert.equal(crossed.status(), 403, await crossed.text())
    await choose(/^从已有文件选择/)
    const pick = () => page.locator('.file-library-image-picker button:has(img[src*="' + file.id + '"])').click({ timeout: 4000 })
    await pick()
    await page.getByText(file.id, { exact: true }).waitFor()
    await page.getByText('图片可能保留角色造型，请确认适合作为演员档案照。').waitFor()
    await button('取消选择').click()
    assert.deepEqual((await send(path)).asset_locations, initial.asset_locations)
    await pick()
    await page.getByRole('textbox', { name: '演员姓名' }).fill('江涛')
    for (const exit of [
      () => page.keyboard.press('Escape'),
      () => page.getByRole('dialog').getByRole('button', { name: '返回' }).click(),
      () => page.locator('.resource-editor-outside').last().click({ position: { x: 10, y: 100 } }),
    ]) {
      await exit()
      await button('继续编辑').click({ timeout: 3500 })
      assert.equal(await page.getByRole('textbox', { name: '演员姓名' }).inputValue(), '江涛')
    }
    await page.keyboard.press('Escape')
    await button('放弃修改').click()
    assert.deepEqual((await send(path)).asset_locations, initial.asset_locations)
    await choose(/^从已有文件选择/)
    await pick()
    await page.getByRole('textbox', { name: '演员姓名' }).fill('江涛')
    if (id) {
      await page.getByRole('combobox', { name: '档案照视角' }).click()
      await page.locator('.ant-select-item-option').getByText('侧面', { exact: true }).click()
    }
    const confirmation = page.waitForResponse(r => r.url().endsWith('/actor/image-source'))
    await button('确认创建演员').click()
    const response = await confirmation
    assert.equal(response.status(), 201, await response.text())
    const { data: actor } = await response.json()
    await enter()
    await page.getByRole(id ? 'button' : 'link', { name: '江涛', exact: true }).click()
    await page.locator('input[value="江涛"]').waitFor()
    const detail = await send(actors + '/' + actor.id)
    assert.equal(detail.project_id ?? null, id)
    assert.equal(detail.name, '江涛')
    assert.ok(!detail.supplementary_info && !detail.description)
    const members = (await send(actors + '/' + actor.id + '/images')).items
    assert.equal(members.length, 1)
    const [member] = members
    assert.equal(member.view_angle, id ? 'LEFT' : 'UNKNOWN')
    assert.equal(member.file_id, file.id)
    assert.equal(member.is_primary, true)
    assert.equal(member.is_view_default, !!id)
    const current = await send(path)
    assert.equal(current.usage_count, initial.usage_count + 1)
    assert.deepEqual(current.asset_locations.map(item => item.asset_id).sort(), [source.id, actor.id].sort())
    assert.deepEqual(await (await page.request.get(path + '/download')).body(), picture.buffer)
    assert.equal((await page.request.delete(path)).status(), 409)
    assert.equal((await send(roles + '/' + role.id)).default_actor_id, null)
    if (id) assert.deepEqual(await send(actors), library)
    recordEvidence({ id, source: source.id, actor: actor.id, file: file.id, member: member.id, uses: current.usage_count })
  }
  const { calls, media_calls } = await send(controls)
  assert.deepEqual([calls, media_calls], [[], []])
} finally {
  await cleanup()
}
