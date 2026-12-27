import { assignActor } from './lookConfirmations.mjs'
import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

process.env.S05A_NO_GENERATION = '1'
const { api, studio, origin, device, cleanup } = await storyRuntime({
  prefix: 's05a1_t10-', port: 28110, apiPort: 29110, env: { CHAPTER_IDENTITY_TEST: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const project = async () => (await send(studio + '/projects', {
    id: crypto.randomUUID(), name: crypto.randomUUID(), style: '真人都市',
  })).id
  const id = await project()
  const entities = studio + '/entities/'
  const create = (kind, name, project_id = id) => send(entities + kind, {
    id: crypto.randomUUID(), name, project_id,
    ...(kind === 'character' ? { description: '二十二岁' } : { age_appearance: '二十八岁' }),
  })
  const a = await create('actor', '江涛')
  const first = await create('character', '青年林渡')
  const second = await create('character', '林海')
  const role = r => entities + 'character/' + r.id
  const cast = (r, actor_id) => assignActor(send, role(r), actor_id)
  for (const r of [first, second]) {
    assert.equal((await send(role(r))).default_actor_id, null)
    await cast(r, a.id)
    const saved = await send(role(r))
    assert.equal(saved.default_actor_id, a.id)
    assert.equal(saved.description, '二十二岁')
  }
  const actor = r => entities + 'actor/' + r.id
  const other = await create('actor', '江涛', await project())
  const library = await create('actor', '江涛', null)
  const retired = await create('actor', '退场')
  await send(actor(retired) + '?review=' + (await send(actor(retired) + '/removal')).review, undefined, 'DELETE')
  for (const candidate of [other, library, retired, first]) {
    await assert.rejects(cast(first, candidate.id), /^AssertionError.*422/)
    assert.equal((await send(role(first))).default_actor_id, a.id)
  }
  await assert.rejects(send(actor(a), undefined, 'DELETE'), /^AssertionError.*409/)
  const b = await create('actor', '张晨')
  const chapter = await send(studio + '/chapters', {
    id: crypto.randomUUID(), project_id: id, index: 0, title: '归航', raw_text: '林渡回来了。',
  })
  const identities = studio + '/projects/' + id + '/story-identities'
  const lin = await send(identities, {
    request_id: crypto.randomUUID(), expected_revision: 0,
    attributes: { display_name: '林渡', kind: 'person' },
    role: { name: first.name, stage: '青年', evidence: '归航', confirmation: 'confirmed' },
  })
  const peer = await send(identities, {
    request_id: crypto.randomUUID(), expected_revision: 0, attributes: { display_name: '林海', kind: 'person' },
  })
  const relations = studio + '/projects/' + id + '/story-relations'
  await send(relations, {
    request_id: crypto.randomUUID(), expected_revision: 0, source_id: lin.id, target_id: peer.id,
    semantic: 'partner', scope: '全剧', evidence: '共同领航', confirmed_setting: true,
  })
  const links = relations + '/' + lin.id
  assert.equal((await send(links)).items.length, 1)
  const script = await send(studio + '/chapters/' + chapter.id, {
    expected_basis_version: chapter.basis_version,
    structured_script: {
      objects: [{ id: 'lin', name: '林渡', origin: 'manual' }],
      scenes: [{
        id: 'home', participants: [{ id: 'young', object_id: 'lin', name: first.name }],
        items: [{ id: 'return', kind: 'action', text: '林渡回来了。', participant_ids: ['young'] }],
      }],
    },
  }, 'PATCH')
  assert.equal(script.structured_script.scenes[0].participants[0].name, first.name)
  const endpoint = role(first) + '/default-actor'
  const reject = async (data, statuses) => {
    const response = await page.request.put(endpoint, { data })
    assert.ok(statuses.includes(response.status()), await response.text())
  }
  await send(controls, { subject: ['other', 'admin'] })
  const foreign = await create('actor', a.name, await project())
  await send(controls, { subject: ['default', 'admin'] })
  await reject({ actor_id: foreign.id, expected_actor_id: a.id }, [422])
  await send(controls, { subject: ['default', 'reader'] })
  assert.equal((await send(actor(b))).name, b.name)
  await reject({ actor_id: b.id, expected_actor_id: a.id }, [403])
  await send(controls, { subject: ['default', 'admin'] })
  assert.equal((await send(role(first))).default_actor_id, a.id)
  await reject({ actor_id: b.id }, [422])
  await reject({ actor_id: b.id, expected_actor_id: null }, [409])
  await send(controls, { subject: ['default', 'member'], denied_projects: [id] })
  await reject({ actor_id: b.id, expected_actor_id: a.id }, [403, 404])
  await send(controls, { subject: ['default', 'admin'] })
  assert.equal((await send(role(first))).default_actor_id, a.id)
  await page.setContent('<body style="background:coral">Jiang 28</body>')
  const buffer = await page.screenshot({ clip: { x: 0, y: 0, width: 150, height: 100 } })
  const upload = await page.request.post(studio + '/files/upload', {
    multipart: { project_id: id, file: { name: 'portrait.png', mimeType: 'image/png', buffer } },
  })
  assert.ok(upload.ok())
  const file_id = (await upload.json()).data.id
  const file = studio + '/files/' + file_id
  await send(actor(a) + '/images', { file_id, view_angle: 'FRONT' })
  const usages = (await send(file)).usages
  assert.ok(usages.length)
  const unaffected = () => Promise.all([actor(a), actor(b), role(second), actor(a) + '/images',
    studio + '/chapters/' + chapter.id, identities, links,
    api + '/api/v1/film/tasks', role(first) + '/looks'].map(url => send(url)))
  const before = await unaffected()
  const button = name => page.getByRole('button', { name, exact: true })
  const open = async current => {
    await page.goto(origin + '/projects/' + id + '?tab=roles')
    await button(first.name).click()
    await button('默认演员 · ' + current).waitFor()
  }
  const choose = async (current, next) => {
    await button('默认演员 · ' + current).click()
    await page.getByRole('radio', { name: next, exact: true }).check()
  }
  const save = async expected => {
    await page.getByText('请选择有效的本项目演员', { exact: true }).waitFor({ state: 'hidden', timeout: 3000 })
    const [reread, response] = await Promise.all([
      page.waitForResponse(r => r.url().endsWith(new URL(role(first)).pathname) && r.request().method() === 'GET'),
      page.waitForResponse(r => r.url().endsWith('/default-actor') && r.request().method() === 'PUT'),
      button('保存选角').click(),
    ])
    assert.ok(response.ok(), await response.text())
    assert.equal((await reread.json()).data.default_actor_id, expected)
    const saved = await send(role(first))
    assert.equal(saved.default_actor_id, expected)
    assert.equal(saved.description, '二十二岁')
    assert.deepEqual(saved.references, [])
    assert.equal((await send(actor(a))).age_appearance, '二十八岁')
    await page.goto('about:blank')
  }
  const writes = []
  page.on('request', request => {
    if (['POST', 'PATCH', 'PUT', 'DELETE'].includes(request.method())) writes.push(new URL(request.url()).pathname)
  })
  await open(a.name)
  await choose(a.name, b.name)
  await page.getByText('从「江涛」换为「张晨」。保留演员档案、角色设定、长期参考和已有定妆照。', { exact: true }).waitFor({ timeout: 3000 })
  await page.getByRole('button', { name: /^取\s*消$/ }).click()
  assert.equal((await send(role(first))).default_actor_id, a.id)
  const unavailable = await create('actor', '临时演员')
  await choose(a.name, unavailable.name)
  await send(actor(unavailable) + '?review=' + (await send(actor(unavailable) + '/removal')).review, undefined, 'DELETE')
  const failed = page.waitForResponse(r => r.url().endsWith('/default-actor') && r.request().method() === 'PUT')
  await button('保存选角').click()
  assert.equal((await failed).status(), 422)
  await page.getByText('请选择有效的本项目演员', { exact: true }).waitFor()
  assert.equal((await send(role(first))).default_actor_id, a.id)
  await page.getByRole('radio', { name: b.name, exact: true }).check()
  await page.getByText('默认演员 · ' + b.name, { exact: true }).waitFor()
  await save(b.id)
  await open(b.name)
  assert.deepEqual(await unaffected(), before)
  await choose(b.name, '解除选角')
  await page.getByText('保存后将解除选角，演员和照片仍会保留。', { exact: true }).waitFor({ timeout: 3000 })
  await save(null)
  await open('未选角')
  assert.deepEqual(await unaffected(), before)
  await reject({ actor_id: a.id }, [422])
  assert.equal((await send(role(first))).default_actor_id, null)
  await choose('未选角', a.name)
  await save(a.id)
  await open(a.name)
  assert.deepEqual(await unaffected(), before)
  assert.deepEqual((await send(file)).usages, usages)
  assert.deepEqual(await (await page.request.get(file + '/download')).body(), buffer)
  assert.deepEqual(writes, Array(4).fill(new URL(role(first) + '/default-actor').pathname))
  // 未选角的第三个角色可临时借图、独立试妆。单独导入演员也不建立出演关系。
  const third = await create('character', '林舟')
  const checkUncast = async () => {
    const saved = await send(role(third))
    assert.equal(saved.default_actor_id, null)
    assert.deepEqual(saved.references, [])
    assert.equal((await send(role(first))).default_actor_id, a.id)
    assert.equal((await send(role(second))).default_actor_id, a.id)
  }
  await page.goto('about:blank')
  await page.setContent('<body style="background:cyan">Library</body>')
  const portrait = {
    name: 'library.png', mimeType: 'image/png',
    buffer: await page.screenshot({ clip: { x: 0, y: 0, width: 180, height: 100 } }),
  }
  const uploaded = await page.request.post(studio + '/files/upload', { multipart: { file: portrait } })
  assert.ok(uploaded.ok(), await uploaded.text())
  const photo = await send(actor(library) + '/images', { file_id: (await uploaded.json()).data.id, view_angle: 'FRONT' })
  const original = studio + '/files/' + photo.file_id
  const uses = (await send(original)).usages
  const openThird = async () => {
    await page.goto(origin + '/projects/' + id + '?tab=roles')
    await button(third.name).click()
    await button('默认演员 · 未选角').waitFor()
  }
  await openThird()
  await button('选择参考主体').click()
  await button('选择参考资源 江涛').click()
  await page.getByRole('button', { name: '正面 #' + photo.id }).click()
  await button('查看已选').click()
  await page.locator('.reference-picture-grid img[src*="' + photo.file_id + '"]').waitFor()
  await button('返回表单').click()
  await checkUncast()
  assert.deepEqual((await send(original)).usages, uses)
  await openThird()
  await button('定妆照').click()
  await button('新建定妆照').click()
  await page.getByRole('textbox', { name: '套名' }).fill('晚宴')
  await page.getByLabel('上传图片', { exact: true }).setInputFiles(portrait)
  await page.getByText('待上传', { exact: true }).waitFor()
  const confirmed = page.waitForResponse(r => r.url().endsWith('/looks') && r.request().method() === 'POST')
  await button('保存定妆照').click()
  assert.ok((await confirmed).ok())
  await checkUncast()
  await page.goto(origin + '/projects/' + id + '?tab=actors')
  await button('新建').first().click()
  await page.getByRole('button', { name: /^从资产库导入/ }).click()
  const form = page.getByRole('dialog', { name: '从资产库导入', exact: true })
  await form.getByRole('button', { name: '选择江涛', exact: true }).click()
  await form.getByRole('textbox', { name: '名称', exact: true }).fill('江涛副本')
  await form.getByRole('button', { name: '导入', exact: true }).click()
  await form.waitFor({ state: 'hidden' })
  await button('江涛副本').waitFor()
  await openThird()
  await checkUncast()
  assert.deepEqual((await send(role(third) + '/looks')).map(look => look.name), ['晚宴'])
  assert.deepEqual(await (await page.request.get(original + '/download')).body(), portrait.buffer)
  assert.equal(writes.filter(path => path.endsWith('/default-actor')).length, 4)
  assert.deepEqual(await unaffected(), before)
  await assert.rejects(send(studio + '/projects/' + id, undefined, 'DELETE'), /409 .*请先处理项目角色的定妆照/)
  // 同名库演员与项目演员并存。当前演员在第二页，比较过程中不产生任何写入。
  for (let i = 0; i < 8; i++) await create('actor', '江涛试镜' + i)
  const previousWrites = writes.length
  await open(a.name)
  await button('默认演员 · ' + a.name).click()
  const picker = page.getByRole('dialog', { name: '选择本项目演员' })
  await picker.getByPlaceholder('搜索名称或描述').fill('江涛')
  const filter = picker.getByRole('combobox', { name: '全部来源' })
  await filter.selectOption({ label: '资产库导入' }, { timeout: 5000 })
  await picker.getByRole('radio', { name: '江涛副本', exact: true }).waitFor()
  assert.equal(await picker.getByRole('radio', { name: a.name, exact: true }).count(), 0)
  await filter.selectOption({ label: '设定创建' })
  await picker.getByRole('radio', { name: '江涛试镜0', exact: true }).check()
  await picker.locator('.ant-pagination-next').click()
  await picker.getByText('当前选角', { exact: true }).waitFor()
  await picker.getByText('设定创建', { exact: true }).last().waitFor()
  const thumbnail = picker.locator('img[src*="' + file_id + '"]')
  await thumbnail.locator('..').click()
  await page.locator('.ant-image-preview-img[src*="' + file_id + '"]').waitFor()
  await page.keyboard.press('Escape')
  await page.locator('.ant-image-preview-img').waitFor({ state: 'hidden' })
  await picker.getByRole('button', { name: '查看档案' }).click()
  const profile = page.getByRole('dialog', { name: '演员档案 · 江涛' })
  await profile.getByText(/二十八岁/).waitFor()
  await profile.locator('img[src*="' + file_id + '"]').waitFor()
  await page.keyboard.press('Escape')
  await profile.waitFor({ state: 'hidden' })
  assert.equal(await picker.getByRole('radio', { name: a.name, exact: true }).isChecked(), false)
  await picker.getByRole('button', { name: /^取\s*消$/ }).click()
  await open(a.name)
  assert.equal(writes.length, previousWrites)
  assert.equal((await send(role(first))).default_actor_id, a.id)
  assert.deepEqual((await send(file)).usages, usages)
  assert.deepEqual((await send(original)).usages, uses)
  const draft = page.getByRole('textbox', { name: '角色设定', exact: true })
  await draft.fill('尚未提交')
  const expired = await create('actor', '临时试镜')
  await choose(a.name, expired.name)
  await send(actor(expired) + '?review=' + (await send(actor(expired) + '/removal')).review, undefined, 'DELETE')
  await button('保存选角').click()
  await picker.getByText('请选择有效的本项目演员', { exact: true }).waitFor()
  assert.equal(await draft.inputValue(), '尚未提交')
  assert.equal((await send(role(first))).default_actor_id, a.id)
  await picker.getByPlaceholder('搜索名称或描述').fill(b.name)
  await picker.getByRole('radio', { name: b.name, exact: true }).check()
  await picker.getByRole('button', { name: '保存选角' }).click()
  await picker.waitFor({ state: 'hidden' })
  await button('默认演员 · ' + b.name).waitFor()
  assert.equal(await draft.inputValue(), '尚未提交')
  const reread = await send(role(first))
  assert.equal(reread.default_actor_id, b.id)
  assert.equal(reread.description, '二十二岁')
  assert.deepEqual(await unaffected(), before)
  console.log({ first: first.id, second: second.id, actor: a.id })
} finally {
  await cleanup()
}
