import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
import { enterUnderstanding, analyzeChapter } from './chapter-entry.mjs'

const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 's08-reveal-', port: 16843, apiPort: 17843,
  env: { PORTRAIT_BROWSER_FIXTURE: '1', CHAPTER_IDENTITY_TEST: '1', JELLYFISH_SOURCE_AGENT: '1',
    CANVAS_BROWSER_ANALYSIS: JSON.stringify({ identities: [], empty: [{ unit: 1, excerpt: '黑场。', reason: '没有具体人物' }] }) },
})
try {
  const page = await device()
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const url = origin + '/projects/canvas-project?tab=chapters'
  const click = name => page.getByRole('button', { name, exact: true }).click({ timeout: 5000 })
  const { id } = await enterUnderstanding({ page, url, index: 2, title: '走廊', raw: '黑场。' })
  const path = studio + '/chapters/' + id
  await click('剧本')
  await click('生成剧本')
  await analyzeChapter(page, { id, api, send }, '授权补查全文身份')
  const saved = page.waitForResponse(r => r.url().endsWith('/chapters/' + id) && r.request().method() === 'PATCH')
  await click('保存')
  assert.ok((await saved).ok())
  const objects = [{ id: 'o', name: '林渡', origin: 'manual' }]
  const scenes = [{
    id: 'hall', location: '走廊', requirements: '不可露出林渡正脸，不可出现姓名',
    participants: [{ id: 'visitor', name: '林渡', object_id: 'o' }],
    items: [{ id: 'turn', kind: 'action', text: '走廊尽头的人转身。', participant_ids: ['visitor'] },
      { id: 'line', kind: 'dialogue', text: '林先生？' }],
  }, { id: 'later', items: [{ id: 'end', kind: 'action', text: '车门打开。' }] }]
  const chapter = await send(path, { structured_script: { scenes, objects } }, 'PATCH')
  assert.equal(chapter.structured_script.identity_basis.status, 'confirmed')
  await page.goto(url + '&canvases=' + id)
  await click('新建拍摄方案')
  await click('编辑导演决定')
  await page.getByRole('textbox', { name: '决定内容' }).fill('守卫已认出林渡，观众暂不知身份，允许暗示袖章')
  await click('保存并采用')
  await page.getByText('已采用 · 导演阐述').waitFor()
  const [plan] = await send(path + '/shooting-plans')
  const detail = path + '/shooting-plans/' + plan.id
  await click('编辑声音与留白')
  const panel = page.getByRole('region', { name: '声音与留白' })
  await panel.getByLabel('声音位置').selectOption('line')
  await panel.getByLabel('声音层次与留白').fill('保留原声沙哑尾音')
  await click('采用声音决定')
  await panel.locator('span').filter({ hasText: '保留原声沙哑尾音' }).first().waitFor({ timeout: 5000 })
  await click('第 1 场 · 林渡用途')
  const png = await page.evaluate(() => document.createElement('canvas').toDataURL().split(',')[1])
  const uploaded = await page.request.post(studio + '/files/upload', { multipart: {
    project_id: 'canvas-project', file: { name: 'front.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') },
  } })
  const reference = (await uploaded.json()).data.id
  await page.getByLabel('参考用途与待核实项').fill('正面照只供体态，计划遮脸')
  await click('选择项目参考图')
  await click('选用 front')
  await click('保存用途')
  await page.getByRole('button', { name: '保存用途' }).waitFor({ state: 'hidden', timeout: 5000 })
  const before = await send(detail)
  assert.equal(before.object_designs[0].reference_file_id, reference)
  await click('编辑摄影方向')
  const camera = page.getByRole('region', { name: '摄影方向' })
  const run = async () => {
    const request = page.waitForResponse(r => r.url().endsWith('/direction-tasks'))
    await click('授权跨专业揭示核对')
    const response = await request
    assert.ok(response.ok(), await response.text())
    await camera.getByText('仅核对计划，实际效果未知').waitFor({ timeout: 12000 })
    const taskId = (await response.json()).data.task_id
    const receipt = await send(api + '/api/v1/film/tasks/' + taskId + '/result')
    console.log(id, plan.id, taskId, receipt.usage.plan)
    return { taskId, body: response.request().postDataJSON(), ...receipt }
  }
  const first = await run()
  assert.equal(first.result.status, 'candidate')
  assert.equal(first.usage.plan.requests, 2)
  assert.equal(first.usage.plan.tools, 1)
  const { direction_calls: calls } = await send(controls)
  assert.equal(calls.length, 2)
  const scope = JSON.parse(calls[1].at(-1))
  assert.equal(scope.camera.reveal.sound.line.layers, '保留原声沙哑尾音')
  assert.equal(scope.camera.designs[0].reference_note, '正面照只供体态，计划遮脸')
  assert.equal(scope.statement, before.direction.statement)
  assert.equal(scope.scenes[0].requirements, scenes[0].requirements)
  assert.equal(scope.scenes[0].items[1].text, '林先生？')
  assert.doesNotMatch(JSON.stringify(calls), /车门打开|黑场。|front.png/)
  assert.ok(!JSON.stringify(calls).includes(reference))
  assert.deepEqual(await send(detail), before)
  for (const entry of [/明确冲突.*清晰露脸.*画面文字.*字幕/, /潜在风险.*玻璃反光.*对白称呼.*沙哑尾音/,
    /有意暗示.*袖章/, /参考用途.*正面照.*不构成冲突/]) assert.match(await camera.innerText(), entry)
  for (const patch of [{ camera: false }, { sound: true }, { coordinate_from: 'other' }]) {
    const data = { ...first.body, request_id: crypto.randomUUID(), ...patch }
    assert.equal((await page.request.post(detail + '/direction-tasks', { data })).status(), 422)
  }
  if (process.env.JELLYFISH_BROWSER_OUTPUT) await camera.screenshot({ path: process.env.JELLYFISH_BROWSER_OUTPUT + '/desktop.png' })
  await click('选择协调后的摄影方向')
  const put = page.waitForResponse(r => r.url().endsWith(plan.id) && r.request().method() === 'PUT')
  await click('采用摄影方向')
  const adopted = await put
  assert.ok(adopted.ok(), await adopted.text())
  const after = await send(detail)
  assert.deepEqual(after.direction, { ...before.direction, camera: {
    hall: { text: '取肩后背影，压暗玻璃反射，遮挡正脸与姓名牌，保留袖章', video_ratio: '' },
  } })
  await page.setViewportSize({ width: 375, height: 768 })
  await page.reload()
  await click(plan.name)
  await camera.getByText(/取肩后背影/).waitFor({ timeout: 5000 })
  await send(controls, { report_mode: 'change-reveal' })
  await click('编辑摄影方向')
  const second = await run()
  assert.equal(second.result.status, 'blocked')
  const override = { ...adopted.request().postDataJSON(), revision: after.revision, edit_token: second.body.edit_token,
    direction_task_id: second.taskId,
    direction: { ...after.direction, camera: { hall: { text: '正面特写，提前露脸', video_ratio: '' } } } }
  assert.equal((await page.request.put(detail, { data: override })).status(), 409)
  assert.match(await camera.innerText(), /推翻人工决定.*与守卫同时认出/)
  assert.equal(await camera.getByText('选择协调后的摄影方向').count(), 0)
  assert.ok(await camera.getByRole('button', { name: '采用摄影方向' }).isDisabled())
  if (process.env.JELLYFISH_BROWSER_OUTPUT) await camera.screenshot({ path: process.env.JELLYFISH_BROWSER_OUTPUT + '/mobile.png' })
  await click('保留现有决定')
  const final = await send(detail)
  assert.deepEqual(final, after)
  assert.deepEqual(final.object_designs, before.object_designs)
  assert.deepEqual(final.structured_script, chapter.structured_script)
  assert.deepEqual(final.production_objects, before.production_objects)
  assert.equal((await send(controls)).direction_calls.length, 4)
  assert.deepEqual((await send(controls)).media_calls, [])
} finally { await cleanup() }
