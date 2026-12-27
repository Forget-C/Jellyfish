import { assignActor } from './lookConfirmations.mjs'
import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

process.env.S05A_NO_GENERATION = '1'
const { api, studio, origin, device, cleanup } = await storyRuntime({
  prefix: 's05a2_t21-', port: 38421, apiPort: 39421, env: { CHAPTER_IDENTITY_TEST: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  page.setDefaultTimeout(15000)
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const project = await send(studio + '/projects', { id: crypto.randomUUID(), name: '项目甲', style: '真人都市' })
  const actors = studio + '/entities/actor'
  const tasks = api + '/api/v1/film/tasks'
  const before = await send(tasks)
  const face = name => page.getByRole('region', { name: '五官特征', exact: true }).getByRole('button', { name, exact: true })
  const button = name => page.getByRole('button', { name, exact: true })
  const url = id => actors + '/' + id
  const fields = { facial_features: '左眉有痣' }
  const create = (name, project_id) => send(actors, { id: crypto.randomUUID(), project_id, name, ...fields })
  const local = await create('江涛', project.id)
  const library = await send(url(local.id) + '/publish-to-library', { name: local.name, expected_actor_fields: fields })
  const second = await send(studio + '/projects', { id: crypto.randomUUID(), name: '项目乙', style: '真人都市' })
  const copy = (name, reimport_actor) => send(actors + '/image-source', { id: crypto.randomUUID(),
    project_id: second.id, source_id: library.id, name, expected_actor_fields: fields, reimport_actor })
  const one = await copy(local.name, false)
  const two = await copy('江涛乙二', true)
  const other = await send(url(two.id) + '/publish-to-library', { name: '另建库演员', expected_actor_fields: fields })
  const derived = await send(url(one.id) + '/derive', { id: crypto.randomUUID(), project_id: second.id,
    name: '衍生演员', facial_features: '浅眉' })
  const patch = await page.request.patch(url(one.id), { data: {
    facial_features: '右眉有痣', expected_settings: fields,
  } })
  assert.ok(patch.ok(), await patch.text())
  const namesake = await create(two.name)
  const samePhoto = await create('同图演员')
  const buffer = execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=red:s=96x64',
    '-frames:v', '1', '-f', 'image2pipe', '-c:v', 'png', 'pipe:1'])
  for (const actor of [one, samePhoto]) {
    await page.goto(origin + (actor === one ? '/projects/' + second.id + '?tab=actors' : '/assets?tab=actor'))
    await page.getByRole(actor === one ? 'button' : 'link', { name: actor.name, exact: true }).click()
    const chooser = page.waitForEvent('filechooser')
    await button('上传档案照').click()
    await (await chooser).setFiles({ name: '同图.png', mimeType: 'image/png', buffer })
    await page.getByText('正面', { exact: true }).last().click()
    const confirmed = page.waitForResponse(r => r.url().endsWith('/images') && r.request().method() === 'POST')
    await button('确认加入档案').click()
    const result = await confirmed
    assert.ok(result.ok(), await result.text())
  }
  const roles = studio + '/entities/character'
  const role = await send(roles, {
    id: crypto.randomUUID(), project_id: second.id, name: '林渡', description: '青年船长',
  })
  const rolePath = roles + '/' + role.id
  await assignActor(send, rolePath, two.id)
  const cast = await send(rolePath)
  assert.equal(cast.default_actor_id, two.id)
  const photos = async () => {
    const result = []
    for (const actor of [one, samePhoto]) {
      const [member] = (await send(url(actor.id) + '/images')).items.filter(row => row.file_id)
      const download = await page.request.get(studio + '/files/' + member.file_id + '/download')
      assert.ok(download.ok())
      assert.deepEqual(await download.body(), buffer)
      result.push(member)
    }
    assert.notEqual(result[0].file_id, result[1].file_id)
    return result
  }
  const originals = await photos()
  const group = [local, library, one, two, other, derived, namesake, samePhoto]
  const snapshot = () => Promise.all(group.map(a => send(url(a.id))))
  const start = await snapshot()
  const openActor = async actor => {
    const path = actor.project_id ? '/projects/' + actor.project_id + '?tab=actors' : '/assets?tab=actor'
    await page.goto(origin + path)
    if (actor.project_id) {
      const search = page.getByLabel('搜索项目资源', { exact: true })
      await search.fill(actor.name)
      await search.press('Enter')
    }
    await page.getByRole(actor.project_id ? 'button' : 'link', { name: actor.name, exact: true }).click()
    await page.locator('input[value="' + actor.name + '"]').waitFor()
  }
  const open = async (actor, reverse) => {
    await openActor(actor)
    await button('更多操作').click()
    await page.getByRole('menuitem', { name: reverse ? '从导入来源更新项目' : '更新导入来源', exact: true }).click()
    await page.getByText(reverse ? '资产库 · 江涛 → 项目资源 · 江涛乙二' : '项目资源 · 江涛 → 资产库 · 江涛', { exact: true }).waitFor()
    await page.getByText('项目演员由此库演员导入。本次只更新箭头指向的演员。', { exact: true }).waitFor({ timeout: 3000 })
  }
  await open(one, false)
  const preview = async reverse => {
    assert.equal(await button('确认更新').count(), 0)
    await face(reverse ? '采用库端值' : '采用项目值').click()
    await button('预览更新').click()
    await button('确认更新').waitFor()
  }
  const confirm = async (source, target, saved) => {
    const response = page.waitForResponse(r => r.url().endsWith('/' + source.id + '/update-library-copy'))
    await button('确认更新').click()
    const result = await response
    assert.ok(result.ok(), await result.text())
    const receipt = (await result.json()).data
    assert.equal(receipt.target_id, target.id)
    console.log(source.id, '→', target.id, receipt.request_id)
    const current = await snapshot()
    for (const [index, actor] of current.entries()) {
      if (actor.id !== target.id) assert.deepEqual(actor, saved[index])
      else {
        assert.equal(actor.facial_features, '右眉有痣')
        assert.equal(actor.source_id, saved[index].source_id)
        assert.equal(actor.name, saved[index].name)
      }
    }
    return current
  }
  await preview(false)
  const pushed = await confirm(one, library, start)
  await open(two, true)
  await preview(true)
  await button('返回编辑').click()
  await open(one, false)
  assert.equal(await button('确认更新').count(), 0)
  assert.deepEqual(await snapshot(), pushed)
  await button('返回编辑').click()
  await button('更多操作').click()
  await page.getByRole('menuitem', { name: '另建库演员', exact: true }).click()
  await page.getByText(/另建后独立维护/).waitFor()
  await page.setViewportSize({ width: 390, height: 844 })
  await open(two, true)
  await preview(true)
  const end = await confirm(library, two, pushed)
  for (const [source, target] of [[one, two], [one, local], [derived, library], [one, other], [local, other],
    [two, namesake], [one, samePhoto]]) {
    const res = await page.request.post(url(source.id) + '/update-library-copy', { data: {
      request_id: crypto.randomUUID(), target_id: target.id, expected_source: { facial_features: (await send(url(source.id))).facial_features },
      expected_target: { facial_features: (await send(url(target.id))).facial_features }, values: fields,
    } })
    assert.equal(res.status(), 409, await res.text())
    assert.match(await res.text(), /直接关联/)
  }
  await page.setViewportSize({ width: 1440, height: 900 })
  for (const actor of [library, one, two, local]) {
    await openActor(actor)
    assert.equal((await send(url(actor.id))).facial_features, actor === local ? '左眉有痣' : '右眉有痣')
  }
  assert.deepEqual(await snapshot(), end)
  assert.deepEqual(await send(rolePath), cast)
  assert.deepEqual(await photos(), originals)
  assert.deepEqual(await send(tasks), before)
} finally {
  await cleanup()
}
