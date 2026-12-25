import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
import { enterUnderstanding, analyzeChapter } from './chapter-entry.mjs'

const full = ['第1场 门口 夜', '动作：林渡和阿旧站在门边。', '动作：门外传来一个声音。', '动作：他开枪。',
  '第2场 车间 夜', '动作：铃响。', '动作：黑衣人就是林渡，此时不能露脸。', '黑衣人：那人是谁？', '第3场 那人的梦', '动作：风停。', '第4场 梦境延续', '动作：雨落。'].join('\n')
const identities = ['林渡', '阿旧'].map(name => ({
  name, unit: 2, excerpt: name, attributes: { kind: 'person' }, reason: '具名人物',
}))
const references = [
  ...identities.map(({ name }, i) => ({ excerpt: name, targets: [i], certainty: '已确定', role: '主体',
    reason: '原名', evidence: ['林渡和阿旧站在门边'] })),
  { excerpt: '一个声音', targets: [], certainty: '有意留白', role: '声源', origin: '原文明示',
    reason: '原文只交代声音', evidence: ['门外传来一个声音'] },
  { excerpt: '黑衣人', occurrence: 2, targets: [0], certainty: '已确定', role: '说话人', concealed: true,
    reason: '原文限制', evidence: ['黑衣人就是林渡', '此时不能露脸'] },
  ...['他', '那人', '那人'].map((excerpt, i) => ({ excerpt, occurrence: i === 2 ? 2 : 1, targets: [0, 1], certainty: '多候选', role: '主体',
    reason: '林渡和阿旧都有可能', evidence: ['林渡和阿旧站在门边'] })),
]
const conflict = process.argv.includes('--conflict')
if (conflict) references.push({ ...references[4], targets: [0], certainty: '已确定' })
const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 's07-waits-', port: 16715, apiPort: 17715,
  env: { JELLYFISH_SOURCE_AGENT: '1', CANVAS_BROWSER_ANALYSIS: JSON.stringify({ identities }),
    CANVAS_BROWSER_REFERENCES: JSON.stringify(references) },
})
async function run(structural) {
  const raw = structural ? full : full.split('\n第3场')[0] + '那人呢？'
  const page = await device()
  const { send } = storyboardRequests(page)
  const url = origin + '/projects/canvas-project?tab=chapters'
  const button = name => page.getByRole('button', { name, exact: true })
  const { id, open } = await enterUnderstanding({ page, url, index: 2, title: structural ? '车间' : '门口', raw })
  const read = () => send(studio + '/chapters/' + id)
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
  const candidate = result.script_candidate
  assert.equal(result.budget.task.used.requests, 0)
  assert.deepEqual(candidate.scenes.map(scene => scene.items.map(item => item.text)),
    [['林渡和阿旧站在门边。', '门外传来一个声音。'], ['铃响。', '黑衣人就是林渡，此时不能露脸。', structural ? '那人是谁？' : '那人是谁？那人呢？']])
  assert.equal(candidate.scenes[1].participants[0].name, '黑衣人')
  assert.equal(candidate.conversion.references.find(row => row.excerpt === '黑衣人').concealed, true)
  assert.deepEqual(candidate.scenes[0].items[1].participant_ids, [])
  if (conflict) {
    const progress = before.understanding.reference_progress
    assert.ok(progress.issues.some(row => row.issue === 'conflict' && row.excerpt === '他'))
    assert.equal(result.script_waits[0].reference_gap.excerpt, '他')
    assert.ok(!result.script_deferred)
    assert.equal((await page.request.patch(studio + '/chapters/' + id, { data: {
      expected_basis_version: before.basis_version, structured_script: candidate,
    } })).status(), 409)
    assert.deepEqual(await read(), before)
    await open()
    if (!await button('生成剧本').count()) await button('剧本').click()
    await button('生成剧本').click()
    await page.getByRole('region', { name: '剧本生成准备' }).getByRole('button', { name: '待核对 · 他' }).click()
    const stop = raw.indexOf('\n第2场')
    const source = page.getByRole('textbox', { name: '章节原文', exact: true })
    await source.focus()
    await source.evaluate((el, n) => el.setSelectionRange(0, n), stop)
    await button('剧本').click()
    await button('生成剧本').click()
    await page.getByLabel('转换范围').selectOption('selection')
    const request = page.waitForRequest(r => r.url().endsWith('/analysis/tasks'))
    await analyzeChapter(page, { id, api, send }, '授权补查指代')
    assert.deepEqual((await request).postDataJSON().spans, [{ start: 0, end: stop }])
    console.log('有效指代保留，冲突处单独等待', id)
    return
  }
  const defer = button('按原文保留参与者未决并应用到本机稿')
  if (!structural) {
    await defer.click({ timeout: 4000 })
    // 未决只限制开枪者的身份，另一场仍可手改和采用。
    await page.getByRole('textbox', { name: '动作', exact: true }).nth(3).fill('铃声响起。')
    await button('保存').click()
    await page.getByText('当前正式剧本', { exact: true }).waitFor({ timeout: 5000 })
    const saved = await read()
    const script = saved.structured_script
    assert.equal(script.scenes[1].items[0].text, '铃声响起。')
    const shot = script.scenes[0].items.at(-1)
    assert.equal(shot.text, '他开枪。')
    assert.deepEqual(shot.participant_ids, [])
    const [held] = script.conversion.pending_participants
    assert.equal(held.target, shot.id)
    assert.deepEqual(held.reference, result.script_waits[0].reference)
    assert.deepEqual(saved.understanding, before.understanding)
    await open()
    await page.getByText(/参与者未决.*他开枪/).first().waitFor({ timeout: 3000 })
    const { origin: kind, source_text, identity_basis, ...draft } = script
    assert.equal(kind, 'converted')
    assert.equal(source_text, raw)
    for (const invalidate of [
      row => { row.scenes = [] },
      row => { row.scenes[1].items = [] },
      row => { row.scenes[0].participants[0].identity_id = 'missing' },
      row => { row.scenes[0].items.pop() },
      row => { row.scenes[0].items.at(-1).text = '他开' },
      row => { row.scenes[0].items.at(-1).participant_ids = [row.scenes[0].participants[0].id] },
    ]) {
      const invalid = structuredClone(draft)
      invalidate(invalid)
      const rejected = await page.request.patch(studio + '/chapters/' + id, { data: {
        expected_basis_version: saved.basis_version, structured_script: invalid,
      } })
      assert.equal(rejected.status(), 422, invalidate.toString())
      assert.deepEqual(await read(), saved)
    }
    const shotInput = page.getByRole('textbox', { name: '动作', exact: true }).nth(2)
    await shotInput.fill('他开')
    await button('保存').click()
    await page.getByText(/第 1 场.*未决项须保留原句/).first().waitFor({ timeout: 3000 })
    assert.equal(await shotInput.inputValue(), '他开')
    assert.deepEqual(await read(), saved)
    await shotInput.fill('他开枪。')
    console.log(id, script.conversion.task_id, held)
    return
  }
  assert.equal(await defer.count(), 0)
  assert.deepEqual(result.script_waits.map(wait => raw.slice(wait.start, wait.end)),
    ['动作：他开枪。', raw.slice(raw.indexOf('第3场'))])
  assert.equal(result.script_waits[1].structural, true)
  const preview = page.getByRole('region', { name: '剧本候选' })
  await preview.getByText(/动作：他开枪/).first().waitFor({ timeout: 3000 })
  await preview.getByText(/梦境延续/).first().waitFor()
  await preview.getByRole('button', { name: '核对指代 · 他' }).click()
  await page.getByRole('dialog').getByText('林渡和阿旧都有可能', { exact: true }).last().waitFor()
  assert.deepEqual(await read(), before)
  const denied = await page.request.patch(studio + '/chapters/' + id, { data: {
    expected_basis_version: before.basis_version, structured_script: candidate,
  } })
  assert.equal(denied.status(), 409)
  assert.deepEqual(await read(), before)
  console.log(id, candidate.conversion.task_id, result.script_waits)
}
try {
  await run(false)
  if (!conflict) await run(true)
} finally {
  await cleanup()
}
