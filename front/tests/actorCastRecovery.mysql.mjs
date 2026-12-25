import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { assignActor } from './lookConfirmations.mjs'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

process.env.S05A_NO_GENERATION = '1'
const { api, studio, origin, device, cleanup } = await storyRuntime({
  prefix: 's05a2_t38-', port: 38438, apiPort: 39438, env: { CHAPTER_IDENTITY_TEST: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const { send } = storyboardRequests(page, api + '/test/runtime-controls')
  const tasks = api + '/api/v1/film/tasks'
  const before = await send(tasks)
  const project = await send(studio + '/projects', { id: crypto.randomUUID(), name: '回执', style: '真人都市' })
  const actors = studio + '/entities/actor/'
  const roles = studio + '/entities/character/'
  const create = (url, name, project_id = project.id) => send(url.slice(0, -1), {
    id: crypto.randomUUID(), name, project_id, ...(url === roles ? { description: '黑发' } : { hair: '黑发' }),
  })
  const source = await create(actors, '江涛', null)
  const original = await create(actors, '江河')
  const role = roles + (await create(roles, '林渡')).id
  const other = roles + (await create(roles, '青年林渡')).id
  await assignActor(send, role, original.id)
  const current = async () => (await send(role)).default_actor_id
  const count = async () => (await send(actors + '?project_id=' + project.id)).pagination.total
  const photos = async id => (await send(actors + id + '/images')).items.filter(row => row.file_id)
  const bytes = execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=blue:s=96x64', '-frames:v', '1', '-f', 'image2pipe', '-c:v', 'png', 'pipe:1'])
  const upload = await page.request.post(studio + '/files/upload', {
    multipart: { file: { name: 'blue.png', mimeType: 'image/png', buffer: bytes } },
  })
  assert.ok(upload.ok(), await upload.text())
  const file_id = (await upload.json()).data.id
  await send(actors + source.id + '/images', { file_id, view_angle: 'FRONT' })
  const file = studio + '/files/'
  const initial = await photos(source.id)
  assert.equal((await send(file + file_id)).usage_count, 1)
  assert.equal((await page.request.delete(file + file_id)).status(), 409)

  // Forward once to the real backend. Only discard a confirmed success.
  async function lose(suffix, click) {
    let status
    await page.route('**' + suffix, async route => {
      const response = await route.fetch()
      status = response.status()
      if (!response.ok()) return route.fulfill({ response })
      await route.abort('connectionreset')
    }, { times: 1 })
    const [request] = await Promise.all([
      page.waitForEvent('requestfailed', r => r.url().endsWith(suffix)),
      click(),
    ])
    assert.ok(status >= 200 && status < 300)
    const body = request.postDataJSON()
    console.log('lost', suffix, status, body.id ?? body.request_id)
    await page.locator('button.ant-btn-loading').first().waitFor({ state: 'hidden' })
    return body
  }
  async function retry(suffix, body, click) {
    const [response] = await Promise.all([
      page.waitForResponse(r => r.url().endsWith(suffix)),
      click(),
    ])
    assert.deepEqual(response.request().postDataJSON(), body)
    assert.ok(response.ok(), await response.text())
    console.log('retry', suffix, response.status())
  }
  const button = name => page.getByRole('button', { name, exact: true })
  const writes = []
  page.on('request', request => {
    if (['POST', 'PUT'].includes(request.method())) writes.push(request.url().split('/').at(-1))
  })
  await page.goto(origin + '/projects/' + project.id + '?tab=roles')
  await button('林渡').click()
  await button('默认演员 · 江河').click()
  await button('从资产库导入演员').click()
  await button('选择江涛').click()
  await page.getByLabel('副本名称', { exact: true }).fill('江海')
  const introduce = () => button('导入并指定').click()
  const imported = await lose('/image-source', introduce)
  assert.equal(await current(), original.id)
  assert.equal((await send(actors + imported.id)).source_id, source.id)
  const saved = await photos(imported.id)
  assert.equal(saved.length, 1)
  const independent = file + saved[0].file_id
  assert.notEqual(saved[0].file_id, file_id)
  assert.equal((await send(independent)).usage_count, 1)
  const cast = await lose('/default-actor', () => retry('/image-source', imported, introduce))
  assert.equal(await current(), imported.id)
  assert.ok(cast.request_id)
  // The import drawer recovers through a role read when the selected actor already matches.
  await button('重试指定').click()
  await button('默认演员 · 江海').waitFor()
  await send(role + '/default-actor', cast, 'PUT')
  assert.equal(await current(), imported.id)
  await button('默认演员 · 江海').click()
  assert.equal(await count(), 2)
  assert.deepEqual(await photos(imported.id), saved)
  assert.equal((await send(independent)).usage_count, 1)
  await button('衍生所选演员').click()
  const form = page.getByRole('dialog', { name: '衍生演员', exact: true })
  await form.getByRole('textbox', { name: '名称', exact: true }).fill('江川')
  const derive = () => button('确认衍生').click()
  const child = await lose('/derive', derive)
  assert.equal((await send(actors + child.id)).derived_from_id, imported.id)
  const members = await photos(child.id)
  assert.equal(members.length, 1)
  assert.equal(members[0].file_id, saved[0].file_id)
  await form.locator('.ant-alert-error').waitFor()
  const retryDerivation = form.getByRole('button', { name: '确认衍生', exact: true })
  await retryDerivation.and(page.locator(':enabled')).waitFor()
  await retry('/derive', child, () => retryDerivation.press('Enter'))
  await page.getByText(/已建档.*江川.*取消/).waitFor()
  assert.equal(await current(), imported.id)
  const select = () => button('保存选角').click()
  const choice = await lose('/default-actor', select)
  assert.equal(await current(), child.id)
  await assignActor(send, role, original.id)
  await retry('/default-actor', choice, select)
  await button('默认演员 · 江河').waitFor()
  assert.equal(await current(), original.id)
  assert.deepEqual(writes, ['image-source', 'image-source', 'default-actor', 'derive', 'derive', 'default-actor', 'default-actor'])
  const reject = async (url, data, status, method = 'POST') => {
    const result = await page.request.fetch(url, { data, method })
    assert.equal(result.status(), status, await result.text())
    console.log('rejected', url, status)
  }
  await reject(other + '/default-actor', choice, 409, 'PUT')
  await reject(role + '/default-actor', { ...choice, actor_id: original.id }, 409, 'PUT')
  await reject(role + '/default-actor', { ...choice, expected_actor_id: original.id }, 409, 'PUT')
  await assignActor(send, role, null)
  const records = [
    [child, actors + imported.id + '/derive', choice],
    [imported, actors + 'image-source', cast],
  ]
  for (const [body, url, receipt] of records) {
    await reject(url, { ...body, name: '不同内容' }, 409)
    assert.equal((await send(url, body)).id, body.id)
    await send(role + '/default-actor', receipt, 'PUT')
    assert.equal(await current(), null)
  }
  assert.equal(await count(), 3)
  assert.deepEqual(await photos(child.id), members)
  assert.deepEqual(await photos(imported.id), saved)
  assert.equal((await send(independent)).usage_count, 2)
  assert.deepEqual(await (await page.request.get(independent + '/download')).body(), bytes)
  for (const [body, path, receipt] of records) {
    const url = actors + body.id
    const { review } = await send(url + '/removal')
    const deleted = await page.request.delete(url + '?review=' + review)
    assert.ok(deleted.ok(), await deleted.text())
    await reject(path, body, 404)
    await reject(role + '/default-actor', receipt, 422, 'PUT')
    assert.equal((await page.request.get(url)).status(), 404)
    assert.equal((await send(independent)).usage_count, body === child ? 1 : 0)
    assert.equal(await current(), null)
  }
  assert.equal(await count(), 1)
  assert.equal((await send(other)).default_actor_id, null)
  assert.equal((await send(actors + source.id)).name, source.name)
  assert.deepEqual(await photos(source.id), initial)
  assert.equal((await send(file + file_id)).usage_count, 1)
  assert.deepEqual(await (await page.request.get(file + file_id + '/download')).body(), bytes)
  assert.deepEqual(await send(tasks), before)
} finally {
  await cleanup()
}
