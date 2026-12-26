import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
import { enterUnderstanding, analyzeChapter } from './chapter-entry.mjs'

const coordinate = process.argv.includes('--coordinate')
const reverse = process.argv.includes('--reverse')
const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 's08-blocking-', port: coordinate ? 16845 : reverse ? 16837 : 16835, apiPort: coordinate ? 17845 : reverse ? 17837 : 17835,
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
    await page.getByLabel('机位可见与画外').fill(reverse ? '设备挡住南窗机位' : '窗框遮右手')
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
  assert.equal(scope.blocking.space?.visibility, reverse ? '设备挡住南窗机位' : space ? '窗框遮右手' : undefined)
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
  if (reverse) {
    await click('编辑摄影方向')
    const panel = page.getByRole('region', { name: '摄影方向' })
    await panel.getByLabel('本次生成建议', { exact: true }).fill('反向机位，有意越轴')
    const started = page.waitForResponse(r => r.url().endsWith('/direction-tasks'))
    await click('授权生成本场摄影')
    const cameraId = (await (await started).json()).data.task_id
    await panel.getByRole('status').filter({ hasText: /摄影候选|格式不完整/ }).waitFor()
    assert.match(await panel.innerText(), /摄影候选待核对/)
    const requests = (await send(controls)).direction_calls.slice(-2)
    const projected = JSON.parse(requests[1].at(-1))
    assert.deepEqual(projected.camera.blocking, { pass: row })
    assert.deepEqual(projected.scenes[0].items[0].participants.map(p => [p.id, p.position]), [['left', '桌左'], ['right', '桌右']])
    assert.equal(projected.camera.space.visibility, '设备挡住南窗机位')
    assert.doesNotMatch(JSON.stringify(requests), /次日林渡|目光坚定|黑场。/)
    const camera = await send(api + '/api/v1/film/tasks/' + cameraId + '/result')
    console.log(cameraId, camera.usage.plan)
    assert.deepEqual(await send(detail), reopened)
    assert.match(requests[0][0], /人物自身.*空间.*画面/)
    const edit = panel.getByLabel('本场摄影方向', { exact: true })
    const text = await edit.inputValue()
    assert.equal(text, camera.result.text)
    assert.match(text, /桌左者视线由画右指向画左的镜脚，用手未定/)
    assert.doesNotMatch(text, /左手|右手/)
    assert.match(text, /沿桌后从画左入画向右靠近，不出画/)
    assert.match(text, /连续绕桌越轴，以双人同框交代新方向，双方没有换位/)
    assert.match(text, /南窗设备遮挡，机位先侧移避开，再收紧构图/)
    const saving = page.waitForResponse(r => r.url().endsWith(plan.id) && r.request().method() === 'PUT')
    await click('采用摄影方向')
    assert.ok((await saving).ok())
    const adopted = await send(detail)
    assert.deepEqual(adopted.direction, { ...reopened.direction, camera: { office: { text, video_ratio: '' } } })
    await page.reload()
    await click(plan.name)
    await click('编辑摄影方向')
    assert.equal(await edit.inputValue(), text)
    await send(controls, { report_mode: 'malformed' })
    await click('授权重做本场摄影')
    await panel.getByText(/摄影决定格式不完整/).waitFor()
    assert.deepEqual(await send(detail), adopted)
    await send(controls, { report_mode: 'blocked' })
    await panel.getByLabel('本次生成建议', { exact: true }).fill('只能从南窗正面拍摄')
    const redo = page.waitForResponse(r => r.url().endsWith('/direction-tasks'))
    await click('授权重做本场摄影')
    const blockedId = (await (await redo).json()).data.task_id
    await panel.getByRole('status').filter({ hasText: /摄影设计受阻|格式不完整/ }).waitFor()
    assert.match(await panel.innerText(), /摄影设计受阻.*限定南窗正面与设备遮挡冲突.*试过抬高机位仍受挡/)
    const blocked = await send(api + '/api/v1/film/tasks/' + blockedId + '/result')
    assert.equal(blocked.result.status, 'blocked')
    assert.match(blocked.result.text, /缩紧构图会丢失交接/)
    assert.equal(await edit.inputValue(), text)
    assert.deepEqual(await send(detail), adopted)
    const final = await send(controls)
    assert.equal(final.direction_calls.length, 8)
    assert.deepEqual(JSON.parse(final.direction_calls.at(-1).at(-1)).camera.previous, adopted.direction.camera.office)
    assert.deepEqual(final.media_calls, [])
    console.log(blockedId, adopted.revision, blocked.usage.plan)
    if (coordinate) {
      const authorize = '授权调度与导演协调'
      const consultation = page.waitForRequest(r => r.url().endsWith('/direction-tasks'))
      await click(authorize)
      await panel.getByText(/保留交接节奏，允许偏离正面/).first().waitFor({ timeout: 9000 })
      const submission = await consultation
      const request = submission.postDataJSON()
      const job = (await (await submission.response()).json()).data.task_id
      const outcome = await send(api + '/api/v1/film/tasks/' + job + '/result')
      const overwrite = await page.request.put(detail, { data: {
        name: plan.name, edit_token: request.edit_token, revision: adopted.revision, basis_version: adopted.basis_version,
        direction_task_id: job, direction: { ...adopted.direction, statement: '提前揭示真相',
          camera: { office: { text: outcome.result.text, video_ratio: '' } } },
      } })
      assert.equal(overwrite.status(), 409, await overwrite.text())
      for (const invalid of [{}, { coordinate_from: cameraId }, { suggestion: '另改走位' }]) {
        const rejected = await page.request.post(detail + '/direction-tasks', {
          data: { ...request, ...invalid, request_id: crypto.randomUUID() },
        })
        assert.equal(rejected.status(), 409, await rejected.text())
      }
      const coordinated = await send(controls)
      assert.equal(coordinated.direction_calls.length, 10)
      const shared = JSON.parse(coordinated.direction_calls.at(-1).at(-1))
      assert.equal(shared.problem, blocked.result.text)
      assert.deepEqual(shared.excluded, ['raise', 'shift', 'crop'])
      assert.equal(outcome.result.review.item, 'pass')
      assert.equal(outcome.result.review.evidence, row.continuity)
      assert.equal(shared.suggestion, '只能从南窗正面拍摄')
      assert.deepEqual(shared.blocking, { pass: row })
      assert.doesNotMatch(JSON.stringify(shared), /次日林渡|目光坚定|黑场。|objects|looks/)
      assert.deepEqual(await send(detail), adopted)
      assert.equal(await edit.inputValue(), text)
      assert.match(await panel.innerText(), /推荐.*保持站位，等待递出时跟焦/)
      assert.match(await panel.innerText(), /移动设备会增加费用/)
      await click('选择协调后的摄影方向')
      const apply = page.waitForResponse(r => r.url().endsWith(plan.id) && r.request().method() === 'PUT')
      await click('采用摄影方向')
      const update = await apply
      assert.ok(update.ok(), await update.text())
      const task = update.request().postDataJSON().direction_task_id
      assert.equal(task, job)
      console.log(task, outcome.usage.plan)
      assert.match(outcome.result.text, /从侧窗拍交接/)
      assert.doesNotMatch(outcome.result.text, /移动设备/)
      const stale = await page.request.post(detail + '/direction-tasks', {
        data: { ...request, request_id: crypto.randomUUID(), revision: (await send(detail)).revision },
      })
      assert.equal(stale.status(), 409, await stale.text())
      await page.reload()
      await click(plan.name)
      await click('编辑摄影方向')
      assert.equal(await edit.inputValue(), outcome.result.text)
      assert.equal(await panel.getByText(authorize).count(), 0)
      assert.deepEqual((await send(detail)).direction, { ...adopted.direction,
        camera: { office: { text: outcome.result.text, video_ratio: '' } } })
      const approved = await send(detail)
      await page.setViewportSize({ width: 1366, height: 768 })
      await panel.getByLabel('本次生成建议', { exact: true }).fill('只能从南窗正面拍摄，提前揭示身份')
      await click('授权重做本场摄影')
      await panel.getByText(authorize, { exact: true }).waitFor()
      const escalation = page.waitForResponse(r => r.url().endsWith('/direction-tasks'))
      await click(authorize)
      await panel.getByText(/提前露脸会改变揭示时机/).waitFor({ timeout: 10000 })
      const escalationId = (await (await escalation).json()).data.task_id
      const pending = await send(api + '/api/v1/film/tasks/' + escalationId + '/result')
      assert.equal(pending.result.status, 'blocked')
      assert.deepEqual(pending.result.review.requires, ['reveal', 'cost'])
      console.log(escalationId, approved.revision, pending.usage.plan)
      assert.equal(await panel.getByRole('button', { name: '选择协调后的摄影方向' }).count(), 0)
      assert.ok(await panel.getByRole('button', { name: '采用摄影方向' }).isDisabled())
      await click('保留现有决定')
      await page.reload()
      await click(plan.name)
      await click('编辑摄影方向')
      assert.equal(await edit.inputValue(), outcome.result.text)
      assert.deepEqual(await send(detail), approved)
      await panel.getByLabel('本次生成建议', { exact: true }).fill('只能从南窗正面拍摄，试试升高')
      await click('授权重做本场摄影')
      await panel.getByText(authorize, { exact: true }).waitFor()
      const retry = page.waitForResponse(r => r.url().endsWith('/direction-tasks'))
      await click(authorize)
      const retryId = (await (await retry).json()).data.task_id
      await panel.getByRole('status').filter({ hasText: /已排除|请分别提交|摄影候选待核对/ }).waitFor({ timeout: 10000 })
      const stopped = await send(api + '/api/v1/film/tasks/' + retryId + '/result')
      assert.equal(stopped.status, 'succeeded', stopped.error)
      assert.equal(stopped.result.status, 'blocked')
      assert.match(stopped.result.text, /已排除.*试过抬高机位.*补充/)
      assert.equal(await panel.getByText(authorize).count(), 0)
      assert.equal(await panel.getByText('选择协调后的摄影方向').count(), 0)
      const { stages, elapsed_ms, plan: total } = stopped.usage
      const sum = key => Object.values(stages).reduce((n, stage) => n + stage[key], 0)
      assert.equal(sum('requests'), 2)
      assert.equal(sum('tools'), 1)
      assert.equal(sum('corrections'), 0)
      assert.ok(elapsed_ms > 0 && sum('estimated_input') > 0 && sum('estimated_output') > 0)
      assert.equal(total.requests, 18)
      assert.equal(total.tools, 9)
      console.log(retryId, stopped.usage)
      await page.reload()
      await click(plan.name)
      await click('编辑摄影方向')
      assert.deepEqual(await send(detail), approved)
      assert.deepEqual((await send(api + '/api/v1/film/tasks/' + retryId + '/result')).result, stopped.result)
      assert.equal((await send(controls)).direction_calls.length, 18)
      // 协调受理后丢失响应。用同一请求查回原任务，在领取前取消，重开后不得补发。
      await panel.getByLabel('本次生成建议', { exact: true }).fill('只能从南窗正面拍摄，需核实站位')
      await click('授权重做本场摄影')
      await panel.getByText(authorize, { exact: true }).waitFor()
      await send(controls, { pause_worker: true })
      const lost = page.waitForEvent('requestfailed', req => req.url().endsWith('/direction-tasks'))
      let accepted
      await page.route('**/direction-tasks', async route => {
        accepted = (await (await route.fetch()).json()).data
        await route.abort()
      }, { times: 1 })
      await click(authorize)
      const original = (await lost).postDataJSON()
      const receipt = await send(detail + '/direction-tasks', original)
      assert.equal(receipt.task_id, accepted.task_id)
      assert.equal(receipt.reused, true)
      const taskUrl = api + '/api/v1/film/tasks/' + receipt.task_id
      assert.equal((await send(taskUrl + '/cancel', {})).status, 'cancelled')
      await send(controls, { pause_worker: false })
      await page.reload()
      await click(plan.name)
      await click('编辑摄影方向')
      assert.equal((await send(taskUrl + '/result')).status, 'cancelled')
      assert.deepEqual(await send(detail), approved)
      const after = await send(controls)
      assert.equal(after.direction_calls.length, 20)
      assert.deepEqual(after.media_calls, [])
      console.log('cancelled', receipt.task_id, after.direction_calls.length)
    }
  } else {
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
  }
} finally { await cleanup() }
