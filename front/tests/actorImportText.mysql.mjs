import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

process.env.S05A_NO_GENERATION = '1'
const { api, studio, origin, device, cleanup } = await storyRuntime({
  prefix: 's05a2_t02-', port: 38402, apiPort: 39402, env: { CHAPTER_IDENTITY_TEST: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const project = await send(studio + '/projects', { id: crypto.randomUUID(), name: '项目乙', style: '真人都市' })
  const actors = studio + '/entities/actor'
  const fields = { hair: '黑色短发', facial_features: '左眉有痣', supplementary_info: '耳廓明显' }
  const actor = await send(actors, { id: crypto.randomUUID(), name: '江涛', ...fields })
  const endpoint = actors + '/image-source'
  const forbidden = await send(studio + '/projects', { id: crypto.randomUUID(), name: '项目甲', style: '真人都市' })
  const role = await send(studio + '/entities/character', { id: crypto.randomUUID(), project_id: project.id, name: '船长' })
  const untouched = () => Promise.all([send(studio + '/entities/character/' + role.id), send(api + '/api/v1/film/tasks')])
  const before = await untouched()
  const original = await send(actors + '/' + actor.id)
  const reject = async (data, status) => {
    const response = await page.request.post(endpoint, { data })
    assert.equal(response.status(), status, await response.text())
  }
  const hiddenProjectView = async () => {
    await send(controls, { subject: ['default', 'member'], denied_projects: [project.id] })
    const view = await Promise.all([send(actors + '/' + actor.id), send(actors)])
    await send(controls, { subject: ['default', 'admin'] })
    return view
  }
  const empty = []
  for (const [index, extra] of [{}, { hair: '　 ', tags: ['标签'] }].entries()) {
    const source = await send(actors, { id: crypto.randomUUID(), name: '空档' + index, ...extra })
    empty.push(source.name)
    await reject({ id: crypto.randomUUID(), source_id: source.id, name: source.name, project_id: project.id,
      expected_actor_fields: index ? { hair: '　 ' } : {} }, 422)
  }
  const button = name => page.getByRole('button', { name, exact: true })
  const form = page.getByRole('dialog', { name: '从资产库导入', exact: true })
  const open = async (checkEmpty = false) => {
    await button('新建').first().click()
    await page.getByRole('button', { name: /^从资产库导入/ }).click()
    if (checkEmpty) for (const name of empty) {
      await button('选择' + name).click()
      await form.getByText('请补充有效的外貌说明或档案照。').waitFor()
      assert.ok(await button('导入').isDisabled())
    }
    await form.getByRole('button', { name: '选择江涛', exact: true }).click()
    await form.getByText('导入到「项目乙」，外貌资料独立保存。').waitFor({ timeout: 5000 })
    for (const value of Object.values(fields)) await form.getByText(value, { exact: true }).waitFor()
  }
  const beforeImport = await hiddenProjectView()
  await page.goto(origin + '/projects/' + project.id + '?tab=actors')
  await open(true)
  const nameInput = form.getByRole('textbox', { name: '名称', exact: true })
  await nameInput.fill('临时名称')
  const hair = form.getByRole('checkbox', { name: '发型发色' })
  await hair.uncheck()
  await page.route(/actor\?.*q=offline/, route => route.fulfill({ status: 503, json: { detail: 'offline' } }), { times: 1 })
  const search = form.getByLabel('搜索来源资产')
  await search.fill('offline')
  await search.press('Enter')
  await button('重试来源').waitFor({ timeout: 5000 })
  assert.ok(await button('导入').isDisabled())
  await button('重试来源').click()
  await button('重试来源').waitFor({ state: 'hidden' })
  assert.equal(await nameInput.inputValue({ timeout: 3000 }), '临时名称')
  assert.equal(await hair.isChecked(), false)
  await form.getByRole('button', { name: '返回', exact: true }).click()
  await button('放弃修改并离开').click()
  await form.waitFor({ state: 'hidden' })
  const list = () => send(actors + '?project_id=' + project.id)
  assert.deepEqual((await list()).items, [])
  await page.setViewportSize({ width: 390, height: 844 })
  await open()
  assert.ok(await form.evaluate(node => node.scrollWidth <= node.clientWidth))
  const response = page.waitForResponse(r => r.url().endsWith('/actor/image-source') && r.request().method() === 'POST')
  await button('导入').click()
  const result = await response
  assert.ok(result.ok(), await result.text())
  const body = result.request().postDataJSON()
  const copy = (await result.json()).data
  await form.waitFor({ state: 'hidden' })
  await button(actor.name).waitFor()
  assert.equal(copy.source_id, actor.id)
  assert.equal(copy.project_id, project.id)
  assert.notEqual(copy.id, actor.id)
  for (const [key, value] of Object.entries(fields)) assert.equal(copy[key], value)
  assert.equal((await send(endpoint, body)).id, copy.id)
  assert.deepEqual(await send(actors + '/' + actor.id), original)
  assert.equal((await list()).items.length, 1)
  assert.deepEqual(await hiddenProjectView(), beforeImport)
  await reject({ ...body, name: '重放改名' }, 409)
  await reject({ ...body, id: crypto.randomUUID(), name: '过期', expected_actor_fields: { hair: '旧发型' } }, 409)
  const edit = async (library, name, hair) => {
    if (library) {
      await page.goto(origin + '/assets?tab=actor')
      await page.getByRole('link', { name: actor.name, exact: true }).click()
    } else await button(actor.name).click()
    await page.locator('input[value="江涛"]').waitFor()
    await page.getByRole('textbox', { name: '名称', exact: true }).fill(name)
    await page.getByRole('textbox', { name: '发型发色', exact: true }).fill(hair)
    const result = page.waitForResponse(r => r.url().includes('/entities/actor/') && r.request().method() === 'PATCH')
    await button('保存设定').click()
    const saved = await result
    assert.ok(saved.ok(), await saved.text())
  }
  await page.setViewportSize({ width: 1440, height: 900 })
  await edit(false, '江海', '寸头')
  assert.deepEqual(await send(actors + '/' + actor.id), original)
  await edit(true, '江涛本名', '卷发')
  for (const [id, name, hair] of [[copy.id, '江海', '寸头'], [actor.id, '江涛本名', '卷发']]) {
    const saved = await send(actors + '/' + id)
    assert.equal(saved.name, name)
    assert.equal(saved.hair, hair)
    await page.goto(origin + (id === copy.id ? '/projects/' + project.id + '?tab=actors' : '/assets?tab=actor'))
    await page.getByRole(id === copy.id ? 'button' : 'link', { name, exact: true }).click()
    await page.locator('input[value="' + name + '"]').waitFor()
    assert.equal(await page.getByRole('textbox', { name: '发型发色', exact: true }).inputValue(), hair)
  }
  assert.deepEqual(await untouched(), before)
  await send(controls, { subject: ['default', 'member'], denied_projects: [forbidden.id] })
  const changed = { ...body, id: crypto.randomUUID(), project_id: forbidden.id, expected_actor_fields: { hair: '卷发' } }
  await reject(changed, 403)
  await send(controls, { subject: ['default', 'reader'] })
  await reject(changed, 403)
  await send(controls, { subject: ['default', 'member'], denied_actions: ['create'] })
  await reject(changed, 403)
  await page.goto(origin + '/projects/' + project.id + '?tab=actors')
  await button('新建').first().click()
  await page.getByRole('button', { name: /^从资产库导入/ }).click()
  await form.getByText('无权访问此项目').waitFor({ timeout: 5000 })
  assert.equal(await button('选择江涛本名').count(), 0)
  assert.ok(await button('导入').isDisabled())
  await send(controls, { subject: ['default', 'admin'] })
  assert.deepEqual((await send(actors + '?project_id=' + forbidden.id)).items, [])
} finally {
  await cleanup()
}
