import assert from 'node:assert/strict'
import { storyboardRequests } from './browser-runtime.mjs'
import { storyRuntime } from './story-runtime.mjs'

const { api, studio, origin, device, cleanup } = await storyRuntime({
  env: { PORTRAIT_BROWSER_FIXTURE: '1' },
  prefix: 's05a22-', port: 15122, apiPort: 18122,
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
  const entity = path + '/' + role.id

  await page.goto(origin + '/projects/' + project_id + '?tab=roles')
  const button = name => page.getByRole('button', { name, exact: true })
  page.setDefaultTimeout(6000)
  await button(role.name).click()
  await button('定妆照').click()
  await button('生成新套').click()
  await page.getByLabel('新套名称').fill('雪夜')
  await button('保存并配置生成').click()
  await page.getByText('林渡 · 定妆照 · 雪夜', { exact: true }).waitFor()
  assert.deepEqual(await send(entity + '/looks'), [])
  const { provider_id } = await request(api + '/api/v1/llm/models/story-image-model')
  const provider = api + '/api/v1/llm/providers/' + provider_id
  await request(provider, { status: 'disabled' }, 'PATCH')
  await button('生成').last().click()
  await page.getByText(/设定已保存，生成提交失败/).first().waitFor()
  assert.deepEqual((await request(controls)).media_calls, [])
  await request(provider, { status: 'active' }, 'PATCH')
  await request(controls, { media_hold: true })
  const tasks = entity + '/looks/'
  const accepted = page.waitForResponse(r => r.url().includes(tasks) && r.url().endsWith('/tasks'))
  await button('生成').last().click()
  const response = await accepted
  assert.ok(response.ok(), await response.text())
  const receipt = (await response.json()).data
  await page.reload()
  await button(role.name).click()
  await button('定妆照').click()
  await page.getByText('生成中', { exact: true }).first().waitFor()
  const pending = await send(entity + '/looks?include_pending=true')
  assert.equal(pending.length, 1)
  assert.equal(pending[0].tasks[0].task_id, receipt.task_id)
  assert.deepEqual(pending[0].images, [])
  assert.deepEqual(await send(entity + '/looks'), [])
  await request(controls, { media_hold: false })
  await page.getByText('生成成功', { exact: true }).waitFor({ timeout: 20000 })
  const [saved] = await send(entity + '/looks')
  assert.equal(saved.name, '雪夜')
  assert.equal(saved.images.length, 1)
  const [img] = saved.images
  assert.ok(img.is_primary && img.is_view_default && img.view_angle === 'FRONT')
  const result = await request(api + '/api/v1/film/tasks/' + receipt.task_id + '/result')
  assert.equal(result.status, 'succeeded')
  assert.equal(result.outputs[0].delivery_status, 'published')
  assert.equal(result.outputs[0].file_id, img.file_id)
  const download = async id => {
    const response = await page.request.get(studio + '/files/' + id + '/download')
    assert.ok(response.ok())
    return response.body()
  }
  const bytes = await download(img.file_id)
  assert.deepEqual([bytes.readUInt32BE(16), bytes.readUInt32BE(20)], [72, 96])
  const gallery = async () => (await send(entity + '/images')).items.filter(item => item.file_id)
  assert.deepEqual(await gallery(), [])
  await button('返回档案照').click()
  await button('生成图片').click()
  await button('生成').last().click()
  await page.getByText('本图生成记录', { exact: true }).filter({ visible: true }).waitFor()
  const [portrait] = await gallery()
  assert.notDeepEqual(await download(portrait.file_id), bytes)
  assert.deepEqual(await send(entity + '/looks'), [saved])
  const calls = (await request(controls)).media_calls
  assert.equal(calls.length, 2)
  assert.match(calls[0].body.prompt, /雪夜/)
  assert.doesNotMatch(calls[1].body.prompt, /雪夜/)
  await request(controls, { media_fail_next: true })
  await button('定妆照').click()
  await button('生成定妆照').click()
  await button('生成').last().click()
  await page.getByText('生成失败', { exact: true }).first().waitFor({ timeout: 15000 })
  await page.reload()
  await button(role.name).click()
  await button('定妆照').click()
  await page.getByText('生成失败', { exact: true }).first().waitFor()
  const [{ tasks: history }] = await send(entity + '/looks?include_pending=true')
  const failed = history.find(item => item.status === 'failed')
  assert.ok(failed.error)
  assert.equal(history.length, 2)
  assert.deepEqual(await send(entity + '/looks'), [saved])
  assert.equal((await request(controls)).media_calls.length, 3)
  console.log({ project_id, role: role.id, receipt, saved, img, failed })
} finally { await cleanup() }
