import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
import { enterUnderstanding, analyzeChapter } from './chapter-entry.mjs'

const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 's08-team-', port: 16844, apiPort: 17844,
  env: { PORTRAIT_BROWSER_FIXTURE: '1', CHAPTER_IDENTITY_TEST: '1', JELLYFISH_SOURCE_AGENT: '1',
    CANVAS_BROWSER_ANALYSIS: JSON.stringify({ identities: [], empty: [{ unit: 1, excerpt: '黑场。', reason: '没有具体人物' }] }) },
})
try {
  const page = await device()
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const url = origin + '/projects/canvas-project?tab=chapters'
  const click = name => page.getByRole('button', { name, exact: true }).click({ timeout: 5000 })
  const { id } = await enterUnderstanding({ page, url, index: 2, title: '清晨', raw: '黑场。' })
  const path = studio + '/chapters/' + id
  await click('剧本')
  await click('生成剧本')
  await analyzeChapter(page, { id, api, send }, '授权补查全文身份')
  const saved = page.waitForResponse(r => r.url().endsWith('/chapters/' + id) && r.request().method() === 'PATCH')
  await click('保存')
  assert.ok((await saved).ok())
  const scenes = [
    { id: 'yard', location: '空院', items: [{ id: 'mist', kind: 'action', text: '清晨，薄雾漫过空院。' }] },
    { id: 'later', items: [{ id: 'end', kind: 'action', text: '车门打开。' }] },
  ]
  await send(path, { structured_script: { scenes } }, 'PATCH')
  await page.goto(url + '&canvases=' + id)
  await click('新建拍摄方案')
  await click('编辑导演决定')
  await page.getByRole('textbox', { name: '决定内容' }).fill('保留清晨的空寂')
  await click('保存并采用')
  await page.getByText('已采用 · 导演阐述').waitFor()
  const [plan] = await send(path + '/shooting-plans')
  const detail = path + '/shooting-plans/' + plan.id
  const panel = page.getByRole('region', { name: '专业协作' })
  await click('选择协作范围')
  const receipt = page.waitForResponse(r => r.url().endsWith('/direction-tasks'))
  await click('授权组合设计')
  const response = await receipt
  assert.ok(response.ok(), await response.text())
  const taskId = (await response.json()).data.task_id
  await panel.getByText('采用独立结果').waitFor({ timeout: 12000 })
  const readTask = taskId => send(api + '/api/v1/film/tasks/' + taskId + '/result')
  const result = await readTask(taskId)
  const { direction_calls: calls } = await send(controls)
  assert.equal(calls.length, 2)
  assert.doesNotMatch(JSON.stringify(calls), /车门打开|黑场。/)
  const parts = JSON.parse(calls.at(-1).at(-1)).parts
  assert.deepEqual(Object.keys(parts).sort(), ['art', 'camera', 'sound'])
  assert.equal(parts.art.statement, '保留清晨的空寂')
  assert.equal(parts.sound.target, 'mist')
  assert.equal(parts.camera.target, 'yard')
  const adopt = async () => {
    const put = page.waitForResponse(r => r.url().endsWith(plan.id) && r.request().method() === 'PUT')
    await click('采用独立结果')
    const saved = await put
    assert.ok(saved.ok(), await saved.text())
    return send(detail)
  }
  assert.equal(result.result.parts.sound.sound.layers, '远处鸟鸣')
  assert.equal(result.result.parts.camera.text, '固定全景，保留雾中高光')
  assert.equal((await send(detail)).direction.art, undefined)
  await panel.getByRole('button', { name: /收\s*起/ }).click()
  await click('选择协作范围')
  await send(controls, { report_mode: 'partial-team' })
  await panel.getByRole('button', { name: '授权分开设计' }).waitFor({ timeout: 5000 })
  // 受理后断网，重开只读核对原协作，不再发出任务。
  let splitId
  const lost = page.waitForEvent('requestfailed', req => req.url().endsWith('/direction-tasks'))
  await page.route('**/direction-tasks', async route => {
    splitId = (await (await route.fetch()).json()).data.task_id
    await route.abort()
  }, { times: 1 })
  await click('授权分开设计')
  await lost
  let extra = 0
  page.on('request', req => { if (req.url().endsWith('/direction-tasks')) extra++ })
  await page.reload()
  await click(plan.name)
  await click('核对原协作')
  await panel.getByText('采用独立结果').waitFor({ timeout: 15000 })
  const split = await readTask(splitId)
  assert.equal(extra, 0)
  assert.match(await panel.innerText(), /方案累计.*8/)
  assert.equal(split.result.parts.camera.status, 'failed')
  assert.equal(split.result.parts.sound.status, 'blocked')
  assert.match(await panel.innerText(), /缺少造型依据/)
  assert.equal(split.usage.plan.requests, 8)
  assert.equal(split.usage.plan.tools, 4)
  if (process.env.JELLYFISH_BROWSER_OUTPUT) await panel.screenshot({ path: process.env.JELLYFISH_BROWSER_OUTPUT + '/desktop.png' })
  const received = (await send(controls)).direction_calls.slice(2)
  assert.equal(received.length, 6)
  const scopes = received.filter((_, i) => i % 2).map(row => JSON.parse(row.at(-1)))
  assert.equal(scopes.find(row => row.camera).candidate.art.text, '东侧留空，晨光从院门穿入')
  assert.equal(scopes.find(row => row.sound).candidate, undefined)
  assert.doesNotMatch(JSON.stringify(received), /车门打开|黑场。|固定全景|远处鸟鸣/)
  const after = await adopt()
  assert.equal(after.direction.art.yard.text, '东侧留空，晨光从院门穿入')
  assert.equal(after.direction.camera, undefined)
  assert.equal(after.direction.sound, undefined)
  await page.reload()
  await click(plan.name)
  await click('核对原协作')
  await panel.getByText('依据已变化，仅可比较').waitFor({ timeout: 5000 })
  assert.equal(await panel.getByRole('button', { name: '采用独立结果' }).isDisabled(), true)
  assert.deepEqual(await send(detail), after)
  await panel.getByRole('button', { name: /收\s*起/ }).click()
  await click('编辑声音与留白')
  await page.getByLabel('声音层次与留白').fill('晨雾中只留风声')
  const manual = page.waitForResponse(r => r.url().endsWith(plan.id) && r.request().method() === 'PUT')
  await click('采用声音决定')
  assert.ok((await manual).ok())
  assert.equal((await send(controls)).direction_calls.length, 8)
  await send(controls, { report_mode: 'done' })
  await click('选择协作范围')
  await panel.getByText('待补 · 摄影', { exact: true }).waitFor()
  const followRequest = page.waitForResponse(r => r.url().endsWith('/direction-tasks'))
  await click('授权组合设计')
  const followResponse = await followRequest
  await panel.getByText('采用独立结果').waitFor({ timeout: 12000 })
  const follow = JSON.parse((await send(controls)).direction_calls.at(-1).at(-1)).parts
  assert.deepEqual(Object.keys(follow), ['camera'])
  const resumed = await readTask((await followResponse.json()).data.task_id)
  assert.equal(resumed.usage.plan.requests, 10)
  assert.equal((await send(controls)).direction_calls.length, 10)
  console.log('resumed', resumed.task_id, resumed.usage.plan)
  assert.equal(follow.camera.camera.environment, '东侧留空，晨光从院门穿入')
  assert.equal(follow.camera.candidate, undefined)
  const final = await adopt()
  assert.deepEqual(final.direction.art, after.direction.art)
  assert.equal(final.direction.camera.yard.text, '固定全景，保留雾中高光')
  assert.equal(final.direction.sound.mist.layers, '晨雾中只留风声')
  await click('选择协作范围')
  await panel.getByText('全部复用').waitFor({ timeout: 5000 })
  const body = followResponse.request().postDataJSON()
  const submit = patch => page.request.post(detail + '/direction-tasks', { data: {
    ...body, revision: final.revision, request_id: crypto.randomUUID(), ...patch,
  } })
  assert.equal((await submit({ performance: true })).status(), 422)
  assert.equal((await submit({ camera: true })).status(), 422)
  assert.equal((await submit({ target: 'later' })).status(), 422)
  assert.equal((await submit({})).status(), 409)
  // 确认未受理后才能另行授权。旧协作不能冒充断网的这一笔。
  await panel.getByLabel('协作条目').selectOption('end')
  const rejected = page.waitForEvent('requestfailed', req => req.url().endsWith('/direction-tasks'))
  await page.route('**/direction-tasks', route => route.abort(), { times: 1 })
  await click('授权组合设计')
  await rejected
  await click('核对原协作')
  await panel.getByText('未查到原协作，请核实任务后再继续').waitFor()
  assert.ok(await panel.getByRole('button', { name: '授权组合设计' }).isDisabled())
  await click('已核实未受理，重新选择')
  await send(controls, { pause_worker: true })
  const queued = await submit({ target: 'end' })
  const cancelledId = (await queued.json()).data.task_id
  assert.equal((await send(api + '/api/v1/film/tasks/' + cancelledId + '/cancel', {})).status, 'cancelled')
  await send(controls, { pause_worker: false })
  await click('核对原协作')
  await panel.getByText('协作已取消').waitFor({ timeout: 5000 })
  assert.equal((await readTask(splitId)).usage.plan.requests, 10)
  assert.equal((await send(controls)).direction_calls.length, 10)
  assert.deepEqual(await send(detail), final)
  console.log('cancelled', cancelledId)
  await send(controls, { report_mode: 'hold-direction' })
  const art = { target: 'later', art_place: '', collaboration: undefined }
  const held = await submit(art)
  assert.ok(held.ok(), await held.text())
  assert.equal((await submit(art)).status(), 409)
  const audio = await submit({ target: 'end', sound: true, collaboration: undefined })
  assert.ok(audio.ok(), await audio.text())
  await send(controls, { report_mode: 'unnecessary' })
  for (const task of [held, audio]) {
    const taskId = (await task.json()).data.task_id
    let data
    for (let i = 0; i < 100; i++) {
      data = await readTask(taskId)
      if (data.status === 'succeeded') break
      await page.waitForTimeout(100)
    }
    assert.equal(data.status, 'succeeded')
    if (task === audio) assert.equal(data.result.status, 'unnecessary')
  }
  await page.setViewportSize({ width: 375, height: 768 })
  await page.reload()
  await click(plan.name)
  await click('选择协作范围')
  await panel.getByText('全部复用').waitFor({ timeout: 5000 })
  if (process.env.JELLYFISH_BROWSER_OUTPUT) await panel.screenshot({ path: process.env.JELLYFISH_BROWSER_OUTPUT + '/mobile.png' })
  assert.deepEqual((await send(detail)).direction, final.direction)
  console.log(splitId, split.usage.plan, split.result.parts, final.revision)
  const other = await device()
  await other.goto(url + '&canvases=' + id)
  await other.getByRole('button', { name: plan.name, exact: true }).click()
  await other.getByRole('button', { name: '接管方案' }).click()
  await other.getByText('本窗口正在编辑').waitFor()
  const beforeReview = (await send(controls)).direction_calls.length
  await other.getByRole('button', { name: '选择协作范围' }).click()
  await other.getByRole('button', { name: '核对原协作' }).click()
  await other.getByText('依据已变化，仅可比较').waitFor()
  assert.equal((await readTask(splitId)).usage.plan.requests, beforeReview)
  assert.equal((await send(controls)).direction_calls.length, beforeReview)
  assert.deepEqual(await send(detail), final)
  console.log('takeover', beforeReview)
  assert.deepEqual((await send(controls)).media_calls, [])
  console.log(id, plan.id, taskId, result.usage.plan, after.revision)
} finally { await cleanup() }
