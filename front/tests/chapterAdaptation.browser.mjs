import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
import { enterUnderstanding, analyzeChapter } from './chapter-entry.mjs'

const identities = ['林渡', '阿旧'].map(name => ({
  name, unit: 1, excerpt: name === '林渡' ? '车间里林渡' : '码头上阿旧', attributes: { kind: 'person' }, reason: '原文点名',
}))
const references = identities.flatMap(({ name, excerpt }, index) => [1, 2, 3].map(occurrence => ({
  occurrence, excerpt: name, targets: [index], certainty: '已确定', role: '提及', reason: '同一人', evidence: [excerpt],
})))
const home = { location: '车间', time: '深夜' }
const away = { location: '码头', time: '深夜' }
const call = [
  { excerpt: '深夜，车间里林渡拨通电话。', kind: 'action', ...home },
  { excerpt: '码头上阿旧接起电话。', kind: 'action', ...away },
  { excerpt: '林渡对阿旧说：“别动。”', kind: 'dialogue', speaker: '林渡', addressee: '阿旧', dialogue: '别动。', ...home },
  { excerpt: '停顿。', kind: 'description', ...home },
  { excerpt: '门外传来敲门声。', kind: 'sound', ...home },
  { excerpt: '阿旧问：“谁来了？”', kind: 'dialogue', speaker: '阿旧', dialogue: '谁来了？', ...away },
  { excerpt: '门外的人不露脸。', kind: 'description', restriction: '不露脸' },
  { excerpt: '因为门铃响，所以开门。', kind: 'action' },
  { excerpt: '心中愤怒。', kind: 'note' },
  { excerpt: '林渡误认是父亲。', kind: 'note', viewpoint: '林渡', knowledge: '误认是父亲' },
]
call[1].decisions = [{ suggestion: 1, against: 2, kind: '局部例外' }]
call[3].decisions = [{ suggestion: 3, against: 4, kind: '建议冲突' }]
call[6].decisions = [{ suggestion: 5, kind: '揭示限制' }]
call[8].decisions = [{ suggestion: 6, kind: '剧情变更' }]
const raw = call.map(part => part.excerpt).join('')
const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 's07-adaptation-', port: 16730, apiPort: 17730,
  env: { JELLYFISH_SOURCE_AGENT: '1', CANVAS_BROWSER_ANALYSIS: JSON.stringify({ identities }),
    CANVAS_BROWSER_NOVEL: JSON.stringify({ [raw]: { parts: call } }),
    CANVAS_BROWSER_REFERENCES: JSON.stringify(references) },
})
try {
  const page = await device()
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const url = origin + '/projects/canvas-project?tab=chapters'
  const button = name => page.getByRole('button', { name, exact: true })
  const field = name => page.getByRole('textbox', { name, exact: true })
  const { id } = await enterUnderstanding({ page, url, index: 2, title: '表达取舍', raw })
  const read = () => send(studio + '/chapters/' + id)
  const save = async () => {
    const saving = page.waitForResponse(r => r.url().endsWith('/chapters/' + id) && r.request().method() === 'PATCH')
    await button('保存').click()
    const response = await saving
    assert.ok(response.ok(), await response.text())
    await page.waitForFunction(() => !document.body.innerText.includes('理解尚未保存'))
    await page.getByText('章节已保存', { exact: true }).first().waitFor()
    if (await button(/^剧 *本$/).getAttribute('aria-pressed') !== 'true') await button('剧本').click()
  }
  await button('剧本').click()
  await button('生成剧本').click()
  for (const label of ['授权补查全文身份', '授权补查指代']) await analyzeChapter(page, { id, api, send }, label)
  await save()
  await button('编辑原文').click()
  const sourceField = field('章节原文')
  await sourceField.focus()
  await sourceField.evaluate((el, end) => el.setSelectionRange(0, end), raw.indexOf('门外的人'))
  await button('剧本').click()
  await button('剧本生成建议').click()
  for (const [scope, text] of [
    ['selection', '两地通话交替呈现'], ['chapter', '各地分别成场'],
    ['chapter', '保留停顿'], ['chapter', '删去停顿'],
    ['chapter', '让门外人露脸'], ['chapter', '愤怒时拍桌'],
  ]) {
    await field('本次剧本建议').fill(text)
    await page.getByLabel('长期建议范围').selectOption(scope)
    await button('转为长期建议').click()
  }
  await save()
  const before = await read()
  await field('本次剧本建议').fill('把「开门」改成「交出钥匙」')
  await button('生成剧本').click()
  const result = await analyzeChapter(page, { id, api, send }, '按原稿生成候选')
  assert.equal(result.budget.task.used.requests, 1)
  const draft = result.script_candidate
  const panel = page.getByRole('region', { name: '剧本候选' })
  await panel.getByText(/会改变剧情/).first().waitFor({ timeout: 3000 })
  assert.deepEqual(draft.scenes[0].items.map(row => row.text), call.map(row => row.dialogue ?? row.excerpt))
  assert.deepEqual(await read(), before)
  const decisions = draft.conversion.guidance.flatMap(item => item.decisions ?? [])
  assert.deepEqual(decisions.map(row => row.kind), ['局部例外', '建议冲突', '揭示限制', '剧情变更', '剧情变更'])
  assert.equal(draft.scenes.length, 1)
  const { participants, items } = draft.scenes[0]
  const recipient = participants.find(person => person.name === '阿旧')
  assert.deepEqual(items[2].participation[recipient.id].roles, ['addressee'])
  assert.equal(items[9].attributes.knowledge, '误认是父亲')
  assert.equal(draft.scenes[0].items[6].attributes.restriction, '不露脸')
  assert.equal(draft.scenes[0].items[8].kind, 'note')
  await panel.getByText(/两地通话交替呈现.*各地分别成场/).waitFor({ timeout: 2000 })
  await panel.getByText(/保留停顿.*删去停顿/).waitFor({ timeout: 2000 })
  await button('核对建议对应原文').last().click()
  await page.waitForFunction(() => [...document.querySelectorAll('textarea')].some(el =>
    el.value.slice(el.selectionStart, el.selectionEnd) === '开门'), undefined, { timeout: 3000 })
  await button('故事理解').click()
  await button('应用到本机稿').click()
  await save()
  const adopted = await read()
  assert.deepEqual(adopted.structured_script.conversion.guidance, draft.conversion.guidance)
  assert.deepEqual(adopted.understanding, before.understanding)
  assert.equal(adopted.raw_text, raw)
  const edit = page.locator('#script-' + draft.scenes[0].items[7].id)
  if (!await edit.isVisible()) await button('编辑剧本').click()
  await edit.fill('因为门铃响，所以交出钥匙。')
  await save()
  const manual = await read()
  assert.equal(manual.structured_script.scenes[0].items[7].text, '因为门铃响，所以交出钥匙。')
  assert.equal(manual.raw_text, raw)
  assert.deepEqual(manual.understanding, before.understanding)
  assert.equal((await send(controls)).analysis_calls.map(line => JSON.parse(line)).filter(row => row.novel).length, 1)
  // 移除选段建议后，提供方仍按旧编号把全章建议当作局部例外。
  await button('剧本生成建议').click()
  await button('删除建议').first().click()
  await save()
  await button('生成剧本').click()
  const receipt = page.waitForResponse(r => r.url().endsWith('/' + id + '/analysis/tasks'))
  await button('按原稿生成候选').click()
  const task = (await (await receipt).json()).data.task_id
  await button('取消分析').waitFor({ state: 'hidden' })
  const failed = await send(api + '/api/v1/film/tasks/' + task + '/result')
  assert.equal(failed.status, 'failed')
  assert.match(failed.error, /仅局部表达/)
  assert.deepEqual((await read()).structured_script, manual.structured_script)
  console.log(id, draft.conversion.task_id, task)
} finally { await cleanup() }
