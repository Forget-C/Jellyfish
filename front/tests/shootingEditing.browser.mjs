import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
import { enterUnderstanding, analyzeChapter } from './chapter-entry.mjs'

const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 's08-editing-', port: 16838, apiPort: 17838,
  env: { PORTRAIT_BROWSER_FIXTURE: '1', CHAPTER_IDENTITY_TEST: '1',
    CANVAS_BROWSER_ANALYSIS: JSON.stringify({ identities: [], empty: [{ unit: 1, excerpt: '黑场。', reason: '没有具体人物' }] }) },
})
try {
  const page = await device()
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const url = origin + '/projects/canvas-project?tab=chapters'
  const click = name => page.getByRole('button', { name, exact: true }).click({ timeout: 5000 })
  const { id } = await enterUnderstanding({ page, url, index: 2, title: '电话', raw: '黑场。' })
  const path = studio + '/chapters/' + id
  await click('剧本')
  await click('生成剧本')
  await analyzeChapter(page, { id, api, send }, '授权补查全文身份')
  const saved = page.waitForResponse(r => r.url().endsWith('/chapters/' + id) && r.request().method() === 'PATCH')
  await click('保存')
  assert.ok((await saved).ok())
  const line = '等等……那不是我！'
  const objects = ['林渡', '阿青', '电话'].map((name, i) => ({ id: 'o' + i, name, origin: 'manual' }))
  const scenes = [{
    id: 'call', location: '站台', participants: [
      { id: 'caller', name: '林渡', object_id: 'o0', position: '电话那头' },
      { id: 'listener', name: '阿青', object_id: 'o1', position: '隔音门外' },
    ], items: [
      { id: 'line', kind: 'dialogue', text: line, participant_ids: ['caller', 'listener'],
        attributes: { delivery: '电话', performance: '急促' },
        participation: { caller: { modes: ['voice', 'media'], medium_id: 'o2', roles: ['speaker'] },
          listener: { modes: ['present'] } } },
      { id: 'pause', kind: 'action', text: '阿青没有回应。' },
    ],
  }, { id: 'later', items: [{ id: 'end', kind: 'action', text: '车门打开。' }] }]
  const chapter = await send(path, { structured_script: { scenes, objects } }, 'PATCH')
  assert.equal(chapter.structured_script.identity_basis.status, 'confirmed')
  const original = await send(path)
  const analysis = (await send(controls)).analysis_calls
  assert.equal(analysis.length, 1)
  const submissions = []
  page.on('request', request => {
    const route = new URL(request.url()).pathname
    if (request.method() === 'POST' && (route.endsWith('tasks') || route.endsWith('/analysis'))) submissions.push(route)
  })
  await page.goto(url + '&canvases=' + id)
  await click('新建拍摄方案')
  await page.getByRole('textbox', { name: '剪辑要求', exact: true }).fill('先声后画，保持三秒停顿')
  await page.getByRole('textbox', { name: '美术要求', exact: true }).fill('旧工业风')
  await page.getByLabel('时长范围').selectOption('call')
  await page.getByLabel('目标秒数').fill('9')
  await click('编辑导演决定')
  await page.getByRole('textbox', { name: '决定内容' }).fill('只有观众听清澄清，阿青不知情')
  await click('保存并采用')
  await page.getByText('已采用 · 导演阐述').waitFor()
  const [plan] = await send(path + '/shooting-plans')
  const detail = path + '/shooting-plans/' + plan.id
  const panel = page.getByRole('region', { name: '剪辑覆盖与切换' })
  await click('编辑剪辑覆盖与切换')
  await panel.getByLabel('剪辑场次').selectOption('later')
  const hold = '车门打开保持长镜头'
  await panel.getByLabel('必要画面').fill(hold)
  await panel.getByLabel('连续动作').fill('开门动作连贯')
  await panel.getByLabel('制作分段').fill('分两次制作')
  await panel.getByLabel('备选拍法').fill('低角度')
  const manual = page.waitForResponse(r => r.url().endsWith(plan.id) && r.request().method() === 'PUT')
  await click('采用剪辑决定')
  const savedManual = await manual
  assert.ok(savedManual.ok(), await savedManual.text())
  await panel.locator('span').filter({ hasText: hold }).first().waitFor({ timeout: 5000 })
  const later = (await send(detail)).direction.editing.later
  assert.equal(later.transition, '')
  assert.equal(later.production, '分两次制作')
  assert.equal(later.alternate, '低角度')
  assert.equal(later.continuity, '开门动作连贯')
  await click('编辑剪辑覆盖与切换')
  await panel.getByLabel('本次生成建议', { exact: true }).fill('保留听筒尾音', { timeout: 4000 })
  const task = page.waitForResponse(r => r.url().endsWith('/direction-tasks'))
  await click('授权生成本场剪辑')
  const receipt = await task
  assert.ok(receipt.ok(), await receipt.text())
  const taskId = (await receipt.json()).data.task_id
  await panel.getByText('剪辑候选待核对').waitFor({ timeout: 12000 })
  if (process.env.JELLYFISH_BROWSER_OUTPUT) await panel.screenshot({ path: process.env.JELLYFISH_BROWSER_OUTPUT + '/desktop.png' })
  const result = await send(api + '/api/v1/film/tasks/' + taskId + '/result')
  assert.equal(result.usage.plan.requests, 2)
  assert.equal(result.usage.plan.tools, 1)
  const before = await send(detail)
  assert.deepEqual(before.direction.editing, { later })
  const { direction_calls: calls } = await send(controls)
  assert.equal(calls.length, 2)
  assert.doesNotMatch(JSON.stringify(calls), /车门打开|旧工业风|黑场。/)
  const scope = JSON.parse(calls[1].at(-1))
  assert.deepEqual(scope.scenes[0].items[0].participants.map(p => p.name), ['林渡', '阿青'])
  assert.equal(scope.suggestion, '保留听筒尾音')
  assert.equal(scope.requirements.editing_requirements, '先声后画，保持三秒停顿')
  assert.equal(scope.requirements.timings.call.target, 9)
  assert.equal(scope.statement, '只有观众听清澄清，阿青不知情')
  assert.deepEqual(scope.scenes[0].items.map(i => i.text), [line, '阿青没有回应。'])
  assert.equal(scope.scenes[0].items[0].attributes.performance, '急促')
  await panel.getByText('提前揭示来电者身份？', { exact: true }).waitFor({ timeout: 4000 })
  assert.equal(await panel.getByRole('button', { name: '采用剪辑决定' }).isDisabled(), true)
  await panel.getByLabel('保留原剧情，排除这项建议').check()
  const request = receipt.request().postDataJSON()
  const unchecked = {
    revision: before.revision, edit_token: request.edit_token, basis_version: before.basis_version,
    name: before.name, direction_task_id: taskId,
    direction: { ...before.direction, editing: { later, call: result.result.editing } },
  }
  assert.equal((await page.request.put(detail, { data: unchecked })).status(), 409)
  assert.deepEqual(await send(detail), before)
  for (const patch of [{ collaboration: 'combined' }, { sound: true }, { performance: true }, { camera: true }, { art_place: '' }, { target: 'line' }]) {
    const data = { ...request, request_id: crypto.randomUUID(), ...patch }
    assert.equal((await page.request.post(detail + '/direction-tasks', { data })).status(), 422)
  }
  const put = page.waitForResponse(r => r.url().endsWith(plan.id) && r.request().method() === 'PUT')
  await click('采用剪辑决定')
  const response = await put
  assert.ok(response.ok(), await response.text())
  const body = response.request().postDataJSON()
  assert.equal(body.direction_task_id, taskId)
  assert.equal(body.exclude_story_change, true)
  await panel.locator('span').filter({ hasText: '听筒细节、站台环境和阿青反应' }).first().waitFor({ timeout: 5000 })
  const adopted = await send(detail)
  const data = { ...body, revision: adopted.revision, direction_task_id: undefined, exclude_story_change: undefined }
  for (const editing of [{ line: later }, { call: { ...later, playback: ['低角度'] } }, { call: { coverage: ' ' } }]) {
    assert.equal((await page.request.put(detail, { data: { ...data, direction: { ...body.direction, editing } } })).status(), 422)
  }
  assert.deepEqual(await send(detail), adopted)
  await page.setViewportSize({ width: 375, height: 768 })
  await page.reload()
  await click(plan.name)
  await panel.getByText(hold, { exact: true }).waitFor({ timeout: 5000 })
  assert.match(await panel.innerText(), /尾音桥接，停顿后切阿青反应/)
  assert.doesNotMatch(await panel.innerText(), /提前揭示/)
  const final = await send(detail)
  assert.deepEqual(final.structured_script, chapter.structured_script)
  assert.deepEqual(submissions, [new URL(detail).pathname + '/direction-tasks'])
  assert.deepEqual(await send(path), { ...original, has_shooting_plan: true, undelivered_count: 1 })
  assert.deepEqual((await send(controls)).analysis_calls, analysis)
  assert.deepEqual(final.direction.editing.later, later)
  if (process.env.JELLYFISH_BROWSER_OUTPUT) await panel.screenshot({ path: process.env.JELLYFISH_BROWSER_OUTPUT + '/mobile.png' })
  assert.equal((await send(controls)).direction_calls.length, 2)
  assert.deepEqual((await send(controls)).media_calls, [])
  console.log(id, plan.id, taskId, result.usage.plan, final.revision, final.direction.editing)
} finally { await cleanup() }
