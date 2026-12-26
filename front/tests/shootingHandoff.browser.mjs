import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
import { enterUnderstanding, analyzeChapter } from './chapter-entry.mjs'

const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 's08-handoff-', port: 16848, apiPort: 17848,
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
  const chapter = await send(path, { structured_script: { scenes } }, 'PATCH')
  const project = studio + '/projects/canvas-project'
  await send(project, { creative_direction: '克制留白', sound_requirements: '远处鸟鸣' }, 'PATCH')
  await page.goto(url + '&canvases=' + id)
  await click('新建拍摄方案')
  const panel = page.getByRole('region', { name: '专业协作' })
  await page.getByLabel('本次工作第 1 场').check()
  await click('生成分镜')
  assert.equal(await panel.getByRole('option').count(), 1)
  assert.match(await panel.innerText(), /待补 · 美术、摄影、声音/)
  assert.match(await panel.innerText(), /费用未知/)
  await click('暂不授权')
  await send(project, { creative_direction: '不应回填' }, 'PATCH')
  assert.deepEqual(await send(path + '/shooting-plans'), [])
  assert.deepEqual((await send(controls)).direction_calls ?? [], [])
  await click('生成分镜')
  const receipt = page.waitForResponse(r => r.url().endsWith('/direction-tasks'))
  await click('授权组合设计')
  const response = await receipt
  assert.ok(response.ok(), await response.text())
  const taskId = (await response.json()).data.task_id
  await panel.getByText('采用独立结果').waitFor({ timeout: 15000 })
  const plans = await send(path + '/shooting-plans')
  assert.equal(plans.length, 1)
  const [plan] = plans
  const detail = path + '/shooting-plans/' + plan.id
  const before = await send(detail)
  assert.equal(before.revision, 1)
  assert.equal(before.basis_version, chapter.basis_version)
  assert.equal(before.structured_script.identity_basis.status, 'confirmed')
  assert.equal(before.requirements.creative_direction, '克制留白')
  assert.ok(!before.direction?.art)
  assert.match(await panel.innerText(), /摄影 · 待核对/)
  const result = await send(api + '/api/v1/film/tasks/' + taskId + '/result')
  const { direction_calls: calls } = await send(controls)
  assert.equal(calls.length, 2)
  assert.equal(result.usage.plan.tools, 1)
  assert.doesNotMatch(JSON.stringify(calls), /车门打开|黑场。/)
  const { parts } = JSON.parse(calls.at(-1).at(-1))
  assert.equal(parts.art.statement, '')
  assert.equal(parts.sound.requirements.sound_requirements, '远处鸟鸣')
  assert.equal(parts.camera.requirements.creative_direction, '克制留白')
  assert.doesNotMatch(JSON.stringify(calls), /不应回填/)
  assert.equal(parts.sound.target, 'mist')
  assert.equal(parts.camera.target, 'yard')
  const put = page.waitForResponse(r => r.url().endsWith(plan.id) && r.request().method() === 'PUT')
  await click('采用独立结果')
  const savedPlan = await put
  assert.ok(savedPlan.ok(), await savedPlan.text())
  const after = await send(detail)
  assert.equal(after.direction.camera.yard.text, '固定全景，保留雾中高光')
  assert.equal(after.direction.sound.mist.layers, '远处鸟鸣')
  await click('返回画布列表')
  await page.setViewportSize({ width: 375, height: 768 })
  await click(plan.name)
  await click('生成分镜')
  assert.match(await panel.innerText(), /已采用 · 美术、摄影、声音/)
  assert.match(await panel.innerText(), /可供分镜使用/)
  assert.equal(await panel.getByRole('button', { name: /授权.*设计/ }).count(), 0)
  assert.equal((await send(controls)).direction_calls.length, 2)
  assert.deepEqual((await send(controls)).media_calls, [])
  const other = await device()
  assert.deepEqual(await storyboardRequests(other, controls).send(detail), after)
  await other.close()
  await page.bringToFront()
  await page.getByRole('textbox', { name: '声音要求', exact: true }).fill('鸟鸣从近处传来', { timeout: 5000 })
  await page.getByRole('region', { name: '需复查' }).waitFor({ timeout: 5000 })
  assert.match(await panel.innerText(), /需复查 · 声音/)
  assert.doesNotMatch(await panel.innerText(), /可供分镜使用|全部复用/)
  assert.deepEqual((await send(detail)).direction, after.direction)
  assert.equal((await send(controls)).direction_calls.length, 2)
  console.log(id, plan.id, taskId, result.usage.plan, after.revision)
} finally { await cleanup() }
