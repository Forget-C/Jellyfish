import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

process.env.S05A_NO_GENERATION = '1'
const { api, studio, origin, device, cleanup } = await storyRuntime({
  prefix: 's05a2_t17-', port: 38417, apiPort: 39417, env: { CANVAS_TEST_LEGACY_ACTOR: 'reuse' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  page.setDefaultTimeout(15000)
  const { send } = storyboardRequests(page, api + '/test/runtime-controls')
  const tasks = api + '/api/v1/film/tasks'
  const before = await send(tasks)
  const { id: project_id } = await send(studio + '/projects', {
    id: crypto.randomUUID(), name: '旧档复用', style: '真人都市',
  })
  const roles = studio + '/entities/character'
  await send(roles, { id: 'legacy-role', project_id, name: '林渡', description: '青年' })
  const role = roles + '/legacy-role'
  const actors = studio + '/entities/actor'
  const project = origin + '/projects/' + project_id + '?tab=actors'
  const button = name => page.getByRole('button', { name, exact: true })
  const hair = page.getByRole('textbox', { name: '发型发色', exact: true })
  const save = async path => {
    const saved = page.waitForResponse(r => new URL(r.url()).pathname === new URL(path).pathname && r.request().method() === 'PATCH')
    await button('保存设定').click()
    const result = await saved
    assert.ok(result.ok(), await result.text())
  }
  const open = async name => {
    await page.goto(origin + '/assets?tab=actor')
    await page.getByRole('link', { name, exact: true }).click()
    await page.locator('input[value="' + name + '"]').waitFor()
  }
  for (const kind of ['pending', 'converted', 'active']) {
    const source_id = 'legacy-' + kind
    const path = actors + '/' + source_id
    const active = kind === 'active'
    const source = await send(path)
    // 合成旧档没有角色反向入库记录，不能仅凭同号重建的角色公开旧编号。
    assert.equal(source.source_character_id, null)
    assert.equal(source.source_id, null)
    assert.equal(source.source_kind, 'character')
    if (!active) assert.equal(source.description, '')
    assert.equal(source.details_editable, active)
    if (kind === 'pending') {
      assert.equal(source.hair, '旧黑发')
      const result = await page.request.post(actors + '/image-source', { data: {
        id: crypto.randomUUID(), project_id, name: '强行复制', source_id, expected_actor_fields: { hair: source.hair },
      } })
      assert.equal(result.status(), 422, await result.text())
      assert.deepEqual((await send(actors + '?project_id=' + project_id)).items, [])
    }
    await page.setContent('<body style="background:' + (active ? 'blue' : kind === 'pending' ? 'orange' : 'green') + '"></body>')
    const buffer = await page.screenshot({ clip: { x: 0, y: 0, width: 120, height: 80 } })
    const upload = await page.request.post(studio + '/files/upload', { multipart: {
      file: { name: kind + '.png', mimeType: 'image/png', buffer },
    } })
    const file_id = (await upload.json()).data.id
    const photo = await send(path + '/images', { file_id, view_angle: 'FRONT', is_primary: true })
    const original = await send(path)
    const direct = async () => (await send(actors + '?project_id=' + project_id + '&imported_actor_id=' + source_id)).items.map(item => item.id)
    assert.deepEqual(await direct(), [])
    await open(source.name)
    await page.getByText(active ? '从角色转化' : '从角色转化 · 详情只读', { exact: true }).waitFor()
    await page.goto(project)
    await button('新建').first().click()
    await page.getByRole('button', { name: /^从资产库导入/ }).click()
    await button('选择' + source.name).click()
    await page.getByAltText('来源图片 ' + photo.id).evaluate(img => img.decode())
    if (active) await page.getByRole('checkbox', { name: '外观年龄' }).uncheck()
    else assert.equal(await page.getByText('旧黑发', { exact: true }).count(), 0)
    const response = page.waitForResponse(r => r.url().endsWith('/actor/image-source') && r.request().method() === 'POST')
    await button('导入').click()
    const result = await response
    assert.ok(result.ok(), await result.text())
    assert.deepEqual(result.request().postDataJSON().expected_actor_fields, active ? { hair: '银发' } : {})
    const target = actors + '/' + (await result.json()).data.id
    const copy = await send(target)
    assert.equal(copy.source_id, source_id)
    assert.equal(copy.source_kind, 'actor')
    assert.deepEqual(await direct(), [copy.id])
    assert.ok(!copy.source_character_id && !copy.age_appearance)
    assert.equal(copy.hair, active ? '银发' : null)
    const photos = (await send(target + '/images')).items.filter(item => item.file_id)
    assert.equal(photos.length, 1)
    const [member] = photos
    assert.notEqual(member.file_id, file_id)
    assert.notEqual(member.id, photo.id)
    assert.deepEqual(await (await page.request.get(studio + '/files/' + member.file_id + '/download')).body(), buffer)
    await page.goto(project)
    await button(source.name).click()
    assert.equal(copy.details_editable, true)
    await hair.fill('新短发')
    await save(target)
    assert.equal((await send(target)).hair, '新短发')
    await send(role, { description: kind, expected_settings: { description: (await send(role)).description } }, 'PATCH')
    assert.equal((await send(role)).default_actor_id, null)
    assert.deepEqual(await send(path), original)
    const unrelated = await page.request.post(target + '/update-library-copy', { data: {
      request_id: crypto.randomUUID(), target_id: 'legacy-' + (active ? 'converted' : 'active'),
      expected_source: { hair: '新短发' }, expected_target: { hair: null }, values: { hair: '新短发' },
    } })
    assert.equal(unrelated.status(), 409, await unrelated.text())
    assert.match(await unrelated.text(), /直接关联/)
    assert.equal((await send(role)).default_actor_id, null)
    console.log(kind, source_id, copy.id, photo.id, file_id, member.id, member.file_id)
    if (kind === 'pending') {
      await open(source.name)
      await button('编辑详情').click()
      await button('继续编辑').click()
      await save(path)
      assert.equal((await send(path)).details_editable, true)
      assert.equal((await send(path)).hair, '旧黑发')
      assert.equal((await send(target)).hair, '新短发')
    }
  }
  assert.deepEqual(await send(tasks), before)
} finally { await cleanup() }
