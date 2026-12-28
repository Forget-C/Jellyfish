import { recordLookTrace } from './recordLookTrace.mjs'
import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

process.env.S05A_NO_GENERATION = '1'
const { api, studio, origin, device: newDevice, cleanup, output } = await storyRuntime({
  prefix: 's05a2_t03-', port: 38403, apiPort: 39403, env: { CHAPTER_IDENTITY_TEST: '1' },
})
const { device, log, tasks } = recordLookTrace(newDevice, output, true)
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const project = await send(studio + '/projects', { id: crypto.randomUUID(), name: '项目乙', style: '真人都市' })
  const other = await send(studio + '/projects', { id: crypto.randomUUID(), name: '项目甲', style: '真人都市' })
  const actors = studio + '/entities/actor'
  for (const project_id of [project.id, null]) {
    await page.setContent('<body style="background:cyan">发型参考</body>')
    const file = { name: 'hair.png', mimeType: 'image/png', buffer: await page.screenshot() }
    const upload = await page.request.post(studio + '/files/upload', { multipart: { file } })
    assert.ok(upload.ok(), await upload.text())
    const references = [{ role: 'style', file_id: (await upload.json()).data.id }]
    const source = await send(actors, { references, id: crypto.randomUUID(), project_id, name: '江涛', tags: ['原'], hair: '黑发' })
    assert.equal(source.references.length, 1)
    const observe = [actors + '/' + source.id, api + '/api/v1/film/tasks']
    if (project_id) {
      const roles = studio + '/entities/character'
      const role = await send(roles, { id: crypto.randomUUID(), name: '船长', project_id, default_actor_id: source.id })
      const url = roles + '/' + role.id
      const looks = url + '/looks'
      await page.setContent('<body style="background:gold">船长定妆</body>')
      const file = { name: 'costume.png', mimeType: 'image/png', buffer: await page.screenshot() }
      const upload = await page.request.post(looks + '/uploads', { multipart: { file } })
      assert.ok(upload.ok(), await upload.text())
      const look = await send(looks + '/confirm-uploads', { name: '工装', request_id: crypto.randomUUID(),
        images: [{ upload_id: (await upload.json()).data, view_angle: 'FRONT' }] })
      await send(looks + '/' + look.id + '/images/' + look.images[0].id + '/actor', { actor_id: source.id }, 'PUT')
      observe.push(url, looks)
    } else await page.setViewportSize({ width: 390, height: 844 })
    const snapshot = () => Promise.all(observe.map(url => send(url)))
    const before = await snapshot()
    const endpoint = actors + '/' + source.id + '/derive'
    const list = actors + (project_id ? '?project_id=' + project_id : '')
    const open = async name => {
      await page.goto(origin + (project_id ? '/projects/' + project.id + '?tab=actors' : '/assets?tab=actor'))
      await page.getByRole(project_id ? 'button' : 'link', { name, exact: true }).click()
      await page.locator('input[value="' + name + '"]').waitFor()
    }
    await open(source.name)
    const form = page.getByRole('dialog', { name: '衍生演员', exact: true })
    const start = async () => {
      await page.getByRole('button', { name: '更多操作' }).click({ timeout: 5000 })
      await page.getByRole('menuitem', { name: '衍生演员' }).click({ timeout: 3000 })
      await form.waitFor()
      assert.ok(await form.evaluate(node => node.scrollWidth <= node.clientWidth))
    }
    await start()
    await form.getByRole('button', { name: '查看同名演员' }).click()
    await form.getByText(source.id, { exact: true }).waitFor()
    assert.equal(await form.getByRole('textbox', { name: '名称', exact: true }).inputValue(), '江涛（2）')
    await form.getByRole('button', { name: '返回' }).click()
    await form.waitFor({ state: 'hidden' })
    assert.equal((await send(list)).items.length, 1)
    await start()
    await form.getByRole('textbox', { name: '名称', exact: true }).fill('江海')
    const hair = form.getByRole('textbox', { name: '发型发色', exact: true })
    assert.equal(await hair.inputValue(), '黑发')
    await hair.fill('白发')
    const tags = form.getByRole('combobox', { name: '标签' })
    await tags.fill('新')
    await tags.press('Enter')
    await tags.press('Escape')
    await form.getByRole('combobox', { name: '视觉风格' }).click()
    await page.locator('.ant-select-item-option-content').filter({ hasText: /^动漫$/ }).click()
    const response = page.waitForResponse(r => r.url().endsWith('/derive') && r.request().method() === 'POST')
    await form.getByRole('button', { name: '确认衍生' }).click()
    const result = await response
    assert.ok(result.ok(), await result.text())
    const body = result.request().postDataJSON()
    const copy = (await result.json()).data
    assert.deepEqual(copy.tags, ['原', '新'])
    assert.equal(copy.visual_style, '动漫')
    await form.waitFor({ state: 'hidden' })
    await open(copy.name)
    await page.getByText('衍生自「江涛」', { exact: true }).waitFor({ timeout: 5000 })
    assert.equal(copy.derived_from_id, source.id)
    assert.equal(copy.project_id, project_id)
    assert.equal(copy.hair, '白发')
    assert.equal(copy.source_id, null)
    assert.deepEqual(copy.references, [])
    if (project_id) await page.getByText('暂无出演角色').waitFor()
    assert.deepEqual(await snapshot(), before)
    assert.equal(copy.library_copy_id, null)
    const update = (actor, hair) => send(actors + '/' + actor.id, { hair, expected_settings: { hair: actor.hair } }, 'PATCH')
    const saved = await update(copy, '短发')
    assert.equal(saved.derived_from_name, '江涛')
    await update(source, '长发')
    assert.equal((await send(actors + '/' + source.id)).hair, '长发')
    assert.equal((await send(endpoint, body)).hair, '短发')
    assert.equal((await send(actors + '/' + copy.id)).hair, '短发')
    assert.equal((await send(list)).items.length, 2)
    const fresh = { ...body, id: crypto.randomUUID(), name: '新名' }
    const reject = async (data, status) => {
      const result = await page.request.post(endpoint, { data })
      assert.equal(result.status(), status, await result.text())
    }
    await reject({ ...body, name: '重放' }, 409)
    await reject({ ...fresh, project_id: other.id }, 404)
    await reject({ ...fresh, references: [] }, 422)
    await reject({ ...fresh, name: '  ' }, 422)
    const third = await send(actors + '/' + copy.id + '/derive', fresh)
    assert.equal(third.derived_from_id, copy.id)
    assert.equal(third.source_id, null)
    assert.equal(third.library_copy_id, null)
    for (const action of project_id ? ['create', 'read'] : ['create']) {
      await send(controls, { subject: ['default', 'member'], denied_actions: [action] })
      await reject({ ...fresh, id: crypto.randomUUID(), name: '无权' }, 403)
    }
    await send(controls, { subject: ['default', 'admin'] })
    assert.equal((await send(list)).items.length, 3)
  }
} catch (error) {
  log(['exception', error.stack])
  throw error
} finally {
  try { await Promise.all(tasks) } finally { await cleanup() }
}
