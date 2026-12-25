import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
import { enterUnderstanding, analyzeChapter } from './chapter-entry.mjs'

const shot = '镜 01，近景，必须跟拍，至少 40 秒'
const prose = '风从内室卷到院外。'
const table = '◆门外\n番~内容~长度\nB01~树倒下~3秒\n  ※不能切镜\nB02~雨停了~2秒'
const mixed = ['场1 黑场。', shot, '  动作：林渡打开门', prose, '动作：钟停了', '镜 02', '场记：保持门开着。',
  '拍摄要求：场1至场2一镜到底', '场2 庭院', '动作：铁门合上', table].join('\n')
const plan = raw => ({
  parts: [{ excerpt: prose, kind: 'action', boundary: '主要地点变化' }],
  tables: [{ start: raw.indexOf('◆'), end: raw.length, title: '◆', note: '※', indent: 2, separator: '~',
    columns: { 番: 'shot_number', 内容: 'action', 长度: 'duration' } }],
})
const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 's07-format-29-', port: 16729, apiPort: 17729,
  env: { JELLYFISH_SOURCE_AGENT: '1',
    CANVAS_BROWSER_ANALYSIS: JSON.stringify({ identities: [{ name: '林渡', unit: 3, excerpt: '林渡打开门', attributes: { kind: 'person' }, reason: '开门的人' }] }),
    CANVAS_BROWSER_REFERENCES: JSON.stringify([{ occurrence: 1, excerpt: '林渡', targets: [0], certainty: '已确定', role: '提及', reason: '开门者', evidence: ['林渡打开门'] }]),
    CANVAS_BROWSER_NOVEL: JSON.stringify({ [mixed]: plan(mixed) }) },
})
try {
  const page = await device()
  const { send } = storyboardRequests(page, api + '/test/runtime-controls')
  const url = origin + '/projects/canvas-project?tab=chapters'
  const button = name => page.getByRole('button', { name, exact: true })
  const field = name => page.getByRole('textbox', { name, exact: true })
  const raw = mixed.replace('动作：铁门合上\n', '')
  const { id } = await enterUnderstanding({ page, url, index: 2, title: '表格说明', raw })
  const read = () => send(studio + '/chapters/' + id)
  const save = async () => {
    const saving = page.waitForResponse(r => r.url().endsWith('/chapters/' + id) && r.request().method() === 'PATCH')
    await button('保存').click()
    const response = await saving
    assert.ok(response.ok(), await response.text())
    await page.getByText('章节已保存', { exact: true }).first().waitFor()
  }
  const source = field('章节原文')
  const select = async text => {
    await button('编辑原文').click()
    await source.focus()
    await source.evaluate((el, start) => el.setSelectionRange(start, el.value.length), text.indexOf('◆'))
    await button('剧本').click()
    await button('剧本生成建议').click()
  }
  await button('剧本').click()
  await select(raw)
  const advice = '◆为场头，番为镜号，内容为动作，长度为时长（秒），※是上镜附注'
  await field('本次剧本建议').fill(advice)
  await page.getByLabel('长期建议范围').selectOption('selection')
  await button('转为长期建议').click()
  await field('本次剧本建议').fill('保留原场号')
  await page.getByLabel('长期建议范围').selectOption('chapter')
  await button('转为长期建议').click()
  await save()
  await button('编辑原文').click()
  await source.fill(mixed)
  await save()
  assert.equal((await read()).script_guidance[0].start, mixed.indexOf('◆'))
  const checkPaused = async (text, reason) => {
    await source.fill(text)
    await save()
    assert.equal((await read()).script_guidance[0].start, null)
    await button('剧本').click()
    await button('剧本生成建议').click()
    await page.getByText(reason, { exact: true }).waitFor({ timeout: 3000 })
    await button('编辑原文').click()
  }
  await checkPaused(mixed + '\n' + table, '建议已暂停，原文有多处匹配')
  await checkPaused(mixed.replace('内容', '声源'), '建议已暂停，原选段已改写或删除')
  await checkPaused(mixed.replace(table, ''), '建议已暂停，原选段已改写或删除')
  await checkPaused(mixed, '建议已暂停，请重新确认选段')
  await button('剧本').click()
  const calls = async () => ((await send(api + '/test/runtime-controls')).analysis_calls ?? []).map(line => JSON.parse(line))
  assert.deepEqual(await calls(), [])
  await button('生成剧本').click()
  for (const label of ['授权补查全文身份', '授权补查指代']) await analyzeChapter(page, { id, api, send }, label)
  await save()
  if (await button(/^剧 *本$/).getAttribute('aria-pressed') !== 'true') await button('剧本').click()
  await button('生成剧本').click()
  const paused = await analyzeChapter(page, { id, api, send }, '按原稿生成候选')
  assert.deepEqual(paused.script_candidate.conversion.guidance, [{ scope: 'chapter', text: '保留原场号' }])
  assert.deepEqual((await calls()).filter(row => row.novel)[0].guidance, paused.script_candidate.conversion.guidance)
  await button('暂不应用').click()
  await select(mixed)
  await button('改用当前选段').click()
  await save()
  const saved = await read()
  assert.equal(saved.script_guidance[0].start, mixed.indexOf('◆'))
  assert.equal(saved.script_guidance[1].text, '保留原场号')
  const invalid = await page.request.patch(studio + '/chapters/' + id, { data: {
    expected_basis_version: saved.basis_version,
    script_guidance: [{ scope: 'selection', excerpt: table, text: advice, start: null }],
  } })
  assert.equal(invalid.status(), 422)
  await button('生成剧本').click()
  const result = await analyzeChapter(page, { id, api, send }, '按原稿生成候选')
  const sent = (await calls()).filter(row => row.novel)
  assert.equal(sent.length, 2)
  assert.deepEqual(sent[1].guidance, [
    { scope: 'selection', text: advice, spans: [[mixed.indexOf('◆'), mixed.length]] },
    { scope: 'chapter', text: '保留原场号' },
  ])
  assert.deepEqual(result.script_waits ?? [], [])
  const candidate = result.script_candidate
  const items = candidate.scenes.at(-1).items
  assert.equal(items[0].attributes.shot_number, 'B01')
  assert.equal(items[0].text, '树倒下')
  assert.equal(items[0].attributes.duration, '3秒')
  assert.equal(items[1].attributes.requirement, '不能切镜')
  assert.equal(items[1].attributes.shot_number, 'B01')
  assert.equal(items[2].attributes.shot_number, 'B02')
  assert.equal(items[2].text, '雨停了')
  for (const link of candidate.conversion.links) assert.equal(mixed.slice(link.start, link.end), link.excerpt)
  await button('应用到本机稿').click()
  await save()
  assert.deepEqual((await read()).structured_script.conversion.guidance, sent[1].guidance)
  console.log(id, candidate.conversion.task_id)
} finally { await cleanup() }
