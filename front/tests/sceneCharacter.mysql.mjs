import { recordLookTrace } from './recordLookTrace.mjs'
import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

assert.match(process.env.CANVAS_BROWSER_DATABASE_URL ?? '', /^mysql\+aiomysql:\/\/[^/]+@127\.0\.0\.1:\d+\/jellyfish_check_s05b_t(?:02|07|16|17|18|19|20|21|23|25|26|27|28|29|31|32|33|41|45|46|47|48|49|50|51|53|54|57|58|59)\w*$/)
const glasses = process.argv.includes('--glasses')
const existing = process.argv.includes('--existing-look')
const upstream = process.argv.includes('--upstream-check')
const borrowing = process.argv.includes('--borrow-discussion')
const references = upstream || borrowing || process.argv.includes('--assistant-references')
const received = []
const provider = references && await (await import('./appearanceAssistant.browser-helpers.mjs')).startAssistant(async messages => {
  received.push(JSON.stringify(messages))
  if (borrowing && messages.at(-1).content === '首轮后撤权') {
    const response = await fetch(api + '/test/runtime-controls', { method: 'POST',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ denied_production_project: 'canvas-project' }) })
    assert.ok(response.ok)
  }
  return messages.some(m => m.tool_call_id === 'skill')
    ? { role: 'assistant', content: borrowing && received.at(-1).includes('本轮只读参考') ? '受限问答摘要' : '只核对选中动作。' }
    : { role: 'assistant', tool_calls: [{ id: 'skill', index: 0, type: 'function',
        function: { name: 'load_canvas_skill', arguments: JSON.stringify({ skill_id: 'shot-staging' }) } }] }
})
const mixed = references || process.argv.includes('--mixed-actors')
const quick = process.argv.includes('--quick-create')
const cross = process.argv.includes('--cross-look')
const recoverLook = process.argv.includes('--recover-look')
const retryLook = process.argv.includes('--retry-look')
const derive = process.argv.includes('--derive-look')
const race = process.argv.includes('--removal-race')
const atomic = process.argv.includes('--atomic-look')
const locations = atomic || race || process.argv.includes('--usage-locations')
const scope = process.argv.includes('--scope-look')
const borrow = scope || process.argv.includes('--borrow-photo')
const selective = process.argv.includes('--selective')
const dynamic = process.argv.includes('--dynamic-look')
const exitLook = process.argv.includes('--exit-look')
const invalid = process.argv.includes('--invalid-look')
const discard = process.argv.includes('--discard-look')
const interaction = process.argv.includes('--interaction')
const copy = process.argv.includes('--copy-look')
const trace = copy || glasses || atomic || existing || race || scope || interaction || discard || invalid || exitLook || dynamic || process.argv.includes('--trace')
const port = upstream ? 39610 : borrowing ? 39611 : references ? 39609 : copy ? 31247 : glasses ? 31225 : atomic ? 31248 : existing ? 31219 : race ? 31251 : scope ? 31245 : process.argv.includes('--shared-original') ? 31250 : interaction ? Number(process.env.CAST_PORT || 31257) : discard ? 31254 : invalid ? 31228 : exitLook ? 31253 : dynamic ? 31227 : trace ? 31233 : process.argv.includes('--sync-look') ? 31246 : selective ? 31232 : borrow ? 31218 : locations ? 31249 : derive ? 31220 : recoverLook ? 31241 : retryLook ? 31226 : mixed ? 31229 : quick ? 31207 : cross ? 31223 : process.argv.includes('--bring-look') ? 31221 : 31202
const lines = [quick ? '短发青年林渡跨过时间之门。' : '青年林渡跨过时间之门。', '老年林渡拄着手杖迎接年轻的自己。', '林渡转身。', '阿青从20到21岁，换职业、换装、短暂受伤，更换演员。']
const raw = lines.join('\n')
const identities = [{
  unit: 1, excerpt: '青年林渡', name: '林渡', attributes: { kind: 'person' }, reason: '同一人跨时相见',
  roles: [
    { name: '青年', traits: quick ? ['短发'] : [], scope: '穿越时', reason: '来自过去', unit: 1, excerpt: lines[0] },
    { name: '老年', scope: '迎接时', reason: '未来的自己', unit: 2, excerpt: lines[1], traits: ['手杖'] },
  ],
  role_questions: [{ unit: 3, excerpt: lines[2], reason: '转身者阶段不明' }],
}, { unit: 4, excerpt: '阿青', name: '阿青', attributes: { kind: 'person' }, reason: '连续经历' }]
const { api, studio, origin, device: newDevice, browser, output, cleanup } = await chapterDeliveryRuntime({
  prefix: 's05b-role-', port, apiPort: port + 100,
  env: { ...(provider && { CANVAS_BROWSER_ASSISTANT_PROVIDER: provider.url, STORY_ACCESS_TEST: '1' }), ...((atomic || race) && { LOOK_ANGLE_FIXTURE: '1' }), ...(dynamic && { CANVAS_TEST_ACTOR_HISTORY: '1', CANVAS_TEST_CONTEXT: '1' }), PORTRAIT_BROWSER_FIXTURE: '1', CHAPTER_IDENTITY_TEST: '1', CANVAS_BROWSER_ANALYSIS: JSON.stringify({ identities }) },
}).catch(error => { if (provider) provider.close(); throw error })
const tasks = []
const recorded = recordLookTrace(newDevice, output, trace)
const device = async options => {
  if (trace) return recorded.device(options)
  const page = await newDevice(options)
  if (selective) {
    const { appendFileSync } = await import('node:fs')
    const log = data => appendFileSync(output + '/browser.jsonl', JSON.stringify(data) + '\n')
    page.on('request', r => log(['request', r.url(), r.method(), r.postDataBuffer()?.toString('base64')]))
    page.on('response', r => tasks.push(r.body().then(b => log(['response', r.url(), r.status(), b.toString('base64')]))
      .catch(e => log(['error', r.url(), String(e)]))))
    page.on('requestfailed', r => log(['failed', r.url(), r.failure()]))
    page.on('console', m => log(['console', m.text()]))
    page.on('pageerror', e => log(['pageerror', e.stack]))
    const fetch = page.request.fetch.bind(page.request)
    page.request.fetch = async (url, options) => {
      log(['api', url, options])
      const response = await fetch(url, options)
      log(['result', url, response.status(), (await response.body()).toString('base64')])
      return response
    }
  }
  return page
}
async function prepareChapter(page, button, send, title) {
  await page.goto(origin + '/projects/canvas-project?tab=chapters')
  await button(/新建章节/).click()
  await page.getByRole('radio', { name: '已有章节内容' }).check()
  await page.getByRole('textbox', { name: '章节名称', exact: true }).fill(title)
  await page.getByRole('textbox', { name: '章节原文', exact: true }).fill(raw)
  await button('分析设置').click()
  await button('仅全文身份').click({ timeout: 5000 })
  await button('自动身份 2').waitFor({ timeout: 12000 })
  const created = page.waitForResponse(r => r.url().endsWith('/chapters') && r.request().method() === 'POST')
  await button('创建并继续').click()
  const response = await (await created).json()
  assert.ok(response.data, JSON.stringify(response))
  const chapter = response.data
  const saved = await send(studio + '/chapters/' + chapter.id)
  assert.equal(saved.understanding.identity_reading.identities[0].source, 'automatic')
  const [lin] = saved.understanding.identity_reading.identities
  const path = studio + '/chapters/' + chapter.id

  const people = studio + '/projects/canvas-project/story-identities'
  if (quick) {
    const { linkQuickRole } = await import('./quickCreate.mjs')
    await linkQuickRole({ people, path, send, lin })
  }
  const script = { objects: [{ id: 'n', name: '护士', origin: 'manual' }], scenes: [
    { id: 's1', location: '诊室', participants: [
      { id: 'p1', name: '护士', object_id: 'n' },
      { id: 'p2', name: '青年林渡', identity_id: lin.id, role_id: lin.roles[0].id },
      { id: 'p3', name: '阿青', identity_id: saved.understanding.identity_reading.identities[1].id },
      { id: 'p4', name: '林渡', identity_id: lin.id },
    ], items: [
      { id: 'i1', kind: 'action', text: quick ? '护士递水，青年林渡淋雨，手臂受伤，愤怒地挥手' : '护士递水', participant_ids: ['p1', 'p2', 'p3'] },
      ...(glasses ? [{ id: 'drop', kind: 'action', text: '护士摘下眼镜，眼镜落地摔碎', attributes: { objects: '眼镜' }, participant_ids: ['p1'] }] : []),
      { id: 'i2', kind: 'action', text: '护士离开', participant_ids: ['p1', 'p4'] },
    ] },
    { id: 's2', participants: [{ id: 'p5', name: '护士', object_id: 'n' }],
      items: [{ id: 'i3', kind: 'action', text: '护士回头', participant_ids: ['p5'] }] },
  ] }
  const adopted = await send(path, { structured_script: script }, 'PATCH')
  const confirmed = await send(path, { confirm_script_identities: adopted.structured_script.identity_basis.assignments.map(row => row.key) }, 'PATCH')
  assert.equal(confirmed.structured_script.identity_basis.status, 'confirmed')
  return { chapter, script, path, people, confirmed }
}

async function run() {
  const page = await device(interaction ? { hasTouch: true } : undefined)
  const controls = api + '/test/runtime-controls'
  const { send, headers } = storyboardRequests(page, controls)
  const button = name => page.getByRole('button', { name, exact: true })
  const otherChapter = discard || borrowing ? (await prepareChapter(page, button, send, '夜班交接')).chapter : null
  const { chapter, script, path, people, confirmed } = await prepareChapter(page, button, send, '初判短章')
  const calls = async () => (await send(api + '/test/runtime-controls')).analysis_calls.length
  const count = await calls()
  const url = origin + '/projects/canvas-project?tab=chapters&canvases=' + chapter.id
  await page.goto(url)
  await button('新建拍摄方案').click()
  const [createdPlan] = await Promise.all([
    page.waitForResponse(r => r.request().method() === 'PUT' && r.url().includes('/shooting-plans/')),
    button('保存方案').click(),
  ])
  assert.ok(createdPlan.ok())
  const role = crypto.randomUUID()
  const character = studio + '/entities/character'
  const usual = interaction && await send(studio + '/entities/actor', {
    id: crypto.randomUUID(), project_id: 'canvas-project', name: '张晨',
  })
  await send(character, { id: role, ...(usual && { default_actor_id: usual.id }), project_id: 'canvas-project', name: '护士', description: '急诊服' })
  const [plan] = await send(path + '/shooting-plans')
  const target = path + '/shooting-plans/' + plan.id
  const read = storyboardRequests(await device()).send
  const baseline = await read(target)
  if (borrowing) {
    const { checkBorrowDiscussion } = await import('./plan-borrow-discussion.mjs')
    return checkBorrowDiscussion({ page, button, send, read, studio, controls, path, target, baseline,
      otherChapter, received, create: createdPlan.request().postDataJSON() })
  }
  if (!quick) assert.deepEqual((await read(people)).items, [])
  if (glasses) {
    const { checkGlasses } = await import('./plan-glasses.mjs')
    return checkGlasses({ page, button, send, read, target, path, studio, origin, role, controls, output, device })
  }
  const original = await read(character + '/' + role)
  const writes = []
  page.on('request', r => {
    if (r.method() !== 'GET' && /generation|tasks|generate/.test(r.url())) writes.push(r.url())
  })
  if (quick) {
    const { checkQuickCreate } = await import('./quickCreate.mjs')
    return checkQuickCreate({ page, button, target, character, read, baseline, people, send, controls, output, writes, path, device })
  }
  const open = () => button(/选用制作角色.*#1 护士/).first().click({ timeout: 5000 })
  await open()
  const modal = page.getByRole('dialog').filter({ has: page.getByPlaceholder('搜索制作角色') })
  assert.match(await modal.innerText(), /手动剧本.*护士递水/)
  const searched = page.waitForResponse(r => new URL(r.url()).searchParams.get('q') === '护')
  await page.getByPlaceholder('搜索制作角色').fill('护')
  assert.ok((await searched).ok())
  await page.getByText('急诊服', { exact: true }).click()
  await modal.getByRole('radio').check()
  assert.ok(await button('本场选用').isEnabled())
  await page.screenshot({ path: output + '/search.png' })
  await modal.getByRole('button', { name: /取.*消/ }).click()
  assert.deepEqual(await read(target), baseline)
  await open()
  await page.getByText('急诊服', { exact: true }).click()
  const request = page.waitForResponse(r => r.url().endsWith('/shooting-plans/' + plan.id) && r.request().method() === 'PUT')
  await button('本场选用').click()
  const result = await request
  const detail = (await result.json()).data
  assert.deepEqual(await read(target), detail)
  const selected = row => row.production_objects.flatMap(o => o.uses).filter(u => u.character_id === role).map(u => u.participant_id)
  assert.deepEqual(selected(detail), ['p1', 'p1'])
  // 首次选用只允许本场这位参与者新增角色键和当时的名称，不得夹带演员或图片。
  const expected = structuredClone(baseline)
  expected.revision++
  for (const obj of expected.production_objects) for (const use of obj.uses) {
    if (use.scene_id === 's1' && use.participant_id === 'p1') {
      Object.assign(use, { character_id: role, character_name: '护士' })
    }
  }
  assert.deepEqual(detail, expected)
  assert.deepEqual((await read(people)).items, [])
  if (derive) {
    const { checkDerive } = await import('./plan-derive-look.mjs')
    return checkDerive({ page, send, read, studio, controls, target, detail, role, button, output, writes })
  }
  if (existing) {
    const { checkExisting } = await import('./plan-existing-look.mjs')
    return checkExisting({ page, send, read, studio, controls, target, detail, role, button, output, writes })
  }
  if (mixed) {
    const { checkMixedActors } = await import('./plan-mixed-actors.mjs')
    return checkMixedActors({ upstream: upstream && { path, script, people }, received: references && received, page, send, read, studio, controls, target, detail, role, button, output, writes })
  }
  if (discard || exitLook || retryLook || process.argv.includes('--prepare-look')) {
    const { checkPrepareLook } = await import('./plan-prepare-look.mjs')
    return checkPrepareLook({ script, otherChapter, device, assignment: result.request().postDataJSON(), page, read, send, controls, target, detail, role, button, output, writes, character, original, studio })
  }
  if (borrow) {
    const { checkBorrow } = await import('./plan-borrow-photo.mjs')
    return checkBorrow({ scope, api, page, send, read, studio, controls, target, detail, role, button, output, writes })
  }
  if (interaction || invalid || dynamic || locations || process.argv.includes('--look-photo')) {
    const { checkLookPhoto } = await import('./plan-look-photo.mjs')
    return checkLookPhoto({ script, device, page, send, read, studio, controls, target, detail, role, button, output, writes })
  }
  const identity = await send(people, {
    request_id: crypto.randomUUID(), expected_revision: 0,
    attributes: { display_name: '阿青', identification: '同名无关人员', kind: 'person' },
  })
  const relation = studio + '/projects/canvas-project/story-relations/' + identity.id
  const snapshot = () => Promise.all([people, relation, path, character + '/' + role].map(readUrl => read(readUrl)))
  const before = await snapshot()
  const requestBody = result.request().postDataJSON()
  const { scene_character, ...base } = requestBody
  let current = detail
  const reject = async patch => {
    const response = await page.request.put(target, { headers: headers(), data: {
      ...base, revision: current.revision, scene_character: { ...scene_character, ...patch },
    } })
    assert.equal(response.status(), 422, await response.text())
    assert.deepEqual(await read(target), current)
  }
  const other = crypto.randomUUID()
  const foreign = crypto.randomUUID()
  await send(studio + '/projects', { id: other, name: '另一项目', style: '真人都市' })
  await send(character, { id: foreign, project_id: other, name: '护士' })
  await reject({ character_id: foreign })
  await reject({ participant_id: 'p4', item_id: 'i2' })
  await reject({ item_id: 'removed' })
  await reject({ scene_id: 's2' })
  for (const participant_id of ['p2', 'p3']) {
    current = await send(target, { ...base, revision: current.revision,
      scene_character: { ...scene_character, participant_id } }, 'PUT')
    assert.deepEqual(await read(target), current)
  }
  assert.deepEqual(selected(current).sort(), ['p1', 'p1', 'p2', 'p3'])
  current = await send(target, { ...base, revision: current.revision,
    arrangement: { scene_id: 's1', participant_id: 'p1', item_id: 'i1', position: '门前', state: '', separate: false },
  }, 'PUT')
  assert.deepEqual(selected(current).sort(), ['p1', 'p1', 'p2', 'p3'])
  current = await send(target, { ...base, revision: current.revision, object_decision: {
    scene_id: 's2', object_ids: ['script:n'], choice: { method: 'exclude' },
  } }, 'PUT')
  await reject({ scene_id: 's2', participant_id: 'p5', item_id: 'i3' })
  assert.deepEqual(await snapshot(), before)
  assert.deepEqual(await read(character + '/' + role), original)
  assert.deepEqual(current.structured_script, confirmed.structured_script)
  const next = await device({ viewport: { width: 390, height: 844 } })
  await next.goto(url)
  await next.getByRole('button', { name: plan.name, exact: true }).click()
  const chosen = next.getByText('本场制作角色 · 护士', { exact: true })
  await chosen.first().waitFor()
  assert.equal(await chosen.count(), 4)
  await chosen.first().scrollIntoViewIfNeeded()
  await next.screenshot({ path: output + '/reopened.png' })
  assert.deepEqual(await read(target), current)
  assert.deepEqual(writes, [])
  assert.equal(await calls(), count)
  console.log({ chapter: chapter.id, role, revision: current.revision, selected: selected(current) })
  console.log(plan.id, detail.revision, output)
}
try { await run() } catch (error) {
  if (trace) recorded.log(['exception', error.stack])
  console.error(error)
  throw error
} finally {
  try {
    if (interaction || discard || invalid || exitLook || dynamic || borrow || locations || derive || cross || quick || mixed || retryLook || recoverLook) {
      const response = await fetch(api + '/test/runtime-controls')
      const { writeFileSync } = await import('node:fs')
      writeFileSync(output + '/controls.json', await response.text())
    }
  } finally {
    try {
      // 画布事件流需要先断开，才能等待所有响应记录落盘。
      if (dynamic) await browser.close()
      await Promise.all(trace ? recorded.tasks : tasks)
    } finally { if (provider) provider.close(); await cleanup() }
  }
}
