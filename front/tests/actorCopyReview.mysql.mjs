import { recordLookTrace } from './recordLookTrace.mjs'
import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

process.env.S05A_NO_GENERATION = '1'
const { api, studio, origin, device: newDevice, cleanup, output } = await storyRuntime({
  prefix: 's05a2_t05-', port: 38405, apiPort: 39405, env: { CHAPTER_IDENTITY_TEST: '1' },
})
const { device, log, tasks } = recordLookTrace(newDevice, output, true)
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const project = await send(studio + '/projects', { id: crypto.randomUUID(), name: '项目乙', style: '真人都市' })
  const actors = studio + '/entities/actor'
  const fields = { hair: '黑色短发', facial_features: '左眉有痣', supplementary_info: '耳廓明显' }
  await send(controls, { subject: ['other', 'admin'] })
  await send(actors, { id: crypto.randomUUID(), name: '江海', hair: '受限发色' })
  await send(controls, { subject: ['default', 'admin'] })
  const facts = { ...fields, age_appearance: '青年', gender: '男', skin_tone: '小麦色', build: '瘦高' }
  const actor = await send(actors, { ...facts, id: crypto.randomUUID(), project_id: project.id, name: '江涛', tags: ['远洋'] })
  const existing = await send(actors, { id: crypto.randomUUID(), name: actor.name, hair: '白发' })
  const roles = studio + '/entities/character'
  const role = await send(roles, { id: crypto.randomUUID(), project_id: project.id, default_actor_id: actor.id, name: '船长' })
  const read = row => send(actors + '/' + row.id)
  const snapshot = () => Promise.all([read(existing), send(roles + '/' + role.id), send(api + '/api/v1/film/tasks'), send(studio + '/projects/' + project.id)])
  const before = await snapshot()
  const button = name => page.getByRole('button', { name, exact: true })
  const publish = actors + '/' + actor.id + '/publish-to-library'
  const reject = async (expected_actor_fields, status) => {
    const result = await page.request.post(publish, { data: { name: '测试', expected_actor_fields } })
    assert.equal(result.status(), status, await result.text())
  }
  await reject({ tags: actor.tags }, 422)
  await reject({ hair: actor.hair, tags: ['过期'] }, 409)
  await page.goto(origin + '/projects/' + project.id + '?tab=actors')
  await button(actor.name).click()
  const draft = page.locator('input[value="江涛"]')
  await draft.fill('未存名称')
  const review = async (name = '进入资产库') => {
    await button('更多操作').click({ timeout: 4000 })
    await page.getByRole('menuitem', { name, exact: true }).click()
    await page.getByText(/仅复制已保存内容/).waitFor()
  }
  await review()
  await button('返回编辑').click()
  await page.locator('input[value="未存名称"]').waitFor()
  assert.equal((await read(actor)).name, actor.name)
  await review()
  const check = async (scope, submit) => {
    const box = name => scope.getByRole('checkbox', { name, exact: true })
    for (const value of Object.values(facts)) await scope.getByText(value, { exact: true }).waitFor()
    await box('标签').check()
    await box('演员自身风格').check()
    for (const label of ['外观年龄', '性别设定', '体型', '五官特征', '肤色', '发型发色', '补充信息']) await box(label).uncheck()
    assert.ok(await button(submit).isDisabled())
    await box('发型发色').check()
    await button('查看同名演员').click()
    await scope.getByText('白发', { exact: true }).waitFor()
  }
  await check(page, '确认入库')
  assert.equal(await page.getByLabel('副本名称', { exact: true }).inputValue(), '江涛（2）')
  const hiddenName = page.waitForResponse(r => new URL(r.url()).searchParams.get('name') === '江海')
  await page.getByLabel('副本名称', { exact: true }).fill('江海')
  assert.equal((await (await hiddenName).json()).data.conflict_id, null)
  assert.equal(await button('查看同名演员').count(), 0)
  assert.equal(await page.getByText('受限发色').count(), 0)
  const confirm = async (path, name) => {
    const response = page.waitForResponse(r => r.url().endsWith(path) && r.request().method() === 'POST')
    await button(name).click()
    const result = await response
    assert.ok(result.ok(), await result.text())
    return read((await result.json()).data)
  }
  const copy = await confirm('/publish-to-library', '确认入库')
  assert.equal(copy.name, '江海')
  const duplicate = await page.request.post(publish, {
    data: { request_id: crypto.randomUUID(), name: '再入库', expected_actor_fields: { hair: actor.hair } },
  })
  assert.equal(duplicate.status(), 409)
  assert.equal((await read(actor)).library_copy_id, copy.id)
  assert.equal((await read(actor)).name, actor.name)
  await page.locator('input[value="未存名称"]').waitFor()
  const library = await send(actors, { ...facts, id: crypto.randomUUID(), name: '新演员', tags: actor.tags })
  const libraryBefore = await read(library)
  await send(actors, { id: crypto.randomUUID(), project_id: project.id, name: library.name, hair: '白发' })
  await page.goto(origin + '/projects/' + project.id + '?tab=actors')
  await button('新建').first().click()
  await page.getByRole('button', { name: /^从资产库导入/ }).click()
  const form = page.getByRole('dialog', { name: '从资产库导入', exact: true })
  await button('选择新演员').click()
  await check(form, '导入')
  await form.getByLabel('名称', { exact: true }).fill('项目新人')
  const imported = await confirm('/actor/image-source', '导入')
  assert.equal(imported.name, '项目新人')
  for (const result of [copy, imported]) {
    for (const key of ['tags', 'style', 'visual_style', 'hair']) assert.deepEqual(result[key], actor[key])
    for (const key of ['gender', 'build', 'age_appearance', 'skin_tone', 'facial_features', 'prompt_template_id']) assert.equal(result[key], null)
    assert.ok(!result.supplementary_info)
    assert.deepEqual(result.references, [])
  }
  assert.deepEqual(await read(library), libraryBefore)
  assert.deepEqual(await snapshot(), before)
  await page.goto(origin + '/projects/' + project.id + '?tab=actors')
  await button(imported.name).click()
  await page.getByRole('textbox', { name: '发型发色', exact: true }).fill('新存发型')
  await review('另建库演员')
  await page.getByText(imported.hair, { exact: true }).waitFor()
  await button('先保存再核对').click()
  await page.getByText('新存发型', { exact: true }).waitFor({ timeout: 5000 })
  assert.equal((await read(imported)).hair, '新存发型')
  assert.deepEqual(await read(library), libraryBefore)
} catch (error) {
  log(['exception', error.stack])
  throw error
} finally {
  try { await Promise.all(tasks) } finally { await cleanup() }
}
