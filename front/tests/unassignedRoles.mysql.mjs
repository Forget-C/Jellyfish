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
    await editor(name).getByRole('button', { name: '返回', exact: true }).click()
    await editor(name).waitFor({ state: 'hidden' })
    await page.reload()
    await button(name).click()
    await page.locator('input[value="' + name + '"]').waitFor()
  }
  const entities = studio + '/entities/'
  const role = async id => {
    const list = async () => (await send(entities + 'character?project_id=' + id)).items
    await page.goto(origin + '/projects/' + id + '?tab=roles')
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
    const requirements = '二十岁上下，身形瘦削。'

    const saved = await save('character', 'POST')
    assert.equal(saved.project_id, id)
    const url = entities + 'character/' + saved.id
    assert.deepEqual((await send(url + '/images')).items, [])
    await reopen('青年林渡')
    await button('默认演员 · 未选角').waitFor()
    assert.equal(await field('角色设定').inputValue(), '')
    await field('角色设定').clear()
    assert.match(await field('角色设定').getAttribute('placeholder') ?? '', /外貌.*造型要求/)
    await field('角色设定').fill('离家十年的船长。' + requirements)
    await save('character', 'PATCH')
    assert.equal((await list()).length, 1)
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
  assert.deepEqual(await story(), before)
  assert.deepEqual(writes, [entities + 'character', first, entities + 'character', second]
    .map(url => new URL(url).pathname))
} finally {
  await cleanup()
}
