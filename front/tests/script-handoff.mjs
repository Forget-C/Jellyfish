import assert from 'node:assert/strict'
import { storyboardRequests } from './browser-runtime.mjs'

// 从无本机稿的会话核对正式版本。补确认只面向剧本留存依据。
export async function checkPreparation(page, send, path, expectedWaits = [], limited) {
  const button = name => page.getByRole('button', { name, exact: true })
  const before = await send(path)
  const script = before.structured_script
  if (script.identity_basis.status === 'pending') {
    assert.equal(await button('进入拍摄准备').count(), 0)
    await page.getByText('核对正式剧本与当前原文的身份依据').click()
    const saved = page.waitForResponse(r => r.request().method() === 'PATCH' && r.url().endsWith('/chapters/' + before.id))
    await button('按剧本留存依据确认身份').click({ timeout: 4000 })
    const response = await saved
    assert.ok(response.ok(), await response.text())
  }
  const current = await send(path)
  assert.equal(current.structured_script.identity_basis.status, 'confirmed')
  assert.deepEqual(current.structured_script.scenes, script.scenes)
  assert.deepEqual(current.understanding, before.understanding)
  await button('进入拍摄准备').click({ timeout: 4000 })
  const modal = page.getByRole('dialog', { name: '拍摄准备', exact: true })
  await modal.waitFor()
  await modal.getByRole('heading', { name: /^第 [0-9]+ 场/ }).first().waitFor()
  assert.equal(await modal.getByRole('heading', { name: /^第 [0-9]+ 场/ }).count(), script.scenes.length)
  assert.deepEqual(await modal.getByText(/仅依赖未决判断的操作需等待/).allInnerTexts(),
    expectedWaits.map(text => '仅依赖未决判断的操作需等待 · ' + text))
  if (script.recipient_edits?.length && !process.argv.includes('--cuts')) {
    for (const n of [1, 2, 3]) await modal.getByRole('checkbox', { name: '本次工作第 ' + n + ' 场' }).check()
    const review = await modal.getByRole('region', { name: '本次范围' }).innerText()
    assert.match(review, /钥匙 · 林渡结束持有 · 江涛开始持有/)
    assert.doesNotMatch(review, /阿旧开始持有|交给阿旧/)
    assert.match(review, /第 2 场 · 1 · 缺少事件判断 · 江涛在院子里等。 · 可按正文准备/)
    assert.match(review, expectedWaits.length ? /第 3 场 · 1 · 交接未决 · 阿旧拿钥匙开门。/ : /第 3 场 · 1 · 可准备 · 江涛拿钥匙开门。/)
    assert.doesNotMatch(await modal.innerText(), /钥匙交给阿旧/)
    await modal.getByText('场记核对', { exact: true }).click()
    const record = await modal.getByRole('region', { name: '剧本承接' }).innerText()
    assert.match(record, /第 1 场 · 1.*交给江涛.*第 3 场 · 1/)
    assert.doesNotMatch(record, /交给阿旧|第 2 场/)
    if (expectedWaits.length) assert.match(record, /缺少剧情状态/)
    if (expectedWaits.length) assert.match(record, /交接未决 · 第 3 场 · 1/)
    else assert.doesNotMatch(record, /交接未决|待核对|阿旧/)
  }
  if (typeof limited === 'boolean' && process.argv.includes('--handoff')) {
    await modal.getByRole('checkbox', { name: '本次工作第 1 场' }).check()
    const review = await modal.getByRole('region', { name: '本次范围' }).innerText()
    assert.equal(review.match(/眼镜 · 林渡结束持有 · 阿旧开始持有/g)?.length, 1)
    assert.match(review, limited ? /第 1 场 · 6 · 缺少事件判断 · 阿旧没有听见。/ : /第 1 场 · 6 · 可准备 · 阿旧没有听见。/)
  }
  await button('返回剧本').click()
  await modal.waitFor({ state: 'hidden' })
  assert.deepEqual(await send(path), current)
}

export async function deliver({ device, url, api, studio, path, expected, limited }) {
  const controls = api + '/test/runtime-controls'
  const page = await device()
  const { send } = storyboardRequests(page, controls)
  const button = name => page.getByRole('button', { name, exact: true })
  const read = () => send(path)
  const count = async () => (await send(controls)).analysis_calls.length
  const writes = []
  page.on('request', request => {
    if (request.method() !== 'GET' && request.url().includes('/api/')) {
      writes.push([request.method(), new URL(request.url()).pathname])
    }
  })
  const original = await read()
  assert.deepEqual(original.understanding, expected.understanding)
  assert.deepEqual(original.structured_script.scenes.flatMap(scene => scene.items.map(item => item.text)).join(''), expected.raw_text)
  const before = await count()
  await page.goto(url)
  await button(/车间 · 编辑章节/).click()
  await button('剧本').click()
  await checkPreparation(page, send, path, [], limited)
  if (process.argv.includes('--actor-photo')) {
    const { checkActorPhoto } = await import('./plan-actor-photo.mjs')
    return checkActorPhoto({ page, send, studio, path, url, controls })
  }
  if (process.argv.includes('--direction') && !process.argv.includes('--journey')) return verifyDirection(page, send, path, limited, controls, url)
  const { id, structured_script: script } = await read()
  const { links, events, relations, task_id } = script.conversion
  const items = script.scenes.flatMap(scene => scene.items)
  const targets = new Set(items.map(item => item.id))
  assert.equal(targets.size, items.length)
  for (const row of [...events, ...relations]) {
    assert.ok(row.targets.length && row.targets.every(target => targets.has(target)))
  }
  let offset = 0
  for (const item of items) {
    const spans = links.filter(link => link.target === item.id && link.field === item.kind)
    const end = offset + Array.from(item.text).length
    assert.deepEqual(spans.map(link => [link.start, link.end, link.excerpt]), [[offset, end, item.text]])
    offset = end
  }
  assert.equal(offset, Array.from(expected.raw_text).length)
  assert.deepEqual(script.scenes, original.structured_script.scenes)
  assert.deepEqual(script.conversion, original.structured_script.conversion)
  console.log('正式场次', JSON.stringify({ id, task_id, identity: script.identity_basis.status,
    scenes: script.scenes.map(scene => ({
      id: scene.id, participants: scene.participants.map(p => [p.id, p.identity_id, p.name]),
      items: scene.items.map(item => [item.id, item.text, item.participant_ids, item.participation]),
    })), events: events.map(row => row.targets), relations: relations.map(row => row.targets) }))
  assert.equal(await count(), before)

  const project = studio + '/projects/canvas-project'
  const snapshot = () => Promise.all([project, project + '/directing/chapters/' + expected.id, path + '/history', studio + '/entities/character?project_id=canvas-project'].map(endpoint => send(endpoint)))
  const subject = ['default', 'admin']
  const submit = async () => {
    if (!await button('生成大纲').isVisible()) await button('分析设置').click()
    await button('生成大纲').waitFor({ timeout: 4000 })
    const [receipt] = await Promise.all([
      page.waitForResponse(r => r.url().endsWith('/analysis/tasks')),
      button('生成大纲').press('Enter', { timeout: 6000 }),
    ])
    return receipt
  }
  const run = async (revoked) => {
    if (revoked) {
      await page.goto(url)
      await button(/车间 · 编辑章节/).click()
    }
    await button('故事理解').click()
    const saved = await snapshot()
    const basis = await read()
    const calls = await count()
    if (revoked) {
      await send(controls, { subject, denied_actions: ['execute'] })
      assert.equal((await submit()).status(), 403)
      await page.getByText(/无权生成本章大纲。请联系项目管理员/).first().waitFor({ timeout: 3000 })
      assert.equal(await count(), calls)
      assert.deepEqual(await snapshot(), saved)
      assert.deepEqual(await read(), basis)
      await send(controls, { subject, denied_actions: [] })
    }
    const response = await submit()
    assert.ok(response.ok(), await response.text())
    const task = (await response.json()).data.task_id
    await button('取消分析').waitFor({ state: 'hidden' })
    const result = await send(api + '/api/v1/film/tasks/' + task + '/result')
    console.log('outline', expected.id, task, result.status, result.error, result.result?.budget?.task?.used)
    assert.equal(result.status, limited ? 'failed' : 'succeeded')
    assert.equal(result.result.budget.task.used.requests, 1)
    assert.equal(result.result.budget.task.used.tools, 0)
    assert.equal(await count(), calls + 1)
    const payload = JSON.parse((await send(controls)).analysis_calls.at(-1))
    assert.deepEqual(payload.events, expected.understanding.events)
    assert.deepEqual(payload.relations, expected.understanding.relations)
    for (const key of ['raw_text', 'structured_script', 'units', 'outline']) assert.ok(!(key in payload))
    // 受限稿漏交听闻判断，重复请求必须仍被拒绝。仅任务计数随失败增加。
    const expectedSnapshot = structuredClone(saved)
    if (limited) {
      assert.match(result.error, /阿旧没有听见/)
      expectedSnapshot[0].facts.failed++
      expectedSnapshot[0].facts.pending++
    }
    assert.deepEqual(await snapshot(), expectedSnapshot)
    const current = await read()
    assert.deepEqual(current.structured_script, basis.structured_script)
    assert.deepEqual(current.understanding.events, basis.understanding.events)
    assert.deepEqual(current.understanding.relations, basis.understanding.relations)
    assert.deepEqual(current.understanding.references, basis.understanding.references)
    assert.equal(current.raw_text, basis.raw_text)
    console.log('交付', expected.id, basis.basis_version, saved[2].map(record => record.id), Object.keys(payload))
  }
  await run(false)
  await run(true)
  const chapter = new URL(path).pathname
  const expectedWrites = original.structured_script.identity_basis.status === 'pending' ? [['PATCH', chapter]] : []
  // 正常、拒绝、恢复三次都只允许提交本章大纲任务，准备页不自动创建拍摄或媒体任务。
  assert.deepEqual(writes, [...expectedWrites, ...Array(3).fill(['POST', chapter + '/analysis/tasks'])])
  if (process.argv.includes('--journey')) {
    await verifyDirection(page, send, path, limited, controls, url, device)
  } else await page.close()
}

async function verifyDirection(page, send, path, limited, controls, url, device) {
  if (process.argv.includes('--undelivered')) {
    const settings = new URL('/api/v1/llm/model-settings', path).href
    const { default_text_model_id } = await send(settings)
    await send(settings, { default_text_model_id, default_video_model_id: 'story-video-model' }, 'PUT')
  }
  const button = name => page.getByRole('button', { name, exact: true })
  const list = url + '&canvases=' + (await send(path)).id
  await page.goto(list)
  await button('新建拍摄方案').click()
  await button('编辑导演决定').click()
  const script = (await send(path)).structured_script
  const target = script.scenes[0].items[5]
  if (limited) await page.getByLabel('决定范围').selectOption(target.id)
  const launch = button('授权生成导演决定')
  await launch.waitFor({ timeout: 4000 })
  await button('取消编辑').click()
  assert.deepEqual(await send(path + '/shooting-plans'), [])
  assert.equal((await send(controls)).direction_calls?.length ?? 0, 0)
  await button('编辑导演决定').click()
  if (limited) await page.getByLabel('决定范围').selectOption(target.id)
  const receipt = page.waitForResponse(r => r.url().endsWith('/direction-tasks'))
  await launch.click()
  const response = await receipt
  assert.ok(response.ok(), await response.text())
  const task = (await response.json()).data.task_id
  const plans = path + '/shooting-plans'
  const [created] = await send(plans)
  const read = () => send(plans + '/' + created.id)
  const expected = limited ? '贴近阿旧，保持环境静默。' : '以眼镜交接引导视线，保持克制的环境声。'
  await page.getByText('导演候选待核对', { exact: true }).waitFor({ timeout: 8000 }).catch(async error => {
    console.log(await page.getByRole('region', { name: '导演决定' }).innerText(), await send(controls.replace('/test/runtime-controls', '/api/v1/film/tasks/' + task + '/result')))
    throw error
  })
  assert.equal((await read()).direction, null)
  const { direction_calls: calls } = await send(controls)
  assert.equal(calls.length, 2)
  assert.doesNotMatch(JSON.stringify(calls), /raw_text|source_text|identity_basis|conversion/)
  const scope = JSON.parse(calls.at(-1).at(-1))
  assert.equal(scope.target, limited ? target.id : '')
  if (limited) assert.doesNotMatch(JSON.stringify(calls), /眼镜|车间|工程师|林渡/)
  assert.deepEqual(scope.scenes[0].items.map(i => i.text), (limited ? [target] : script.scenes[0].items).map(i => i.text))
  await button('保存并采用').click()
  await page.getByText(limited ? '已采用 · 局部决定' : '已采用 · 导演阐述', { exact: true }).waitFor()
  const actual = await read()
  assert.deepEqual(actual.direction, limited ? { statement: '', decisions: { [target.id]: expected } }
    : { statement: expected, decisions: {} })
  const summaries = await send(plans)
  const updated = summaries[0].updated_at
  assert.ok(Date.parse(updated) >= Date.parse(created.updated_at))
  assert.deepEqual(summaries, [{ ...created, revision: 2, updated_at: updated }])
  await button('返回画布列表').click()
  await button(created.name).click()
  await page.getByText(expected, { exact: true }).waitFor()
  await button('编辑导演决定').click()
  if (limited) await page.getByLabel('决定范围').selectOption(target.id)
  await page.getByText(/复用已采用的决定/).waitFor()
  assert.equal(await launch.count(), 0)
  assert.equal((await send(controls)).direction_calls.length, 2)
  // 返回释放、重开及只读核对不改变内容更新时间。
  assert.deepEqual(await send(plans), summaries)
  const result = await send(controls.replace('/test/runtime-controls', '/api/v1/film/tasks/' + task + '/result'))
  assert.equal(result.usage.plan.requests, 2)
  assert.equal(result.usage.plan.tools, 1)
  assert.equal(result.metadata.plan_id, actual.id)
  assert.equal(result.metadata.revision, 1)
  assert.equal(result.status, 'succeeded')
  assert.deepEqual(scope.requirements, actual.requirements)
  console.log('导演决定', actual.chapter_id, actual.id, task, scope.target, expected, result.usage.plan)
  if (device) {
    await button('取消编辑').click()
    await verifyTextPlan({ device, page, send, path, controls, list, actual, limited })
  } else if (!limited) {
    const select = page.getByLabel('决定范围')
    const scene = script.scenes[0]
    await select.selectOption(scene.id)
    const post = target => page.request.post(plans + '/' + actual.id + '/direction-tasks', {
      data: { edit_token: response.request().postDataJSON().edit_token, request_id: crypto.randomUUID(), revision: actual.revision, target },
    })
    assert.equal((await post('not-a-scene')).status(), 422)
    assert.equal((await post('')).status(), 409)
    for (const [mode, expectedNotice] of [['blocked', /导演设计受阻 · 表达要求冲突/],
      ['unnecessary', /无需设计 · 沿用既有要求/], ['wrong-excerpt', /导演决定与本次范围或依据不符/]]) {
      await send(controls, { report_mode: mode })
      await launch.click()
      await page.getByText(expectedNotice).waitFor({ timeout: 6000 })
      const latest = JSON.parse((await send(controls)).direction_calls.at(-1).at(-1))
      assert.equal(latest.statement, expected)
      assert.equal(latest.target, scene.id)
      assert.deepEqual(await read(), actual)
      console.log(mode, '未改方案')
    }
  }
  assert.deepEqual((await send(controls)).media_calls, [])
  await page.close()
}

// 在同一份 S07 正式稿上补齐文字设计。缺听闻事件时保留末句声音待查。
async function verifyTextPlan({ device, page, send, path, controls, list, actual, limited }) {
  const scene = actual.structured_script.scenes[0]
  const detail = path + '/shooting-plans/' + actual.id
  const click = name => page.getByRole('button', { name, exact: true }).click()
  const art = '车间门框隔开内外，镜架边缘保留反光'
  const camera = '门侧中景，交接时保持双手同框'
  const layers = ['车间外微风', '袖口摩擦', '镜架轻响', '脚步渐远', '林渡近声澄清', '阿旧一侧只留环境声']
  if (limited) layers.pop()
  const initial = await send(controls)
  await click('编辑美术与环境')
  await page.getByLabel('美术场次').selectOption(scene.id)
  await page.getByLabel('本场美术决定').fill(art)
  await click('采用美术决定')
  await click('编辑摄影方向')
  await page.getByLabel('摄影场次').selectOption(scene.id)
  await page.getByLabel('本场摄影方向').fill(camera)
  await click('采用摄影方向')
  const panel = page.getByRole('region', { name: '声音与留白' })
  for (const [i, layer] of layers.entries()) {
    await click('编辑声音与留白')
    await panel.getByLabel('声音位置').selectOption(scene.items[i].id)
    await panel.getByLabel('声音层次与留白').fill(layer)
    await click('采用声音决定')
    await panel.getByText(layer, { exact: false }).first().waitFor()
  }
  await click('返回画布列表')
  const saved = await send(detail)
  const fresh = await device()
  const read = storyboardRequests(fresh, controls).send
  if (process.argv.includes('--undelivered') || process.argv.includes('--text-casting')) {
    const chapters = new URL(list)
    chapters.searchParams.delete('canvases')
    await fresh.goto(chapters.href)
    await fresh.getByRole('row').filter({ hasText: '车间' }).getByRole('button', { name: '画布', exact: true }).click()
  } else await fresh.goto(list)
  await fresh.getByRole('button', { name: actual.name, exact: true }).click()
  await fresh.getByLabel('本次工作第 1 场').check()
  await fresh.getByLabel('拟交付第 1 场').check()
  const text = await fresh.getByRole('region', { name: '分镜交接' }).innerText()
  console.log('文字交接', actual.id, saved.revision, text)
  for (const word of [art, camera, ...layers, '未进入分镜', '工程师', '林渡', '阿旧', '眼镜']) assert.ok(text.includes(word), word)
  assert.equal(text.match(/视听设计可用/g)?.length, layers.length)
  if (limited) {
    assert.match(text, /仍缺 · 声音.*阿旧没有听见/)
    assert.match(await fresh.getByRole('region', { name: '本次范围' }).innerText(), /缺少事件判断 · 阿旧没有听见/)
  }
  await fresh.getByRole('button', { name: '生成分镜', exact: true }).click()
  const team = fresh.getByRole('region', { name: '专业协作' })
  await team.getByLabel('协作条目').selectOption(scene.items[5].id)
  assert.match(await team.innerText(), limited ? /待补 · 声音/ : /可供分镜使用/)
  assert.deepEqual(await read(detail), saved)
  assert.deepEqual(saved.structured_script, (await read(path)).structured_script)
  assert.deepEqual(saved.direction.decisions, actual.direction.decisions)
  assert.equal(saved.direction.statement, actual.direction.statement)
  assert.deepEqual(saved.design_reviews, {})
  const end = await read(controls)
  assert.deepEqual(end.direction_calls, initial.direction_calls)
  assert.deepEqual(end.analysis_calls, initial.analysis_calls)
  assert.deepEqual(end.media_calls, [])
  if (process.argv.includes('--text-casting')) await verifyTextCasting(fresh, read, detail, controls, saved, limited)
  if (process.argv.includes('--undelivered')) await verifyUndelivered(fresh, read, detail, controls, saved, scene, device)
  await fresh.close()
}

async function verifyUndelivered(page, read, detail, controls, saved, scene, device) {
  const api = new URL(detail).origin
  const canvases = api + '/api/v1/studio/generation-canvases'
  const before = await read(controls)
  const click = name => page.getByRole('button', { name, exact: true }).click({ timeout: 5000 })
  const save = async name => {
    const receipt = page.waitForResponse(r => r.url().endsWith(new URL(detail).pathname) && r.request().method() === 'PUT')
    await click(name)
    const response = await receipt
    assert.ok(response.ok(), await response.text())
    const result = (await response.json()).data
    assert.deepEqual(await read(detail), result)
    return result
  }
  assert.equal((await read(canvases)).pagination.total, 0)
  await click('手写一镜')
  await page.getByLabel('镜头剧本位置').selectOption(scene.items[0].id)
  const fields = { 创作意图: '工程师站定，明确车间内外空间', 画面: '车间门框外，工程师站定', 声音: '车间外微风', 拍法: '门侧中景', 预计秒数: '5' }
  for (const [label, value] of Object.entries(fields)) await page.getByLabel(label, { exact: true }).fill(value)
  const shot = await save('保存镜头')
  assert.equal(shot.shots[0].intent, fields.创作意图)
  await click('直配视频')
  await page.getByLabel('生成秒数').fill('5')
  await page.getByLabel('本镜起始状态').fill('工程师站在车间外')
  await page.getByLabel('本镜结束状态').fill('工程师仍在车间外')
  await save('保存视频安排')
  const prompt = await page.getByLabel('视频提示词正文').first().inputValue({ timeout: 5000 })
  assert.match(prompt, /工程师站在车间外.*门侧中景.*车间外微风.*工程师仍在车间外/s)
  const result = await save('保存视频正文')
  assert.equal(result.video_positions.length, 1)
  assert.equal(result.position_prompts.length, 1)
  assert.equal(result.position_prompts[0].text, prompt)
  await click('返回画布列表')
  await click(saved.name)
  assert.equal(await page.getByLabel('视频提示词正文').first().inputValue(), prompt)
  assert.deepEqual(await read(detail), result)
  assert.deepEqual(result.direction, saved.direction)
  assert.deepEqual(result.structured_script, saved.structured_script)
  assert.equal((await read(canvases)).pagination.total, 0)
  const after = await read(controls)
  for (const key of ['direction_calls', 'analysis_calls']) assert.deepEqual(after[key], before[key])
  assert.deepEqual(after.video_posts, [])
  assert.deepEqual(after.media_calls, [])
  console.log('重开未交付', result.id, result.revision, prompt)
  if (!process.argv.includes('--joint-delivery')) return
  const { send: inspect } = storyboardRequests(await device(), controls)
  const taskUrl = api + '/api/v1/film/tasks'
  const tasks = await inspect(taskUrl)
  await page.getByLabel('拟交付第 1 场').check()
  const response = page.waitForResponse(r => r.url().includes('/first-delivery?'))
  await click('交付并打开新画布')
  const delivered = await response
  assert.ok(delivered.ok(), await delivered.text())
  const receipt = (await delivered.json()).data
  console.log('车间首交', receipt, tasks.items?.length ?? tasks.length, after.analysis_calls.length, after.direction_calls.length)
  await page.waitForURL('**/canvases/' + receipt.canvas_id)
  const path = canvases + '/' + receipt.canvas_id
  const query = '?project_id=canvas-project'
  assert.deepEqual(await inspect(detail), { ...result, first_delivery: receipt })
  const canvas = await inspect(path + query)
  assert.equal(canvas.revision, receipt.canvas_revision)
  const card = canvas.document.cards.find(c => c.id === receipt.card_id)
  assert.equal(card.shot_id, shot.shots[0].id)
  const model = canvas.document.cards.find(c => c.type === 'model.video')
  assert.equal(model.prompt.segments[0].text, prompt)
  assert.equal(model.config.seconds, 5)
  assert.deepEqual((await inspect(path + '/runtime' + query)).runs, [])
  assert.deepEqual(await inspect(taskUrl), tasks)
  const counts = await inspect(controls)
  for (const key of ['calls', 'analysis_calls', 'direction_calls', 'check_calls', 'media_calls', 'video_posts', 'video_queries', 'video_downloads'])
    assert.deepEqual(counts[key], after[key])
}

// 在重开的 S08 稿上直接用文字制作临时人物，不改变已有专业设计。
async function verifyTextCasting(page, read, detail, controls, saved, limited) {
  const click = name => page.getByRole('button', { name, exact: true }).click()
  const submit = async name => {
    const pending = page.waitForResponse(r => r.url().endsWith(new URL(detail).pathname) && r.request().method() === 'PUT')
    await click(name)
    const response = await pending
    assert.ok(response.ok(), await response.text())
    const result = (await response.json()).data
    assert.deepEqual(await read(detail), result)
    return result
  }
  const before = await read(controls)
  const resources = () => Promise.all(['actor', 'character'].map(kind =>
    read(new URL('/api/v1/studio/entities/' + kind + '?project_id=canvas-project', detail).href)))
  const initial = await resources()
  await page.getByLabel('制作对象名称').fill('巡夜路人')
  await submit('添加制作对象')
  await click('巡夜路人 · 新建形象')
  await page.getByLabel('形象名称').fill('夜班')
  await page.getByLabel('共同描述').fill('旧蓝工装')
  await submit('保存形象')
  await click('第 1 场 · 巡夜路人用途')
  await page.getByLabel('本场默认形象').selectOption({ label: '夜班' })
  await page.getByLabel('本场差异').fill('袖口沾油')
  const result = await submit('保存用途')
  assert.deepEqual(result.direction, saved.direction)
  assert.deepEqual(result.structured_script, saved.structured_script)
  assert.deepEqual(result.production_objects.filter(o => o.name !== '巡夜路人'), saved.production_objects)
  await click('返回画布列表')
  await page.reload()
  await click(saved.name)
  await page.getByLabel('按对象或剧本称呼筛选').fill('巡夜路人')
  const objects = page.getByRole('region', { name: '制作对象', exact: true })
  assert.match(await objects.innerText(), /夜班.*旧蓝工装.*袖口沾油/)
  await page.getByLabel('本次工作第 1 场').check()
  assert.match(await page.getByRole('region', { name: '本次范围' }).innerText(),
    limited ? /缺少事件判断 · 阿旧没有听见/ : /可准备 · 阿旧没有听见/)
  assert.deepEqual(await read(detail), result)
  const after = await read(controls)
  for (const key of ['direction_calls', 'analysis_calls', 'media_calls']) assert.deepEqual(after[key], before[key])
  assert.deepEqual(await resources(), initial)
  console.log('文字准备', limited, result.id, result.revision)
}
