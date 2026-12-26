import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
import { enterUnderstanding, analyzeChapter } from './chapter-entry.mjs'

const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 's08-timing-', port: 16840, apiPort: 17840,
  env: { PORTRAIT_BROWSER_FIXTURE: '1', CHAPTER_IDENTITY_TEST: '1', JELLYFISH_SOURCE_AGENT: '1',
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
      { id: 'pause', kind: 'action', text: '敲击三次。' },
      { id: 'turn', kind: 'action', text: '第三声后林渡转身。' },
    ],
  }, { id: 'later', items: [{ id: 'end', kind: 'action', text: '车门打开。' }] }]
  const chapter = await send(path, { structured_script: { scenes, objects } }, 'PATCH')
  assert.equal(chapter.structured_script.identity_basis.status, 'confirmed')
  await page.goto(url + '&canvases=' + id)
  await click('新建拍摄方案')
  await page.getByRole('textbox', { name: '声音要求', exact: true }).fill('突出听筒音')
  await page.getByRole('textbox', { name: '美术要求', exact: true }).fill('旧工业风')
  await page.getByLabel('硬性秒数', { exact: true }).fill('3')
  await click('编辑导演决定')
  await page.getByRole('textbox', { name: '决定内容' }).fill('只有观众听清澄清')
  await click('保存并采用')
  await page.getByText('已采用 · 导演阐述').waitFor()
  const [plan] = await send(path + '/shooting-plans')
  const detail = path + '/shooting-plans/' + plan.id
  const panel = page.getByRole('region', { name: '共用声画时机' })
  const field = name => panel.getByLabel(name, { exact: true })
  await click('编辑声画时机')
  await field('剧情条目').selectOption('pause')
  await field('剧情次数').fill('3')
  for (let i = 1; i <= 3; i++) {
    await field('位置 ' + i).fill(i < 3 ? '门外' : '门内')
    await field('开始秒 ' + i).fill(String(i - 1))
    await field('持续秒 ' + i).fill('0.5')
  }
  await click('采用声画时机')
  await panel.getByText(/门内/).first().waitFor({ timeout: 5000 })
  assert.equal((await send(detail)).direction.cues.pause.count, 3)
  const edit = async key => {
    await click('编辑声画时机')
    await field('剧情条目').selectOption(key)
  }
  const adopt = async () => {
    const put = page.waitForResponse(r => r.url().endsWith(plan.id) && r.request().method() === 'PUT')
    await click('采用声画时机')
    const response = await put
    assert.ok(response.ok(), await response.text())
    await panel.getByRole('button', { name: '编辑声画时机' }).waitFor({ timeout: 5000 })
    return response.request().postDataJSON()
  }
  await edit('pause')
  await click('增加位置')
  await field('位置 4').fill('回忆')
  await field('开始秒 4').fill('4')
  assert.match(await panel.innerText(), /回忆.*第 3 次重复/)
  await field('重现 4').check()
  await click('移除位置 2')
  assert.match(await panel.innerText(), /敲击三次。.*缺少第 2 次/)
  await click('增加位置')
  await field('位置 4').fill('门外')
  await field('第几次 4').fill('2')
  await field('开始秒 4').fill('1')
  await field('持续秒 4').fill('0.5')
  await adopt()
  await edit('turn')
  await field('等到结束再反应').selectOption('pause')
  await field('位置 1').fill('林渡回身')
  await field('开始秒 1').fill('2')
  assert.match(await panel.innerText(), /林渡回身.*反应提前.*2.5/)
  await field('开始秒 1').fill('3')
  await adopt()
  await edit('line')
  await field('位置 1').fill('首段至省略号，次段继续')
  await field('持续秒 1').fill('2')
  const body = await adopt()
  assert.match(await panel.innerText(), /已安排 5 秒.*超出.*3 秒/)
  assert.match(await panel.innerText(), /延长.*调整停顿/)
  const current = await send(detail)
  const { pause, line: speech, turn } = current.direction.cues
  assert.equal(pause.count, 3)
  assert.equal(pause.placements.filter(row => row.replay).length, 1)
  assert.equal(speech.count, 1)
  assert.equal(turn.after, 'pause')
  assert.equal(turn.placements[0].start, 3)
  for (const patch of [
    { pause: { ...pause, placements: pause.placements.slice(1) } },
    { pause: { ...pause, placements: [...pause.placements, pause.placements[0]] } },
    { turn: { ...turn, placements: [{ ...turn.placements[0], start: 2 }] } },
    { turn: { ...turn, after: 'end' } },
    { line: { ...speech, count: 2 } },
    { line: { ...speech, placements: [{ ...speech.placements[0], duration: -1 }] } },
  ]) {
    const data = { ...body, revision: current.revision, direction: { ...current.direction, cues: { ...current.direction.cues, ...patch } } }
    assert.equal((await page.request.put(detail, { data })).status(), 422)
  }
  assert.deepEqual(await send(detail), current)
  const receipts = []
  for (const [area, label, suffix, target] of [
    ['声音与留白', '声音', '本条声音', 'pause'],
    ['人物表演', '表演', '人物表演', 'caller'],
    ['剪辑覆盖与切换', '剪辑', '本场剪辑', 'call'],
  ]) {
    const section = page.getByRole('region', { name: area })
    await click('编辑' + area)
    if (label === '声音') await section.getByLabel('声音位置').selectOption(target)
    if (label === '表演') await section.getByLabel('表演参与者').selectOption(target)
    const receipt = page.waitForResponse(r => r.url().endsWith('/direction-tasks'))
    await click('授权生成' + suffix)
    const response = await receipt
    assert.ok(response.ok(), await response.text())
    const taskId = (await response.json()).data.task_id
    await section.getByText(label + '候选待核对').waitFor({ timeout: 12000 })
    const result = await send(api + '/api/v1/film/tasks/' + taskId + '/result')
    assert.equal(result.usage.plan.requests, (receipts.length + 1) * 2)
    assert.equal(result.usage.plan.tools, receipts.length + 1)
    assert.equal(result.usage.plan.corrections, 0)
    receipts.push({ taskId, usage: result.usage.plan })
    const { direction_calls: calls } = await send(controls)
    assert.equal(calls.length, receipts.length * 2)
    const scope = JSON.parse(calls.at(-1).at(-1))
    assert.equal(scope.target, target)
    const inputs = scope.scenes[0].items
    assert.deepEqual(inputs.find(row => row.id === 'pause').cue, pause)
    if (label === '声音') assert.equal(inputs.length, 1)
    else assert.deepEqual(inputs.find(row => row.id === 'turn').cue, turn)
    assert.doesNotMatch(JSON.stringify(calls), /车门打开|旧工业风|黑场。/)
    const put = page.waitForResponse(r => r.url().endsWith(plan.id) && r.request().method() === 'PUT')
    await click('采用' + label + '决定')
    const saved = await put
    assert.ok(saved.ok(), await saved.text())
    assert.equal(saved.request().postDataJSON().direction_task_id, taskId)
    await section.getByRole('button', { name: '编辑' + area }).waitFor({ timeout: 5000 })
  }
  await edit('pause')
  await field('位置 3').fill('门内近景')
  await adopt()
  const revised = await send(detail)
  assert.equal(revised.direction.sound.pause.layers, '第三声拉近')
  assert.equal(revised.direction.performance.caller, '第三声结束后停半秒再转身')
  assert.equal(revised.direction.editing.call.coverage, '第三声切门内')
  assert.deepEqual(revised.structured_script, chapter.structured_script)
  assert.deepEqual(revised.design_reviews.sound.pause, ['cues'])
  assert.deepEqual(revised.design_reviews.editing.call, ['cues'])
  assert.deepEqual(revised.design_reviews.performance.caller, ['cues'])
  if (process.env.JELLYFISH_BROWSER_OUTPUT) await panel.screenshot({ path: process.env.JELLYFISH_BROWSER_OUTPUT + '/desktop.png' })
  await page.setViewportSize({ width: 375, height: 768 })
  await page.reload()
  await click(plan.name)
  for (const area of ['声音与留白', '人物表演', '剪辑覆盖与切换']) {
    const section = page.getByRole('region', { name: area })
    await section.getByText('已采用的共用声画时机').click()
    assert.match(await section.innerText(), /门内近景 · #3/)
    assert.match(await section.innerText(), /林渡回身 · #1 · 3–4 s/)
  }
  await edit('pause')
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 375)
  await field('位置 3').scrollIntoViewIfNeeded()
  assert.equal(await field('位置 3').inputValue(), '门内近景')
  if (process.env.JELLYFISH_BROWSER_OUTPUT) await page.screenshot({ path: process.env.JELLYFISH_BROWSER_OUTPUT + '/mobile.png' })
  assert.deepEqual(await send(detail), revised)
  assert.deepEqual((await send(controls)).media_calls, [])
  console.log(id, plan.id, receipts, revised.revision, revised.direction.cues)
  const copied = await send(detail + '/copies', { target_id: crypto.randomUUID(), name: '时机副本',
    revision: revised.revision, basis_version: revised.basis_version, requirements: false, statement: false, designs: true, objects: false })
  assert.deepEqual(copied.direction.cues, revised.direction.cues)
} finally { await cleanup() }
