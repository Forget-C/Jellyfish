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
  const local = await create(empty)
  await enter(empty)
  await button('江涛').click()
  await field('名称').fill('江涛甲')
  const tag = page.getByRole('combobox', { name: '标签' })
  await tag.fill('虚拟', { timeout: 5000 })
  await tag.press('Enter')
  const updated = await save('PATCH')
  assert.ok(updated.ok(), await updated.text())
  assert.deepEqual((await send(local)).tags, ['虚拟'])
} finally {
  await cleanup()
}
