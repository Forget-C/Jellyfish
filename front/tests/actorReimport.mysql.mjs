import { recordLookTrace } from './recordLookTrace.mjs'
import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

process.env.S05A_NO_GENERATION = '1'
const { api, studio, origin, device: newDevice, cleanup, output } = await storyRuntime({
  prefix: 's05a2_t11-', port: 38411, apiPort: 39411, env: { CHAPTER_IDENTITY_TEST: '1' },
})
const { device, log, tasks } = recordLookTrace(newDevice, output, true)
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
  const draft = { id: crypto.randomUUID(), name: '旧副本', source_id: actor.id, project_id: project.id, expected_actor_fields: fields }
  const first = await send(endpoint, draft)
  const other = await send(endpoint, { ...draft, id: crypto.randomUUID(), project_id: forbidden.id, name: '私有副本' })
  const unrelated = await send(actors, { id: crypto.randomUUID(), project_id: project.id, name: actor.name })
  const copies = id => actors + '?project_id=' + id + '&imported_actor_id=' + actor.id
  await send(controls, { subject: ['default', 'member'], denied_projects: [forbidden.id] })
  const found = await send(copies(project.id))
  assert.equal(found.pagination.total, 1)
  assert.deepEqual(found.items.map(row => row.id), [first.id])
  const denied = await page.request.get(copies(forbidden.id))
  assert.equal(denied.status(), 403)
  for (const key of [other.name, other.id, 'total']) assert.ok(!(await denied.text()).includes(key))
  const hiddenName = await page.request.get(actors + '/name/suggestion?project_id=' + forbidden.id + '&name=' + encodeURIComponent(other.name))
  assert.equal(hiddenName.status(), 403)
  for (const key of [other.name, other.id, 'suggestion']) assert.ok(!(await hiddenName.text()).includes(key))
  const reject = async (data, status) => {
    const response = await page.request.post(endpoint, { data })
    assert.equal(response.status(), status, await response.text())
  }
  await reject({ ...draft, id: crypto.randomUUID(), name: '未确认' }, 409)
  await reject({ ...draft, id: crypto.randomUUID(), name: '非布尔值', reimport_actor: 'true' }, 422)
  assert.equal((await page.request.get(actors + '?imported_actor_id=' + actor.id)).status(), 422)
  const button = name => page.getByRole('button', { name, exact: true })
  const form = page.getByRole('dialog', { name: '从资产库导入', exact: true })
  const open = async (name = '旧副本') => {
    await button('新建').first().click()
    await page.getByRole('button', { name: /^从资产库导入/ }).click()
    await button('选择江涛').click()
    await form.getByRole('radio', { name: '复用' + name }).waitFor({ timeout: 5000 })
    assert.ok(await button('导入').isDisabled())
    assert.ok(!(await form.innerText()).includes(other.name))
  }
  const url = origin + '/projects/' + project.id + '?tab=actors'
  await page.goto(url)
  await open()
  await button('查看已有演员').click()
  await form.getByText('黑色短发', { exact: true }).first().waitFor()
  await form.getByRole('button', { name: '返回', exact: true }).click()
  await button('放弃修改并离开').click()
  await form.waitFor({ state: 'hidden' })
  assert.equal((await send(copies(project.id))).pagination.total, 1)
  await page.setViewportSize({ width: 390, height: 844 })
  await open()
  await button('再次导入').click()
  await form.getByRole('button', { name: '查看同名演员' }).waitFor()
  assert.equal(await form.getByRole('textbox', { name: '名称', exact: true }).inputValue(), '江涛（2）')
  await form.getByRole('textbox', { name: '名称', exact: true }).fill('新副本')
  const response = page.waitForResponse(r => r.url().endsWith('/actor/image-source') && r.request().method() === 'POST')
  await button('导入').click()
  const result = await response
  assert.ok(result.ok(), await result.text())
  const body = result.request().postDataJSON()
  const second = (await result.json()).data
  assert.notEqual(first.id, second.id)
  await form.waitFor({ state: 'hidden' })
  await page.setViewportSize({ width: 1440, height: 900 })
  for (const [copy, name, hair] of [[first, '甲版', '短发'], [second, '乙版', '长发']]) {
    await page.goto(url)
    await button(copy.name).click()
    await page.locator('input[value="' + copy.name + '"]').waitFor()
    await page.getByRole('textbox', { name: '名称', exact: true }).fill(name)
    await page.getByRole('textbox', { name: '发型发色', exact: true }).fill(hair)
    const saved = page.waitForResponse(r => r.url().includes('/entities/actor/') && r.request().method() === 'PATCH')
    await button('保存设定').click()
    assert.ok((await saved).ok())
  }
  assert.equal((await send(endpoint, body)).id, second.id)
  await reject({ ...body, name: '更改请求' }, 409)
  const final = await send(copies(project.id))
  assert.equal(final.pagination.total, 2)
  assert.deepEqual(final.items.map(row => [row.id, row.name, row.hair, row.source_id]).sort(), [
    [first.id, '甲版', '短发', actor.id], [second.id, '乙版', '长发', actor.id],
  ].sort())
  assert.equal((await send(actors + '/' + unrelated.id)).name, actor.name)
  await page.goto(url)
  await open('甲版')
  await form.getByRole('radio', { name: '复用乙版' }).check()
  await button('查看项目演员').click()
  await form.waitFor({ state: 'hidden' })
  assert.deepEqual(await send(copies(project.id)), final)
} catch (error) {
  log(['exception', error.stack])
  throw error
} finally {
  try { await Promise.all(tasks) } finally { await cleanup() }
}
