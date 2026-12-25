import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
import { enterUnderstanding, analyzeChapter } from './chapter-entry.mjs'

const raw = '第12A场 车间 夜\n动作：林渡转身。\n林渡（低声）：还要 3.5 元。'
const identities = [{ name: '林渡', unit: 2, excerpt: '林渡转身', attributes: { kind: 'person' }, reason: '动作主体' }]
const references = [1, 2].map(occurrence => ({
  occurrence, excerpt: '林渡', targets: [0], certainty: '已确定', role: '提及', reason: '同一人', evidence: ['林渡转身'],
}))
const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 's07-conversion-', port: 16714, apiPort: 17714,
  env: { JELLYFISH_SOURCE_AGENT: '1', CANVAS_BROWSER_SEMANTIC: JSON.stringify({
      targeted: [{ index: 1, finding: '含义变化' }],
      full: [{ index: 1, finding: '等价转述' }, { index: 2, finding: '同文换人' }, { index: 3, finding: '无据新增' }],
    }), CANVAS_BROWSER_ANALYSIS: JSON.stringify({ identities }),
    CANVAS_BROWSER_REFERENCES: JSON.stringify(references) },
})
try {
  const page = await device()
  const controls = api + '/test/runtime-controls'
  const { send, headers } = storyboardRequests(page, controls)
  const url = origin + '/projects/canvas-project?tab=chapters'
  const button = name => page.getByRole('button', { name, exact: true })
  const { id, open } = await enterUnderstanding({ page, url, index: 2, title: '车间', raw })
  const read = () => send(studio + '/chapters/' + id)
  await button('编辑原文').click()
  const field = name => page.getByRole('textbox', { name, exact: true })
  const source = field('章节原文')
  await source.focus()
  await source.evaluate(el => el.setSelectionRange(14, 19))
  await button('选段添加解释').click()
  await field('解释1内容').fill('转身时仍在车间')
  await button('确认此解释').click()
  await button(/已确认.*转身时仍在车间/).waitFor()
  const explained = page.waitForResponse(r => r.url().endsWith('/chapters/' + id) && r.request().method() === 'PATCH')
  await button('保存').click()
  assert.ok((await explained).ok())
  await open()
  await button('剧本').click()
  await button('生成剧本').click()
  for (const label of ['授权补查全文身份', '授权补查指代']) {
    await analyzeChapter(page, { id, api, send }, label)
  }
  const saving = page.waitForResponse(r => r.url().endsWith('/chapters/' + id) && r.request().method() === 'PATCH')
  await button('保存').click()
  assert.ok((await saving).ok())
  await page.waitForFunction(() => !document.body.innerText.includes('理解尚未保存'), null, { timeout: 6000 })
  const before = await read()
  assert.equal(before.understanding_unsaved, false)
  await open()
  if (await button('生成剧本').count() === 0) await button('剧本').click()
  await button('生成剧本').click()
  await button('按原稿生成候选').waitFor({ timeout: 3000 })
  const result = await analyzeChapter(page, { id, api, send }, '按原稿生成候选')
  assert.equal(result.script_candidate.scenes[0].heading, '车间 夜')
  const candidate = result.script_candidate
  assert.deepEqual(candidate.conversion.explanations, before.source_explanations)
  assert.equal(candidate.conversion.explanations[0].text, '转身时仍在车间')
  assert.equal(candidate.conversion.references.length, 2)
  assert.equal(candidate.scenes.length, 1)
  const [scene] = candidate.scenes
  const [actor] = scene.participants
  assert.equal(actor.identity_id, before.understanding.identity_reading.identities[0].id)
  assert.deepEqual(scene.items.map(i => i.participant_ids), [[actor.id], [actor.id]])
  assert.equal(scene.items[1].attributes.performance, '（低声）')
  assert.equal(scene.items[1].participation[actor.id].roles[0], 'speaker')
  assert.equal(result.applied, false)
  assert.equal(result.budget.task.used.requests, 0)
  console.log(id, candidate.conversion.task_id, candidate.conversion.links.length)
  const preview = page.getByRole('region', { name: '剧本候选' })
  await preview.getByText('还要 3.5 元。', { exact: true }).first().waitFor({ timeout: 3000 })
  const review = preview.getByRole('button', { name: /核对清单/ })
  await review.click({ timeout: 2500 })
  const list = preview.getByRole('region', { name: '剧本核对清单' })
  for (const group of ['场界及结构', '表达顺序', '原文覆盖', '引用与定位', '逐字差异', '人工变化', '语义待查']) {
    await list.getByRole('button', { name: new RegExp('^' + group) }).waitFor()
  }
  await list.getByRole('button', { name: /^原文覆盖/ }).click()
  await list.getByText('林渡转身。', { exact: true }).click()
  await list.getByText('动作：林渡转身。', { exact: true }).waitFor()
  await list.getByRole('button', { name: '定位剧本内容' }).click()
  assert.equal(await page.evaluate(() => document.activeElement.textContent.includes('林渡转身。')), true)
  await button('返回核对位置').click()
  await review.click()
  await button('查看动作出处').click()
  await preview.getByText('原文 [14,19) · 林渡转身。', { exact: true }).waitFor()
  await button('从原处查看剧本').click()
  await preview.getByText('第 1 场 · 动作 · 林渡转身。', { exact: true }).waitFor()
  await button('暂不应用').click()
  assert.deepEqual(await read(), before)
  await button('查看剧本候选').click()
  await button('应用到本机稿').click()
  await page.getByText('仅本机草稿', { exact: true }).waitFor()
  assert.deepEqual(await read(), before)
  await page.reload()
  const dialogue = target => target.getByRole('textbox', { name: '对白', exact: true })
  assert.equal(await dialogue(page).inputValue(), '还要 3.5 元。')
  const forged = structuredClone(candidate)
  forged.conversion.links[0].start++
  const rejected = await page.request.patch(studio + '/chapters/' + id, { data: {
    expected_basis_version: before.basis_version, structured_script: forged,
  } })
  assert.equal(rejected.status(), 409)
  assert.deepEqual(await read(), before)
  await button('保存').click()
  await page.getByText('当前正式剧本', { exact: true }).waitFor()
  const saved = await read()
  assert.equal(saved.structured_script.origin, 'converted')
  assert.deepEqual(saved.structured_script.conversion, candidate.conversion)
  assert.deepEqual(saved.structured_script.scenes, candidate.scenes)
  assert.deepEqual(saved.understanding, before.understanding)
  const writes = []
  page.on('request', request => { if (request.method() === 'POST') writes.push(request.url()) })
  await page.getByRole('button', { name: /核对清单/ }).click()
  const savedList = page.getByRole('region', { name: '剧本核对清单' })
  await savedList.getByRole('button', { name: /^场界及结构 · 1$/ }).waitFor({ timeout: 2500 })
  for (const [index, place] of ['码头', '车间'].entries()) {
    await page.locator('summary').filter({ hasText: index ? '对白详情' : '动作详情' }).click()
    await field('局部地点').nth(index).fill(place)
  }
  await savedList.getByRole('button', { name: /^语义待查/ }).click()
  await savedList.getByRole('button', { name: /同名出现在不同地点，请核对时空.*林渡.*码头.*车间/ }).waitFor()
  await dialogue(page).fill('还要 35 元。')
  await page.getByRole('group', { name: '第 1 项参与方式' }).getByRole('combobox').first().selectOption('')
  await savedList.getByRole('button', { name: /^引用与定位/ }).click()
  await savedList.getByText(/参与者引用缺失或不符/).first().waitFor({ timeout: 2500 })
  await savedList.getByRole('button', { name: /^逐字差异 · 1$/ }).click()
  await savedList.getByText('还要 35 元。', { exact: true }).click()
  await savedList.getByText('林渡（低声）：还要 3.5 元。', { exact: true }).waitFor()
  await savedList.getByRole('button', { name: '定位剧本内容' }).click()
  assert.ok(await dialogue(page).evaluate(el => document.activeElement === el))
  await button('返回核对位置').click()
  assert.equal(await dialogue(page).inputValue(), '还要 35 元。')
  assert.equal(writes.length, 0)
  await savedList.getByRole('button', { name: /^语义待查/ }).click()
  await button('授权定向核对').waitFor({ timeout: 2500 })
  await savedList.getByRole('checkbox', { name: '有意人工调整' }).nth(2).check()
  const report = await analyzeChapter(page, { id, api, send }, '授权定向核对')
  assert.equal(report.applied, false)
  assert.equal(report.budget.task.used.requests, 1)
  const prompts = async () => (await send(controls)).analysis_calls.map(line => JSON.parse(line)).filter(row => row.semantic)
  const [targeted] = await prompts()
  assert.equal(targeted.semantic, 'targeted')
  assert.ok(!JSON.stringify(targeted).includes('车间 夜'))
  assert.equal(targeted.items[1].intentional, true)
  assert.ok(targeted.items[1].sources.some(row => row.excerpt === '还要 3.5 元。'))
  await savedList.getByText(/含义变化.*还要 35/).waitFor({ timeout: 2500 })
  await savedList.getByText(/未答项.*林渡转身/).waitFor({ timeout: 2000 })
  await button('考虑全篇核对').click()
  await button('放弃全篇核对').click()
  assert.equal((await prompts()).length, 1)
  await savedList.getByText(/含义变化.*还要 35/).waitFor()
  await dialogue(page).fill('还要 3.5 元。')
  await field('说话人').fill('江涛')
  await field('动作').fill('林渡转过身来。')
  await button('添加动作').click()
  await field('动作').last().fill('林渡掏出钥匙。')
  assert.equal((await prompts()).length, 1)
  await button('考虑全篇核对').click()
  const complete = await analyzeChapter(page, { id, api, send }, '授权全篇核对')
  assert.equal(complete.applied, false)
  assert.equal((await prompts())[1].raw_text, raw)
  for (const label of [/等价转述.*转过身来/, /同文换人.*江涛/, /无据新增.*掏出钥匙/]) {
    await savedList.getByText(label).waitFor({ timeout: 2500 })
  }
  const spans = [{ start: 0, end: raw.length }]
  const invalid = await page.request.post(studio + '/chapters/' + id + '/analysis/tasks', { headers: headers(), data: {
    request_id: crypto.randomUUID(), basis_version: saved.basis_version, scope: 'script', spans,
    semantic: { mode: 'targeted', items: [{ text: '错误范围', spans }] },
  } })
  assert.equal(invalid.status(), 422)
  assert.equal((await prompts()).length, 2)
  assert.deepEqual(await read(), saved)
  const reader = await device()
  await reader.goto(url)
  await reader.getByRole('button', { name: /车间 · 编辑章节/ }).click()
  await reader.getByRole('button', { name: '剧本', exact: true }).click()
  assert.equal(await dialogue(reader).inputValue(), '还要 3.5 元。')
  await reader.getByRole('button', { name: '查看对白出处' }).click()
  await reader.getByText(/原文 .* · 还要 3.5 元。/).waitFor()
  await reader.getByText('原稿范围 [0,' + raw.length + ')', { exact: true }).waitFor()
  console.log('跨设备重读通过', saved.structured_script.origin)

  const editButton = name => reader.getByRole('button', { name, exact: true })
  const headings = reader.getByRole('textbox', { name: '场头', exact: true })
  await editButton('在本场前插入').click({ timeout: 2000 })
  await headings.first().fill('门外')
  await headings.last().fill('车间内')
  await editButton('上移本场').last().click()
  assert.equal(await headings.first().inputValue(), '车间内')
  assert.equal(await headings.first().getAttribute('id'), 'script-' + scene.id)

  const secondId = (await headings.last().getAttribute('id')).slice(7)
  assert.notEqual(secondId, scene.id)
  const editField = name => reader.getByRole('textbox', { name, exact: true })
  await reader.locator('summary').filter({ hasText: '对白详情' }).click()
  await editField('局部地点').fill('后门')
  await editField('拍摄要求').fill('保持背影')
  await editButton('新增剧本对象').click()
  await editField('对象名称').fill('林渡')
  await editButton('添加参与者').last().click()
  await reader.getByRole('combobox', { name: '对应对象' }).last().selectOption({ label: '林渡 · 人工创作' })
  await editField('剧本称呼').last().fill('林渡')
  await editButton('添加对白').last().click()
  await dialogue(reader).last().fill('还要 3.5 元。')
  await reader.getByRole('combobox', { name: '引用参与者' }).last().selectOption({ index: 1 })
  const destination = reader.getByRole('combobox', { name: '第 2 项移至', exact: true })
  await destination.selectOption(secondId, { timeout: 2000 })
  await reader.getByText(/请核对新场的参与者/).waitFor()
  await editButton('确认移至场末').click()
  await reader.reload()
  await editButton('阅读剧本').click()
  const reading = reader.locator('.chapter-script-reading section')
  assert.match(await reading.first().innerText(), /车间内.*[\s\S]*12A/)
  assert.match(await reading.last().innerText(), /门外[\s\S]*林渡[\s\S]*还要 3.5 元。/)
  await editButton('查看对白出处').click()
  await editButton('从原处查看剧本').click()
  await reader.getByText('第 2 场 · 对白 · 还要 3.5 元。', { exact: true }).waitFor()
  await editButton('保存').click()
  await reader.getByText('当前正式剧本', { exact: true }).waitFor()
  const moved = (await read()).structured_script
  assert.deepEqual(moved.scenes.map(s => s.id), [scene.id, secondId])
  assert.equal(moved.scenes[0].source_number, scene.source_number)
  assert.deepEqual(moved.scenes[0].items, [scene.items[0]])
  const [otherLine, movedLine] = moved.scenes[1].items
  assert.equal(otherLine.text, movedLine.text)
  assert.notEqual(otherLine.id, movedLine.id)
  assert.equal(movedLine.attributes.location, '后门')
  assert.equal(movedLine.attributes.requirement, '保持背影')
  assert.equal(movedLine.id, scene.items[1].id)
  const [otherPerson, person] = moved.scenes[1].participants
  assert.equal(person.name, otherPerson.name)
  assert.equal(otherPerson.object_id, moved.objects[0].id)
  assert.deepEqual(otherLine.participant_ids, [otherPerson.id])
  assert.equal(person.identity_id, actor.identity_id)
  assert.deepEqual(movedLine.participant_ids, [person.id])
  assert.equal(movedLine.participation[person.id].roles[0], 'speaker')
  assert.deepEqual(moved.conversion, candidate.conversion)
  assert.equal((await prompts()).length, 2)
  console.log('跨场移动通过', scene.id, secondId)

  if (await editButton('编辑剧本').count()) await editButton('编辑剧本').click()
  await dialogue(reader).last().evaluate(el => { el.focus(); el.setSelectionRange(3, 3) })
  await editButton('按光标拆项').last().click({ timeout: 2000 })
  assert.deepEqual(await dialogue(reader).evaluateAll(els => els.map(el => el.value)), ['还要 3.5 元。', '还要 ', '3.5 元。'])
  await editButton('查看对白出处').last().click()
  await editButton('从原处查看剧本').click()
  await reader.getByText('第 2 场 · 对白 · 3.5 元。', { exact: true }).waitFor({ timeout: 2000 })
  await editButton('保存').click()
  await reader.getByText('当前正式剧本', { exact: true }).waitFor({ timeout: 3000 })
  const divided = (await read()).structured_script
  const [, first, last] = divided.scenes[1].items
  assert.equal(first.text + last.text, movedLine.text)
  assert.deepEqual(first.participation, last.participation)
  assert.equal(last.attributes.speaker, '林渡')
  assert.ok(!last.attributes.requirement)
  assert.equal(first.attributes.requirement, '保持背影')
  console.log('拆项通过', first.id, last.id)

  const wrong = structuredClone(divided)
  for (const key of ['source_text', 'origin']) delete wrong[key]
  wrong.scenes[1].items[2].piece.end++
  assert.equal((await reader.request.patch(studio + '/chapters/' + id, { data: {
    expected_basis_version: (await read()).basis_version, structured_script: wrong,
  } })).status(), 422)
  wrong.scenes[1].items[2].piece.end--
  wrong.scenes[1].items[2].piece.start--
  assert.equal((await reader.request.patch(studio + '/chapters/' + id, { data: {
    expected_basis_version: (await read()).basis_version, structured_script: wrong,
  } })).status(), 422)
  await editButton('从本项另起一场').last().click({ timeout: 2000 })
  await headings.last().fill('街角')
  await reader.reload()
  await editButton('阅读剧本').click()
  assert.equal(await reading.count(), 3)
  assert.match(await reading.last().innerText(), /街角[\s\S]*林渡[\s\S]*3.5 元。/)
  assert.ok(!(await reading.last().innerText()).includes('保持背影'))
  await editButton('查看对白出处').last().click()
  await editButton('从原处查看剧本').click()
  await reader.getByText('第 3 场 · 对白 · 3.5 元。', { exact: true }).waitFor({ timeout: 2000 })
  await editButton('保存').click()
  await reader.getByText('当前正式剧本', { exact: true }).waitFor({ timeout: 4000 })
  const split = (await read()).structured_script
  assert.equal(split.scenes[1].id, secondId)
  const third = split.scenes[2]
  assert.notEqual(third.id, secondId)
  assert.equal(third.items[0].id, last.id)
  assert.equal(third.participants.length, 1)
  assert.equal(third.participants[0].identity_id, actor.identity_id)
  assert.equal(third.items[0].participation[third.participants[0].id].roles[0], 'speaker')
  assert.deepEqual(split.conversion, candidate.conversion)
  console.log('拆场通过', third.id)

  if (await editButton('编辑剧本').count()) await editButton('编辑剧本').click()
  await reader.getByText(/只能合并相邻两场/).first().waitFor({ timeout: 2000 })
  assert.equal(await editButton('与下一场合并').count(), 2)
  await editButton('与下一场合并').last().click()
  await editButton('阅读剧本').click()
  assert.equal(await reading.count(), 2)
  assert.match(await reading.last().innerText(), /街角[\s\S]*3.5 元。/)
  await editButton('查看对白出处').last().click()
  await editButton('从原处查看剧本').click()
  await reader.getByText('第 2 场 · 对白 · 3.5 元。', { exact: true }).waitFor({ timeout: 2000 })
  await editButton('保存').click()
  await reader.getByText('当前正式剧本', { exact: true }).waitFor({ timeout: 4000 })
  const joined = (await read()).structured_script
  assert.deepEqual(joined.scenes.map(s => s.id), [scene.id, secondId])
  assert.deepEqual(joined.scenes[1].items.map(i => i.id), [otherLine.id, first.id, last.id])
  assert.deepEqual(joined.conversion, candidate.conversion)
  assert.equal((await prompts()).length, 2)
  assert.equal(joined.scenes[1].items[2].joined[0].id, third.id)
  assert.equal(joined.scenes[1].items[2].joined[0].heading, '街角')
  console.log('相邻合场通过', secondId)

  const extra = raw + '\n旧城建在山上。\n页码一。\n动作：雨落。'
  const partial = await send(studio + '/chapters', { id: 'source-scope', index: 3, project_id: 'canvas-project', title: '分段', raw_text: extra,
    source_classifications: ['旧城建在山上。', '页码一。'].map((excerpt, i) => ({
      id: 'context-' + i, start: extra.indexOf(excerpt), end: extra.indexOf(excerpt) + excerpt.length, excerpt,
      category: i ? '文档信息' : '背景设定', exclude: i ? ['场次划分'] : [],
    })) })
  await page.goto(url)
  await button(/分段 · 编辑章节/).click()
  await button('剧本').click()
  await button('生成剧本').click()
  for (const label of ['授权补查全文身份', '授权补查指代']) {
    await analyzeChapter(page, { id: partial.id, api, send }, label)
  }
  const savePartial = page.waitForResponse(r => r.url().endsWith('/chapters/' + partial.id) && r.request().method() === 'PATCH')
  await button('保存').click()
  assert.ok((await savePartial).ok())
  await page.goto(url)
  await button(/分段 · 编辑章节/).click()
  if (!await source.isVisible()) await button('编辑原文').click()
  await source.evaluate((el, end) => { el.focus(); el.setSelectionRange(0, end) }, raw.length)
  await button('剧本').click()
  await button('生成剧本').click()
  await page.getByLabel('转换范围').selectOption('selection')
  await analyzeChapter(page, { id: partial.id, api, send }, '按原稿生成候选')
  await review.click()
  await list.getByRole('button', { name: /^原文覆盖/ }).click()
  for (const name of [/仅留故事层.*旧城建在山上/, /有意排除.*页码一/, /未开始.*雨落/]) {
    await list.getByRole('button', { name }).click()
  }
  console.log('部分范围通过', partial.id)
} finally {
  await cleanup()
}
