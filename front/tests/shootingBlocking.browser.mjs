import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
import { enterUnderstanding, analyzeChapter } from './chapter-entry.mjs'

const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 's08-blocking-', port: 16835, apiPort: 17835,
  env: { PORTRAIT_BROWSER_FIXTURE: '1', CHAPTER_IDENTITY_TEST: '1', JELLYFISH_SOURCE_AGENT: '1',
    CANVAS_BROWSER_ANALYSIS: JSON.stringify({ identities: [], empty: [{ unit: 1, excerpt: '黑场。', reason: '没有具体人物' }] }) },
})
try {
  const page = await device()
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const url = origin + '/projects/canvas-project?tab=chapters'
  const click = name => page.getByRole('button', { name, exact: true }).click({ timeout: 5000 })
  const { id } = await enterUnderstanding({ page, url, index: 2, title: '厂房', raw: '黑场。' })
  const path = studio + '/chapters/' + id
  await click('剧本')
  await click('生成剧本')
  await analyzeChapter(page, { id, api, send }, '授权补查全文身份')
  const saved = page.waitForResponse(r => r.url().endsWith('/chapters/' + id) && r.request().method() === 'PATCH')
  await click('保存')
  assert.ok((await saved).ok())
  const script = {
    objects: [{ id: 'lin', name: '林渡', origin: 'manual' }],
    scenes: [{
      id: 'office', location: '办公室',
      participants: [{ id: 'left', name: '林渡', object_id: 'lin', position: '桌左' },
        { id: 'right', name: '林渡', object_id: 'lin', position: '桌右' }],
      items: [{ id: 'pass', kind: 'action', text: '左侧伸手递眼镜，右侧接住并观察。', participant_ids: ['left', 'right'] }],
    }, { id: 'later', participants: [{ id: 'other', name: '林渡', object_id: 'lin' }],
      items: [{ id: 'truth', kind: 'action', text: '次日林渡发现真相。', participant_ids: ['other'] }] }],
  }
  const chapter = await send(path, { structured_script: script }, 'PATCH')
  assert.equal(chapter.structured_script.identity_basis.status, 'confirmed')
  await page.goto(url + '&canvases=' + id)
  await click('新建拍摄方案')
  await page.getByLabel('表演要求', { exact: true }).fill('反应克制')
  await page.getByLabel('摄影要求', { exact: true }).fill('冷色逆光')
  await click('编辑导演决定')
  await page.getByRole('textbox', { name: '决定内容' }).fill('让观众先知道真相')
  await click('保存并采用')
  await page.getByText('已采用 · 导演阐述').waitFor()
  const [plan] = await send(path + '/shooting-plans')
  const detail = path + '/shooting-plans/' + plan.id
  const space = !process.argv.includes('--unknown')
  if (space) {
    await click('编辑美术与环境')
    await page.getByLabel('本场美术决定').fill('落地窗朝南')
    await click('采用美术决定')
    await click('整理拍摄空间')
    await page.getByLabel('已知布局与站位').fill('办公桌在南窗旁')
    await page.getByLabel('人物通行').fill('桌后可通行')
    await page.getByLabel('机位可见与画外').fill('窗框遮右手')
    const saveSpace = page.waitForResponse(r => r.url().endsWith(plan.id) && r.request().method() === 'PUT')
    await click('采用共享空间')
    assert.ok((await saveSpace).ok())
  }
  await click('编辑人物表演')
  await page.getByLabel('本场表演决定').fill('目光坚定')
  await click('采用表演决定')
  await page.locator('p').filter({ hasText: '目光坚定' }).waitFor()
  const before = await send(detail)
  await click('编辑走位与交接')
  const receipt = page.waitForResponse(r => r.url().endsWith('/direction-tasks'))
  await click('授权生成本条走位')
  const response = await receipt
  assert.ok(response.ok(), await response.text())
  const taskId = (await response.json()).data.task_id
  await page.getByText('走位候选待核对', { exact: true }).waitFor({ timeout: 12000 })
  const result = await send(api + '/api/v1/film/tasks/' + taskId + '/result')
  console.log(id, plan.id, taskId, result.usage.plan)
  const calls = (await send(controls)).direction_calls
  assert.equal(calls.length, 2)
  assert.match(calls[0][0], /一次交接/)
  const scope = JSON.parse(calls[1].at(-1))
  assert.equal(scope.blocking.space?.visibility, space ? '窗框遮右手' : undefined)
  assert.deepEqual(scope.blocking.performance, { left: '目光坚定' })
  assert.doesNotMatch(JSON.stringify(calls), /次日林渡|冷色逆光|黑场。/)
  assert.deepEqual(await send(detail), before)
  const row = result.result.blocking
  const save = async (value, direction_task_id) => (await page.request.put(detail, { data: {
    name: plan.name, edit_token: response.request().postDataJSON().edit_token, revision: before.revision,
    basis_version: before.basis_version, direction_task_id, direction: { ...before.direction, blocking: { pass: value } },
  } })).status()
  const [giver, receiver] = row.moves
  assert.equal(row.outcome, space ? 'caught' : 'pending')
  if (!space) assert.equal(await save({ ...row, outcome: 'caught' }), 422)
  assert.equal(await save({ ...row, moves: [{ ...giver, start: '窗边' }, receiver] }), 422)
  assert.deepEqual(row.moves.map(move => move.participant), ['left', 'right'])
  assert.equal(result.usage.plan.tools, 1)
  assert.equal(result.usage.plan.corrections, 0)
  assert.equal(await save({ ...row, moves: [giver, { ...receiver, participant: 'other' }] }), 422)
  assert.equal(await save({ ...row, moves: [giver, giver] }), 422)
  assert.equal(await save({ ...row, outcome: 'missed', completed: true }), 422)
  assert.equal(await save({ ...row, trigger: '改动' }, taskId), 409)
  const savedMove = page.waitForResponse(r => r.url().endsWith(plan.id) && r.request().method() === 'PUT')
  await click('采用走位决定')
  const put = await savedMove
  assert.ok(put.ok(), await put.text())
  assert.equal(put.request().postDataJSON().direction_task_id, taskId)
  await page.setViewportSize({ width: 375, height: 768 })
  await page.reload()
  await click(plan.name)
  await page.getByText('原地伸手').waitFor()
  await page.getByText('低头观察').waitFor()
  await page.getByText(space ? '已接住' : '通道待核实，暂停此段移动', { exact: true }).waitFor()
  const reopened = await send(detail)
  assert.deepEqual(reopened.direction, { ...before.direction, blocking: { pass: row } })
  assert.deepEqual((await send(controls)).media_calls, [])
  await click('编辑走位与交接')
  await page.getByLabel('交接结果').selectOption('missed')
  await page.getByLabel('反应', { exact: true }).last().fill('收手望向地面')
  const manual = page.waitForResponse(r => r.url().endsWith(plan.id) && r.request().method() === 'PUT')
  await click('采用走位决定')
  assert.ok((await manual).ok())
  await page.getByText('未接住', { exact: true }).waitFor()
  assert.equal((await send(detail)).direction.blocking.pass.outcome, 'missed')
  assert.equal((await send(controls)).direction_calls.length, 2)
  console.log('reopened', reopened.revision)
} finally { await cleanup() }
