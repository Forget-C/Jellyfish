import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await storyRuntime({
  prefix: 's05a5_t26-', port: 25526, apiPort: 25626,
  env: { PORTRAIT_BROWSER_FIXTURE: '1', CHAPTER_IDENTITY_TEST: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const project = await send(studio + '/projects', { id: crypto.randomUUID(), name: '归航', style: '真人都市' })
  const login = async (user, denied_projects = [], tenant = 'default') => {
    await page.goto('about:blank')
    await send(controls, { subject: [tenant, user], denied_projects })
  }
  await login('artist')
  const files = studio + '/files'
  const buffer = await page.screenshot()
  const upload = await page.request.post(files + '/upload', { multipart: {
    file: { name: 'private26.png', buffer, mimeType: 'image/png' },
  } })
  assert.ok(upload.ok(), await upload.text())
  const personal = (await upload.json()).data.id
  const button = name => page.getByRole('button', { name, exact: true })
  await page.goto(origin + '/projects/' + project.id + '?tab=actors')
  await button('新建').first().click()
  await page.getByRole('button', { name: /^智能创建/ }).click()
  const appearance = '青年黑发，额前两缕银丝'
  await page.getByRole('textbox', { name: '外貌要求' }).fill(appearance)
  const submission = page.waitForResponse(r => r.url().endsWith('/appearance-candidates') && r.request().method() === 'POST')
  await button('生成候选').click()
  const response = await submission
  assert.equal(response.status(), 201, await response.text())
  const task = (await response.json()).data.task_id
  await page.getByText('已归档，待采用', { exact: true }).waitFor()
  const result = api + '/api/v1/film/tasks/' + task + '/result'
  const output = (await send(result)).outputs[0].file_id
  const path = files + '/' + output
  const download = async id => {
    const res = await page.request.get(files + '/' + id + '/download')
    assert.equal(res.status(), 200)
    return res.body()
  }
  const bytes = await download(output)
  assert.notDeepEqual(bytes, buffer)
  const owner = async () => {
    const saved = await send(result)
    assert.equal(saved.initiator_user_id, 'artist')
    assert.equal(saved.status, 'succeeded')
    assert.equal(saved.outputs[0].file_id, output)
    const file = await send(path)
    assert.deepEqual(file.projects, { [project.id]: project.name })
    assert.equal(file.usage_status, 'unknown')
    assert.equal(file.usage_count, null)
    assert.deepEqual(file.task_locations, [{ task_id: task, role: 'output', state: 'history' }])
    assert.deepEqual((await send(files + '/' + personal)).projects, {})
    assert.deepEqual(await download(personal), buffer)
    assert.deepEqual(await download(output), bytes)
  }
  await owner()
  const denied = async (request, statuses = [403, 404]) => {
    const res = await request
    assert.ok(statuses.includes(res.status()), res.url() + ' ' + res.status())
    assert.ok(!(await res.text()).includes(appearance))
  }
  const endpoint = studio + '/generation-tasks/projects/' + project.id + '/appearance-candidates'
  const replay = () => page.request.post(endpoint, {
    data: response.request().postDataJSON(), headers: { 'Idempotency-Key': response.request().headers()['idempotency-key'] },
  })
  await login('reader')
  assert.deepEqual(await download(output), bytes)
  const visible = await send(path)
  assert.ok(!JSON.stringify(visible).includes(appearance))
  await page.goto(origin + '/files')
  await button('预览' + visible.name).click()
  const dialog = page.getByRole('dialog')
  await dialog.waitFor()
  assert.ok(!(await dialog.innerHTML()).includes(appearance))
  await denied(replay(), [403, 404, 409])
  await denied(page.request.post(studio + '/entities/actor/image-source', { data: {
    project_id: project.id, id: crypto.randomUUID(), name: '江涛', images: [{ file_id: output, view_angle: 'FRONT' }],
  } }))
  for (const [user, excluded, tenant] of [
    ['reader', [], 'default'], ['library-user', [project.id], 'default'], ['artist', [], 'other'], ['artist', [project.id], 'default'],
  ]) {
    await login(user, excluded, tenant)
    await denied(page.request.get(result))
    const ids = (await send(files)).items.map(row => row.id)
    for (const [id, allowed] of [[personal, user === 'artist' && tenant === 'default'], [output, user === 'reader']]) {
      assert.equal(ids.includes(id), allowed, user + ' ' + id)
      if (!allowed) for (const suffix of ['', '/download']) await denied(page.request.get(files + '/' + id + suffix))
    }
  }
  await denied(replay(), [403, 404, 409])
  await login('artist')
  const original = (await (await replay()).json()).data
  assert.equal(original.task_id, task)
  assert.equal(original.reused, true)
  await owner()
  assert.deepEqual((await send(studio + '/entities/actor?project_id=' + project.id)).items, [])
  const calls = await send(controls)
  assert.equal(calls.media_calls.length, 1)
  assert.deepEqual(calls.calls, [])
  process.stdout.write(JSON.stringify({ task, personal, output, sha256: createHash('sha256').update(bytes).digest('hex') }) + '\n')
} finally {
  await cleanup()
}
