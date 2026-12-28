import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

process.env.S05A_NO_GENERATION = '1'
const { api, studio, origin, device, cleanup } = await storyRuntime({
  prefix: 's05a1_t01-', port: 28101, apiPort: 29101, env: { CHAPTER_IDENTITY_TEST: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const project = async () => (await send(studio + '/projects', {
    id: crypto.randomUUID(), name: crypto.randomUUID(), style: '真人都市',
  })).id
  const button = name => page.getByRole('button', { name, exact: true })
  const field = name => page.getByRole('textbox', { name, exact: true })
  const actors = studio + '/entities/actor'
  const enter = id => page.goto(origin + (id ? '/projects/' + id + '?tab=actors' : '/assets?tab=actor'))
  const start = async id => {
    await button(id ? '新建' : '新建演员').first().click()
    await page.getByRole('button', { name: /^填写设定/ }).click()
  }
  const save = async method => {
    const result = page.waitForResponse(r => r.url().includes('/entities/actor') && r.request().method() === method)
    await button('保存设定').click()
    return result
  }
  const create = async id => {
    await enter(id)
    await start(id)
    await field('名称').fill('江涛')
    const response = await save('POST')
    assert.ok(response.ok(), await response.text())
    const { data } = await response.json()
    assert.equal(data.project_id ?? null, id)
    return actors + '/' + data.id
  }
  const empty = await project()
  const existing = await project()
  const identities = id => studio + '/projects/' + id + '/story-identities'
  const chapter = await send(studio + '/chapters', {
    id: crypto.randomUUID(), project_id: existing, index: 0, title: '归航', raw_text: '江涛回来了。',
  })
  await send(identities(existing), {
    request_id: crypto.randomUUID(), expected_revision: 0,
    attributes: { display_name: '江涛', identification: '船长', kind: 'person' },
  })
  const untouched = () => Promise.all([
    send(identities(existing)), send(identities(empty)), send(studio + '/chapters/' + chapter.id),
    ...[existing, empty].map(id => send(studio + '/entities/character?project_id=' + id)),
    send(api + '/api/v1/film/tasks'),
  ])
  for (const kind of ['actor', 'character']) {
    const path = studio + '/entities/' + kind
    for (const name of ['　 ', '长'.repeat(256)]) {
      const response = await page.request.post(path, {
        data: { id: crypto.randomUUID(), project_id: empty, name },
      })
      assert.equal(response.status(), 422, await response.text())
    }
    assert.deepEqual((await send(path + '?project_id=' + empty)).items, [])
  }
  const before = await untouched()
  const list = async id => (await send(actors + (id ? '?project_id=' + id : ''))).items
  const reopen = async (id, name) => {
    await enter(id)
    await page.getByRole(id ? 'button' : 'link', { name, exact: true }).click()
    await page.locator('input[value="' + name + '"]').waitFor()
  }
  const urls = []
  for (const id of [empty, existing, null]) {
    const url = await create(id)
    urls.push(url)
    await reopen(id, '江涛')
    assert.equal((await send(url)).project_id ?? null, id)
    await enter(id)
    await start(id)
    await field('名称').fill('   ')
    await button('保存设定').click()
    await page.getByText('请输入名称', { exact: true }).waitFor()
    if (!id) {
      await field('名称').fill(' 江涛 ')
      assert.equal((await save('POST')).status(), 409)
      await page.getByText('当前范围内已存在同名对象', { exact: true }).first().waitFor()
    }
    await field('名称').fill('放弃建档')
    const drawer = page.getByRole('dialog', { name: '新建演员' })
    await drawer.getByRole('button', { name: '返回', exact: true }).click()
    await button('放弃修改并离开').click()
    await drawer.waitFor({ state: 'hidden' })
    assert.deepEqual((await list(id)).map(a => actors + '/' + a.id), [url])
    console.log('建档及重名、取消通过', id ?? '库')
  }
  const [local, other, library] = urls
  const controlsBefore = await Promise.all([send(other), send(library)])
  await reopen(empty, '江涛')
  const facts = { 外观年龄: '二十岁', 体型: '高瘦', 五官特征: '深眼窝', 发型发色: '短黑发', 补充信息: '眉心有痣' }
  for (const [label, text] of Object.entries(facts)) await field(label).fill(text)
  await page.getByRole('combobox', { name: '视频风格' }).click()
  await page.getByText('真人科幻', { exact: true }).last().click()
  await field('名称').fill('江涛甲')
  const tag = page.getByRole('combobox', { name: '标签' })
  await tag.fill('虚拟', { timeout: 5000 })
  await tag.press('Enter')
  const updated = await save('PATCH')
  assert.ok(updated.ok(), await updated.text())
  await reopen(empty, '江涛甲')
  for (const [label, text] of Object.entries(facts)) assert.equal(await field(label).inputValue(), text)
  await page.getByText('虚拟', { exact: true }).first().waitFor()
  const saved = await send(local)
  assert.equal(saved.style, '真人科幻')
  assert.deepEqual(saved.tags, ['虚拟'])
  assert.deepEqual(await Promise.all([send(other), send(library)]), controlsBefore)
  await send(controls, { subject: ['default', 'member'], denied_projects: [empty, existing] })
  for (const url of urls) {
    for (let i = 0; i < 2; i++) {
      const response = await page.request.patch(url, { data: { name: '越权', tags: [] } })
      assert.ok([403, 404].includes(response.status()), await response.text())
    }
  }
  await send(controls, { subject: ['default', 'admin'] })
  assert.deepEqual(await Promise.all(urls.map(url => send(url))), [saved, ...controlsBefore])
  for (const id of [empty, existing, null]) assert.equal((await list(id)).length, 1)
  assert.deepEqual(await untouched(), before)
  const role = await send(studio + '/entities/character', {
    id: crypto.randomUUID(), project_id: existing, name: '青年江涛',
  })
  for (const url of [local, studio + '/entities/character/' + role.id]) {
    const original = await send(url)
    for (const name of [null, '　 ', '长'.repeat(256)]) {
      const response = await page.request.patch(url, { data: { name } })
      assert.equal(response.status(), 422, await response.text())
    }
    assert.deepEqual(await send(url), original)
  }
  const twin = await create(existing)
  assert.notEqual(twin, other)
  assert.deepEqual((await list(existing)).map(row => actors + '/' + row.id).sort(), [other, twin].sort())
  assert.deepEqual(await send(other), controlsBefore[0])
  console.log('外貌、权限、同名隔离、故事及任务通过')
} finally {
  await cleanup()
}
