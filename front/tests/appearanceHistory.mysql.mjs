// 样本 A：从产品入口生成，经公开任务、原件与提供方实收核对，尚未采用。
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'
import { defaultPrompt } from './appearancePrompt.mjs'

const { api, studio, origin, device, cleanup } = await storyRuntime({
  prefix: 's05a3_t02-', port: 28302, apiPort: 29302,
  env: { PORTRAIT_BROWSER_FIXTURE: '1', CHAPTER_IDENTITY_TEST: '1' },
})
try {
  let page = await device({ viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send, track } = storyboardRequests(page, controls)
  const project = await send(studio + '/projects', { id: crypto.randomUUID(), name: '潮汐', style: '真人都市' })
  const checkEmpty = async () => {
    for (const kind of ['actor', 'character']) {
      assert.deepEqual((await send(studio + '/entities/' + kind + '?project_id=' + project.id)).items, [])
    }
  }
  const subject = ['default', 'artist']
  await send(controls, { subject, pause_worker: true, media_hold: true })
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
  const { data: { task_id, creation_id, batch_id } } = await response.json()
  const tasks = api + '/api/v1/film/tasks'
  const resultUrl = tasks + '/' + task_id + '/result'
  // Each visit starts from a fresh browser context, without the creation page or its cache.
  const visit = async status => {
    await page.close()
    page = await device({ viewport: { width: 1440, height: 900 } })
    track(page)
    await page.goto(origin)
    await page.getByRole('button', { name: '任务中心', exact: true }).click()
    await page.getByRole('dialog', { name: '任务中心' }).getByRole('button', { name: /历\s*史/ }).click()
    const history = page.getByRole('dialog', { name: '任务历史' })
    const row = history.getByRole('row').filter({ hasText: '潮汐' }).filter({ hasText: '外貌候选' })
    await row.getByText(status, { exact: true }).waitFor({ timeout: 5000 })
    const returned = page.waitForResponse(r => r.url().endsWith('/tasks/' + task_id + '/result'))
    await row.getByRole('button', { name: '查看结果' }).click()
    assert.deepEqual((await (await returned).json()).data.metadata, { appearance_candidate: {
      model_id: 'story-image-model',
      direction: {
        style: '现实 · 真人都市', portrait_template: '清晰呈现稳定的五官特征，背景简洁，弱化剧情和特定妆造。',
        actor_features: '', performance: '', suggestion: '',
      },
      creation_id, batch_id, source_character_id: null, source_character_name: null, references: [],
      project_id: project.id, appearance, execution_prompt: defaultPrompt(appearance), model_name: 'gpt-image-1', count: 1, target_ratio: '1:1',
    } })
    const dialog = page.getByRole('dialog', { name: '任务结果' })
    await dialog.getByText('#' + task_id, { exact: false }).waitFor()
    await dialog.getByText('gpt-image-1', { exact: true }).waitFor()
    assert.equal(await dialog.getByText(appearance, { exact: true }).count(), 1)
    await dialog.getByText(defaultPrompt(appearance), { exact: true }).waitFor()
    await dialog.getByText('目标比例 1:1 · 1 张', { exact: true }).waitFor({ timeout: 4000 })
    return dialog
  }
  await (await visit('排队中')).getByText('外部执行 · 未进入').waitFor({ timeout: 4000 })
  await send(controls, { pause_worker: false })
  for (let i = 0; i < 100 && !(await send(controls)).media_calls.length; i++) await page.waitForTimeout(100)
  await (await visit('运行中')).getByText('外部执行 · 受理与产出无法核实').waitFor({ timeout: 4000 })
  await send(controls, { media_hold: false })
  for (let i = 0; i < 100 && (await send(resultUrl)).status !== 'succeeded'; i++) await page.waitForTimeout(100)
  const dialog = await visit('已完成')
  await dialog.locator('li img').waitFor()
  for (const label of ['外部执行 · 已受理并生成', '文件归档 · 已归档', '原目标 · 无需写入', '已归档，待采用']) {
    await dialog.getByText(label).waitFor({ timeout: 4000 })
  }
  await checkEmpty()
  const result = await send(resultUrl)
  const file = studio + '/files/' + result.outputs[0].file_id
  const bytes = await (await page.request.get(file + '/download')).body()
  assert.equal(bytes.readUInt32BE(16), 64)
  assert.equal(bytes.readUInt32BE(20), 96)
  assert.equal(await dialog.locator('li img').getAttribute('data-preview-file-id'), result.outputs[0].file_id)
  const digest = createHash('sha256').update(bytes).digest('hex')
  assert.equal(digest, '2d2fd0eeb8cbb777337e73c582668bc1bc7eaaee0d94850b99c6e8456e5443ce')
  await send(controls, { unavailable_media_key: 'generated/' + task_id + '/0' })
  const unavailable = await visit('已完成')
  await unavailable.getByText('图片暂不可预览').waitFor()
  await send(controls, { unavailable_media_key: null })
  for (const deniedSubject of [subject, ['another', 'admin']]) {
    await send(controls, { subject: deniedSubject, denied_projects: deniedSubject === subject ? [project.id] : [] })
    assert.deepEqual((await send(tasks)).items, [])
    for (const url of [resultUrl, file, file + '/download', studio + '/projects/' + project.id]) {
      const denied = await page.request.get(url)
      assert.ok([403, 404].includes(denied.status()), url + ' ' + denied.status())
    }
  }
  // A project file remains readable without access to the creator's private task.
  const generation = studio + '/generation-tasks'
  const rounds = generation + '/appearance-candidates/' + creation_id + '/rounds'
  const scoped = rounds + '?project_id=' + project.id
  const submit = generation + '/projects/' + project.id + '/appearance-candidates'
  const data = response.request().postDataJSON()
  const headers = { 'Idempotency-Key': response.request().headers()['idempotency-key'] }
  assert.ok(headers['Idempotency-Key'])
  for (const user of ['reader', 'editor', 'library-manager']) {
    await send(controls, { subject: ['default', user] })
    assert.deepEqual((await send(tasks)).items, [])
    assert.deepEqual((await send(tasks + '?project_id=' + project.id)).items, [])
    const detail = await send(file)
    assert.deepEqual(await (await page.request.get(file + '/download')).body(), bytes)
    assert.equal(detail.id, result.outputs[0].file_id)
    for (const view of [detail, (await send(studio + '/files')).items]) {
      for (const hidden of [appearance, creation_id, batch_id]) assert.ok(!JSON.stringify(view).includes(hidden))
    }
    for (const url of [resultUrl, scoped, rounds]) assert.equal((await page.request.get(url)).status(), 404)
    const replay = await page.request.post(submit, { data, headers })
    assert.equal(replay.status(), user === 'reader' ? 403 : 409)
    const more = await page.request.post(submit, { data: { appearance: '另一次', creation_id } })
    assert.ok([403, 404].includes(more.status()), await more.text())
    const retry = await page.request.post(generation + '/appearance-tasks/' + task_id + '/retry')
    assert.equal(retry.status(), 404)
    process.stdout.write(JSON.stringify({ user, file: detail.id, replay: replay.status(), more: more.status(), retry: retry.status() }) + '\n')
  }
  await send(controls, { subject })
  assert.deepEqual((await send(scoped)).map(row => row.task_ids), [[task_id]])
  assert.equal((await page.request.get(rounds)).status(), 404)
  const restored = await visit('已完成')
  await restored.locator('li img').waitFor()
  await checkEmpty()
  const { media_calls, calls } = await send(controls)
  assert.deepEqual(calls, [])
  assert.equal(media_calls.length, 1)
  assert.equal(media_calls[0].body.prompt, defaultPrompt(appearance))
  process.stdout.write(JSON.stringify({ project: project.id, task_id, file, digest, media: media_calls[0].body, calls, metadata: result.metadata }) + '\n')
} finally {
  await cleanup()
}
