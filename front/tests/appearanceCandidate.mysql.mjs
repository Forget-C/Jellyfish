// 样本 A：从产品入口生成，经公开任务、原件与提供方实收核对，尚未采用。
import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await storyRuntime({
  prefix: 's05a3_t01-', port: 28301, apiPort: 29301,
  env: { PORTRAIT_BROWSER_FIXTURE: '1', CHAPTER_IDENTITY_TEST: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const project = await send(studio + '/projects', { id: crypto.randomUUID(), name: '潮汐', style: '真人都市' })
  const checkEmpty = async () => {
    for (const kind of ['actor', 'character']) {
      assert.deepEqual((await send(studio + '/entities/' + kind + '?project_id=' + project.id)).items, [])
    }
  }
  await checkEmpty()
  await page.goto(origin + '/projects/' + project.id + '?tab=actors')
  await page.getByRole('button', { name: '新建', exact: true }).first().click()
  await page.getByRole('button', { name: /^智能创建/ }).click({ timeout: 5000 })
  const appearance = '青年短发，鼻梁有一颗小痣'
  await page.getByRole('textbox', { name: '外貌要求' }).fill(appearance)
  await page.getByText(/潮汐.*候选.*1 张辨识图/).waitFor()
  const submission = page.waitForResponse(r => r.url().endsWith('/appearance-candidates') && r.request().method() === 'POST')
  await page.getByRole('button', { name: '生成候选', exact: true }).click()
  const response = await submission
  assert.equal(response.status(), 201, await response.text())
  const { data: { task_id } } = await response.json()
  await page.getByText('已归档，待采用', { exact: true }).waitFor()
  const result = await send(api + '/api/v1/film/tasks/' + task_id + '/result')
  assert.equal(result.status, 'succeeded')
  assert.equal(result.outputs.length, 1)
  assert.equal(result.initiator_user_id, 'admin')
  assert.equal(result.outputs[0].delivery_status, 'skipped')
  assert.equal(result.outputs[0].delivery_reason, 'appearance_candidate')
  const { items } = await send(api + '/api/v1/film/tasks?project_id=' + project.id)
  assert.deepEqual(items.map(row => [row.task_id, row.target_type, row.target_id, row.project_id]),
    [[task_id, 'appearance_candidate', project.id, project.id]])
  const file = studio + '/files/' + result.outputs[0].file_id
  const detail = await send(file)
  assert.deepEqual(detail.projects, { [project.id]: project.name })
  assert.equal(detail.usage_status, 'history')
  const original = await page.request.get(file + '/download')
  assert.equal(original.status(), 200)
  const bytes = await original.body()
  assert.equal(bytes.subarray(1, 4).toString(), 'PNG')
  assert.equal(bytes.readUInt32BE(16), 64)
  assert.equal(bytes.readUInt32BE(20), 96)
  assert.equal((await page.request.delete(file + '?project_id=' + project.id)).status(), 409)
  await checkEmpty()
  assert.deepEqual((await send(file)).asset_locations, [])
  const endpoint = studio + '/generation-tasks/projects/' + project.id + '/appearance-candidates'
  for (const data of [{ appearance: '　' }, { appearance, target_id: project.id }]) {
    assert.equal((await page.request.post(endpoint, { data })).status(), 422)
  }
  const subject = ['default', 'admin']
  for (const denial of [{ denied_actions: ['execute'] }, { denied_actions: ['create'] }, { denied_projects: [project.id] }]) {
    await send(controls, { subject, ...denial })
    const denied = await page.request.post(endpoint, { data: { appearance } })
    assert.equal(denied.status(), 403, await denied.text())
  }
  await send(controls, { subject })
  assert.deepEqual((await send(api + '/api/v1/film/tasks?project_id=' + project.id)).items.map(row => row.task_id), [task_id])
  const { media_calls, calls } = await send(controls)
  assert.deepEqual(calls, [])
  assert.equal(media_calls.length, 1)
  assert.equal(media_calls[0].body.n, 1)
  assert.equal(media_calls[0].body.model, 'gpt-image-1')
  assert.equal(media_calls[0].body.prompt, appearance)
  console.log({ project: project.id, task_id, file: detail.id, media: media_calls[0].body, calls })
} finally {
  await cleanup()
}
