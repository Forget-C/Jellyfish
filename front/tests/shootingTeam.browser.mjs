import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
import { enterUnderstanding, analyzeChapter } from './chapter-entry.mjs'

const sync = process.argv.find(arg => arg.startsWith('--sync='))?.split('=')[1]
const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: sync ? 's08-team-sync-' : 's08-team-', port: sync ? 17653 : 16844, apiPort: sync ? 18653 : 17844,
  env: { PORTRAIT_BROWSER_FIXTURE: '1', CHAPTER_IDENTITY_TEST: '1', JELLYFISH_SOURCE_AGENT: '1',
    CANVAS_BROWSER_ANALYSIS: JSON.stringify({ identities: [], empty: [{ unit: 1, excerpt: '黑场。', reason: '没有具体人物' }] }) },
})
async function run() {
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
  if (!sync) await send(studio + '/entities/scene', { id: 'old', project_id: 'canvas-project', name: '老厂', spatial_layout: '东门接后廊' })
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
  const place = panel.getByRole('combobox', { name: '项目场所' })
  if (!sync) await place.selectOption('old', { timeout: 4000 })
  const receipt = page.waitForResponse(r => r.url().endsWith('/direction-tasks'))
  if (sync) await send(controls, { report_mode: 'hold-team' })
  await click('授权组合设计')
  const response = await receipt
  assert.ok(response.ok(), await response.text())
  const taskId = (await response.json()).data.task_id
  if (sync) {
    for (let i = 0; i < 100 && (await send(controls)).direction_calls?.length !== 2; i++) await page.waitForTimeout(100)
    assert.equal((await send(controls)).direction_calls.length, 2)
    let queued
    if (sync === 'preview') {
      await send(controls, { pause_worker: true })
      queued = await send(detail + '/direction-tasks', {
        ...response.request().postDataJSON(), request_id: crypto.randomUUID(), target: 'end',
      })
    }
    const original = await send(detail)
    scenes[0].items.push({ id: 'rain', kind: 'action', text: '雨落到院子里。' })
    await send(path, { structured_script: { scenes } }, 'PATCH')
    await page.reload()
    await click(plan.name)
    await page.getByText('核对剧本差异', { exact: true }).click()
    await click('预览同步')
    const dialog = page.getByRole('dialog', { name: '同步正式剧本' })
    await dialog.waitFor()
    const summary = await dialog.innerText()
    assert.match(summary, /执行中.*已记文本请求 2 次，费用未知/)
    assert.ok(summary.includes(original.basis_version.slice(0, 8)))
    assert.match(summary, /美术.*输入变化/)
    assert.match(summary, /声音.*仍可核对/)
    const release = async () => {
      await send(controls, { report_mode: 'done' })
      const endpoint = api + '/api/v1/film/tasks/' + taskId + '/result'
      for (let i = 0; i < 80; i++) {
        const task = await send(endpoint)
        if (task.status === 'succeeded') {
          assert.equal(task.usage.plan.requests, 2)
          return
        }
        await page.waitForTimeout(100)
      }
      assert.fail('协作未返回')
    }
    if (queued) {
      assert.match(summary, /已受理待执行.*换稿后须重新授权/)
      await release()
    }
    if (sync === 'commit') await page.route('**/sync', async route => {
      await release()
      await route.continue()
    }, { times: 1 })
    const switched = page.waitForResponse(r => r.url().endsWith('/sync'))
    await click('确认整套同步')
    assert.ok((await switched).ok())
    if (queued) {
      const endpoint = api + '/api/v1/film/tasks/' + queued.task_id + '/result'
      assert.equal((await send(endpoint)).status, 'queued')
      await send(controls, { pause_worker: false })
      for (let i = 0; i < 80 && (await send(endpoint)).status === 'queued'; i++) await page.waitForTimeout(100)
      assert.equal((await send(endpoint)).status, 'failed')
    }
    if (sync === 'after') {
      await page.reload()
      await click(plan.name)
      await click('编辑美术与环境')
      await page.getByLabel('本场美术决定').fill('留白，只见雨线')
      const manual = page.waitForResponse(r => r.url().endsWith(plan.id) && r.request().method() === 'PUT')
      await click('采用美术决定')
      assert.ok((await manual).ok())
      await release()
    }
    await page.reload()
    await click(plan.name)
    if (queued && await panel.getByRole('button', { name: '选择协作范围' }).isEnabled()) await click('选择协作范围')
    await click('核对原协作')
    await panel.getByText('采用独立结果').waitFor()
    assert.match(await panel.innerText(), /原稿/)
    const put = page.waitForResponse(r => r.url().endsWith(plan.id) && r.request().method() === 'PUT')
    await click('采用独立结果')
    assert.ok((await put).ok())
    const final = await send(detail)
    assert.notEqual(final.basis_version, original.basis_version)
    assert.equal(final.direction.sound.mist.layers, '远处鸟鸣')
    assert.equal(final.direction.art?.yard.text, sync === 'after' ? '留白，只见雨线' : undefined)
    assert.equal(final.direction.camera, undefined)
    assert.equal((await send(controls)).direction_calls.length, 2)
    assert.deepEqual((await send(controls)).media_calls, [])
    console.log(sync, id, plan.id, taskId, summary)
    return
  }
  await panel.getByText('采用独立结果').waitFor({ timeout: 12000 })
  const readTask = taskId => send(api + '/api/v1/film/tasks/' + taskId + '/result')
  const result = await readTask(taskId)
  const { direction_calls: calls } = await send(controls)
  assert.equal(calls.length, 2)
  assert.doesNotMatch(JSON.stringify(calls), /车门打开|黑场。/)
  const parts = JSON.parse(calls.at(-1).at(-1)).parts
  assert.deepEqual(Object.keys(parts).sort(), ['art', 'camera', 'sound'])
  assert.equal(parts.art.art.place.id, 'old')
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
  await place.selectOption('old')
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
  await click('返回画布列表')
  await panel.waitFor({ state: 'hidden' })
  const undelivered = page.getByRole('region', { name: '尚未交付' })
  await undelivered.getByText(/已完成分镜 0 场/).waitFor()
  assert.match(await undelivered.innerText(), /尚未交付\s*1/)
  await page.goto(url)
  await click('任务中心')
  await page.getByRole('dialog', { name: '任务中心' }).getByRole('button', { name: /历\s*史/ }).click()
  const history = page.getByRole('dialog', { name: '任务历史' })
  const row = history.getByRole('row').filter({ hasText: '专业协作' }).first()
  await row.getByText('查看', { exact: true }).click({ timeout: 5000 })
  const progress = page.getByRole('region', { name: '设计进度' })
  await progress.getByText(/摄影 · 失败/).waitFor({ timeout: 5000 })
  assert.match(await progress.innerText(), /第 1 场[\s\S]*美术 · 待核对[\s\S]*声音 · 等待前置/)
  assert.match(await progress.innerText(), /第 2 场.*尚未处理.*必要待办 0/)
  assert.ok((await progress.innerText()).includes(splitId.slice(0, 8)))
  if (process.env.JELLYFISH_BROWSER_OUTPUT) await progress.screenshot({ path: process.env.JELLYFISH_BROWSER_OUTPUT + '/progress.png' })
  await progress.getByRole('button', { name: '核对这次协作' }).click()
  await panel.getByText('采用独立结果').waitFor({ timeout: 5000 })
  if (process.env.JELLYFISH_BROWSER_OUTPUT) await panel.screenshot({ path: process.env.JELLYFISH_BROWSER_OUTPUT + '/desktop.png' })
  const received = (await send(controls)).direction_calls.slice(2)
  assert.equal(received.length, 6)
  const scopes = received.filter((_, i) => i % 2).map(row => JSON.parse(row.at(-1)))
  assert.equal(scopes.find(row => row.camera).candidate.art.text, '东侧留空，晨光从院门穿入')
  assert.equal(scopes.find(row => row.sound).candidate, undefined)
  assert.doesNotMatch(JSON.stringify(received), /车门打开|黑场。|固定全景|远处鸟鸣/)
  const after = await adopt()
  assert.equal(after.direction.art.yard.place_id, 'old')
  assert.equal(after.direction.art.yard.text, '东侧留空，晨光从院门穿入')
  await progress.getByText(/美术 · 已完成/).waitFor({ timeout: 5000 })
  assert.doesNotMatch(await progress.innerText(), /美术 · 待核对/)
  assert.match(await progress.innerText(), /部分完成/)
  assert.equal(after.direction.camera, undefined)
  assert.equal(after.direction.sound, undefined)
  await page.reload()
  await click(plan.name)
  await click('核对原协作')
  await panel.getByText('依据已变化，仅可比较').waitFor({ timeout: 5000 })
  assert.equal(await panel.getByRole('button', { name: '采用独立结果' }).isDisabled(), true)
  assert.deepEqual(await send(detail), after)
  await panel.getByRole('button', { name: /收\s*起/ }).click()
  await click('查看设计进度')
  await progress.getByRole('button', { name: '定位声音' }).click({ timeout: 5000 })
  assert.equal(await page.getByLabel('声音位置').inputValue(), 'mist')
  await page.getByLabel('声音层次与留白').fill('晨雾中只留风声')
  const manual = page.waitForResponse(r => r.url().endsWith(plan.id) && r.request().method() === 'PUT')
  await click('采用声音决定')
  assert.ok((await manual).ok())
  assert.equal((await send(controls)).direction_calls.length, 8)
  await progress.getByText(/声音 · 已完成/).waitFor({ timeout: 5000 })
  assert.doesNotMatch(await progress.innerText(), /等待前置/)
  await send(controls, { report_mode: 'done' })
  await click('生成分镜')
  assert.match(await panel.innerText(), /已采用 · 美术、声音/)
  assert.match(await panel.innerText(), /保留清晨的空寂/)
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
  assert.equal(follow.camera.statement, '保留清晨的空寂')
  const final = await adopt()
  assert.deepEqual(final.direction.art, after.direction.art)
  assert.equal(final.direction.camera.yard.text, '固定全景，保留雾中高光')
  assert.equal(final.direction.sound.mist.layers, '晨雾中只留风声')
  await panel.getByText('所选条目的视听设计可供分镜使用，无需新增请求。').waitFor({ timeout: 5000 })
  await panel.getByRole('button', { name: /收\s*起/ }).click()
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
  await click('刷新设计进度')
  await progress.getByText(/摄影 · 已排队/).waitFor({ timeout: 5000 })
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
  await click('刷新设计进度')
  await progress.getByText(/美术 · 正在执行/).waitFor({ timeout: 8000 })
  await send(controls, { pause_worker: true })
  const audio = await submit({ target: 'end', sound: true, collaboration: undefined })
  assert.ok(audio.ok(), await audio.text())
  await send(controls, { report_mode: 'unnecessary', pause_worker: false })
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
  await click('查看设计进度')
  await progress.getByText(/声音 · 无需单独设计/).waitFor({ timeout: 5000 })
  assert.doesNotMatch(await progress.innerText(), /摄影 · 失败|等待前置|%/)
  await page.getByLabel('本次工作第 1 场').check()
  assert.doesNotMatch(await progress.innerText(), /第 2 场/)
  await page.getByLabel('本次工作第 2 场').check()
  assert.match(await progress.innerText(), /第 2 场/)
  if (process.env.JELLYFISH_BROWSER_OUTPUT) await progress.screenshot({ path: process.env.JELLYFISH_BROWSER_OUTPUT + '/mobile.png' })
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
  await send(path, { structured_script: { scenes, notes: '下场另拍' } }, 'PATCH')
  await other.reload()
  await other.getByRole('button', { name: plan.name, exact: true }).click()
  await other.getByText('核对剧本差异', { exact: true }).click()
  await other.getByRole('button', { name: '预览同步' }).click()
  const summary = await other.getByRole('dialog', { name: '同步正式剧本' }).innerText()
  assert.match(summary, /部分完成，缺项续办待授权.*已记文本请求 6 次/)
  assert.equal((await send(controls)).direction_calls.length, beforeReview)
  assert.deepEqual((await send(controls)).media_calls, [])
  console.log(id, plan.id, taskId, result.usage.plan, after.revision)
}

try { await run() } finally { await cleanup() }
