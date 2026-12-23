import assert from 'node:assert/strict'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'chapter-scope-', port: 16136, apiPort: 17136, env: { CANVAS_BROWSER_ANALYSIS: JSON.stringify({ classifications: [
    { excerpt: '林渡走来，他坐下。', category: '剧情正文', keep: ['故事身份'],
      mentions: [{ excerpt: '林渡', kind: '姓名', name: '林渡' }],
      references: [{ excerpt: '他', role: '动作主体', targets: [1], certainty: '已确定',
        evidence: ['林渡走来'], reason: '动作延续' }] },
  ] }) },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const button = name => page.getByRole('button', { name, exact: true })
  const field = name => page.getByRole('textbox', { name, exact: true })
  let endpoint = studio + '/chapters/scope'
  const read = async (path = '') => {
    const response = await page.request.get(endpoint + path)
    assert.ok(response.ok(), await response.text())
    return (await response.json()).data
  }
  const history = () => read('/history')
  const created = await page.request.post(studio + '/chapters', { data: {
    id: 'scope', index: 98, project_id: 'canvas-project', title: '夜景', raw_text: '林渡走来。', condensed_text: '走来。',
  } })
  assert.ok(created.ok(), await created.text())
  await page.goto(origin + '/projects/canvas-project?tab=chapters')
  await button(/夜景 · 编辑章节/).click()
  const initial = await history()
  await button('精简结果').click()
  await field('精简内容').fill('坐下。')
  await button('关闭').last().click()
  await field('章节原文').fill('林渡走来，他坐下。')
  await button('只保存原文与理解').click({ timeout: 3000 })
  await page.getByText('原文与理解已保存，精简稿未保存', { exact: true }).waitFor()
  const [saved, ...older] = await history()
  assert.deepEqual(older, initial)
  assert.equal(saved.raw_text, '林渡走来，他坐下。')
  assert.equal(saved.condensed_text, '走来。')
  assert.deepEqual(saved, { ...initial[0], id: saved.id, saved_at: saved.saved_at, raw_text: '林渡走来，他坐下。' })
  await page.reload()
  await button('精简结果').click()
  assert.equal(await field('精简内容').inputValue(), '坐下。')
  await button('关闭').last().click()
  const save = async () => {
    const before = await history()
    const response = page.waitForResponse(r => r.request().method() === 'PATCH' && r.url().endsWith(new URL(endpoint).pathname))
    await button('保存').click()
    const result = await response
    assert.ok(result.ok(), await result.text())
    const current = await read()
    const records = await history()
    assert.deepEqual(records.slice(1), before)
    const { id, saved_at, saved_by, initiated_by, decided_by, restored_from, ...content } = records[0]
    assert.equal(saved_by, 'admin')
    assert.ok(id && saved_at)
    for (const [key, value] of Object.entries(content)) assert.deepEqual(key === 'source_explanations' ? current[key] ?? [] : current[key], value)
    const repeat = await page.request.patch(endpoint, { data: { expected_basis_version: current.basis_version, raw_text: current.raw_text } })
    assert.ok(repeat.ok(), await repeat.text())
    assert.deepEqual(await history(), records)
    return current
  }
  assert.equal((await save()).condensed_text, '坐下。')
  const analyze = async (draft = false) => {
    const response = page.waitForResponse(r => r.url().endsWith('/analysis/tasks') && r.request().method() === 'POST')
    await button('分析原文').click()
    const accepted = await response
    assert.ok(accepted.ok(), await accepted.text())
    assert.ok(accepted.url().endsWith(draft ? '/drafts/analysis/tasks' : '/scope/analysis/tasks'))
    const task = (await accepted.json()).data.task_id
    await page.getByText('待核对 0', { exact: true }).waitFor()
    const status = await page.request.get(api + '/api/v1/film/tasks/' + task + '/status')
    assert.equal((await status.json()).data.status, 'succeeded')
    const controls = await page.request.get(api + '/test/runtime-controls')
    const calls = (await controls.json()).analysis_calls
    assert.equal(calls.length, draft ? 2 : 1)
    assert.deepEqual(JSON.parse(calls.at(-1)), {
      raw_text: '林渡走来，他坐下。', explanations: [], classifications: [], identities: [], decisions: [],
    })
  }
  const before = await history()
  await analyze()
  assert.deepEqual(await history(), before)
  assert.equal((await read()).understanding.references[0].reason, '动作延续')
  assert.equal((await save()).understanding_unsaved, false)
  await page.reload()
  const raw = field('章节原文')
  await raw.focus()
  await raw.evaluate(field => field.setSelectionRange(0, 2))
  await button('选段添加解释').click()
  await field('解释1内容').fill('林渡是来客。')
  await button('确认此解释').click()
  const note = (await save()).source_explanations[0]
  assert.equal(note.text, '林渡是来客。')
  const { policy_version, ...unconfirmed } = note
  assert.equal(policy_version, 2)
  await raw.fill('他坐下。')
  await button(/待定位.*林渡是来客/).waitFor()
  assert.deepEqual((await save()).source_explanations[0], { ...unconfirmed, source_version: '' })
  await page.reload()
  await button(/待定位.*林渡是来客/).waitFor()

  endpoint = studio + '/chapters/visitor'
  const visitor = await page.request.post(studio + '/chapters', { data: {
    id: 'visitor', index: 99, project_id: 'canvas-project', title: '访客', raw_text: '林渡是客人。',
    source_identities: [
      { id: 'a', name: '林渡', start: 0, end: 2, excerpt: '林渡', source: 'manual', mentioned_only: false },
      { id: 'b', name: '客人', start: 3, end: 5, excerpt: '客人', source: 'manual', mentioned_only: true },
    ],
  } })
  assert.ok(visitor.ok(), await visitor.text())
  await page.goto(origin + '/projects/canvas-project?tab=chapters')
  await button(/访客 · 编辑章节/).click()
  await button('故事理解').click()
  await button('故事身份').click()
  await button('合并身份').first().click()
  await field('调整理由').fill('确认是同一位访客')
  const [preview] = await Promise.all([
    page.waitForResponse(r => new URL(r.url()).pathname === new URL(endpoint).pathname + '/identity-preview'
      && r.request().method() === 'POST'),
    button('预览影响').click(),
  ])
  assert.ok(preview.ok(), await preview.text())
  assert.ok((await preview.json()).data.confirmation)
  await button('确认到草稿').click()
  assert.deepEqual((await read()).manual_decisions, [])
  assert.equal((await save()).manual_decisions[0].reason, '确认是同一位访客')
  endpoint = studio + '/chapters/unpublished'
  const draft = await page.request.post(studio + '/chapters', { data: {
    id: 'unpublished', index: 100, project_id: 'canvas-project', title: '草稿', raw_text: '林渡走来。',
  } })
  assert.ok(draft.ok(), await draft.text())
  await page.goto(origin + '/projects/canvas-project?tab=chapters')
  await button(/草稿 · 编辑章节/).click()
  const baseline = await read()
  const archive = await history()
  await raw.fill('林渡走来，他坐下。')
  await analyze(true)
  assert.deepEqual(await read(), baseline)
  assert.deepEqual(await history(), archive)
} finally {
  await cleanup()
}
