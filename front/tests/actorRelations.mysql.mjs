import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

process.env.S05A_NO_GENERATION = '1'
const { api, studio, origin, device, cleanup } = await storyRuntime({
  prefix: 's05a2_t12-', port: 38412, apiPort: 39412, env: { CHAPTER_IDENTITY_TEST: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const project = await send(studio + '/projects', { id: crypto.randomUUID(), name: '项目乙', style: '真人都市' })
  const actors = studio + '/entities/actor'
  const tasks = api + '/api/v1/film/tasks'
  const before = await send(tasks)
  const project_id = project.id
  const fields = { hair: '黑发' }
  const source = await send(actors, { id: crypto.randomUUID(), name: '江涛', ...fields })
  const local = await send(actors, { id: crypto.randomUUID(), project_id, name: source.name, ...fields })
  const imported = await send(actors + '/image-source', { id: crypto.randomUUID(), project_id,
    name: '青年江涛', source_id: source.id, expected_actor_fields: fields })
  const button = name => page.getByRole('button', { name, exact: true })
  const menu = name => page.getByRole('menuitem', { name, exact: true })
  const open = async actor => {
    await page.goto(origin + (actor.project_id ? '/projects/' + project_id + '?tab=actors' : '/assets?tab=actor'))
    await page.getByRole(actor.project_id ? 'button' : 'link', { name: actor.name, exact: true }).click()
    await page.locator('input[value="' + actor.name + '"]').waitFor()
    await button('更多操作').click()
  }
  const inspect = async (label, actor) => {
    await menu(label).click({ timeout: 3000 })
    const dialog = page.getByRole('dialog', { name: label, exact: true })
    await dialog.getByText(actor.name, { exact: true }).waitFor({ timeout: 5000 })
    await dialog.getByText('黑发', { exact: true }).waitFor()
    await dialog.getByRole('button', { name: '返回' }).click()
    await dialog.waitFor({ state: 'hidden' })
  }
  await open(local)
  assert.equal(await menu('查看导入来源').count(), 0)
  await open(imported)
  await inspect('查看导入来源', source)
  await button('更多操作').click()
  await menu('另建库演员').click({ timeout: 3000 })
  await page.getByText(/另建后独立维护/).waitFor()
  assert.equal((await send(actors)).items.length, 1)
  await page.getByRole('textbox', { name: '副本名称' }).fill('冬季江涛')
  const saved = page.waitForResponse(r => r.url().endsWith('/publish-to-library') && r.request().method() === 'POST')
  await button('确认另建库演员').click()
  const response = await saved
  assert.ok(response.ok(), await response.text())
  const copy = (await response.json()).data
  const path = actors + '/' + imported.id
  assert.equal(copy.source_id, imported.id)
  assert.equal(copy.name, '冬季江涛')
  const latest = await send(path)
  assert.equal(latest.source_id, source.id)
  assert.equal(latest.library_copy_id, copy.id)
  await open(latest)
  assert.equal(await menu('另建库演员').count(), 0)
  await inspect('查看直接入库副本', copy)
  await button('更多操作').click()
  const lookup = '**/entities/actor/' + source.id
  await page.route(lookup, route => route.abort('timedout'))
  await menu('查看导入来源').click()
  await page.getByText('暂时无法查看该演员。').waitFor()
  await page.unroute(lookup)
  assert.equal((await send(path)).source_id, source.id)
  assert.equal((await send(path)).library_copy_id, copy.id)
  assert.equal((await page.request.post(path + '/publish-to-library', { data: {
    ...response.request().postDataJSON(), request_id: crypto.randomUUID(),
  } })).status(), 409)
  await open(latest)
  assert.equal(await menu('另建库演员').count(), 0)
  await inspect('查看导入来源', source)
  await open(copy)
  await inspect('查看入库来源', imported)
  const derived = await send(path + '/derive', { id: crypto.randomUUID(), project_id, name: '老年江涛', hair: '白发' })
  await page.setViewportSize({ width: 390, height: 844 })
  await open(derived)
  assert.equal(await menu('查看导入来源').count(), 0)
  assert.equal(await menu('查看直接入库副本').count(), 0)
  await inspect('查看衍生出处', imported)
  await send(controls, { subject: ['default', 'member'] })
  await open(copy)
  await send(controls, { subject: ['default', 'member'], denied_projects: [project.id] })
  const denied = page.waitForResponse(r => r.url().endsWith('/actor/' + imported.id))
  await menu('查看入库来源').click()
  const result = await denied
  assert.equal(result.status(), 403, await result.text())
  await page.getByText('暂时无法查看该演员。').waitFor({ timeout: 3000 })
  assert.ok(!(await page.locator('body').innerText()).includes(imported.name))
  assert.equal((await send(actors + '/' + copy.id)).source_id, null)
  assert.ok(!(await result.text()).includes(imported.name))
  const rejected = await page.request.post(path + '/publish-to-library', { data: response.request().postDataJSON() })
  assert.equal(rejected.status(), 403)
  await send(controls, { subject: ['default', 'admin'] })
  const original = response.request().postDataJSON()
  assert.ok(original.request_id)
  assert.equal((await page.request.post(path + '/publish-to-library', { data: { ...original, name: '再换名称' } })).status(), 409)
  assert.equal((await send(path + '/publish-to-library', original)).id, copy.id)
  assert.equal((await send(actors)).items.length, 2)
  assert.deepEqual(await send(tasks), before)
} finally {
  await cleanup()
}
