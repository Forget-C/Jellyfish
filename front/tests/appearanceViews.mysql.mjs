// D、M：逐个确认视角，后一个先归档，不能按返回顺序标注。
import { recordEvidence } from './appearance-evidence.mjs'
import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'
import { defaultPrompt } from './appearancePrompt.mjs'

const { api, studio, origin, device, cleanup } = await storyRuntime({
  prefix: 's05a3_t13-', port: 28313, apiPort: 29313,
  env: { PORTRAIT_BROWSER_FIXTURE: '1', CHAPTER_IDENTITY_TEST: '1', CANDIDATE_VIEWS: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const project = await send(studio + '/projects', { id: crypto.randomUUID(), name: '风帆', style: '真人都市' })
  await page.goto(origin + '/projects/' + project.id + '?tab=actors')
  const button = name => page.getByRole('button', { name, exact: true })
  await button('新建').first().click()
  await page.getByRole('button', { name: /^智能创建/ }).click()
  const appearance = '短发'
  await page.getByRole('textbox', { name: '外貌要求' }).fill(appearance)
  await page.getByText(/风帆.*候选.*1 张辨识图/).waitFor()
  await page.getByText(/gpt-image-1.*目标比例 1:1.*1 次请求/).waitFor({ timeout: 4500 })
  await button('增加一张').click()
  for (const [i, name] of ['正面', '侧面'].entries()) {
    await page.locator('.ant-select-item-option:visible').first().waitFor({ state: 'hidden' })
    await page.getByRole('combobox', { name: '视角 ' + (i + 1) }).click()
    await page.locator('.ant-select-item-option:visible').getByText(name, { exact: true }).click()
  }
  await page.getByText(/gpt-image-1.*目标比例 1:1.*2 次请求/).waitFor()
  const expected = ['正面', '侧面'].map(angle => defaultPrompt(appearance) + '\n视角：' + angle)
  assert.deepEqual(await page.getByRole('textbox', { name: '最终提示词' }).evaluateAll(nodes => nodes.map(n => n.value)), expected)
  assert.equal(await button('增加一张').isDisabled(), true)
  const buffer = execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=blue:s=96x64', '-frames:v', '1', '-f', 'image2pipe', '-c:v', 'png', 'pipe:1'])
  const uploaded = await page.request.post(studio + '/files/upload', { multipart: {
    file: { name: 'blue.png', mimeType: 'image/png', buffer }, project_id: project.id,
  } })
  const file = (await uploaded.json()).data.id
  await button('添加参考图').click()
  await page.locator('.file-library-image-picker button:has(img[src*="' + file + '"])').click({ timeout: 4000 })
  await page.getByText('请将候选数量减至 1 张以内。').waitFor({ timeout: 4000 })
  assert.equal(await button('生成候选').isDisabled(), true)
  await button('移除参考图 1').click()
  assert.equal(await button('生成候选').isEnabled(), true)
  const endpoint = studio + '/generation-tasks/projects/' + project.id + '/appearance-candidates'
  for (const [fields, status] of [
    [{ views: [] }, 422], [{ views: ['FRONT', 'INVALID'] }, 422],
    [{ views: ['FRONT', 'LEFT', 'BACK'] }, 422], [{ target_ratio: '4:3' }, 422],
    [{ views: ['FRONT', 'LEFT'], references: [{ file_id: file, purpose: 'appearance' }] }, 422],
    [{ expected_model_name: 'different' }, 409],
  ]) {
    const rejected = await page.request.post(endpoint, { data: { appearance, ...fields } })
    assert.equal(rejected.status(), status, await rejected.text())
  }
  const tasks = api + '/api/v1/film/tasks'
  assert.deepEqual((await send(tasks + '?project_id=' + project.id)).items, [])
  assert.deepEqual((await send(controls)).media_calls, [])
  await send(controls, { media_hold: true })
  const pending = page.waitForResponse(r => r.url().endsWith('/appearance-candidates') && r.request().method() === 'POST')
  await button('生成候选').click()
  const response = await pending
  assert.equal(response.status(), 201, await response.text())
  const { task_id, task_ids } = (await response.json()).data
  assert.equal(task_ids.length, 2)
  assert.equal(task_ids[0], task_id)
  assert.notEqual(task_ids[0], task_ids[1])
  const row = i => page.locator('div[role=status]').filter({ hasText: task_ids[i] })
  await row(1).getByText('已归档，待采用').waitFor({ timeout: 12000 })
  await row(1).getByText(/2\/2.*侧面/).waitFor({ timeout: 3000 })
  await row(0).getByText(/1\/2.*正面/).waitFor({ timeout: 3000 })
  const result = i => send(tasks + '/' + task_ids[i] + '/result')
  const first = await result(0)
  assert.equal(first.status, 'running')
  assert.deepEqual(first.outputs, [])
  const early = await result(1)
  assert.equal(early.status, 'succeeded')
  const read = async (i, item) => {
    const [output] = item.outputs
    assert.equal(output.ordinal, 0)
    assert.equal(item.outputs.length, 1)
    const original = await page.request.get(studio + '/files/' + output.file_id + '/download')
    assert.equal(original.status(), 200)
    assert.equal((await original.body()).readUInt32BE(16), 91 + i)
    assert.ok((await row(i).getByRole('img', { name: '外貌候选' }).getAttribute('src')).includes(output.file_id))
    const basis = item.metadata.appearance_candidate
    assert.equal(basis.execution_prompt, expected[i])
    assert.equal(basis.model_name, 'gpt-image-1')
    assert.equal(basis.target_ratio, '1:1')
    assert.equal(basis.count, 1)
    assert.deepEqual(basis.view, { batch_id: first.metadata.appearance_candidate.view.batch_id, position: i + 1, total: 2, angle: ['FRONT', 'LEFT'][i] })
    recordEvidence({ project: project.id, task: task_ids[i], file: output.file_id, view: basis.view })
  }
  await read(1, early)
  // 第二项已归档、第一项仍运行时，重放按原顺序找回整组。
  const key = response.request().headers()['idempotency-key']
  assert.ok(key)
  const replay = await page.request.post(endpoint, {
    data: response.request().postDataJSON(), headers: { 'Idempotency-Key': key },
  })
  assert.equal(replay.status(), 201, await replay.text())
  assert.deepEqual((await replay.json()).data, { ...(await response.json()).data, reused: true, status: 'running' })
  await send(controls, { media_hold: false })
  await row(0).getByText('已归档，待采用').waitFor({ timeout: 12000 })
  await read(0, await result(0))
  assert.deepEqual(await result(1), early)
  assert.deepEqual((await send(studio + '/entities/actor?project_id=' + project.id)).items, [])
  const { calls, media_calls } = await send(controls)
  assert.deepEqual(calls, [])
  assert.equal(media_calls.length, 2)
  assert.deepEqual(media_calls.map(({ body }) => body.prompt).sort(), [...expected].sort())
  assert.ok(media_calls.every(({ body }) => body.n === 1 && body.model === 'gpt-image-1'))
  recordEvidence({ media_calls: media_calls.map(call => call.body), calls })
} finally {
  await cleanup()
}
