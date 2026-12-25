import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

process.env.S05A_NO_GENERATION = '1'
const { api, studio, origin, device, cleanup } = await storyRuntime({
  prefix: 'jellyfish-cutover-', port: 28136, apiPort: 29136, env: { CHAPTER_IDENTITY_TEST: '1', CANVAS_TEST_CONTEXT: '1', CANVAS_BROWSER_SCENE_OBJECTS: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const other = await device({})
  const project = async () => (await send(studio + '/projects', {
    id: crypto.randomUUID(), name: crypto.randomUUID(), style: '真人都市',
  })).id
  const id = await project()
  const entities = studio + '/entities/'
  const actor = (name, project_id = id) => send(entities + 'actor', { id: crypto.randomUUID(), name, project_id })
  const a = await actor('江涛')
  const lib = await actor('库演员', null)
  await page.setContent('<body style="background:cyan">江涛</body>')
  const buffer = await page.screenshot()
  const file = await page.request.post(studio + '/files/upload', { multipart: {
    file: { name: 'front.png', mimeType: 'image/png', buffer },
  } })
  assert.ok(file.ok(), await file.text())
  const file_id = (await file.json()).data.id
  const image = { file_id, view_angle: 'FRONT' }
  const photo = await send(entities + 'actor/' + lib.id + '/images', image)
  const reference = { ...image, role: 'identity', source_kind: 'actor', source_id: lib.id, source_image_id: photo.id }
  const roles = entities + 'character'
  const base = { id: crypto.randomUUID(), project_id: id, name: '林渡' }
  const saved = await send(roles, { ...base, references: [reference], default_actor_id: a.id })
  const role = roles + '/' + saved.id
  const fileUrl = studio + '/files/' + file_id
  const state = () => Promise.all([role, role + '/images', role + '/looks', roles + '?project_id=' + id,
    entities + 'actor?project_id=' + id, entities + 'actor/' + a.id + '/images', entities + 'actor',
    fileUrl, api + '/api/v1/film/tasks'].map(url => send(url)))
  const before = await state()
  const blocked = { ...base, id: crypto.randomUUID(), name: '未确认角色' }
  const attempts = [
    [roles, { ...blocked, default_actor_id: a.id, adopt_reference: reference }],
    [role + '/adopt-reference-main', { reference }],
    [entities + 'Character/image-source', { ...blocked, images: [image] }],
    [roles + '/image-source', { ...blocked, source_id: lib.id }],
  ]
  for (const [url, data] of attempts) {
    const submit = client => client.post(url, { data })
    for (const response of await Promise.all([submit(page.request), submit(other.request)])) {
      assert.equal(response.status(), 409, await response.text())
      assert.match(await response.text(), /演员档案照/)
    }
  }
  await send(controls, { subject: ['default', 'member'], denied_projects: [id] })
  for (const [url, data] of attempts) {
    const response = await other.request.post(url, { data })
    assert.ok([403, 404].includes(response.status()), await response.text())
  }
  await send(controls, { subject: ['default', 'admin'] })
  for (const [url, data] of attempts) {
    assert.equal((await page.request.post(url, { data })).status(), 409)
  }
  assert.deepEqual(await state(), before)
  assert.deepEqual(await (await page.request.get(fileUrl + '/download')).body(), buffer)
  const button = name => page.getByRole('button', { name, exact: true })
  await page.goto(origin + '/projects/' + id + '?tab=roles')
  await button('新建制作角色').click()
  await page.getByText('角色档案照已停写，请前往演员详情维护档案照。').waitFor()
  await page.getByRole('button', { name: /^填写设定/ }).click()
  await page.getByRole('textbox', { name: '名称', exact: true }).fill('普通角色')
  const result = page.waitForResponse(r => r.url().endsWith('/entities/character') && r.request().method() === 'POST')
  await button('保存设定').click()
  assert.equal((await result).status(), 201)
  await page.reload()
  await button('普通角色').waitFor()
  await button('新建制作角色').click()
  await page.getByRole('button', { name: /^填写设定/ }).click()
  await page.getByRole('textbox', { name: '名称', exact: true }).fill('明确选角')
  await button('默认演员 · 未选角').click()
  await page.getByRole('radio', { name: a.name, exact: true }).check()
  await button('随建档保存').click()
  const casting = page.waitForResponse(r => r.url().endsWith('/entities/character') && r.request().method() === 'POST')
  await button('创建并选用').click()
  const cast = (await (await casting).json()).data
  await page.reload()
  await button('明确选角').click()
  await button('管理江涛的档案照').waitFor()
  assert.equal((await send(roles + '/' + cast.id)).default_actor_id, a.id)
  assert.deepEqual((await send(roles + '/' + cast.id + '/images')).items, [])
  assert.equal((await send(role)).default_actor_id, a.id)
  assert.equal((await send(role)).references[0].file_id, file_id)

  // 在独立场次手工添加对象，库中有同名演员也只选本项目已有角色。
  const project_id = 'canvas-project'
  const text = '库演员回来了。'
  const chapters = studio + '/chapters'
  await send(chapters, { id: 'manual', project_id, index: 0, title: '手动对象', raw_text: text })
  const draft = crypto.randomUUID()
  const path = chapters + '/manual/storyboard-drafts/' + draft + '?project_id=' + project_id
  await send(path, { revision: 0, stage: 'configure',
    scenes: [{ id: 's0', title: '第1场', selected: true, span: { start: 0, end: text.length } }],
    source_version: createHash('sha256').update(text).digest('hex') }, 'PUT')
  const projectRoles = roles + '?project_id=' + project_id
  const initial = await send(projectRoles)
  const writes = []
  page.on('request', req => {
    if (req.method() === 'POST' && req.url().includes('/entities/character')) writes.push(req.url())
  })
  await page.goto(origin + '/projects/canvas-project?tab=chapters&canvases=manual&draft=' + draft + '&step=configure')
  await button('添加对象').click()
  const detail = page.getByRole('region', { name: '对象详情' })
  await detail.getByLabel('本场名称').fill(lib.name)
  await detail.getByRole('button', { name: '选用参考' }).click()
  await button('选择已有角色').click()
  assert.equal(await page.getByLabel('资源来源').count(), 0)
  assert.equal(await button('选择库演员').count(), 0)
  await button('确认选用').click()
  await page.getByLabel('搜索项目资源').waitFor({ state: 'hidden' })
  await detail.getByLabel('本场描述').fill('蓝衣')
  const input = detail.getByLabel('本场原文')
  await input.press('Home')
  for (let i = 0; i < lib.name.length; i++) await input.press('Shift+ArrowRight')
  await button('确定选段').click()
  await button('添加并确认').click()
  await button('查看库演员详情').waitFor()
  await page.reload()
  await button('查看库演员详情').waitFor()
  const [chosen] = (await send(path)).contexts.s0.objects
  assert.equal(chosen.asset_id, 'object-browser-character')
  assert.equal(chosen.image_file_id, 'object-browser-image')
  assert.deepEqual(await send(projectRoles), initial)
  assert.deepEqual(writes, [])
} finally {
  await cleanup()
}
