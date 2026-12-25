import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
import { enterUnderstanding, analyzeChapter } from './chapter-entry.mjs'

const raw = '第12A场 车间 夜\n动作：林渡转身。\n林渡（低声）：还要 3.5 元。'
const full = raw + '\n动作：门响。'
const identities = [{ name: '林渡', unit: 2, excerpt: '林渡转身', attributes: { kind: 'person' }, reason: '动作主体' }]
const references = [1, 2].map(occurrence => ({
  occurrence, excerpt: '林渡', targets: [0], certainty: '已确定', role: '提及', reason: '同一人', evidence: ['林渡转身'],
}))
const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 's07-retranslate-', port: 16737, apiPort: 17737,
  env: { JELLYFISH_SOURCE_AGENT: '1', CANVAS_BROWSER_REWRITE: JSON.stringify({ '分选': { changes: [{ index: 0, text: '林渡回身。' }, { index: 1, text: '响了一声。' }] }, '补入': { changes: [{ index: 0, text: '门响。' }] }, '': { changes: [{ index: 0, text: '还要 3.5 元。' }] } }),
    CANVAS_BROWSER_ANALYSIS: JSON.stringify({ identities }),
    CANVAS_BROWSER_REFERENCES: JSON.stringify(references) },
})
try {
  const page = await device()
  const controls = api + '/test/runtime-controls'
  const { send, headers } = storyboardRequests(page, controls)
  const url = origin + '/projects/canvas-project?tab=chapters'
  const button = name => page.getByRole('button', { name, exact: true })
  const { id, open } = await enterUnderstanding({ page, url, index: 2, title: '车间', raw: full })
  const read = () => send(studio + '/chapters/' + id)
  await button('编辑原文').click()
  const field = name => page.getByRole('textbox', { name, exact: true })
  const source = field('章节原文')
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
  if (!await source.isVisible()) await button('编辑原文').click()
  await source.evaluate((el, end) => { el.focus(); el.setSelectionRange(0, end) }, raw.length)
  await button('剧本').click()
  await button('生成剧本').click()
  await page.getByLabel('转换范围').selectOption('selection')
  await button('按原稿生成候选').waitFor({ timeout: 3000 })
  const result = await analyzeChapter(page, { id, api, send }, '按原稿生成候选')
  await button('应用到本机稿').click()
  await button('保存').click()
  await page.getByText('当前正式剧本', { exact: true }).waitFor()
  const saved = await read()
  const dialogue = field('对白')
  await dialogue.fill('还要 35 元。')
  const select = async (start, end) => {
    await button('编辑原文').click()
    await source.evaluate((el, [a, b]) => { el.focus(); el.setSelectionRange(a, b) }, [start, end])
    await button('剧本').click()
    await button('局部重做').click()
    await button('从原文重新转换').click({ timeout: 3000 })
  }
  await select(20, 22)
  const pane = page.getByRole('region', { name: '从原文重新转换' })
  assert.equal(await pane.getByLabel(/还要 35/).isChecked(), true)
  await pane.getByText(/（低声）/).first().waitFor()
  const { rewrite_report: report } = await analyzeChapter(page, { id, api, send }, '按原文生成候选')
  assert.equal(report.changes[0].target, result.script_candidate.scenes[0].items[1].id)
  assert.equal(await dialogue.inputValue(), '还要 35 元。')
  assert.deepEqual(await read(), saved)
  const calls = async () => (await send(controls)).analysis_calls.map(line => JSON.parse(line)).filter(row => row.rewrite)
  const [request] = await calls()
  assert.deepEqual(request.sources.map(s => s.excerpt).sort(), ['林渡', '（低声）', '还要 3.5 元。'].sort())
  assert.equal(request.targets[0].scene.items[0].text, '还要 35 元。')
  assert.doesNotMatch(JSON.stringify(request), /转身/)
  await button('采用此项').click({ timeout: 3000 })
  await button('预览所选修改').click()
  await button('应用所选到本机稿').click()
  assert.equal(await dialogue.inputValue(), '还要 3.5 元。')
  assert.deepEqual(await read(), saved)
  await dialogue.fill('还要 35 元。')
  await select(14, 22)
  assert.equal(await pane.getByRole('checkbox', { checked: true }).count(), 0)
  await button('选择全部关联项').click()
  assert.equal(await pane.getByRole('checkbox', { checked: true }).count(), 2)
  await pane.getByLabel(/林渡转身/).uncheck()
  assert.equal((await calls()).length, 1)
  await analyzeChapter(page, { id, api, send }, '按原文生成候选')
  const second = (await calls())[1]
  assert.deepEqual(second.sources, request.sources)
  assert.equal(second.targets[0].scene.items.length, 1)
  await button('采用此项').click()
  await button('预览所选修改').click()
  await dialogue.fill('还要 3.5 元。')
  await pane.getByText('输入已变化，旧候选仅供对照。').waitFor()
  assert.ok(await button('应用所选到本机稿').isDisabled())
  await button('放弃重做候选').click()
  const { targets, sources, selection } = request
  for (const invalid of [
    { selection: { start: 0, end: 2 } },
    { sources: [{ ...sources[0], excerpt: '改写' }] },
    { sources: [...sources, { ...sources[0], target: '越界' }] },
  ]) {
    const response = await page.request.post(studio + '/chapters/' + id + '/analysis/tasks', { headers: headers(), data: {
      request_id: crypto.randomUUID(), scope: 'script', basis_version: saved.basis_version,
      rewrite: { targets, sources, selection, ...invalid },
    } })
    assert.equal(response.status(), 422)
  }
  await field('动作').fill('门响。')
  await select(full.indexOf('门响。'), full.length)
  await button('剧本生成建议').click()
  await field('本次剧本建议').fill('补入')
  assert.equal(await pane.getByRole('checkbox').count(), 0)
  assert.ok(await button('按原文生成候选').isDisabled())
  await pane.getByLabel('补入位置').selectOption({ index: 2 }, { timeout: 3000 })
  const addition = await analyzeChapter(page, { id, api, send }, '按原文生成候选')
  assert.equal(addition.rewrite_report.request.insertion.after, saved.structured_script.scenes[0].items[0].id)
  assert.deepEqual(addition.rewrite_report.request.targets, [])
  assert.equal(await field('动作').inputValue(), '门响。')
  assert.equal(addition.rewrite_report.changes[0].text, '门响。')
  assert.equal(addition.rewrite_report.request.sources[0].excerpt, '门响。')
  const { insertion, ...insertRequest } = addition.rewrite_report.request
  for (const position of [{ ...insertion, after: insertion.target }, insertion]) {
    const response = await page.request.post(studio + '/chapters/' + id + '/analysis/tasks', { headers: headers(), data: {
      request_id: crypto.randomUUID(), scope: 'script', basis_version: saved.basis_version,
      rewrite: { targets: position === insertion ? targets : [], selection: insertRequest.selection,
        sources: insertRequest.sources, insertion: position },
    } })
    assert.equal(response.status(), 422)
  }
  assert.equal((await calls()).length, 3)
  assert.deepEqual(await read(), saved)
  await button('编辑候选').click({ timeout: 3000 })
  await field('编辑候选').fill('门响了一声。')
  await button('预览所选修改').click()
  await button('应用所选到本机稿').click()
  assert.equal(await field('动作').nth(0).inputValue(), '门响。')
  assert.equal(await field('动作').nth(1).inputValue(), '门响了一声。')
  assert.deepEqual(await read(), saved)
  await button('查看动作出处 · 已手改').last().click()
  await page.getByText('原文 [40,43) · 门响。', { exact: true }).last().waitFor()
  await page.reload()
  assert.equal(await field('动作').nth(1).inputValue(), '门响了一声。')
  assert.deepEqual(await read(), saved)
  const applied = page.waitForResponse(r => r.url().endsWith('/chapters/' + id) && r.request().method() === 'PATCH')
  await button('保存').click()
  const response = await applied
  assert.ok(response.ok(), await response.text())
  const updated = await read()
  assert.deepEqual(updated.structured_script.conversion, saved.structured_script.conversion)
  const items = updated.structured_script.scenes[0].items
  assert.equal(items[1].text, '门响了一声。')
  assert.equal(items[1].insertion.link.start, 40)
  assert.equal(items[2].revision.generated, '还要 3.5 元。')
  for (const change of [
    row => row.insertion.link.start++,
    row => { row.revision.generated = '伪造交付' },
    row => { delete row.insertion },
  ]) {
    const body = response.request().postDataJSON()
    change(body.structured_script.scenes[0].items[1])
    body.expected_basis_version = updated.basis_version
    body.request_id = crypto.randomUUID()
    const failed = await page.request.patch(studio + '/chapters/' + id, { data: body })
    assert.equal(failed.status(), 409, await failed.text())
    assert.deepEqual(await read(), updated)
  }
  await page.locator('summary').filter({ hasText: '对白详情' }).click()
  await field('说话人').fill('江涛')
  await page.getByRole('group', { name: '第 3 项参与方式' }).getByRole('checkbox', { name: '说话人' }).uncheck()
  await select(20, 22)
  await analyzeChapter(page, { id, api, send }, '按原文生成候选')
  const review = pane.getByRole('region', { name: '核对重做差异' })
  await review.getByText('发起时的剧本 · 还要 3.5 元。').waitFor()
  await review.getByText('候选 · 还要 3.5 元。').waitFor()
  await review.getByText(/发起时的剧本 · 对白 · 江涛/).waitFor()
  await review.getByText(/候选 · 对白 · 林渡 · 说话人/).waitFor()
  await button('采用此项').click()
  await button('预览所选修改').click()
  await button('应用所选到本机稿').click()
  assert.equal(await page.getByRole('group', { name: '第 3 项参与方式' }).getByRole('checkbox', { name: '说话人' }).isChecked(), true)
  assert.deepEqual(await read(), updated)
  await button('按现稿调整').click()
  await button('选择整章').click()
  if (!await field('本次剧本建议').isVisible()) await button('剧本生成建议').click()
  await field('本次剧本建议').fill('分选')
  await analyzeChapter(page, { id, api, send }, '按现稿生成候选')
  assert.doesNotMatch(JSON.stringify((await calls()).at(-1)), /insertion|revision|excerpt/)
  await button('采用此项').first().click()
  await button('采用此项').last().click()
  await button('保留此项').last().click()
  await button('预览所选修改').click()
  await button('应用所选到本机稿').click()
  assert.equal(await field('动作').nth(0).inputValue(), '林渡回身。')
  assert.equal(await field('动作').nth(1).inputValue(), '门响了一声。')
  assert.deepEqual(await read(), updated)
  console.log(id, report, addition.rewrite_report)
} finally { await cleanup() }
