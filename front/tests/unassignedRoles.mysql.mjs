import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

const { studio, origin, device, cleanup } = await storyRuntime({
  prefix: 'jellyfish-s05a1_t02-', port: 28102, apiPort: 29102,
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const { send } = storyboardRequests(page)
  const project = async () => (await send(studio + '/projects', {
    id: crypto.randomUUID(), name: crypto.randomUUID(), style: '真人都市',
  })).id
  const button = name => page.getByRole('button', { name, exact: true })
  const field = name => page.getByRole('textbox', { name, exact: true })
  const editor = name => page.getByRole('dialog', { name, exact: true })
  const start = async name => {
    await button(name).click()
    await page.getByRole('button', { name: /^填写设定/ }).click()
  }
  const save = async (kind, method) => {
    const result = page.waitForResponse(r => r.url().includes('/entities/' + kind) && r.request().method() === method)
    await button('保存设定').click()
    const response = await result
    assert.ok(response.ok(), await response.text())
    return (await response.json()).data
  }
  const reopen = async name => {
    await button('返回').click()
    await button(name).waitFor()
    await page.reload()
    await button(name).click()
    await page.locator('input[value="' + name + '"]').waitFor()
  }
  const entities = studio + '/entities/'
  const role = async id => {
    const list = async () => (await send(entities + 'character?project_id=' + id)).items
    await page.goto(origin + '/projects/' + id + '?tab=actors')
    await page.getByRole('link', { name: '制作角色', exact: true }).click()
    await start('新建制作角色')
    await field('名称').fill('  ')
    await button('保存设定').click()
    await page.getByText('请输入名称', { exact: true }).waitFor()
    await field('名称').fill('取消的草稿')
    assert.deepEqual(await list(), [])
    await editor('新建制作角色').getByRole('button', { name: '返回', exact: true }).click()
    await button('放弃修改并离开').click()
    await editor('新建制作角色').waitFor({ state: 'hidden' })
    assert.deepEqual(await list(), [])
    await start('新建制作角色')
    await field('名称').fill('青年林渡')
    const saved = await save('character', 'POST')
    assert.equal(saved.project_id, id)
    const url = entities + 'character/' + saved.id
    assert.deepEqual((await send(url + '/images')).items, [])
    await editor('青年林渡').getByText('制作角色', { exact: true }).waitFor()
    await reopen('青年林渡')
    await button('默认演员 · 未选角').waitFor()
    assert.equal(await field('角色设定').inputValue(), '')
    assert.deepEqual(await send(url + '/looks'), [])
    await button('定妆照').click()
    await page.getByText('暂无定妆照', { exact: true }).waitFor()
    await button('返回档案照').click()
    assert.match(await field('角色设定').getAttribute('placeholder') ?? '', /外貌.*造型要求/)
    const requirements = '二十岁上下，身形瘦削。'
    await field('角色设定').fill(requirements)
    await save('character', 'PATCH')
    await reopen('青年林渡')
    assert.equal(await field('角色设定').inputValue(), requirements)
    assert.equal((await list()).length, 1)
    assert.deepEqual((await send(entities + 'actor?project_id=' + id)).items, [])
    return url
  }

  const empty = await project()
  const existing = await project()
  const identities = id => studio + '/projects/' + id + '/story-identities'
  const chapter = await send(studio + '/chapters', {
    id: crypto.randomUUID(), project_id: existing, index: 0, title: '归航', raw_text: '青年林渡回来了。',
  })
  await send(identities(existing), {
    request_id: crypto.randomUUID(), expected_revision: 0,
    attributes: { display_name: '青年林渡', identification: '归来的船长', kind: 'person' },
  })
  const story = async () => Promise.all([send(identities(existing)), send(studio + '/chapters/' + chapter.id)])
  const before = await story()
  const writes = []
  page.on('request', request => {
    if (['POST', 'PATCH', 'PUT', 'DELETE'].includes(request.method())) writes.push(new URL(request.url()).pathname)
  })
  const first = await role(empty)
  assert.deepEqual((await send(identities(empty))).items, [])
  const second = await role(existing)
  assert.notEqual(first, second)
  const search = page.getByLabel('搜索项目资源', { exact: true })
  await button('返回').click()
  const filtered = page.waitForResponse(r => new URL(r.url()).searchParams.get('q') === '青年')
  await search.fill('青年')
  await search.press('Enter')
  await filtered
  await button('青年林渡').click()
  await field('名称').fill('青年船长')
  await save('character', 'PATCH')
  await button('返回').click()
  await button('青年船长').waitFor()
  assert.equal(await search.inputValue(), '青年')
  assert.equal((await send(first)).name, '青年林渡')
  assert.equal((await send(second)).name, '青年船长')
  const move = await page.request.patch(second, { data: { project_id: empty, name: '越界' } })
  assert.equal(move.status(), 422)
  assert.equal((await send(second)).project_id, existing)
  assert.equal((await send(second)).name, '青年船长')
  const otherActor = await send(entities + 'actor', {
    id: crypto.randomUUID(), project_id: empty, name: '江涛',
  })
  const cast = await page.request.put(second + '/default-actor', {
    data: { actor_id: otherActor.id, expected_actor_id: null },
  })
  assert.equal(cast.status(), 422)
  assert.equal((await send(second)).default_actor_id, null)
  assert.deepEqual(await story(), before)
  await page.goto(origin + '/assets')
  await page.getByRole('tab', { name: /演员$/ }).click()
  assert.equal(await page.getByRole('tab', { name: /角色/ }).count(), 0)
  assert.equal(await button('新建制作角色').count(), 0)
  for (const project_id of [null, undefined, '  ']) {
    const libraryRole = await page.request.post(entities + 'character', {
      data: { id: crypto.randomUUID(), name: '青年林渡', project_id },
    })
    assert.equal(libraryRole.status(), 422)
  }
  assert.deepEqual(writes, [entities + 'character', first, entities + 'character', second, second]
    .map(url => new URL(url).pathname))
} finally {
  await cleanup()
}
