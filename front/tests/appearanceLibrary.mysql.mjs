// 样本 B 第一段。从资产库生成，正式采用前不向普通成员公开。
import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await storyRuntime({
  prefix: 's05a3_t05-', port: 28305, apiPort: 29305,
  env: { PORTRAIT_BROWSER_FIXTURE: '1', CHAPTER_IDENTITY_TEST: '1' },
})
try {
  let page = await device({ viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send, track } = storyboardRequests(page, controls)
  const project = await send(studio + '/projects', { id: crypto.randomUUID(), name: '潮汐', style: '真人都市' })
  const button = name => page.getByRole('button', { name, exact: true })
  const openLibrary = async () => {
    await page.goto(origin + '/assets?tab=actor')
    await button('新建演员').first().click()
    await page.getByRole('button', { name: /^智能创建/ }).click({ timeout: 5000 })
    await page.getByText(/资产库.*候选.*1 张辨识图/).waitFor({ timeout: 5000 })
  }
  await page.goto(origin + '/projects/' + project.id + '?tab=actors')
  await button('新建').first().waitFor()
  await openLibrary()
  const appearance = '年轻男子，圆脸，短发'
  await page.getByRole('textbox', { name: '外貌要求' }).fill(appearance)
  const submission = page.waitForResponse(r => r.url().endsWith('/appearance-candidates') && r.request().method() === 'POST')
  await button('生成候选').click()
  const response = await submission
  assert.equal(response.status(), 201, await response.text())
  const { data: { task_id } } = await response.json()
  await page.getByText('已归档，待采用', { exact: true }).waitFor()
  const tasks = api + '/api/v1/film/tasks'
  const resultUrl = tasks + '/' + task_id + '/result'
  const result = await send(resultUrl)
  assert.equal(result.status, 'succeeded')
  assert.equal(result.metadata.appearance_candidate.project_id, null)
  assert.equal(result.initiator_user_id, 'admin')
  const { items } = await send(tasks)
  assert.deepEqual(items.map(row => [row.task_id, row.target_type, row.target_id, row.project_id]),
    [[task_id, 'library_appearance_candidate', 'default', null]])
  assert.deepEqual((await send(tasks + '?project_id=' + project.id)).items, [])
  const fileId = result.outputs[0].file_id
  const file = studio + '/files/' + fileId
  const detail = await send(file)
  assert.deepEqual(detail.projects, {})
  assert.equal(detail.usage_status, 'history')
  assert.deepEqual(detail.asset_locations, [])
  const original = await page.request.get(file + '/download')
  assert.equal(original.status(), 200)
  const bytes = await original.body()
  assert.equal(bytes.subarray(1, 4).toString(), 'PNG')
  assert.deepEqual((await send(studio + '/entities/actor')).items, [])
  const reopen = async () => {
    await page.context().close()
    page = await device({ viewport: { width: 1440, height: 900 } })
    track(page)
  }
  await reopen()
  await openLibrary()
  await button('找回已提交的候选').click()
  await page.getByRole('button', { name: new RegExp(task_id) }).click({ timeout: 5000 })
  await page.getByText('已归档，待采用', { exact: true }).waitFor()
  assert.equal(await page.getByRole('textbox', { name: '外貌要求' }).inputValue(), appearance)
  await reopen()
  await page.goto(origin)
  await button('任务中心').click()
  await page.getByRole('dialog', { name: '任务中心' }).getByRole('button', { name: /历\s*史/ }).click()
  const history = page.getByRole('dialog', { name: '任务历史' })
  const row = history.getByRole('row').filter({ hasText: '外貌候选' }).filter({ hasText: '资产库' })
  await row.getByRole('button', { name: '查看结果' }).click({ timeout: 5000 })
  const dialog = page.getByRole('dialog', { name: '任务结果' })
  await dialog.locator('li img').waitFor()
  assert.equal(await dialog.locator('li img').getAttribute('data-preview-file-id'), fileId)
  await reopen()
  const endpoint = studio + '/generation-tasks/library/appearance-candidates'
  const owner = ['default', 'admin']
  const visible = async () => (await send(studio + '/files')).items.some(row => row.id === fileId)
  const checkOriginal = async () => {
    assert.equal(await visible(), true)
    assert.equal((await send(file)).id, fileId)
    assert.deepEqual(await (await page.request.get(file + '/download')).body(), bytes)
  }
  await checkOriginal()
  for (const action of ['execute', 'create']) {
    await send(controls, { subject: owner, denied_actions: [action] })
    assert.equal((await page.request.post(endpoint, { data: { appearance } })).status(), 403)
  }
  await send(controls, { subject: ['default', 'library-manager'] })
  await checkOriginal()
  assert.deepEqual((await send(tasks)).items, [])
  assert.equal((await page.request.get(resultUrl)).status(), 404)
  for (const subject of [['default', 'artist'], ['another', 'admin']]) {
    await send(controls, { subject })
    assert.equal(await visible(), false)
    assert.deepEqual((await send(tasks)).items, [])
    for (const url of [file, file + '/download', resultUrl]) {
      const denied = await page.request.get(url)
      assert.ok([403, 404].includes(denied.status()), url + ' ' + denied.status())
    }
    const data = { id: crypto.randomUUID(), name: '无权采用', images: [{ file_id: fileId, view_angle: 'FRONT' }] }
    const adopt = await page.request.post(studio + '/entities/actor/image-source', { data })
    assert.ok([403, 404].includes(adopt.status()), await adopt.text())
    if (subject[0] === 'default') {
      const repeat = await page.request.post(endpoint, { data: response.request().postDataJSON() })
      assert.equal(repeat.status(), 403)
    }
    assert.equal((await page.request.post(endpoint, { data: { appearance, task_id, target_id: 'default' } })).status(), 422)
    assert.deepEqual((await send(studio + '/entities/actor')).items, [])
  }
  await send(controls, { subject: owner })
  assert.equal((await page.request.delete(file)).status(), 409)
  await checkOriginal()
  assert.deepEqual((await send(tasks)).items.map(task => task.task_id), [task_id])
  assert.deepEqual((await send(studio + '/entities/actor')).items, [])
  const share = await page.request.put(file + '/projects/' + project.id + '?request_id=' + crypto.randomUUID())
  const adoptProject = await page.request.post(studio + '/entities/actor/image-source', { data: {
    id: crypto.randomUUID(), project_id: project.id, name: '错投项目', images: [{ file_id: fileId, view_angle: 'FRONT' }],
  } })
  assert.deepEqual([share.status(), adoptProject.status()], [403, 403])
  assert.deepEqual((await send(file)).projects, {})
  const { media_calls, calls } = await send(controls)
  assert.deepEqual(calls, [])
  assert.equal(media_calls.length, 1)
  assert.equal(media_calls[0].body.prompt, appearance)
  console.log({ task_id, fileId, project: project.id, media: media_calls[0].body, calls })
} finally {
  await cleanup()
}
