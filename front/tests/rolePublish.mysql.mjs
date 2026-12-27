import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

process.env.S05A_NO_GENERATION = '1'
const { api, studio, origin, device, cleanup } = await storyRuntime({
  prefix: 's05a2_t15-', port: 38415, apiPort: 39415, env: { CHAPTER_IDENTITY_TEST: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const { send } = storyboardRequests(page, api + '/test/runtime-controls')
  const project = await send(studio + '/projects', {
    id: crypto.randomUUID(), name: '选图项目', style: '真人都市',
  })
  const actors = studio + '/entities/actor'
  const roles = studio + '/entities/character'
  const createRole = (name, default_actor_id) => send(roles, {
    id: crypto.randomUUID(), name, project_id: project.id, default_actor_id, description: '角色专属要求',
  })
  const button = name => page.getByRole('button', { name, exact: true })
  const open = async role => {
    await page.goto(origin + '/projects/' + project.id + '?tab=roles')
    await button(role.name).click()
    await page.locator('input[value="' + role.name + '"]').waitFor()
  }
  const reject = async role => {
    for (const data of [{}, { name: '旧副本', expected_profile_images: [] }]) {
      const response = await page.request.post(roles + '/' + role.id + '/publish-to-library', { data })
      assert.equal(response.status(), 409, await response.text())
      assert.match(await response.text(), /项目演员/)
    }
  }
  const empty = await createRole('未定人选')
  await reject(empty)
  await open(empty)
  await page.getByRole('link', { name: '选择或新建项目演员入库' }).click()
  await button('新建').first().waitFor()
  assert.equal((await send(actors + '?project_id=' + project.id)).items.length, 0)
  assert.equal((await send(roles + '/' + empty.id)).default_actor_id, null)
  await button('新建').first().click()
  await page.getByRole('button', { name: /^填写设定/ }).click()
  await page.getByRole('textbox', { name: '名称', exact: true }).fill('新建人选')
  await page.getByRole('textbox', { name: '发型发色', exact: true }).fill('自然卷')
  const created = page.waitForResponse(r => r.url().endsWith('/entities/actor') && r.request().method() === 'POST')
  await button('保存设定').click()
  const candidate = (await (await created).json()).data
  assert.equal(candidate.project_id, project.id)
  assert.equal(candidate.hair, '自然卷')
  await page.goto(origin + '/projects/' + project.id + '?tab=actors')
  await button(candidate.name).click()
  await button('更多操作').click()
  await page.getByRole('menuitem', { name: '进入资产库' }).click()
  const published = page.waitForResponse(r => r.url().endsWith('/publish-to-library') && r.request().method() === 'POST')
  await button('确认入库').click()
  const library = (await (await published).json()).data
  const publishedActor = await send(actors + '/' + library.id)
  assert.equal(publishedActor.source_id, candidate.id)
  assert.equal(publishedActor.hair, candidate.hair)
  assert.equal((await send(actors + '/' + candidate.id)).library_copy_id, library.id)
  assert.equal((await send(roles + '/' + empty.id)).default_actor_id, null)
  for (const photos of [false, true]) {
    const name = photos ? '江涛' : '林海'
    await page.setContent('<body style="background:cyan">长期参考</body>')
    const reference = { name: 'reference.png', mimeType: 'image/png', buffer: await page.screenshot() }
    const uploaded = await page.request.post(studio + '/files/upload', { multipart: { file: reference } })
    const referenceId = (await uploaded.json()).data.id
    const local = await send(actors, { id: crypto.randomUUID(), project_id: project.id, name, hair: '黑发',
      references: [{ role: 'style', file_id: referenceId }] })
    assert.equal(local.references.length, 1)
    const role = await createRole('船长' + name, local.id)
    const path = actors + '/' + local.id
    const rolePath = roles + '/' + role.id
    const looks = rolePath + '/looks'
    const file = { name: 'costume.png', mimeType: 'image/png', buffer: await page.screenshot() }
    const staged = await page.request.post(looks + '/uploads', { multipart: { file } })
    const look = await send(looks + '/confirm-uploads', { name: '船长工装', request_id: crypto.randomUUID(),
      images: [{ upload_id: (await staged.json()).data, view_angle: 'FRONT' }] })
    const files = [looks, studio + '/files/' + referenceId, studio + '/files/' + look.images[0].file_id]
    for (const color of photos ? ['red', 'green'] : []) {
      const buffer = execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=' + color + ':s=96x64', '-frames:v', '1', '-f', 'image2pipe', '-c:v', 'png', 'pipe:1'])
      const file = { name: color + '.png', mimeType: 'image/png', buffer }
      const upload = await page.request.post(studio + '/files/upload', { multipart: { file } })
      const file_id = (await upload.json()).data.id
      files.push(studio + '/files/' + file_id)
      await send(path + '/images', { file_id, view_angle: 'FRONT' })
    }
    const originals = (await send(path + '/images')).items.filter(row => row.file_id)
    const snapshot = () => Promise.all([rolePath, path, path + '/images', actors, ...files].map(url => send(url)))
    const before = await snapshot()
    await reject(role)
    for (let attempt = 0; attempt < 2; attempt++) {
      await assert.rejects(send(path + '/publish-to-library', { name: '未核对' }), /^AssertionError.*422/)
    }
    await open(role)
    await button('从默认演员入库').click()
    const preview = async () => {
      await button('更多操作').click()
      await page.getByRole('menuitem', { name: '进入资产库' }).click()
      await page.getByText('进入资产库 · 独立副本').waitFor()
      if (photos) {
        await page.getByText('档案照可能保留角色造型，请确认所选图片适合作为库演员档案照。').waitFor({ timeout: 5000 })
        await page.getByRole('checkbox', { name: '复制档案照 ' + originals[0].id }).uncheck()
      }
    }
    await preview()
    await button('返回对象').click()
    await button('更多操作').waitFor()
    assert.deepEqual(await snapshot(), before)
    await preview()
    if (photos) {
      const primary = originals.find(row => row.is_primary)
      const other = originals.find(row => !row.is_primary)
      await send(path + '/images/' + other.id, {
        is_primary: true, expected_choice: { file_id: other.file_id, view_angle: other.view_angle, primary: primary.id },
      }, 'PATCH')
      const stale = page.waitForResponse(r => r.url().endsWith('/publish-to-library') && r.request().method() === 'POST')
      await button('确认入库').click()
      assert.equal((await stale).status(), 409)
      await page.getByText(/请重新核对/).first().waitFor()
      assert.equal((await send(path)).library_copy_id, null)
      assert.deepEqual(await send(actors), before[3])
      assert.equal(await page.getByRole('checkbox', { name: '复制档案照 ' + originals[0].id }).isChecked(), false)
    }
    const response = page.waitForResponse(r => r.url().endsWith(new URL(path).pathname + '/publish-to-library') && r.request().method() === 'POST')
    await button('确认入库').click()
    const result = await response
    assert.equal(result.status(), 201, await result.text())
    const target = actors + '/' + (await result.json()).data.id
    const copy = await send(target)
    assert.equal((await send(path)).library_copy_id, copy.id)
    assert.equal(copy.source_id, local.id)
    assert.equal(copy.source_kind, 'actor')
    assert.equal(copy.hair, '黑发')
    assert.deepEqual(copy.references, [])
    assert.doesNotMatch(JSON.stringify(copy), /角色专属要求/)
    const rows = (await send(target + '/images')).items.filter(row => row.file_id)
    assert.equal(rows.length, photos ? 1 : 0)
    if (photos) {
      const row = rows[0]
      assert.ok(row.is_primary && row.is_view_default && row.view_angle === 'FRONT')
      assert.ok(!originals.some(item => item.file_id === row.file_id))
      const bytes = async id => (await page.request.get(studio + '/files/' + id + '/download')).body()
      assert.deepEqual(await bytes(row.file_id), await bytes(originals[1].file_id))
    }
    console.log(name, local.id, copy.id, originals.map(row => row.id), rows.map(row => row.id))
    const after = await snapshot()
    assert.deepEqual(after[0], before[0])
    assert.deepEqual(after.slice(4), before.slice(4))
    await reject(role)
    assert.deepEqual(await snapshot(), after)
    assert.deepEqual(await send(target), copy)
  }
} finally {
  await cleanup()
}
