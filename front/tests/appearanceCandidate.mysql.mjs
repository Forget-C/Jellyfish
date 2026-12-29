// 样本 A：从产品入口生成，经公开任务、原件与提供方实收核对，先核对待采用，再确认单图建档。
import { recordEvidence } from './appearance-evidence.mjs'
import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'
import { defaultPrompt } from './appearancePrompt.mjs'

const { api, studio, origin, browser, device, cleanup } = await storyRuntime({
  prefix: 's05a3_t01-', port: 28301, apiPort: 29301,
  env: { PORTRAIT_BROWSER_FIXTURE: '1', CHAPTER_IDENTITY_TEST: '1' },
})
let secondBrowser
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
  await checkEmpty()
  assert.deepEqual((await send(studio + '/generation-canvases')).items, [])
  assert.deepEqual((await send(studio + '/chapters?project_id=' + project.id)).items, [])
  await page.goto(origin + '/projects/' + project.id + '?tab=actors')
  await page.getByRole('button', { name: '新建', exact: true }).first().click()
  await page.getByRole('button', { name: /^智能创建/ }).click({ timeout: 5000 })
  const appearance = '青年短发，鼻梁有一颗小痣'
  await page.getByRole('textbox', { name: '外貌要求' }).fill(appearance)
  await page.getByText(/潮汐.*候选.*1 张辨识图/).waitFor()
  const prompt = await page.getByRole('textbox', { name: '最终提示词' }).inputValue()
  assert.equal(prompt, defaultPrompt(appearance))
  const submission = page.waitForResponse(r => r.url().endsWith('/appearance-candidates') && r.request().method() === 'POST')
  await page.getByRole('button', { name: '生成候选', exact: true }).click()
  const response = await submission
  assert.equal(response.status(), 201, await response.text())
  const { data: receipt } = await response.json()
  const { task_id } = receipt
  assert.equal(receipt.status, 'queued')
  assert.equal(receipt.reused, false)
  const key = response.request().headers()['idempotency-key']
  assert.ok(key)
  const submitted = response.request().postDataJSON()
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
  assert.equal(detail.usage_status, 'in_use')
  assert.deepEqual(detail.task_locations, [{ task_id, role: 'output', state: 'recoverable' }])
  assert.equal(detail.usage_count, 1)
  const button = name => page.getByRole('button', { name, exact: true })
  await button('选用这张图片').click()
  await button('取消选择').click()
  await button('外貌要求').click()
  await page.getByRole('textbox', { name: '外貌要求' }).fill('本机未提交的新描述')
  await page.getByText('已暂存到本浏览器，清除数据或换设备后无法恢复。').waitFor()
  await page.goto(origin + '/projects/' + project.id + '?tab=files')
  await page.locator('[data-file-id="' + detail.id + '"]').getByRole('button', { name: '预览' + detail.name }).click()
  await page.getByRole('dialog').getByText('候选保护', { exact: true }).waitFor()
  const original = await page.request.get(file + '/download')
  assert.equal(original.status(), 200)
  const bytes = await original.body()
  assert.equal(bytes.subarray(1, 4).toString(), 'PNG')
  assert.equal(bytes.readUInt32BE(16), 64)
  assert.equal(bytes.readUInt32BE(20), 96)
  assert.equal((await page.request.delete(file)).status(), 409)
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
  const received = await send(controls)
  assert.deepEqual(received.calls, [])
  assert.deepEqual(received.media_calls.map(row => row.body), [{ prompt, n: 1, model: 'gpt-image-1', response_format: 'url' }])
  recordEvidence({ project: project.id, receipt, file: detail.id, media: received.media_calls[0].body, calls: received.calls })
  await browser.close()
  secondBrowser = await chromium.launch({ headless: true, channel: process.env.PLAYWRIGHT_CHANNEL || 'chrome' })
  const reopen = async () => {
    const previous = page.context()
    if (!page.isClosed()) await previous.close()
    page = await secondBrowser.newPage({ viewport: { width: 1440, height: 900 } })
    page.setDefaultTimeout(15000)
    await page.context().addInitScript(() => { window.__ENV = { BACKEND_URL: window.location.origin } })
    assert.notEqual(page.context(), previous)
    track(page)
  }
  const checkRestored = async () => {
    await page.getByText('任务编号 · ' + task_id, { exact: true }).waitFor({ timeout: 5000 })
    await page.getByText('已归档，待采用', { exact: true }).waitFor({ timeout: 5000 })
    assert.equal(await page.getByRole('textbox', { name: '外貌要求' }).inputValue(), appearance)
    const image = page.getByRole('img', { name: '外貌候选', exact: true })
    assert.ok((await image.getAttribute('src')).includes(detail.id))
    await page.getByText(/无法恢复未提交/).waitFor({ timeout: 3000 })
    await checkEmpty()
  }
  const returnFromCreation = async () => {
    await reopen()
    await page.goto(origin + '/projects/' + project.id + '?tab=actors')
    await button('新建').first().click()
    await page.getByRole('button', { name: /^智能创建/ }).click({ timeout: 5000 })
    await button('找回已提交的候选').click({ timeout: 4000 })
    await page.getByRole('button').filter({ hasText: task_id }).click({ timeout: 4000 })
  }
  await returnFromCreation()
  await checkRestored()
  // No cookies, draft or open window from generation survive the return through task history.
  await reopen()
  await page.goto(origin)
  await button('任务中心').click()
  await page.getByRole('dialog', { name: '任务中心' }).getByRole('button', { name: /历\s*史/ }).click()
  const history = page.getByRole('dialog', { name: '任务历史' }).getByRole('row').filter({ hasText: '外貌候选' })
  await history.getByRole('button', { name: '查看', exact: true }).click({ timeout: 5000 })
  await checkRestored()
  await button('选用这张图片').click({ timeout: 5000 })
  await button('取消选择').click()
  await checkEmpty()
  await button('选用这张图片').click()
  const name = page.getByRole('textbox', { name: '演员姓名' })
  await name.fill('江涛')
  await page.getByRole('combobox', { name: '档案照视角' }).click()
  await page.locator('.ant-select-item-option').getByText('正面', { exact: true }).click()
  const create = studio + '/entities/actor/image-source'
  const confirm = async () => {
    const pending = page.waitForResponse(r => r.url().endsWith('/entities/actor/image-source') && r.request().method() === 'POST')
    await Promise.all([pending, button('确认创建演员').click({ timeout: 4000 })])
    return pending
  }
  await send(controls, { unavailable_media_key: 'generated/' + task_id + '/0' })
  const missing = await confirm()
  assert.equal(missing.status(), 409, await missing.text())
  await checkEmpty()
  await send(controls, { unavailable_media_key: null })
  const saved = await confirm()
  assert.equal(saved.status(), 201, await saved.text())
  const payload = saved.request().postDataJSON()
  const actor = (await saved.json()).data
  assert.equal(actor.name, '江涛')
  assert.equal(actor.origin, 'created')
  assert.equal(actor.project_id, project.id)
  assert.equal(actor.id, payload.id)
  assert.deepEqual(payload.images, [{ file_id: detail.id, view_angle: 'FRONT' }])
  assert.ok(!actor.supplementary_info && !actor.description && !actor.style && !actor.prompt_template_id)
  const recovered = await page.request.post(endpoint, { data: submitted, headers: { 'Idempotency-Key': key } })
  assert.equal(recovered.status(), 201)
  assert.deepEqual((await recovered.json()).data, { ...receipt, reused: true, status: result.status })
  const replay = await send(create, payload)
  assert.equal(replay.id, actor.id)
  assert.equal((await page.request.post(create, { data: { ...payload, name: '不同姓名' } })).status(), 409)
  await returnFromCreation()
  await page.getByText('已采用至演员「江涛」').waitFor({ timeout: 5000 })
  assert.equal(await page.getByText('已归档，待采用').count(), 0)
  assert.equal(await button('选用这张图片').count(), 0)
  const actors = studio + '/entities/actor'
  assert.deepEqual((await send(actors + '?project_id=' + project.id)).items.map(item => item.id), [actor.id])
  assert.deepEqual((await send(studio + '/entities/character?project_id=' + project.id)).items, [])
  const members = (await send(actors + '/' + actor.id + '/images')).items
  assert.equal(members.length, 1)
  const [member] = members
  assert.equal(member.file_id, detail.id)
  assert.equal(member.view_angle, 'FRONT')
  assert.equal(member.is_primary, true)
  assert.equal(member.is_view_default, true)
  const adopted = await send(file)
  assert.equal(adopted.usage_status, 'in_use')
  assert.equal(adopted.usage_count, 2)
  assert.equal(adopted.asset_locations.length, 1)
  assert.equal(adopted.asset_locations[0].asset_id, actor.id)
  assert.equal(adopted.asset_locations[0].image_id, member.id)
  assert.deepEqual(await (await page.request.get(file + '/download')).body(), bytes)
  assert.equal((await page.request.delete(file)).status(), 409)
  assert.equal((await page.request.delete(file + '?project_id=' + project.id)).status(), 409)
  assert.deepEqual((await send(api + '/api/v1/film/tasks/' + task_id + '/result')).outputs, result.outputs)
  recordEvidence({ actor: actor.id, member: member.id, location: adopted.asset_locations[0] })
  await page.goto(origin)
  await button('任务中心').click()
  await page.getByRole('dialog', { name: '任务中心' }).getByRole('button', { name: /历\s*史/ }).click()
  const row = page.getByRole('dialog', { name: '任务历史' }).getByRole('row').filter({ hasText: '潮汐' }).filter({ hasText: '外貌候选' })
  await row.getByRole('button', { name: '查看结果' }).click()
  const dialog = page.getByRole('dialog', { name: '任务结果' })
  await dialog.getByText('已采用至演员「江涛」').waitFor({ timeout: 5000 })
  assert.equal(await dialog.locator('li img').getAttribute('data-preview-file-id'), detail.id)
  // A copied task parameter must never turn into adoption in another accessible project.
  const other = await send(studio + '/projects', { id: crypto.randomUUID(), name: '另一项目', style: '真人都市' })
  await page.goto(origin + '/projects/' + other.id + '?tab=actors&candidateTask=' + task_id)
  await page.getByText('无法在当前项目找回这项候选任务').waitFor({ timeout: 5000 })
  assert.equal(await page.getByRole('textbox', { name: '外貌要求' }).inputValue(), '')
  assert.equal(await button('选用这张图片').count(), 0)
  const { media_calls, calls } = await send(controls)
  assert.deepEqual(calls, [])
  assert.deepEqual(media_calls, received.media_calls)
  recordEvidence({ project: project.id, task_id, file: detail.id, media: media_calls[0].body, calls })
} finally {
  try { await secondBrowser?.close() } finally { await cleanup() }
}
