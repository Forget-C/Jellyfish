import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
import { enterUnderstanding, analyzeChapter } from './chapter-entry.mjs'

import { openCardList } from './generationCanvasWorkbench.browser-helpers.mjs'

const joint = process.argv.includes('--joint-delivery')
const { api, studio, origin, device, cleanup, output } = await chapterDeliveryRuntime({
  prefix: 's08-handoff-', port: 16848, apiPort: 17848,
  ...(joint ? { prefix: 's09b70-', port: 39770, apiPort: 39870 } : {}),
  env: { PORTRAIT_BROWSER_FIXTURE: '1', CHAPTER_IDENTITY_TEST: '1',
    CANVAS_BROWSER_ANALYSIS: JSON.stringify({ identities: [], empty: [{ unit: 1, excerpt: '黑场。', reason: '没有具体人物' }] }) },
})
try {
  console.log(output)
  const page = await device()
  if (joint) page.setDefaultNavigationTimeout(90000)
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
    ...Array.from({ length: 18 }, (_, i) => ({
      id: 's' + (i + 3), location: '仓库' + (i + 3),
      items: [{ id: 'a' + (i + 3), kind: 'action', text: '敲门 ' + (i + 3) }],
    })),
  ]
  scenes[2].participants = [{ id: 'guest', name: '来客', object_id: 'person', position: '门外' }]
  scenes[2].items[0].participant_ids = ['guest']
  const objects = [{ id: 'person', name: '阿青', origin: 'manual' }]
  const chapter = await send(path, { structured_script: { scenes, objects } }, 'PATCH')
  const project = studio + '/projects/canvas-project'
  await send(project, { creative_direction: '克制留白', sound_requirements: '远处鸟鸣' }, 'PATCH')
  await page.goto(url + '&canvases=' + id)
  await click('新建拍摄方案')
  const panel = page.getByRole('region', { name: '专业协作' })
  await page.getByLabel('本次工作第 1 场').check()
  await click('生成分镜')
  assert.equal(await panel.getByLabel('协作条目').getByRole('option').count(), 1)
  assert.match(await panel.innerText(), /待补 · 美术、摄影、声音/)
  assert.match(await panel.innerText(), /费用未知/)
  await click('暂不授权')
  await send(project, { creative_direction: '不应回填' }, 'PATCH')
  assert.deepEqual(await send(path + '/shooting-plans'), [])
  assert.deepEqual((await send(controls)).direction_calls ?? [], [])
  await click('生成分镜')
  const receipt = page.waitForResponse(r => r.url().endsWith('/direction-tasks'))
  const put = page.waitForResponse(r => r.url().includes('/shooting-plans/') && r.request().method() === 'PUT' &&
    r.request().postDataJSON().direction_task_id, { timeout: 16000 })
  await click('授权组合设计')
  const response = await receipt
  assert.ok(response.ok(), await response.text())
  const taskId = (await response.json()).data.task_id
  const savedPlan = await put
  assert.ok(savedPlan.ok(), await savedPlan.text())
  assert.equal(savedPlan.request().postDataJSON().direction_task_id, taskId)
  const plans = await send(path + '/shooting-plans')
  assert.equal(plans.length, 1)
  const [plan] = plans
  const detail = path + '/shooting-plans/' + plan.id
  assert.ok(Number.isFinite(Date.parse(plan.updated_at)))
  assert.equal(plan.revision, 2)
  assert.equal((await send(path + '/shooting-plans/' + plan.id + '/direction-tasks', response.request().postDataJSON())).task_id, taskId)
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
  const after = await send(detail)
  assert.equal(after.revision, 2)
  assert.equal(after.basis_version, chapter.basis_version)
  assert.equal(after.structured_script.identity_basis.status, 'confirmed')
  assert.equal(after.requirements.creative_direction, '克制留白')
  assert.equal(after.direction.camera.yard.text, '固定全景，保留雾中高光')
  assert.equal(after.direction.sound.mist.layers, '远处鸟鸣')
  await click('返回画布列表')
  const updated = page.getByRole('button', { name: plan.name, exact: true }).locator('time')
  assert.equal(await updated.getAttribute('datetime'), plan.updated_at)
  assert.equal(await updated.textContent(), await page.evaluate(date => new Date(date).toLocaleString(), plan.updated_at))
  await page.setViewportSize({ width: 375, height: 768 })
  const opened = page.waitForRequest(r => r.url().endsWith('/editor') && r.postDataJSON()?.action === 'open')
  await click(plan.name)
  const { edit_token } = (await opened).postDataJSON()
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
  const summary = page.getByRole('region', { name: '分镜交接' })
  await page.getByLabel('拟交付第 1 场', { exact: true }).check()
  assert.match(await summary.innerText({ timeout: 4000 }), /固定全景/)
  assert.match(await summary.innerText(), /设计可用/)
  await page.getByRole('textbox', { name: '声音要求', exact: true }).fill('鸟鸣从近处传来', { timeout: 5000 })
  await page.getByRole('region', { name: '需复查' }).waitFor({ timeout: 5000 })
  assert.match(await panel.innerText(), /需复查 · 声音/)
  await click('查看设计进度')
  const progress = page.getByRole('region', { name: '设计进度' })
  await progress.getByText(/声音 · 依据已变化/).waitFor({ timeout: 5000 })
  assert.match(await progress.innerText(), /第 1 场.*部分完成.*必要待办 1/)
  await click('收起设计进度')
  assert.doesNotMatch(await panel.innerText(), /可供分镜使用|全部复用/)
  assert.deepEqual((await send(detail)).direction, after.direction)
  assert.equal((await send(controls)).direction_calls.length, 2)
  await click('整理拍摄空间')
  await page.getByLabel('已知布局与站位').fill('院门朝东')
  await click('采用共享空间')
  await summary.getByText(/院门朝东/).waitFor()
  const current = await send(detail)
  const scoped = await send(detail, {
    edit_token, revision: current.revision,
    name: plan.name, basis_version: after.basis_version,
    direction: { ...current.direction,
      shared: [{ targets: ['yard', 's3', 's5'], text: '保持远距' }],
      decisions: { s3: '本场靠近', s8: '保留给下一批' }, reasons: { s3: '内部说明' },
      cues: { a3: { count: 1, after: '', placements: [
        { ordinal: 1, position: '门框', start: 0, duration: 1, replay: false },
      ] } },
    },
  }, 'PUT')
  await click('返回画布列表')
  await click(plan.name)
  assert.equal(scoped.shooting_order.length, 20)
  for (const n of [1, 3, 5, 8]) await page.getByLabel('本次工作第 ' + n + ' 场', { exact: true }).check()
  for (const n of [1, 3]) await page.getByLabel('拟交付第 ' + n + ' 场', { exact: true }).check()
  await page.getByLabel('仅查阅第 2 场', { exact: true }).check({ timeout: 3000 })
  for (const n of [1, 5]) await page.getByLabel('拟生成第 ' + n + ' 场', { exact: true }).check()
  await click('预览分镜范围与费用')
  const preview = page.getByRole('region', { name: '分镜范围预览' })
  const scope = await preview.innerText()
  for (const word of ['本次工作 · 1、3、5、8', '仅查阅 · 2', '拟生成 · 1、5', '拟交付 · 1、3',
    '车门打开', '仍缺', '保持远距', '本场靠近', '保留给下一批', '目标视频模型', '费用未知', '尚未授权']) {
    assert.ok(scope.includes(word), word + scope)
  }
  assert.equal(await page.getByLabel('本次工作第 2 场', { exact: true }).isChecked(), false)
  await page.getByLabel('本次工作第 5 场', { exact: true }).uncheck()
  assert.match(await preview.innerText(), /拟生成 · 1(?!、)/)
  await page.getByLabel('本次工作第 5 场', { exact: true }).check()
  assert.equal(await page.getByLabel('拟生成第 5 场', { exact: true }).isChecked(), false)
  const text = await summary.innerText({ timeout: 4000 })
  for (const word of ['第 1 场', '第 3 场', '保持远距', '例外', '本场靠近', '阿青', '来客', '门框', '敲门 3',
    '需复查', '未进入分镜', '仍缺']) assert.ok(text.includes(word), word + text)
  assert.doesNotMatch(text, /车门打开|仓库5|敲门 8|保留给下一批|内部说明|黑场/)
  await page.getByLabel('拟交付第 8 场', { exact: true }).check()
  assert.match(await summary.innerText(), /保留给下一批/)
  assert.deepEqual(await send(detail), scoped)
  assert.equal((await send(controls)).direction_calls.length, 2)
  assert.deepEqual((await send(controls)).media_calls, [])
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 375)
  await click('返回画布列表')
  const target = path + '/shooting-plans/' + crypto.randomUUID()
  const base = { edit_token: crypto.randomUUID(), name: '分批准备', basis_version: after.basis_version }
  let batch = await send(target, { ...base, revision: 0, direction: { carry: [
    { source: 'end', target: 'a3', participant: 'guest', subject: '下车姿态', need: 'board', explanation: '' },
  ] } }, 'PUT')
  for (const n of [1, 3, 5, 8]) {
    const shot_id = crypto.randomUUID()
    batch = await send(target, { ...base, revision: batch.revision, add_shot: {
      id: shot_id, item_ids: [scenes[n - 1].items[0].id], intent: '留存' + n, technique: '平视',
      picture: '场景', duration: 4, ...(n === 5 ? { limit_seconds: 2 } : {}),
    } }, 'PUT')
    if (n === 8) batch = await send(target, { ...base, revision: batch.revision, plan_still: {
      shot_id, approach_id: shot_id, position: { position_id: crypto.randomUUID(), purpose: 'image', intent: '远景' },
    } }, 'PUT')
  }
  await send(target + '/editor', { edit_token: base.edit_token, action: 'release' })
  await page.reload()
  await click(base.name)
  for (const n of [1, 3, 5, 8]) await page.getByLabel('本次工作第 ' + n + ' 场', { exact: true }).check()
  for (const n of [1, 3]) await page.getByLabel('拟交付第 ' + n + ' 场', { exact: true }).check()
  await page.getByLabel('仅查阅第 2 场', { exact: true }).check()
  const delivery = page.getByRole('region', { name: '交付准备预览' })
  assert.match(await delivery.innerText(), /可纳入.*留存1.*仅设计.*等待前场分镜.*下车姿态.*留存3/s)
  assert.doesNotMatch(await delivery.innerText(), /留存5|留存8/)
  assert.equal(await page.getByLabel('本次工作第 2 场', { exact: true }).isChecked(), false)
  for (const n of [5, 8]) await page.getByLabel('拟交付第 ' + n + ' 场', { exact: true }).check()
  assert.match(await delivery.innerText(), /超出时限.*等待前场分镜.*暂不纳入.*留存5.*可纳入.*留存8.*已规划.*缺正文/s)
  await click('返回画布列表')
  await click(base.name)
  await page.getByText('查看未交付成果', { exact: true }).click()
  assert.match(await page.getByRole('region', { name: '未交付成果' }).innerText(), /留存5.*留存8/s)
  assert.deepEqual(await send(target), batch)
  assert.equal((await send(controls)).direction_calls.length, 2)
  assert.deepEqual((await send(controls)).media_calls, [])
  console.log(batch.id, batch.revision)
  console.log(id, plan.id, taskId, result.usage.plan, scoped.revision)
  if (joint) {
    const { send: read } = storyboardRequests(await device(), controls)
    const query = '?project_id=canvas-project'
    const canvas = key => studio + '/generation-canvases/' + key
    const tasks = await read(api + '/api/v1/film/tasks')
    const prepared = await send(controls)
    const idle = async () => {
      assert.deepEqual(await read(api + '/api/v1/film/tasks'), tasks)
      const now = await send(controls)
      for (const key of ['calls', 'analysis_calls', 'direction_calls', 'check_calls', 'media_calls', 'video_posts', 'video_queries', 'video_downloads'])
        assert.deepEqual(now[key], prepared[key])
    }
    console.log('准备', tasks.items?.length ?? tasks.length, prepared.analysis_calls.length, prepared.direction_calls.length, prepared.media_calls.length)
    const addShot = async (key, text) => {
      await openCardList(page, '设计与验收')
      await page.getByRole('navigation', { name: '添加卡片' }).getByRole('button', { name: '镜头卡', exact: true }).click()
      await page.locator('[data-card-id][data-selected="true"]').press('Enter')
      await page.getByRole('textbox', { name: '可见结果内容', exact: true }).fill(text)
      await click('关闭详情')
      await click('保存画布')
      await page.getByLabel('画布保存状态').filter({ hasText: '已保存' }).waitFor()
      const saved = await read(canvas(key) + query)
      assert.ok(saved.document.cards.some(card => card.visible_result?.text === text))
      console.log('补镜', key, saved.revision)
      await click('返回章节画布')
      return saved
    }
    await click('返回画布列表')
    await page.setViewportSize({ width: 1440, height: 900 })
    await click('新建画布')
    await page.getByRole('menuitem', { name: '直接创建' }).click()
    await page.waitForURL('**/canvases/*')
    const trial = page.url().split('/').at(-1)
    const original = await addShot(trial, '试拍空院')
    await idle()
    await click(base.name)
    const select = async n => {
      for (const prefix of ['本次工作', '拟交付']) await page.getByLabel(prefix + '第 ' + n + ' 场', { exact: true }).check()
    }
    const submit = async (action, endpoint) => {
      const response = page.waitForResponse(r => r.url().includes('/' + endpoint + '?'))
      await click(action)
      const res = await response
      assert.ok(res.ok(), await res.text())
      const receipt = (await res.json()).data
      console.log(endpoint, receipt)
      await idle()
      return receipt
    }
    for (const n of [1, 3, 5]) await select(n)
    const first = await submit('交付并打开新画布', 'first-delivery')
    assert.deepEqual(first.added.map(row => row.scene_id), ['yard'])
    assert.notEqual(first.canvas_id, trial)
    await page.waitForURL('**/canvases/' + first.canvas_id)
    const paired = canvas(first.canvas_id)
    assert.deepEqual((await read(target)).first_delivery, first)
    const edited = await addShot(first.canvas_id, '空院反应镜头')
    const entry = page.getByRole('listitem').filter({ has: page.getByRole('link', { name: base.name, exact: true }) })
    await entry.getByRole('button', { name: '拍摄设计' }).click()
    await select(8)
    const added = await submit('加入原画布', 'add-shots')
    assert.deepEqual(added.added.map(row => row.scene_id), ['s8'])
    assert.deepEqual((await read(target)).additions.at(-1), added)
    const final = await read(paired + query)
    assert.equal(final.revision, edited.revision + 1)
    assert.equal(added.canvas_revision, final.revision)
    for (const card of edited.document.cards) assert.deepEqual(final.document.cards.find(c => c.id === card.id), card)
    assert.deepEqual(await read(canvas(trial) + query), original)
    for (const key of [trial, first.canvas_id]) assert.deepEqual((await read(canvas(key) + '/runtime' + query)).runs, [])
    await click('返回画布列表')
    await entry.getByRole('link', { name: base.name, exact: true }).click()
    await page.waitForURL('**/canvases/' + first.canvas_id)
    await page.locator('[data-card-id="' + added.added[0].card_id + '"]').waitFor()
    await idle()
  }
} finally { await cleanup() }
