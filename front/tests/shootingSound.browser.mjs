import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
import { enterUnderstanding, analyzeChapter } from './chapter-entry.mjs'

const team = process.argv.includes('--team')
const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 's08-sound-', port: team ? 36839 : 16839, apiPort: team ? 37839 : 17839,
  env: { PORTRAIT_BROWSER_FIXTURE: '1', CHAPTER_IDENTITY_TEST: '1', JELLYFISH_SOURCE_AGENT: '1',
    CANVAS_BROWSER_ANALYSIS: JSON.stringify({ identities: [], empty: [{ unit: 1, excerpt: '黑场。', reason: '没有具体人物' }] }) },
})
try {
  const page = await device()
  page.setDefaultNavigationTimeout(60000)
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
      ...(team ? [{ id: 'garden', kind: 'action', text: '庭院树梢，鸟群飞过。' }] : []),
    ],
  }, { id: 'later', items: [{ id: 'end', kind: 'action', text: '车门打开。' }] }]
  const chapter = await send(path, { structured_script: { scenes, objects } }, 'PATCH')
  assert.equal(chapter.structured_script.identity_basis.status, 'confirmed')
  await page.goto(url + '&canvases=' + id)
  await click('新建拍摄方案')
  await page.getByRole('textbox', { name: '声音要求', exact: true }).fill('突出听筒音')
  await page.getByRole('textbox', { name: '美术要求', exact: true }).fill('旧工业风')
  await click('编辑导演决定')
  await page.getByRole('textbox', { name: '决定内容' }).fill('只有观众听清澄清')
  await click('保存并采用')
  await page.getByText('已采用 · 导演阐述').waitFor()
  const [plan] = await send(path + '/shooting-plans')
  const detail = path + '/shooting-plans/' + plan.id
  await click('编辑美术与环境')
  await page.getByLabel('本场美术决定').fill('电话亭')
  await click('采用美术决定')
  await click('整理拍摄空间')
  await page.getByLabel('已知布局与站位').fill('窗边堆着行李')
  await page.getByLabel('邻区可听').fill('隔音门外听不到对白')
  const space = page.waitForResponse(r => r.url().endsWith(plan.id) && r.request().method() === 'PUT')
  await click('采用共享空间')
  assert.ok((await space).ok())
  const panel = page.getByRole('region', { name: '声音与留白' })
  await click('编辑声音与留白')
  await panel.getByLabel('声音位置').selectOption('pause')
  const hush = '未回应，无对白，压低环境声，不配乐，末尾静音。'
  await panel.getByLabel('声音层次与留白').fill(hush)
  await panel.getByLabel('计划实现').fill('静音留待后期处理，时长待定')
  await click('采用声音决定')
  await panel.locator('span').filter({ hasText: hush }).first().waitFor({ timeout: 5000 })
  const pause = (await send(detail)).direction.sound.pause
  assert.equal(pause.layers, hush)
  assert.equal((await send(controls)).direction_calls?.length ?? 0, 0)
  await click('编辑声音与留白')
  assert.match(await panel.innerText(), /林渡 · 等等……那不是我！/)
  await panel.getByLabel('本次生成建议', { exact: true }).fill('让尾音变窄', { timeout: 4000 })
  const task = page.waitForResponse(r => r.url().endsWith('/direction-tasks'))
  await click('授权生成本条声音')
  const receipt = await task
  assert.ok(receipt.ok(), await receipt.text())
  const taskId = (await receipt.json()).data.task_id
  await panel.getByText('声音候选待核对').waitFor({ timeout: 12000 })
  if (process.env.JELLYFISH_BROWSER_OUTPUT) await panel.screenshot({ path: process.env.JELLYFISH_BROWSER_OUTPUT + '/desktop.png' })
  const result = await send(api + '/api/v1/film/tasks/' + taskId + '/result')
  assert.equal(result.usage.plan.requests, 2)
  assert.equal(result.usage.plan.tools, 1)
  const before = await send(detail)
  assert.deepEqual(before.direction.sound, { pause })
  const { direction_calls: calls } = await send(controls)
  assert.equal(calls.length, 2)
  assert.doesNotMatch(JSON.stringify(calls), /车门打开|旧工业风|黑场。/)
  const scope = JSON.parse(calls[1].at(-1))
  assert.equal(scope.scenes[0].audibility, '隔音门外听不到对白')
  assert.doesNotMatch(JSON.stringify(calls), /窗边堆着行李/)
  assert.equal(scope.suggestion, '让尾音变窄')
  assert.equal(scope.requirements.sound_requirements, '突出听筒音')
  assert.equal(scope.statement, '只有观众听清澄清')
  const [item] = scope.scenes[0].items
  assert.equal(item.text, line)
  assert.equal(item.participants.find(p => p.roles.includes('speaker')).name, '林渡')
  assert.equal(item.participants[1].position, '隔音门外')
  const request = receipt.request().postDataJSON()
  for (const patch of [{ camera: true }, { art_place: '' }, { target: 'call' }]) {
    const data = { ...request, request_id: crypto.randomUUID(), ...patch }
    assert.equal((await page.request.post(detail + '/direction-tasks', { data })).status(), 422)
  }
  const put = page.waitForResponse(r => r.url().endsWith(plan.id) && r.request().method() === 'PUT')
  await click('采用声音决定')
  const response = await put
  assert.ok(response.ok(), await response.text())
  const body = response.request().postDataJSON()
  assert.equal(body.direction_task_id, taskId)
  await panel.locator('span').filter({ hasText: '听筒人声优先，远处列车声压低' }).first().waitFor({ timeout: 5000 })
  const adopted = await send(detail)
  const data = { ...body, revision: adopted.revision, direction_task_id: undefined }
  for (const sound of [{ call: pause }, { line: { ...pause, speaker: '阿青' } }, { line: { ...pause, text: '等等' } }, { line: { layers: ' ' } }]) {
    assert.equal((await page.request.put(detail, { data: { ...data, direction: { ...body.direction, sound } } })).status(), 422)
  }
  assert.deepEqual(await send(detail), adopted)
  await page.setViewportSize({ width: 375, height: 768 })
  await page.reload()
  await click(plan.name)
  await panel.locator('span').filter({ hasText: hush }).first().waitFor({ timeout: 5000 })
  assert.match(await panel.innerText(), /实际效果未知/)
  assert.match(await panel.innerText(), /静音留待后期处理，时长待定/)
  const final = await send(detail)
  assert.deepEqual(final.structured_script, chapter.structured_script)
  if (process.env.JELLYFISH_BROWSER_OUTPUT) await panel.screenshot({ path: process.env.JELLYFISH_BROWSER_OUTPUT + '/mobile.png' })
  assert.equal(final.requirements.sound_requirements, '突出听筒音')
  const decision = final.direction.sound.line
  assert.match(await panel.innerText(), /林渡 · 等等……那不是我！/)
  assert.equal(decision.delivery, '急促，右侧电话音，字音清晰')
  assert.equal(decision.coverage, '首段至省略号，铃声打断，次段续至句末，末字与列车声重叠')
  assert.equal(decision.audience, '观众独听完整澄清')
  assert.equal(decision.audible, '阿青在隔音门外不可听')
  assert.equal(decision.heard, '阿青没听到')
  assert.equal(decision.understood, '阿青未获澄清')
  assert.equal(decision.believed, '阿青原判断不变')
  assert.equal(decision.implementation, '后期混录')
  assert.equal((await send(controls)).direction_calls.length, 2)
  assert.deepEqual((await send(controls)).media_calls, [])
  console.log(id, plan.id, taskId, result.usage.plan, final.revision, final.direction.sound)
  if (team) {
    // 仅缺一条声音。新授权直接采用，保留已有手写决定与其他条目。
    await click('编辑摄影方向')
    await page.getByLabel('本场摄影方向').fill('固定机位')
    const saving = page.waitForResponse(r => r.url().endsWith(plan.id) && r.request().method() === 'PUT')
    await click('采用摄影方向')
    assert.ok((await saving).ok())
    const original = await send(detail)
    await click('选择协作范围')
    await page.getByLabel('协作条目').selectOption('garden')
    await page.getByText('待补 · 声音', { exact: true }).waitFor()
    const savedTeam = page.waitForResponse(r => r.url().endsWith(plan.id) && r.request().method() === 'PUT', { timeout: 15000 })
    const accepted = page.waitForResponse(r => r.url().endsWith('/direction-tasks'))
    await click('授权组合设计')
    const command = await accepted
    const job = (await command.json()).data.task_id
    const saved = await savedTeam
    assert.ok(saved.ok(), await saved.text())
    assert.equal(saved.request().postDataJSON().direction_task_id, job)
    const received = (await send(controls)).direction_calls
    assert.equal(received.length, 4)
    const { parts } = JSON.parse(received.at(-1).at(-1))
    assert.deepEqual(Object.keys(parts), ['sound'])
    assert.equal(parts.sound.scenes[0].audibility, '隔音门外听不到对白')
    assert.doesNotMatch(JSON.stringify(received.slice(2)), /窗边堆着行李|车门打开|阿青没有回应|固定机位/)
    assert.equal((await send(detail + '/direction-tasks', command.request().postDataJSON())).task_id, job)
    await page.reload()
    await click(plan.name)
    await panel.getByText('远处鸟鸣', { exact: true }).first().waitFor({ timeout: 5000 })
    const reopened = await send(detail)
    assert.equal(reopened.revision, original.revision + 1)
    const { garden, ...previous } = reopened.direction.sound
    assert.equal(garden.layers, '远处鸟鸣')
    assert.deepEqual({ ...reopened.direction, sound: previous }, original.direction)
    await click('核对共享空间')
    await page.getByLabel('邻区可听').fill('门外也能听见')
    const changed = page.waitForResponse(r => r.url().endsWith(plan.id) && r.request().method() === 'PUT')
    await click('采用共享空间')
    assert.ok((await changed).ok())
    assert.deepEqual((await send(detail)).design_reviews.sound, { garden: ['spaces'], line: ['spaces'], pause: ['spaces'] })
    console.log('team', job, reopened.revision)
    assert.deepEqual((await send(controls)).media_calls, [])
  }
} finally { await cleanup() }
