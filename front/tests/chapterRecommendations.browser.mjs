import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const last = process.argv.includes('--last-slot')
const race = last || process.argv.includes('--race')
const restricted = process.argv.includes('--restricted-batch')
const journeyBatch = process.argv.includes('--journey-batch')
const publishBatch = journeyBatch || restricted || process.argv.includes('--publish-batch')
const replay = process.argv.includes('--replay')
const takeover = replay || process.argv.includes('--takeover-batch')
const retryBatch = journeyBatch || process.argv.includes('--retry-batch')
const pauseBatch = process.argv.includes('--pause-batch')
const recheck = process.argv.includes('--recheck')
const shared = process.argv.includes('--shared-limit')
const outage = process.argv.includes('--outage')
const single = process.argv.includes('--one-limit')
const metered = shared || outage || single
const batch = journeyBatch || process.argv.includes('--batch')
const scope = batch || process.argv.includes('--scope')
const impact = scope || process.argv.includes('--impact')
const roleMode = process.argv.includes('--role-only') || process.argv.includes('--mixed-roles')
const names = ['林渡', '付宁', '李辉', '陈明']
const identities = names.map((name, i) => ({
  name, excerpt: name, unit: 1, reason: '姓名和职业明示',
  attributes: { kind: 'person', identification: ['工程师', '律师', '护士', '校长'][i] },
}))
if (roleMode || process.argv.includes('--change-role')) identities[0].roles = [
  { name: '工程师', scope: '见面前', reason: '原文明示', unit: 1, excerpt: '工程师林渡' },
]
const raw_text = identities.map(row => row.attributes.identification + row.name).join('和') + (publishBatch ? '见面，大家叫他林工。' : '见面。')
const otherText = batch ? raw_text.replace('见面', '散场') : raw_text
const outlineEnv = journeyBatch ? (await import('./chapter-single-fixture.mjs')).singleEnv : {}
const layouts = process.argv.includes('--collab-layouts')
const port = journeyBatch ? 35859 : restricted ? 35857 : replay ? 35854 : layouts ? 36261 : race ? 35856 : publishBatch ? 35849 : takeover ? 35848 : retryBatch ? 35847
  : pauseBatch ? 35846 : recheck ? 35845 : metered ? 35844 : batch ? 35843 : scope ? 35842 : impact ? 35841 : 35815
const { api, studio, origin, browser, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'chapter-recommend-', port, apiPort: port + 3000,
  env: {
    ...outlineEnv,
    CANVAS_BROWSER_BATCH_CHAPTERS: journeyBatch ? JSON.stringify({ texts: [raw_text, otherText], analysis: JSON.stringify({ identities }) }) : '',
    CHAPTER_IDENTITY_TEST: takeover || recheck || restricted ? '1' : '',
    CANVAS_BATCH_LIMIT: outage ? 'outage' : single ? 'single' : shared ? 'shared' : '',
    JELLYFISH_SOURCE_LIMITS: JSON.stringify(last ? { operation: { requests: 3 } } : shared ? { operation: { requests: 2 } } : {}),
    CANVAS_CHANGE_ROLE: roleMode || process.argv.includes('--change-role') ? '1' : '',
    CANVAS_BROWSER_BATCH_REVIEW: batch ? '1' : '', JELLYFISH_SOURCE_AGENT: '1', CANVAS_BROWSER_ANALYSIS: outlineEnv.CANVAS_BROWSER_ANALYSIS || JSON.stringify({ identities }) },
})
async function verifyBatchTakeover({
  page, project, story, open, button, trigger, list, local, first, endpoint, adjust, send, path, before, second,
}) {
  const doubt = tab => tab.getByRole('textbox', { name: '疑点 林渡', exact: true })
  const click = (tab, name) => tab.getByRole('button', { name, exact: true }).click({ timeout: 6000 })
  async function previewChoice(tab) {
    await click(tab, '试算项目建议')
    await click(tab.getByRole('dialog', { name: '试算项目建议' }), '查看明细')
  }
  await open()
  await previewChoice(page)
  await page.getByRole('checkbox', { name: '建议更新 陈明' }).check()
  await doubt(page).fill('核实旧称')
  await click(page, '继续编辑')
  await click(page, '旧章影响')
  await local.getByRole('button', { name: '停止整批' }).waitFor()
  // 接管前先撤回本章读权，另一章仍可进入，原窗口的本机核对不能授权新页。
  await adjust({ subject: ['default', 'admin'], denied_chapter: 'recommend' })
  const locked = await page.context().newPage()
  await locked.goto(origin + story + '?tab=chapters')
  await locked.getByRole('button', { name: /同名 · 编辑章节/ }).waitFor({ timeout: 6000 })
  assert.equal(await locked.getByRole('button', { name: /见面 · 编辑章节/ }).count(), 0)
  assert.equal((await locked.request.get(path)).status(), 403)
  await locked.close()
  await adjust({ subject: ['default', 'admin'] })
  const next = await page.context().newPage()
  await next.goto(origin + story + '?tab=chapters')
  await click(next, /见面 · 编辑章节/)
  await click(next, '接管编辑')
  await click(next, '故事理解')
  await previewChoice(next)
  assert.equal(await doubt(next).inputValue(), '核实旧称')
  assert.ok(await next.getByRole('checkbox', { name: '建议更新 陈明' }).isChecked())
  await doubt(next).fill('新决定')
  await click(next, '继续编辑')
  await button('接管编辑').waitFor()
  await click(page, '故事理解')
  await click(page, '旧章影响')
  await local.getByText(/见面 · 等待执行/).waitFor()
  assert.equal(await local.getByRole('button', { name: '停止整批', disabled: false }).count(), 0)
  await click(next, '旧章影响')
  const panel = next.getByRole('dialog', { name: '旧章影响' })
  await panel.getByText(/见面 · 等待执行/).waitFor()
  const held = first.find(row => row.questions[0].chapter_id === 'recommend')
  const receipt = api + '/api/v1/film/tasks/' + held.task_id + '/result'
  const control = endpoint.replace('?', '/control?')
  const stop = { batch_id: held.batch_id, revisions: { [held.task_id]: held.revision }, pause: true }
  await adjust({ subject: ['default', 'other'] })
  assert.deepEqual(await send(endpoint), [])
  assert.equal((await page.request.get(receipt)).status(), 404)
  assert.equal((await page.request.post(control, { data: stop })).status(), 404)
  const other = await page.context().newPage()
  await other.goto(origin + story + '?tab=chapters')
  await click(other, /见面 · 编辑章节/)
  await click(other, '故事理解')
  await previewChoice(other)
  assert.equal(await doubt(other).inputValue(), '')
  await other.close()
  await adjust({ subject: ['default', 'admin'], report_mode: 'hold-batch-result', pause_worker: false })
  const controls = async () => (await page.request.get(api + '/test/runtime-controls')).json()
  for (let i = 0; i < 100 && !(await controls()).batch_waiting; i++) await page.waitForTimeout(150)
  assert.equal((await controls()).batch_waiting, 'hold-batch-result')
  await project.reload()
  await trigger.click()
  const chapter = list.locator('article').filter({ hasText: '见面 · 核对中' })
  await click(chapter, '停止本章')
  await chapter.getByText(/在途请求/).waitFor()
  await adjust({ report_mode: '' })
  await list.getByText(/同名 · 已完成/).waitFor({ timeout: 20000 })
  const fresh = await device()
  await fresh.goto(origin + story + '?tab=story')
  await click(fresh, '旧章影响')
  await fresh.getByText(/见面 · 已暂停/).waitFor()
  await fresh.getByText(/同名 · 已完成/).waitFor()
  const { send: read } = storyboardRequests(fresh)
  const rows = await read(endpoint)
  const paused = rows.find(row => row.task_id === held.task_id)
  assert.equal(paused.stop, 'paused')
  assert.deepEqual(paused.findings, [])
  assert.equal(paused.chapter_usage.used.requests, 2)
  assert.equal(paused.batch_usage.used.requests, 4)
  assert.equal(paused.batch_usage.pending.requests, 0)
  assert.equal((await controls()).analysis_calls.map(value => JSON.parse(value)).filter(row => row.review_questions).length, 4)
  assert.deepEqual(await read(path), before)
  assert.deepEqual(await read(studio + '/chapters/similar'), second)
  assert.deepEqual(await read(receipt), await send(receipt))
  await next.goto(origin + story + '?tab=chapters')
  await click(next, /见面 · 编辑章节/)
  await click(next, '故事理解')
  await previewChoice(next)
  assert.equal(await doubt(next).inputValue(), '新决定')

  if (replay) {
    const { replayBatch } = await import('./chapterReceiptReplay.mjs')
    await replayBatch({ device, endpoint, first, held, controls, adjust })
  }
  // 另一批的结果在旧章删除后才返回，同名、同章序的新稿不能继承旧关联。
  await adjust({ report_mode: 'hold-batch-result' })
  const [late] = await read(endpoint, { request_id: crypto.randomUUID(), questions: held.questions })
  for (let i = 0; i < 100 && !(await controls()).batch_waiting; i++) await page.waitForTimeout(150)
  assert.equal((await controls()).batch_waiting, 'hold-batch-result')
  const plan = await read(path + '/deletion-preview')
  await read(path + '/deletion', { token: plan.token, settings: [] })
  await read(studio + '/chapters', {
    id: 'new-recommend', project_id: 'canvas-project', title: '见面', index: 97, raw_text: '作者重写。',
  })
  const replacement = await read(studio + '/chapters/new-recommend')
  await adjust({ report_mode: '' })
  for (let i = 0; i < 100 && (await controls()).batch_waiting; i++) await page.waitForTimeout(150)
  assert.ok(!(await controls()).batch_waiting)
  assert.equal((await fresh.request.get(path)).status(), 404)
  assert.deepEqual(await read(studio + '/chapters/new-recommend'), replacement)
  const remaining = await read(endpoint)
  assert.ok(!remaining.some(item => item.task_id === late.task_id))
  assert.ok(remaining.some(item => item.status === 'succeeded' && item.batch_id === held.batch_id))
}

async function verifyBatchAccess({
  page, api, studio, story, send, create, adjust, targets, revised, list, endpoint, body, path, before, second,
}) {
  const calls = async () => (await (await page.request.get(api + '/test/runtime-controls')).json())
    .analysis_calls.map(value => JSON.parse(value)).filter(row => row.review_questions)
  const finished = async id => {
    for (let i = 0; i < 150; i++) {
      const rows = (await send(endpoint)).filter(row => row.batch_id === id)
      if (rows.length === 2 && rows.every(row => ['succeeded', 'failed'].includes(row.status))) return rows
      await page.waitForTimeout(200)
    }
    throw Error('批次未完成')
  }
  await create(0, '作家', revised)
  await adjust({ pause_worker: false })
  const outdated = await finished(body.request_id)
  assert.equal((await calls()).length, 0)
  assert.ok(outdated.every(row => row.status === 'failed' && !row.findings.length))
  await list.getByText(/林渡.*依据已变化/).first().waitFor({ timeout: 5000 })
  const retry = async mode => {
    const questions = await send(studio + '/chapters/project-impacts?project_id=canvas-project')
    await adjust({ report_mode: mode })
    const rows = await send(endpoint, { request_id: crypto.randomUUID(), questions })
    for (let i = 0; i < 120; i++) {
      const state = await (await page.request.get(api + '/test/runtime-controls')).json()
      if (state.batch_waiting === mode) return rows
      await page.waitForTimeout(150)
    }
    throw Error('未到达受控外发点')
  }
  const admin = ['default', 'admin']
  // 第一轮工具反馈前撤回一章，另一章可继续。
  const held = await retry('hold-batch-query')
  const blocked = held.find(row => row.questions[0].chapter_id === 'recommend')
  const receipt = api + '/api/v1/film/tasks/' + blocked.task_id + '/result'
  await adjust({ subject: admin, denied_chapter: 'recommend', report_mode: '' })
  assert.ok(!(await send(endpoint)).some(row => row.task_id === blocked.task_id))
  assert.equal((await page.request.get(receipt)).status(), 404)
  for (let i = 0; i < 100; i++) {
    const rows = await send(endpoint)
    if (rows.some(row => row.batch_id === blocked.batch_id && row.status === 'succeeded')) break
    await page.waitForTimeout(150)
  }
  await adjust({ subject: admin })
  const done = await finished(blocked.batch_id)
  assert.equal(done.find(row => row.task_id === blocked.task_id).status, 'failed')
  assert.match(done.find(row => row.task_id !== blocked.task_id).findings[0], /同名章新判断/)
  assert.equal((await calls()).length, 3)
  for (const prompt of await calls()) assert.match(prompt.review_questions[0].current, /作家/)
  // 最后一次外发已发生，撤回后只保留实际消耗。
  const late = await retry('hold-batch-result')
  await create(3, '经理')
  await adjust({ subject: admin, denied_execution: 'recommend', report_mode: '' })
  const settled = await finished(late[0].batch_id)
  await adjust({ subject: admin })
  const lost = settled.find(row => row.questions[0].chapter_id === 'recommend')
  assert.equal(lost.status, 'failed')
  assert.deepEqual(lost.findings, [])
  const lateReceipt = await send(api + '/api/v1/film/tasks/' + lost.task_id + '/result')
  assert.equal(lateReceipt.error_code, 'task_access_denied')
  assert.equal(Object.values(lateReceipt.usage.stages).reduce((n, stage) => n + stage.requests, 0), 2)
  assert.match(settled.find(row => row.task_id !== lost.task_id).findings[0], /同名章新判断/)
  assert.equal((await calls()).length, 7)
  // 保持同一个身份和原姓名，单独改变人工决定。
  const pending = await retry('hold-batch-query')
  const selected = pending.find(row => row.questions[0].chapter_id === 'recommend')
  const evidence = studio + story + '/story-evidence/identity/' + targets[0].id
  const fact = (await send(evidence)).items.find(row => row.field === 'identity')
  await send(evidence + '/review', {
    request_id: crypto.randomUUID(), fact_id: fact.id, expected_count: 0, action: 'exclude',
    reason: '须核对同名', scope: fact.scope,
  })
  await adjust({ report_mode: '' })
  const changed = (await finished(selected.batch_id)).find(row => row.task_id === selected.task_id)
  assert.equal(changed.status, 'failed')
  assert.ok(changed.unresolved.some(value => value.includes('依据已变化')))
  assert.equal((await calls()).filter(row => row.units.some(unit => unit.text.includes('见面'))).length, 4)
  await adjust({ subject: ['default', 'other'] })
  assert.deepEqual(await send(endpoint), [])
  assert.equal((await page.request.post(endpoint, { data: body })).status(), 409)
  assert.equal((await page.request.get(receipt)).status(), 404)
  await adjust({ subject: admin, denied_projects: ['canvas-project'] })
  assert.equal((await page.request.get(endpoint)).status(), 403)
  assert.equal((await page.request.get(receipt)).status(), 404)
  await adjust({ subject: admin })
  assert.deepEqual(await send(path), before)
  assert.deepEqual(await send(studio + '/chapters/similar'), second)
  await send(studio + '/projects', { id: 'different', name: '其他项目', style: '真人都市' })
  const other = endpoint.replace('canvas-project', 'different')
  assert.deepEqual(await send(other), [])
  assert.equal((await page.request.post(other, { data: body })).status(), 403)
  assert.deepEqual(await send(other), [])
}

async function verifyRace({ endpoint, body, first, adjust, send, page }) {
  const other = storyboardRequests(await device()).send
  const state = async () => (await page.request.get(api + '/test/runtime-controls')).json()
  const queries = ['见面查证', '散场查证']
  const all = [...queries, '见面结果', '散场结果']
  async function until(read, done) {
    let value
    for (let i = 0; i < 100; i++) {
      value = await read()
      if (done(value)) return value
      await page.waitForTimeout(100)
    }
    assert.fail(JSON.stringify(value).slice(-900))
  }
  const meter = (rows, used, pending, remaining) => {
    assert.equal(rows.length, 2)
    for (const { batch_usage: usage } of rows) {
      assert.equal(usage.used.requests, used)
      assert.equal(usage.pending.requests, pending)
      assert.equal(usage.remaining.requests, remaining)
    }
  }
  const terminal = rows => rows.length === 2 && rows.every(r => ['succeeded', 'failed'].includes(r.status))
  const baseline = new Map()
  for (let i = 0; i < (last ? 2 : 10); i++) {
    const [task] = i ? await send(endpoint, { ...body, request_id: crypto.randomUUID() }) : first
    const rows = async () => (await other(endpoint)).filter(row => row.batch_id === task.batch_id)
    const arrivals = async () => (await state()).batch_arrivals?.slice(i * (last ? 3 : 4)) || []
    await until(arrivals, a => a.length === 2)
    meter(await rows(), 0, 2, last ? 1 : 142)
    if (last) {
      // 两章已经同时在途，放行工具请求后两者争用同一个结果名额。
      await adjust({ release_for: queries })
      await until(arrivals, a => a.length === 3)
      const limited = await until(rows, r => r.some(item => item.stop === 'batch'))
      meter(limited, 2, 1, 0)
      assert.equal(limited.filter(r => r.stop === 'batch').length, 1)
      if (i) {
        const held = limited.find(r => r.chapter_usage.pending.requests === 1)
        await adjust({ restart_worker: true, pause_worker: true })
        const interrupted = await until(rows, r => r.some(item => item.stop === 'unknown'))
        meter(interrupted, 2, 1, 0)
        const row = interrupted.find(r => r.task_id === held.task_id)
        const control = endpoint.replace('?', '/control?')
        assert.equal((await page.request.post(control, { data: {
          batch_id: row.batch_id, revisions: { [row.task_id]: row.revision }, pause: false,
        } })).status(), 409)
        await adjust({ release_for: all, pause_worker: false })
        const reread = await storyboardRequests(await device()).send(endpoint)
        assert.ok(reread.some(r => r.batch_id === first[0].batch_id && r.status === 'succeeded' && r.findings.length))
        assert.equal((await arrivals()).length, 3)
        return
      }
      await adjust({ release_for: all })
      const done = await until(rows, terminal)
      meter(done, 3, 0, 0)
      assert.equal(done.filter(r => r.status === 'succeeded' && r.findings.length).length, 1)
      assert.equal((await arrivals()).length, 3)
      meter(await send(endpoint, body), 3, 0, 0)
    } else {
      if (i < 2) {
        // 后章保留首个问题，直到先行章已正式交付，再取得工具反馈。
        const label = i ? '散场' : '见面'
        await adjust({ release_for: [label + '查证', label + '结果'] })
        const mid = await until(rows, r => r.some(item => item.status === 'succeeded'))
        meter(mid, 2, 1, 141)
        assert.equal(mid.find(r => r.status === 'succeeded').questions[0].chapter_id, i ? 'similar' : 'recommend')
        assert.match(JSON.stringify(mid), /先行判定/)
      } else {
        await adjust({ release_for: queries })
        await until(arrivals, a => a.length === 4)
      }
      await adjust({ release_for: all })
      const results = await until(rows, terminal)
      for (const r of results) {
        assert.equal(r.status, 'succeeded', r.failure)
        assert.match(r.findings[0], r.questions[0].chapter_id === 'recommend' ? /见面章新判断/ : /同名章新判断/)
      }
      meter(results, 4, 0, 140)
      const prompts = (await state()).analysis_calls.map(JSON.parse).filter(q => q.review_questions).slice(-4)
      assert.equal(prompts.length, 4)
      for (const [key, tools] of await arrivals()) {
        const input = prompts.filter(q => q.units.some(unit => unit.text.includes(key.slice(0, 2))))
        assert.equal(input.length, 2)
        assert.doesNotMatch(JSON.stringify([input, tools]), /先行判定|章新判断/)
        if (!i) baseline.set(key, [input, tools])
        else assert.deepEqual([input, tools], baseline.get(key))
      }
    }
    await adjust({ release_for: [] })
  }
}

async function journey() {
  const context = (takeover || journeyBatch) && await browser.newContext()
  if (context) {
    context.setDefaultTimeout(12000)
    await context.addInitScript(() => { window.__ENV = { BACKEND_URL: window.location.origin } })
  }
  const page = context ? await context.newPage() : await device()
  const { send } = storyboardRequests(page)
  const story = '/projects/canvas-project'
  const people = studio + story + '/story-identities'
  const path = studio + '/chapters/recommend'
  const create = (index, identification, person) => send(people, {
    request_id: crypto.randomUUID(), expected_revision: person?.revision ?? 0, identity_id: person?.id,
    attributes: { display_name: names[index], kind: 'person', identification },
  })
  const targets = []
  for (const [i, row] of identities.entries()) targets.push(await create(i, row.attributes.identification))
  await create(3, '主任')
  const project = await device()
  await project.goto(origin + story + '?tab=story')
  await project.getByText(/工程师/).first().waitFor()
  const protectedChapter = journeyBatch && await (await import('./chapterBatchJourney.mjs')).readOutline({
    page, device, origin, studio, send, api,
  })
  await send(studio + '/chapters', { id: 'recommend', project_id: 'canvas-project', title: '见面', index: 97, raw_text })
  const button = name => page.getByRole('button', { name, exact: true })
  const open = async () => {
    await page.goto(origin + story + '?tab=chapters')
    await button(/见面 · 编辑章节/).click()
    await button('故事理解').click()
  }
  await open()
  await button('分析设置').click()
  await button('仅全文身份').click()
  await button('自动身份 4').waitFor({ timeout: 20000 })
  await button('故事身份').click()
  await button('确认本章').click()
  const dialog = page.getByRole('dialog', { name: '确认本章' })
  await button('选择明确匹配').click({ timeout: 4000 })
  const options = dialog.getByRole('checkbox', { name: /推荐关联/ })
  assert.equal(await options.count(), 3)
  await dialog.getByText(/陈明.*多解/).waitFor()
  await dialog.getByRole('checkbox', { name: /推荐关联.*付宁/ }).uncheck()
  await button('确认所选关联到草稿').click()
  assert.ok(!(await send(path)).understanding.project_matches?.length)
  await button('保存').click()
  await page.getByText('章节已保存').waitFor()
  const matches = async () => (await send(path)).understanding.project_matches.map(row => row.project_identity_id).sort()
  assert.deepEqual(await matches(), [targets[0].id, targets[2].id].sort())
  await open()
  await button('分析设置').click()
  const accepted = page.waitForResponse(r => r.url().endsWith('/recommend/analysis/tasks'))
  await button('重新分析全文身份').click()
  assert.equal((await accepted).status(), 201)
  await button('取消分析').waitFor({ state: 'hidden', timeout: 20000 })
  const { task_id } = (await (await accepted).json()).data
  const resultUrl = api + '/api/v1/film/tasks/' + task_id + '/result'
  let completed = await send(resultUrl)
  for (let i = 0; i < 100 && ['queued', 'running'].includes(completed.status); i++) {
    await page.waitForTimeout(200)
    completed = await send(resultUrl)
  }
  assert.equal(completed.status, 'succeeded')
  assert.deepEqual(await matches(), [targets[0].id, targets[2].id].sort())
  if (publishBatch && (await send(path)).understanding_unsaved) {
    await button('保存').click()
    await page.getByText('章节已保存').waitFor()
  }
  const preview = () => send(path + '/identity-preview', { role_changes: { edits: {}, selections: [] } })
  const subject = studio + story + '/story-evidence/identity/' + targets[1].id
  const identity = (await send(subject)).items.find(row => row.field === 'identity')
  await send(subject + '/review', {
    request_id: crypto.randomUUID(), fact_id: identity.id, expected_count: 0, action: 'exclude',
    reason: '另有其人', scope: identity.scope,
  })
  const excluded = (await preview()).evidence.find(row => row.name === '付宁')
  assert.ok(!excluded.recommendation)
  assert.match(excluded.project_review, /另有其人/)
  if (impact) {
    await send(studio + '/chapters', { id: 'similar', project_id: 'canvas-project', title: '同名', index: 98, raw_text: otherText })
    await page.goto(origin + story + '?tab=chapters')
    await button(/同名 · 编辑章节/).click()
    await button('故事理解').click()
    await button('分析设置').click()
    await button('仅全文身份').click()
    await button('自动身份 4').waitFor({ timeout: 20000 })
    await button('保存').click()
    await page.getByText('章节已保存').waitFor()
  }
  if (roleMode) {
    const mixed = process.argv.includes('--mixed-roles')
    const reviseRole = (person, evidence) => send(people, {
      identity_id: person.id, expected_revision: person.revision, request_id: crypto.randomUUID(),
      attributes: person.attributes, role: { id: person.roles?.[0]?.id, name: '工程师', stage: '青年',
        traits: [], plot_scope: '见面前', evidence, confirmation: 'confirmed' },
    })
    const person = await reviseRole(targets[0], '第一次确认')
    const local = (await preview()).evidence.find(row => row.kind === 'role')
    const role_changes = { edits: {}, project_matches: { [local.key]: person.roles[0].id } }
    const { confirmation } = await send(path + '/identity-preview', { role_changes })
    await send(path, { role_changes: { ...role_changes, confirmation } }, 'PATCH')
    const before = await send(path)
    const old = before.understanding.identity_reading.identities[0]
    const revised = await reviseRole(person, '第二次确认')
    if (mixed) await create(0, '校长', revised)
    const query = '?project_id=canvas-project'
    const impacts = await send(studio + '/chapters/project-impacts' + query)
    const questions = impacts.filter(row => row.chapter_id === 'recommend' && row.adopted)
    assert.deepEqual(questions.map(row => row.owner).sort(), [old.roles[0].id, ...mixed ? [old.id] : []].sort())
    const endpoint = studio + '/chapters/analysis-batches' + query
    const [task] = await send(endpoint, { request_id: crypto.randomUUID(), questions })
    let row = task
    for (let i = 0; i < 120 && !row.draft_id && row.status !== 'failed'; i++) {
      await page.waitForTimeout(250)
      row = (await send(endpoint)).find(item => item.task_id === task.task_id)
    }
    assert.ok(row.draft_id, JSON.stringify(row))
    const saved = await send(path, { expected_basis_version: row.basis_version, request_id: row.task_id,
      draft_analysis: { task_id: row.task_id, draft_id: row.draft_id } }, 'PATCH')
    const updated = saved.understanding.identity_reading.identities[0]
    assert.equal(updated.reason, mixed ? '见面章新判断' : old.reason)
    assert.equal(updated.roles[0].scope, '相遇后')
    assert.deepEqual(saved.understanding.project_matches, before.understanding.project_matches)
    return
  }
  const revised = await create(0, '校长', targets[0])
  await project.reload()
  await project.getByText(/校长/).first().waitFor()
  if (impact) {
    const before = await send(path)
    const requests = []
    for (const tab of [project, page]) tab.on('request', req => {
      if (req.method() !== 'GET' && req.url().includes('/api/') && !req.url().endsWith('/identity-preview')) requests.push(req.url())
    })
    await open()
    await button('旧章影响').click()
    const local = page.getByRole('dialog', { name: '旧章影响' })
    await local.getByText(/仅同名/).first().waitFor()
    assert.equal(await local.getByText(/仅同名/).count(), journeyBatch ? 2 : 1)
    const expected = await local.innerText()
    await page.keyboard.press('Escape')
    await local.waitFor({ state: 'hidden' })
    const trigger = project.getByRole('button', { name: '旧章影响' })
    await trigger.click({ timeout: 4000 })
    const list = project.getByRole('dialog', { name: '旧章影响' })
    await list.getByText(/林渡.*工程师/).first().waitFor()
    assert.match(await list.innerText(), /校长/)
    assert.doesNotMatch(await list.innerText(), /李辉/)
    assert.equal(await list.innerText(), expected)
    if (scope) {
      const select = name => list.getByRole('checkbox', { name })
      const order = process.argv.includes('--reverse') ? [/同名.*林渡/, /见面.*林渡/] : [/见面.*林渡/, /同名.*林渡/]
      await select(order[0]).check({ timeout: 3000 })
      await list.getByText(/已选 1 章 · 1 个问题/).waitFor()
      await select(order[1]).check()
      await list.getByText(/已选 2 章 · 2 个问题/).waitFor()
      await list.getByRole('button', { name: '确认范围' }).click()
      assert.match(await list.innerText(), /预计 2 个任务/)
      assert.match(await list.innerText(), /每章上限.*3 次请求/)
      assert.match(await list.innerText(), last ? /整批上限.*3 次请求/ : shared ? /整批上限.*2 次请求/ : /整批上限.*144 次请求/)
      assert.match(await list.innerText(), /保护人工决定/)
      if (batch) {
        const second = await send(studio + '/chapters/similar')
        const start = list.getByRole('button', { name: '开始核对' })
        const endpoint = studio + '/chapters/analysis-batches?project_id=canvas-project'
        const acceptedBatch = project.waitForResponse(r => r.url().includes('analysis-batches') && r.request().method() === 'POST')
        const adjust = async data => {
          assert.ok((await page.request.post(api + '/test/runtime-controls', { data })).ok())
        }
        if (race) await adjust({ report_mode: 'batch-race', release_for: [] })
        if (retryBatch) await adjust({ report_mode: 'fail-correction' })
        if (takeover || journeyBatch) await adjust({ pause_worker: true })
        if (pauseBatch) await adjust({ pause_worker: true })
        if (recheck) await adjust({ pause_worker: true })
        await start.click({ timeout: 4000 })
        const response = await acceptedBatch
        assert.equal(response.status(), 201)
        const body = response.request().postDataJSON()
        const first = (await response.json()).data
        if (race) return verifyRace({ endpoint, body, first, adjust, send, page })
        if (takeover) return verifyBatchTakeover({
          page, project, story, open, button, trigger, list, local, first, endpoint, adjust, send, path, before, second,
        })
        if (journeyBatch) {
          const { continueJourney } = await import('./chapterBatchJourney.mjs')
          return continueJourney({ project, page, list, trigger, story: origin + story, open, send, adjust,
            endpoint, first, before, second, path, studio, api, protectedChapter, restore: () => create(0, '工程师', revised) })
        }
        if (retryBatch) {
          await list.getByText(/同名 · 已完成/).waitFor({ timeout: 20000 })
          const rows = await send(endpoint)
          const failed = rows.find(row => row.questions[0].chapter_id === 'recommend')
          const succeeded = rows.find(row => row.questions[0].chapter_id === 'similar')
          assert.equal(failed.status, 'failed', JSON.stringify(rows))
          assert.equal(failed.chapter_usage.used.requests, 2)
          assert.match(failed.findings.join(), /林渡.*初判/)
          assert.match(failed.unresolved.join(), /是否另有其人/)
          assert.match(failed.unresolved.join(), /称谓取舍留给作者/)
          await project.reload()
          await trigger.click()
          await list.getByText(/原文分析输出截断/).waitFor({ timeout: 3000 })
          await adjust({ report_mode: 'pass-correction' })
          const retry = project.waitForResponse(r => r.url().includes('analysis-batches') && r.request().method() === 'POST')
          await list.getByRole('button', { name: '只重试失败部分' }).click()
          const response = await retry
          assert.ok(response.ok(), await response.text())
          await list.getByText(/见面 · 已完成/).waitFor({ timeout: 20000 })
          const replay = await send(response.url(), response.request().postDataJSON())
          assert.equal(replay.length, 2)
          const completed = replay.find(row => row.task_id !== succeeded.task_id)
          assert.notEqual(completed.task_id, failed.task_id)
          assert.equal(completed.status, 'succeeded')
          assert.equal(completed.chapter_usage.used.requests, 3)
          assert.equal(completed.batch_usage.used.requests, 5)
          assert.equal(completed.batch_usage.used.corrections, 2)
          assert.deepEqual(replay.find(row => row.task_id === succeeded.task_id).findings, succeeded.findings)
          const calls = (await (await page.request.get(api + '/test/runtime-controls')).json()).analysis_calls
            .map(value => JSON.parse(value)).filter(row => row.review_questions || row.correction)
          assert.equal(calls.length, 5)
          assert.deepEqual(calls.at(-1).correction, calls.find(row => row.correction).correction)
          assert.equal(calls.at(-1).units, undefined)
          assert.deepEqual(calls.at(-1).correction.map(item => item.reason), ['是否另有其人'])
          assert.match(completed.unresolved.join(), /称谓取舍留给作者/)
          assert.doesNotMatch(completed.unresolved.join(), /是否另有其人/)
          const retryTask = task_id => page.request.post(response.url(), { data: { task_id } })
          assert.equal((await retryTask(succeeded.task_id)).status(), 409)
          assert.equal((await send(api + '/api/v1/film/tasks/' + failed.task_id + '/result')).status, 'failed')
          // 第二批只复验一章，回溯连续截断，原额度用尽后不能借新任务重置。
          await adjust({ report_mode: 'fail-correction' })
          async function failedAttempt(batchId) {
            for (let i = 0; i < 100; i++) {
              const row = (await send(endpoint)).find(item => item.batch_id === batchId)
              if (row?.status === 'failed') return row
              await page.waitForTimeout(150)
            }
            throw Error('未收到失败章终态')
          }
          const one = async () => {
            const [row] = await send(endpoint, { request_id: crypto.randomUUID(), questions: failed.questions })
            return failedAttempt(row.batch_id)
          }
          const again = await one()
          assert.ok((await retryTask(again.task_id)).ok())
          const exhausted = await failedAttempt(again.batch_id)
          assert.notEqual(exhausted.task_id, again.task_id)
          assert.equal(exhausted.chapter_usage.remaining.requests, 0)
          assert.match(exhausted.findings.join(), /林渡.*初判/)
          assert.equal(exhausted.stop, 'chapter')
          assert.equal((await retryTask(exhausted.task_id)).status(), 409)
          const stale = await one()
          await create(0, '院长', revised)
          assert.equal((await retryTask(stale.task_id)).status(), 409)
          const after = (await page.request.get(api + '/test/runtime-controls'))
          assert.equal((await after.json()).analysis_calls.map(value => JSON.parse(value))
            .filter(row => row.review_questions || row.correction).length, 10)
          const latest = await send(endpoint)
          assert.equal(latest.find(row => row.task_id === stale.task_id).retryable, false)
          assert.deepEqual(latest.find(row => row.task_id === succeeded.task_id).findings, succeeded.findings)
          console.log('失败重试、过期与触限对照通过', completed.task_id, exhausted.task_id, stale.task_id)
          assert.deepEqual(await send(path), before)
          assert.deepEqual(await send(studio + '/chapters/similar'), second)
          return
        }
        if (pauseBatch) {
          if (layouts) {
            const { batchLayouts } = await import('./chapterCollaborationLayouts.mjs')
            await batchLayouts(device, origin + story)
            assert.deepEqual(await send(path), before)
            assert.deepEqual(await send(studio + '/chapters/similar'), second)
            return
          }
          await list.getByRole('button', { name: '停止整批' }).click({ timeout: 5000 })
          await list.getByText(/尚未发出请求/).first().waitFor({ timeout: 4000 })
          await project.reload()
          await trigger.click()
          await adjust({ report_mode: 'hold-batch-query', pause_worker: false })
          await list.getByRole('button', { name: '继续整批' }).click()
          for (let i = 0; i < 100; i++) {
            const state = await (await page.request.get(api + '/test/runtime-controls')).json()
            if (state.batch_waiting) break
            await page.waitForTimeout(150)
          }
          const chapter = list.locator('article').filter({ hasText: '见面 · 核对中' })
          await chapter.getByRole('button', { name: '停止本章' }).click({ timeout: 5000 })
          await chapter.getByText(/在途请求/).waitFor({ timeout: 4000 })
          const blocked = (await send(endpoint)).find(row => row.questions[0].chapter_id === 'recommend')
          const url = endpoint.replace('?', '/control?')
          const action = (row, pause) => page.request.post(url, { data: {
            batch_id: row.batch_id, revisions: { [row.task_id]: row.revision }, pause,
          } })
          assert.equal(blocked.chapter_usage.pending.requests, 1)
          assert.equal((await action(blocked, false)).status(), 409)
          await adjust({ report_mode: '' })
          await list.getByText(/同名 · 已完成/).waitFor({ timeout: 20000 })
          await project.reload()
          await trigger.click()
          await list.getByRole('button', { name: '继续本章' }).click()
          await list.getByText(/见面 · 已完成/).waitFor({ timeout: 20000 })
          const rows = await send(endpoint)
          assert.equal(rows[0].batch_usage.used.requests, 4)
          assert.deepEqual(rows.map(row => row.task_id).sort(), first.map(row => row.task_id).sort())
          const state = await (await page.request.get(api + '/test/runtime-controls')).json()
          assert.equal(state.analysis_calls.map(value => JSON.parse(value)).filter(row => row.review_questions).length, 4)
          assert.equal((await action(first.find(row => row.task_id === blocked.task_id), true)).status(), 409)
          await adjust({ report_mode: 'hold-batch-query' })
          const [pending] = await send(endpoint, { request_id: crypto.randomUUID(), questions: body.questions.filter(q => q.chapter_id === 'recommend') })
          for (let i = 0; i < 100; i++) {
            const now = await (await page.request.get(api + '/test/runtime-controls')).json()
            if (now.batch_waiting) break
            await page.waitForTimeout(150)
          }
          await adjust({ restart_worker: true, pause_worker: true })
          await project.reload()
          await trigger.click()
          await list.getByText(/回执未知/).waitFor({ timeout: 10000 })
          const unknown = (await send(endpoint)).find(row => row.task_id === pending.task_id)
          assert.equal(unknown.chapter_usage.pending.requests, 1)
          assert.equal((await action(unknown, false)).status(), 409)
          await adjust({ report_mode: '' })
          const [last] = await send(endpoint, { request_id: crypto.randomUUID(), questions: body.questions.filter(q => q.chapter_id === 'similar') })
          assert.equal((await action(last, true)).status(), 200)
          const paused = (await send(endpoint)).find(row => row.task_id === last.task_id)
          await create(0, '作家', revised)
          assert.equal((await action(paused, false)).status(), 409)
          await adjust({ pause_worker: false })
          assert.deepEqual(await send(path), before)
          return
        }
        if (recheck) return verifyBatchAccess({
          page, api, studio, story, send, create, adjust, targets, revised, list, endpoint, body, path, before, second,
        })
        if (metered) {
          await list.getByText(outage ? /服务异常/ : shared ? /整批额度不足/ : /本章额度不足/).first().waitFor({ timeout: 20000 })
          if (!outage) await list.getByText(/· 已完成 ·/).waitFor()
          const controls = await (await page.request.get(api + '/test/runtime-controls')).json()
          const count = controls.analysis_calls.filter(value => JSON.parse(value).review_questions).length
          assert.equal(count, outage ? 1 : shared ? 2 : 5)
          const rows = await send(endpoint)
          assert.equal(rows[0].batch_usage.used.requests + rows[0].batch_usage.pending.requests, count)
          if (outage) {
            assert.equal(rows[0].batch_usage.pending.requests, 1)
            assert.ok(rows[0].batch_usage.pending.output > 0)
          }
          if (shared) assert.equal(rows[0].batch_usage.remaining.requests, 0)
          if (!single) assert.ok(rows.some(row => row.chapter_usage.used.requests + row.chapter_usage.pending.requests === 0))
          await project.reload()
          await trigger.click()
          await list.getByText(/整批用量/).waitFor()
          assert.deepEqual((await send(endpoint, body))[0].batch_usage, rows[0].batch_usage)
        } else {
          if (publishBatch) {
            await list.getByText(/见面 · (已完成|失败)/).first().waitFor({ timeout: 30000 })
            assert.match(await list.innerText(), /见面 · 已完成/)
          }
          await list.getByText(/见面 · 已完成/).waitFor({ timeout: 30000 })
          await list.getByText(/同名 · 已完成/).waitFor({ timeout: 30000 })
          assert.deepEqual(await send(path), before)
          assert.deepEqual(await send(studio + '/chapters/similar'), second)
          await project.reload()
          await trigger.click()
          await list.getByText(/见面 · 已完成/).waitFor({ timeout: 4000 })
          await list.getByText(/同名 · 已完成/).waitFor({ timeout: 4000 })
          assert.equal(requests.filter(url => url.includes('analysis-batches')).length, 1)
          const controls = await (await page.request.get(api + '/test/runtime-controls')).json()
          const inputs = controls.analysis_calls.map(value => JSON.parse(value)).filter(row => row.review_questions)
          assert.equal(inputs.length, 4)
          assert.match(await list.innerText(), /整批用量/)
          const rows = await send(endpoint)
          for (const row of rows) {
            assert.equal(row.batch_usage.used.requests, inputs.length)
            assert.equal(row.chapter_usage.used.requests, 2)
            assert.equal(row.batch_usage.pending.requests, 0)
            assert.equal(row.batch_usage.used.tools, controls.batch_tools.length)
            assert.equal(row.batch_usage.used.corrections, 0)
            assert.ok(row.chapter_usage.used.seconds > 0)
            assert.equal(row.chapter_usage.used.input - row.chapter_usage.estimated.input, 30)
            assert.equal(row.chapter_usage.used.output - row.chapter_usage.estimated.output, 10)
            assert.ok(row.chapter_usage.estimated.input > 0)
            assert.equal(row.batch_usage.remaining.requests, row.questions[0].scope.limits.operation.requests - inputs.length)
          }
          for (const prompt of inputs) {
            assert.equal(prompt.review_questions.length, 1)
            const question = prompt.review_questions[0]
            const text = prompt.units.map(unit => unit.text).join('')
            assert.equal(text, question.question.includes('仅同名') ? raw_text.replace('见面', '散场') : raw_text)
            assert.match(question.current, /校长/)
            assert.doesNotMatch(JSON.stringify(prompt), /主任|章新判断/)
          }
          assert.equal(controls.batch_tools.length, 2)
          for (const [tool] of controls.batch_tools) {
            const [fixed, outside] = JSON.parse(tool).results
            assert.match(fixed.project.review_questions[0].current, /校长/)
            assert.equal(outside.project.status, '超出批次范围')
            assert.doesNotMatch(tool, /章新判断|主任/)
          }
          assert.match(await list.innerText(), /同名章新判断/)
          assert.match(await list.innerText(), /见面章新判断/)
          if (publishBatch) {
            await list.getByText(/共同依据.*2 章/).waitFor({ timeout: 3000 })
            assert.match(await list.innerText(), /章内结果.*见面章新判断.*林工/)
            assert.ok(rows.find(row => row.questions[0].chapter_id === 'recommend').draft_id, await list.innerText())
            if (restricted) {
              // 撤回单章资格后，原窗口仍有旧按钮也不能越权保存。
              await adjust({ subject: ['default', 'admin'], denied_chapter: 'recommend' })
              const rejected = project.waitForResponse(r => r.url().endsWith('/chapters/recommend') && r.request().method() === 'PATCH')
              await list.getByRole('button', { name: '正式保存见面' }).click({ timeout: 3000 })
              assert.equal((await rejected).status(), 403)
              const fresh = await device()
              const read = storyboardRequests(fresh).send
              const allowed = await read(endpoint)
              assert.equal(allowed.length, 1)
              assert.equal(allowed[0].questions[0].chapter_id, 'similar')
              assert.doesNotMatch(JSON.stringify(allowed), /见面章新判断/)
              await adjust({ subject: ['default', 'admin'] })
              assert.deepEqual(await read(path), before)
              assert.deepEqual(await read(studio + '/chapters/similar'), second)
              assert.equal((await (await fresh.request.get(api + '/test/runtime-controls')).json()).analysis_calls.length,
                controls.analysis_calls.length)
              return
            }
            const applied = project.waitForResponse(r => r.url().endsWith('/chapters/recommend') && r.request().method() === 'PATCH')
            await list.getByRole('button', { name: '正式保存见面' }).click({ timeout: 3000 })
            assert.equal((await applied).status(), 200, (await applied).ok() ? '' : await (await applied).text())
            await list.getByText('见面已正式保存').waitFor({ timeout: 5000 })
            const saved = await send(path)
            assert.match(JSON.stringify(saved.understanding.identity_reading), /见面章新判断/)
            assert.deepEqual(await send(studio + '/chapters/similar'), second)
            if (process.argv.includes('--change-role')) {
              const roles = before.understanding.identity_reading.identities[0].roles
              assert.equal(roles.length, 1)
              assert.deepEqual(saved.understanding.identity_reading.identities[0].roles, roles)
            }
            assert.deepEqual(saved.understanding.project_matches, before.understanding.project_matches)
            assert.deepEqual(saved.understanding.identity_reading.identities.slice(1),
              before.understanding.identity_reading.identities.slice(1))
            const history = await send(path + '/history')
            const patch = (await applied).request().postDataJSON()
            assert.ok((await page.request.patch(path, { data: patch })).ok())
            assert.equal((await page.request.patch(path, { data: { ...patch, title: '旧请求改写' } })).status(), 409)
            assert.deepEqual(await send(path + '/history'), history)
            const otherPath = studio + '/chapters/similar'
            await send(otherPath, { title: '同名改题' }, 'PATCH')
            const conflict = project.waitForResponse(r => r.url().endsWith('/chapters/similar') && r.request().method() === 'PATCH')
            await list.getByRole('button', { name: '正式保存同名' }).click({ timeout: 3000 })
            assert.equal((await conflict).status(), 409)
            await list.getByText(/正式章节已更新|已有改动/).first().waitFor({ timeout: 3000 })
            assert.equal((await send(otherPath)).title, '同名改题')
            assert.deepEqual(await send(path), saved)
            await create(0, '工程师', revised)
            const alias = (await send(path + '/project-differences')).find(item => item.value === '林工')
            assert.equal(alias?.kind, '补充')
            assert.equal(alias.decision, '')
            const reviewButton = list.getByRole('button', { name: '核对已保存章的项目更新' })
            const review = project.getByRole('dialog', { name: '批次项目更新' })
            const decide = project.getByRole('dialog', { name: '采用称谓' })
            const adopt = async () => {
              if (!await review.isVisible()) await reviewButton.click()
              const detail = review.getByRole('button', { name: '查看明细' })
              const aliasAction = review.getByRole('button', { name: '采用称谓' })
              await detail.or(aliasAction).first().waitFor({ timeout: 5000 })
              if (await detail.isVisible()) await detail.click()
              await aliasAction.click({ timeout: 4000 })
              await decide.getByRole('textbox').fill('原文明确称谓')
            }
            await adopt()
            await send(path + '/suggestion-decisions?project_id=canvas-project',
              { token: alias.token, action: '暂缓', reason: '另一入口核对中' })
            await decide.getByRole('button', { name: '确认决定' }).click()
            await decide.getByText(/未能确认结果/).waitFor({ timeout: 3000 })
            await project.keyboard.press('Escape')
            await decide.waitFor({ state: 'hidden' })
            await review.getByRole('button', { name: '重新核对当前建议' }).click()
            await review.getByText(/另一入口核对中/).waitFor({ timeout: 4000 })
            await adopt()
            await decide.getByRole('button', { name: '确认决定' }).click()
            if (process.argv.includes('--change-role')) await review.locator('details:not([open]) summary').filter({ hasText: '已处理' }).click()
            await review.getByText(/已正式更新/).waitFor({ timeout: 4000 })
            assert.equal((await send(path + '/project-differences')).find(item => item.value === '林工').decision, '采用称谓')
            assert.deepEqual(await send(path + '/history'), history)
            await open()
            await button('旧章影响').click()
            await local.getByText('见面已正式保存').waitFor({ timeout: 4000 })
            assert.equal((await send(endpoint)).length, 2)
            const final = await (await page.request.get(api + '/test/runtime-controls')).json()
            assert.equal(final.analysis_calls.length, controls.analysis_calls.length)
            console.log('批次单章正式保存、重放、独立冲突、项目重核和双端重开通过')
            return
          }
          const replay = await send(endpoint, body)
          assert.deepEqual(first.map(row => row.task_id).sort(), replay.map(row => row.task_id).sort())
          body.questions[0].current = '过时依据'
          body.request_id = crypto.randomUUID()
          assert.equal((await page.request.post(endpoint, { data: body })).status(), 409)
          assert.equal((await send(endpoint)).length, 2)
        }
      } else {
        await list.getByRole('button', { name: '取消选择' }).click()
        assert.equal(await list.innerText(), expected)
      }
    }
    await list.getByRole('button', { name: '回到原处' }).first().click()
    await project.waitForURL(/edit=recommend/)
    await project.waitForFunction(() => {
      const el = document.activeElement
      return el instanceof HTMLTextAreaElement && el.value.slice(el.selectionStart, el.selectionEnd) === '林渡'
    })
    if (scope) {
      const control = name => project.getByRole('button', { name, exact: true })
      const text = project.getByRole('textbox', { name: '章节原文', exact: true })
      await text.fill(raw_text + '本机新增。')
      await control('故事理解').click()
      await control('旧章影响').click()
      const choose = list.getByRole('checkbox', { name: /见面.*林渡/ })
      await choose.check()
      const confirm = list.getByRole('button', { name: '确认范围' })
      await list.getByText(/检测到本机稿/).waitFor({ timeout: 3000 })
      assert.ok(await confirm.isDisabled())
      assert.doesNotMatch(await list.innerText(), /本机新增/)
      await list.getByRole('button', { name: '使用正式稿' }).click()
      await confirm.click()
      await list.getByRole('button', { name: '开始核对' }).waitFor()
      await list.getByRole('button', { name: '排除此章' }).click()
      assert.ok(!(await choose.isChecked()))
      await choose.check()
      await list.getByRole('button', { name: '先去保存' }).click()
      await list.waitFor({ state: 'hidden' })
      if (await control('编辑原文').isVisible()) await control('编辑原文').click()
      assert.equal(await text.inputValue(), raw_text + '本机新增。')
    }
    assert.deepEqual(await send(path), before)
    if (!batch) assert.deepEqual(requests, [])
  }
  const review = await preview()
  assert.match(review.evidence.find(row => row.name === '林渡').project_review, /核对/)
  assert.deepEqual(review.evidence.find(row => row.name === '李辉').project_ids, [targets[2].id])
  const restored = await create(0, '工程师', revised)
  assert.ok(!(await preview()).evidence.find(row => row.name === '林渡').project_review)
  if (impact) assert.deepEqual(await send(studio + '/chapters/project-impacts?project_id=canvas-project'), [])
  const split = studio + story + '/story-splits'
  const target = { identity_id: restored.id }
  const plan = await send(split + '/preview', target)
  await send(split, {
    ...target, basis: plan.basis, request_id: crypto.randomUUID(), names: ['林甲', '林乙'], retain: 0,
    assignments: { ...Object.fromEntries(plan.chapters.map(row => [row.id, 0])),
      [restored.facts.find(row => row.field === 'identification').id]: 0 },
  })
  const after = (await preview()).evidence
  assert.match(after.find(row => row.name === '林渡').project_review, /拆分/)
  assert.ok(!after.find(row => row.name === '李辉').project_review)
  assert.deepEqual((await send(path + '/project-differences')).filter(row => row.kind === '关联')
    .map(row => row.target), [targets[0].id])
  console.log('已核对取消、排除、重析、反证与目标拆分')
}

try {
  await journey()
} finally {
  await cleanup()
}
