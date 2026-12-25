import assert from 'node:assert/strict'
import { storyboardRequests } from './browser-runtime.mjs'
import { storyRuntime } from './story-runtime.mjs'

const { api, studio, origin, device, cleanup } = await storyRuntime({
  env: { PORTRAIT_BROWSER_FIXTURE: '1' },
  prefix: 'jellyfish-portraits-', port: 15102, apiPort: 18102,
})
try {
  const page = await device({ locale: 'zh-CN', viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send: request } = storyboardRequests(page, controls)
  const send = (path, data) => request(studio + path, data)
  const project_id = crypto.randomUUID()
  await send('/projects', { id: project_id, name: '档案照核验', style: '真人都市' })
  const path = '/entities/character'
  const role = { id: crypto.randomUUID(), name: '林渡', description: '短发，绿色衬衣', project_id }
  await send(path, role)
  await page.goto(origin + '/projects/' + project_id + '?tab=roles')
  const button = name => page.getByRole('button', { name, exact: true })
  await button(role.name).click()
  await button('默认演员 · 未选角').waitFor()
  assert.equal(await button('生成图片').count(), 0)
  const gallery = path + '/' + role.id + '/images'
  await assert.rejects(send(gallery, { view_angle: 'FRONT' }), /409 .*角色档案照已停写/)
  const actor = await send('/entities/actor', { project_id, id: crypto.randomUUID(), name: '江涛' })
  await page.reload()
  await button(role.name).click()
  await button('默认演员 · 未选角').click()
  await page.getByRole('radio', { name: actor.name, exact: true }).check()
  await button('保存选角').click()
  await button('管理江涛的档案照').click()
  await button('上传档案照').waitFor()
  assert.deepEqual((await send(gallery)).items, [])
  assert.equal((await send(path + '/' + role.id)).default_actor_id, actor.id)
  assert.deepEqual((await request(controls)).media_calls, [])
} finally { await cleanup() }
