import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
import { enterUnderstanding, analyzeChapter } from './chapter-entry.mjs'

const simple = '林渡追出办公室，穿过走廊。林渡愤怒。'
const identities = [{ name: '林渡', unit: 1, excerpt: '林渡追出办公室', attributes: { kind: 'person' }, reason: '追逐者' }]
const references = [1, 2, 3].map(occurrence => ({
  occurrence, excerpt: '林渡', targets: [0], certainty: '已确定', role: '提及', reason: '同一人', evidence: ['林渡追出办公室'],
}))
const first = [
  { excerpt: '林渡追出办公室，穿过走廊。', kind: 'action' },
  { excerpt: '林渡愤怒。', kind: 'note' },
]
const raw = simple + '\n林渡停下。'
const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 's07-guidance-', port: 16728, apiPort: 17728,
  env: { JELLYFISH_SOURCE_AGENT: '1', CANVAS_BROWSER_ANALYSIS: JSON.stringify({ identities }),
    CANVAS_BROWSER_NOVEL: JSON.stringify({ [simple]: { parts: first },
      ['林渡停下。']: { parts: [{ kind: 'action', excerpt: '错误改写' }] }, [raw]: { parts: [...first, { excerpt: '林渡停下。', kind: 'action' }] } }),
    CANVAS_BROWSER_REFERENCES: JSON.stringify(references) },
})
try {
  const page = await device()
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const url = origin + '/projects/canvas-project?tab=chapters'
  const button = name => page.getByRole('button', { name, exact: true })
  const field = name => page.getByRole('textbox', { name, exact: true })
  const { id } = await enterUnderstanding({ page, url, index: 2, title: '建议', raw })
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
  const initial = await read()
  await button('剧本生成建议').click({ timeout: 3000 })
  await field('本次剧本建议').fill('分场从简')
  await button('转为长期建议').click()
  await save()
  const saved = await read()
  assert.deepEqual(saved.script_guidance.map(row => row.text), ['分场从简'])
  assert.deepEqual(saved.understanding, initial.understanding)
  assert.equal(saved.structured_script, null)
  assert.deepEqual((await send(studio + '/chapters/' + id + '/history'))[0].script_guidance, saved.script_guidance)
  const calls = async () => (await send(controls)).analysis_calls.map(line => JSON.parse(line)).filter(row => row.novel)
  assert.equal((await calls()).length, 0)
  await field('本次剧本建议').fill('保留停顿')
  await button('生成剧本').click()
  const generate = () => analyzeChapter(page, { id, api, send }, '按原稿生成候选')
  const result = await generate()
  assert.equal(result.budget.task.used.requests, 1)
  const proof = result.script_candidate.conversion
  assert.deepEqual(proof.guidance.map(row => [row.scope, row.text]), [['chapter', '分场从简'], ['once', '保留停顿']])
  assert.deepEqual((await calls())[0].guidance, proof.guidance)
  await button('应用到本机稿').click()
  await save()
  const adopted = await read()
  assert.deepEqual(adopted.script_guidance, saved.script_guidance)
  assert.deepEqual(adopted.structured_script.conversion.guidance, proof.guidance)
  const selectSource = async (start, end) => {
    await button('编辑原文').click()
    const source = field('章节原文')
    await source.focus()
    await source.evaluate((el, positions) => el.setSelectionRange(...positions), [start, end])
    await button('剧本').click()
  }
  await selectSource(simple.length + 1, raw.length)
  await button('剧本生成建议').click()
  await button('复用上次建议').click()
  assert.equal(await field('本次剧本建议').inputValue(), '保留停顿')
  await field('长期建议1').fill('叙事简练')
  const scene = adopted.structured_script.scenes[0]
  const add = async (key, text) => {
    await field('本次剧本建议').fill(text)
    await page.getByLabel('长期建议范围').selectOption(key)
    await button('转为长期建议').click()
  }
  await add('selection', '保留停止')
  await add('scene-' + scene.id, '追逐不拆场')
  await add('item-' + scene.items[1].id, '只写愤怒')
  await add('chapter', '临时删除')
  await button('删除建议').last().click()
  await save()
  const updated = await read()
  assert.deepEqual(updated.structured_script, adopted.structured_script)
  assert.deepEqual(updated.script_guidance.map(row => row.scope), ['chapter', 'selection', 'scene', 'item'])
  assert.equal((await calls()).length, 1)
  await field('本次剧本建议').fill('不要新增动作')
  await button('生成剧本').click()
  const again = await generate()
  const scoped = (await calls()).at(-1).guidance
  assert.deepEqual(scoped.map(row => row.text), ['叙事简练', '保留停止', '追逐不拆场', '只写愤怒', '不要新增动作'])
  assert.deepEqual(scoped[1].spans, [[simple.length + 1, raw.length]])
  assert.deepEqual(scoped[3].spans, [[13, 18]])
  assert.deepEqual(again.script_candidate.scenes[0].items.map(row => row.text), scene.items.map(row => row.text))
  await button('暂不应用').click()
  await selectSource(0, simple.length)
  await button('剧本生成建议').click()
  await button('复用上次建议').click()
  await field('本次剧本建议').fill('')
  await button('生成剧本').click()
  await page.getByLabel('转换范围').selectOption('selection')
  assert.equal(await page.locator('blockquote').first().innerText(), simple)
  await generate()
  assert.equal((await calls()).length, 3)
  const local = (await calls()).at(-1)
  assert.equal(local.raw_text, simple)
  assert.deepEqual(local.guidance.map(row => row.text), ['叙事简练', '追逐不拆场', '只写愤怒'])
  assert.ok(local.guidance[1].spans.every(pair => pair[1] <= simple.length))
  assert.deepEqual(await read(), updated)
  await button('暂不应用').click()
  await selectSource(simple.length + 1, raw.length)
  await button('剧本生成建议').click()
  await field('本次剧本建议').fill('保持原样')
  await button('生成剧本').click()
  await page.getByLabel('转换范围').selectOption('selection')
  const receipt = page.waitForResponse(r => r.url().endsWith('/' + id + '/analysis/tasks'))
  await button('按原稿生成候选').click()
  const response = await receipt
  const failed = (await response.json()).data.task_id
  const waitFailure = async task => {
    for (let i = 0; i < 100; i++) {
      const result = await send(api + '/api/v1/film/tasks/' + task + '/result')
      if (result.status === 'failed') {
        assert.match(result.error, /遗漏或改写/)
        return
      }
      await new Promise(resolve => setTimeout(resolve, 150))
    }
    assert.fail('Expected rejected rewrite')
  }
  await waitFailure(failed)
  const previous = (await calls()).at(-1)
  assert.equal(previous.guidance.at(-1).text, '保持原样')
  const retry = suggestion => page.request.post(response.url(), { data: {
    ...response.request().postDataJSON(), request_id: randomUUID(), suggestion,
    followup: { task_id: failed, intent: 'retry' },
  } })
  assert.equal((await retry('替换要求')).status(), 409)
  const next = await retry()
  assert.equal(next.status(), 201, await next.text())
  await waitFailure((await next.json()).data.task_id)
  assert.equal((await calls()).length, 5)
  assert.deepEqual((await calls()).at(-1), previous)
  assert.deepEqual(await read(), updated)
  for (const invalid of [
    { scope: 'scene', text: '缺目标' }, { scope: 'item', text: '外章', target: 'missing' },
    { scope: 'selection', text: '错位', start: 0, excerpt: '错误' }, { scope: 'chapter', text: ' ' },
  ]) {
    const bad = await page.request.patch(studio + '/chapters/' + id, { data: {
      expected_basis_version: updated.basis_version, script_guidance: [invalid],
    } })
    assert.equal(bad.status(), 422)
  }
  assert.deepEqual(await read(), updated)
  console.log(id, failed, (await next.json()).data.task_id)
} finally { await cleanup() }
