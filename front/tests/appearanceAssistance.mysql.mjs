// 样本 C：仅把已确认的外貌文字送至受控提供方。
import { recordEvidence } from './appearance-evidence.mjs'
import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'
import { defaultPrompt } from './appearancePrompt.mjs'

const { api, studio, origin, device, cleanup } = await storyRuntime({
  prefix: 's05a3_t11-', port: 28311, apiPort: 29311,
  env: { PORTRAIT_BROWSER_FIXTURE: '1', PORTRAIT_TEXT_HTTP: '1', CHAPTER_IDENTITY_TEST: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const project = await send(studio + '/projects', { id: crypto.randomUUID(), name: '潮汐', style: '真人都市' })
  const entities = studio + '/entities/'
  const role = await send(entities + 'character', {
    id: crypto.randomUUID(), project_id: project.id, name: '林渡', description: '保密身份：工程师。外貌：短发，清瘦。服装：长大衣。',
  })
  const roles = origin + '/projects/' + project.id + '?tab=roles'
  const button = name => page.getByRole('button', { name, exact: true })
  const trial = async () => {
    await button('默认演员 · 未选角').click()
    await button('智能创建演员').click({ timeout: 4000 })
    await page.getByText(/潮汐.*候选.*1 张辨识图/).waitFor()
  }
  await page.goto(roles)
  await button('林渡').click()
  await trial()
  const appearance = () => page.getByRole('textbox', { name: '外貌要求', exact: true })
  assert.equal(await appearance().inputValue(), '短发，清瘦')
  const suggestion = page.getByRole('textbox', { name: '文字建议', exact: true })
  const textTasks = []
  const assist = async label => {
    const submitted = page.waitForResponse(r => r.url().endsWith('/appearance-assistance') && r.request().method() === 'POST')
    await button(label).click({ timeout: 4000 })
    const receipt = await submitted
    assert.equal(receipt.status(), 201, await receipt.text())
    textTasks.push((await receipt.json()).data.task_id)
    const key = receipt.request().headers()['idempotency-key']
    assert.ok(key)
    const replay = await page.request.post(receipt.url(), {
      data: receipt.request().postDataJSON(), headers: { 'Idempotency-Key': key },
    })
    assert.equal(replay.status(), 201, await replay.text())
    const { data } = await replay.json()
    assert.ok(data.reused)
    assert.equal(data.task_id, textTasks.at(-1))
  }
  await assist('提取基础外貌')
  await suggestion.waitFor({ timeout: 12000 })
  assert.equal(await suggestion.inputValue(), '清瘦，短发')
  assert.equal(await appearance().inputValue(), '短发，清瘦')
  await suggestion.fill('手改待核对')
  await page.keyboard.press('Escape')
  await button('继续编辑').click({ timeout: 4000 })
  assert.equal(await suggestion.inputValue(), '手改待核对')
  await button('放弃建议').click()
  assert.equal(await appearance().inputValue(), '短发，清瘦')
  assert.deepEqual((await send(controls)).media_calls, [])
  await send(controls, { fail_next: true })
  await assist('优化提示词')
  await page.getByText('优化提示词失败', { exact: true }).waitFor({ timeout: 12000 })
  assert.equal(await appearance().inputValue(), '短发，清瘦')
  await appearance().fill('清瘦，短发')
  await assist('优化提示词')
  await suggestion.waitFor({ timeout: 12000 })
  assert.equal(await suggestion.inputValue(), '清瘦，利落短发')
  assert.equal(await appearance().inputValue(), '清瘦，短发')
  await suggestion.fill('眉尾有痣，利落短发')
  await button('使用建议').click()
  await suggestion.waitFor({ state: 'hidden' })
  assert.equal(await appearance().inputValue(), '眉尾有痣，利落短发')
  const tasks = api + '/api/v1/film/tasks'
  const result = id => send(tasks + '/' + id + '/result')
  assert.deepEqual((await send(controls)).media_calls, [])
  const projectTasks = (await send(tasks + '?project_id=' + project.id)).items
  assert.equal(projectTasks.length, 3)
  for (const row of projectTasks) {
    assert.deepEqual([row.target_type, row.target_id, (await result(row.task_id)).initiator_user_id], ['appearance_text', project.id, 'admin'])
    assert.equal((await result(row.task_id)).status, row.task_id === textTasks[1] ? 'failed' : 'succeeded')
  }
  const submit = page.waitForResponse(r => r.url().endsWith('/appearance-candidates') && r.request().method() === 'POST')
  await button('生成候选').click()
  const image = (await (await submit).json()).data.task_id
  await page.getByText('已归档，待采用', { exact: true }).waitFor()
  const candidate = await result(image)
  const expected = defaultPrompt('眉尾有痣，利落短发')
  assert.equal(candidate.metadata.appearance_candidate.execution_prompt, expected)
  const file = candidate.outputs[0].file_id
  assert.equal((await send(studio + '/files/' + file)).usage_status, 'history')
  const readRole = await send(entities + 'character/' + role.id)
  assert.equal(readRole.description, role.description)
  assert.equal(readRole.default_actor_id, null)
  assert.deepEqual((await send(entities + 'actor?project_id=' + project.id)).items, [])
  await page.goto(origin + '/assets?tab=actor')
  await button('新建演员').first().click()
  await page.getByRole('button', { name: /^智能创建/ }).click()
  await appearance().fill('方脸，短发')
  await assist('提取基础外貌')
  await suggestion.waitFor({ timeout: 12000 })
  assert.equal(await appearance().inputValue(), '方脸，短发')
  assert.equal(await suggestion.inputValue(), (await result(textTasks[3])).result.text)
  await button('放弃建议').click()
  const library = (await send(tasks)).items.find(row => row.task_id === textTasks[3])
  assert.deepEqual([library.target_type, library.target_id, library.project_id], ['library_appearance_text', 'default', null])
  const endpoint = studio + '/generation-tasks/projects/' + project.id + '/appearance-assistance'
  const data = { action: 'extract', text: '短发' }
  for (const patch of [{ text: '  ' }, { text: 'a'.repeat(8001) }, { action: 'generate' }, { file_id: file }]) {
    assert.equal((await page.request.post(endpoint, { data: { ...data, ...patch } })).status(), 422)
  }
  await send(controls, { subject: ['default', 'admin'], denied_projects: [project.id] })
  assert.equal((await page.request.post(endpoint, { data })).status(), 403)
  await send(controls, { subject: ['default', 'artist'] })
  assert.equal((await page.request.post(studio + '/generation-tasks/library/appearance-assistance', { data })).status(), 403)
  for (const id of textTasks) assert.equal((await page.request.get(tasks + '/' + id + '/result')).status(), 404)
  await send(controls, { subject: ['default', 'admin'] })
  const { calls, media_calls } = await send(controls)
  assert.deepEqual(calls.map(call => call.messages.map(m => m.role)), Array(4).fill(['system', 'user']))
  assert.deepEqual(calls.map(call => call.messages[0].content.includes('提取基础外貌')), [true, false, false, true])
  assert.deepEqual(calls.map(call => call.messages[1].content), ['短发，清瘦', '短发，清瘦', '清瘦，短发', '方脸，短发'])
  assert.ok(!JSON.stringify(calls).includes('保密身份') && !JSON.stringify(calls).includes('大衣'))
  assert.deepEqual(media_calls.map(call => call.body.prompt), [expected])
  recordEvidence({ project: project.id, role: role.id, textTasks, image, file, expected, texts: calls.map(call => call.messages[1].content) })
} finally {
  await cleanup()
}
