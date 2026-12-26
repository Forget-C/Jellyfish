import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
import { enterUnderstanding, analyzeChapter } from './chapter-entry.mjs'

const raw = '第12A场 车间 夜\n动作：林渡转身。\n林渡（低声）：还要 3.5 元。'
const full = raw + '\n动作：门响。\n动作：钟停了。\n动作：周宁点头。他坐下。'
const identities = [{ name: '林渡', unit: 2, excerpt: '林渡转身', attributes: { kind: 'person' }, reason: '动作主体' }]
identities.push({ name: '周宁', unit: 6, excerpt: '周宁点头', attributes: { kind: 'person' }, reason: '点头的人' })
const references = [1, 2].map(occurrence => ({
  occurrence, excerpt: '林渡', targets: [0], certainty: '已确定', role: '提及', reason: '同一人', evidence: ['林渡转身'],
}))
references.push({ occurrence: 1, excerpt: '他', targets: [0], certainty: '已确定', role: '主体', reason: '承接说话人', evidence: ['林渡转身'] })
const changed = full.replace('门响。', '门关了。')
const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 's07-upstream-', port: 16740, apiPort: 17740,
  env: { JELLYFISH_SOURCE_AGENT: '1', CANVAS_BROWSER_REWRITE: JSON.stringify({ '': { changes: [{ index: 0, text: '门关了。' }] } }),
    CANVAS_BROWSER_ANALYSIS: JSON.stringify({ identities }),
    CANVAS_BROWSER_CLASSIFICATIONS: JSON.stringify({ classifications: [{ excerpt: changed, category: '剧情正文' }] }),
    CANVAS_BROWSER_FACTS: JSON.stringify({ events: [{
      start: changed.indexOf('林渡转身'), excerpt: '林渡转身', action: '转身', nature: '实际发生', layer: '现实',
      story_time: '待定', audience: '可见', participants: [{ identity_id: 0, role: '主体', start: changed.indexOf('林渡转身'), excerpt: '林渡' }],
    }], relations: [] }),
    CANVAS_BROWSER_RECHECK_REFERENCES: JSON.stringify([...references.slice(0, 2), {
      ...references[2], targets: [1], reason: '承接点头的人', evidence: ['周宁点头'],
    }]),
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
  await source.evaluate((el, end) => { el.focus(); el.setSelectionRange(0, end) }, full.length)
  await button('剧本').click()
  await button('生成剧本').click()
  await page.getByLabel('转换范围').selectOption('selection')
  await button('按原稿生成候选').waitFor({ timeout: 3000 })
  await analyzeChapter(page, { id, api, send }, '按原稿生成候选')
  await button('应用到本机稿').click()
  await button('剧本生成建议').click()
  await field('本次剧本建议').fill('保留原场号')
  await button('转为长期建议').click()
  await button('保存').click()
  await page.getByText('当前正式剧本', { exact: true }).waitFor()
  const saved = await read()
  const revised = full.replace('动作：林渡转身。\n', '').replace('门响。\n动作：钟停了。\n动作：周宁点头。他坐下。', '门关了。\n动作：林渡转身。\n声音：铃响。')
  const compare = async text => {
    await button('编辑原文').click()
    await source.fill(text)
    await button('剧本').click()
  }
  await compare(revised)
  await button('核对上游变化').click({ timeout: 2500 })
  const differences = page.getByRole('region', { name: '核对上游变化' })
  for (const excerpt of ['位置变化', '林渡转身。', '原处已删除', '钟停了。', '尚未转换', '铃响。', '门关了。']) {
    await differences.getByText(excerpt, { exact: false }).first().waitFor({ timeout: 3000 })
  }
  assert.deepEqual(await read(), saved)
  await compare(full)
  assert.equal(await button('核对上游变化').count(), 0)
  const save = async () => {
    const saving = page.waitForResponse(r => r.url().endsWith('/chapters/' + id) && r.request().method() === 'PATCH')
    await button('保存').click()
    const response = await saving
    assert.ok(response.ok(), await response.text())
    await page.getByText('章节已保存', { exact: true }).first().waitFor()
  }
  await button('编辑原文').click()
  await source.fill(changed)
  await save()
  const latest = await read()
  assert.deepEqual(latest.structured_script, saved.structured_script)
  await source.evaluate((el, start) => { el.focus(); el.setSelectionRange(start, start + 4) }, changed.indexOf('门关了。'))
  await button('剧本').click()
  await field('对白').fill('仍要 3.5 元。')
  await button('局部重做').click()
  await button('从原文重新转换').click()
  const target = saved.structured_script.scenes[0].items[2].id
  await page.getByLabel('指定更新原项').selectOption(target, { timeout: 2500 })
  const { rewrite_report: report } = await analyzeChapter(page, { id, api, send }, '按原文生成候选')
  assert.deepEqual(report.request.sources.map(row => row.excerpt), ['门关了。'])
  assert.deepEqual(await read(), latest)
  await button('采用此项').click()
  await button('预览所选修改').click()
  await button('应用所选到本机稿').click()
  await save()
  await open()
  const updated = await read()
  assert.equal(updated.structured_script.source_text, full)
  assert.deepEqual(updated.structured_script.conversion, saved.structured_script.conversion)
  const items = updated.structured_script.scenes[0].items
  assert.deepEqual(items.map(row => row.text), ['林渡转身。', '仍要 3.5 元。', '门关了。', '钟停了。', '周宁点头。他坐下。'])
  assert.deepEqual(items[2].upstream.links, report.request.sources)
  await button('核对上游变化').click()
  await differences.getByText(/本项采用的新出处/).first().waitFor()
  const { origin: _, source_text: __, identity_basis, ...altered } = structuredClone(updated.structured_script)
  altered.scenes[0].items[2].upstream.links[0].excerpt = '门开了。'
  const denied = await page.request.patch(studio + '/chapters/' + id, { headers: headers(), data: {
    expected_basis_version: updated.basis_version, structured_script: altered,
  } })
  assert.equal(denied.status(), 409)
  assert.deepEqual(await read(), updated)
  await button('故事理解').click()
  await button('内容分类').click()
  await analyzeChapter(page, { id, api, send }, '仅内容分类')
  await button('故事身份').click()
  await analyzeChapter(page, { id, api, send }, '分析剧情事实')
  const next = await analyzeChapter(page, { id, api, send }, '逐处指代')
  assert.notDeepEqual(next.references.at(-1).targets, updated.structured_script.conversion.references.at(-1).targets)
  await save()
  await button('剧本').click()
  await button('核对上游变化').click()
  await differences.getByText(/周宁点头.*指代变化/).first().waitFor({ timeout: 3500 })
  await differences.getByText(/林渡 → 周宁/).first().waitFor({ timeout: 2000 })
  assert.deepEqual((await read()).structured_script, updated.structured_script)
  const requests = (await send(controls)).analysis_calls.map(row => JSON.parse(row))
  assert.equal(requests.filter(row => row.rewrite).length, 1)
  const history = () => send(studio + '/chapters/' + id + '/history')
  const records = await history()
  const compareHistory = async record => {
    await button('版本历史').click()
    await button(new RegExp('比较记录 #' + record.id + ' ·')).click()
    await field('记录 · 剧本').waitFor({ timeout: 3000 })
    assert.equal(await field('记录 · 剧本').isEditable(), false)
    assert.deepEqual(JSON.parse(await field('记录 · 剧本').inputValue()), record.structured_script)
    assert.equal(await field('记录 · 章节原文').inputValue(), record.raw_text)
    assert.deepEqual(JSON.parse(await field('记录 · 剧本生成建议').inputValue()), record.script_guidance)
    assert.deepEqual(JSON.parse(await field('记录 · 原文理解').inputValue()), record.understanding)
    assert.deepEqual(JSON.parse(await field('记录 · 人工决定').inputValue()), record.manual_decisions)
  }
  for (const [index, version] of [updated, latest, saved].entries()) {
    const record = records[index + 1]
    assert.equal(record.raw_text, version.raw_text)
    assert.deepEqual(record.structured_script, version.structured_script)
    assert.equal(record.script_guidance[0].text, '保留原场号')
    await compareHistory(record)
    await button('取消恢复').click()
  }
  assert.deepEqual(await history(), records)
  const original = records[3]
  const noScript = records.find(record => !record.structured_script)
  await compareHistory(noScript)
  await button('整条恢复到草稿').click()
  await page.getByRole('dialog', { name: '历史版本' }).waitFor({ state: 'hidden' })
  await page.reload()
  assert.equal(await button('手动编写').isDisabled(), true)
  assert.equal(await field('对白').count(), 0)
  await button('放弃草稿').click()
  await button('放弃修改并继续').click()
  await button(/车间 · 编辑章节/).click()
  assert.deepEqual(await history(), records)
  assert.equal(await field('对白').inputValue(), '仍要 3.5 元。')
  await field('对白').fill('尚未提交')
  await compareHistory(original)
  await button('放弃修改并恢复到草稿').click()
  await page.getByRole('dialog', { name: '历史版本' }).waitFor({ state: 'hidden' })
  assert.equal(await field('对白').inputValue(), '还要 3.5 元。')
  await page.reload()
  assert.equal(await field('对白').inputValue(), '还要 3.5 元。')
  assert.deepEqual(await history(), records)
  assert.equal(await field('对白').isEditable(), false)
  const rejected = await page.request.patch(studio + '/chapters/' + id, { headers: headers(), data: {
    expected_basis_version: (await read()).basis_version, restore_record_id: original.id,
    structured_script: { ...altered, scenes: updated.structured_script.scenes },
  } })
  assert.equal(rejected.status(), 422)
  const endpoint = origin + '/api/v1/studio/chapters/' + id
  const title = field('章节名称')
  await page.route(endpoint, async route => {
    if (route.request().method() !== 'PATCH') return route.continue()
    const response = await route.fetch()
    await title.fill('回执前续写')
    await route.fulfill({ response })
  })
  const delivered = page.waitForResponse(r => r.url() === endpoint && r.request().method() === 'PATCH')
  await button('保存').click()
  assert.ok((await delivered).ok())
  await page.getByText('当前正式剧本', { exact: true }).waitFor()
  await page.unroute(endpoint)
  await page.reload()
  assert.equal(await title.inputValue(), '回执前续写')
  const restored = await history()
  assert.equal(restored[0].title, '车间')
  assert.deepEqual(restored.slice(1), records)
  assert.equal(restored[0].restored_from, original.id)
  assert.deepEqual((await read()).structured_script, saved.structured_script)
  assert.equal((await send(controls)).analysis_calls.length, requests.length)
  console.log(id)
} finally { await cleanup() }
