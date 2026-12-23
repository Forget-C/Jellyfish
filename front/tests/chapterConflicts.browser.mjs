import { raceChapterWrites } from './chapterWriteGate.mjs'
import assert from 'node:assert/strict'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

const { api, studio, origin, device, browser, cleanup } = await chapterDeliveryRuntime({
  prefix: 'chapter-conflicts-', port: 15145, apiPort: 18145, env: { CHAPTER_IDENTITY_TEST: '1', CANVAS_BROWSER_ANALYSIS: JSON.stringify({ classifications: [
    { excerpt: '林渡走来，他坐下。', category: '剧情正文', keep: ['故事身份'],
      mentions: [{ excerpt: '林渡', kind: '姓名', name: '林渡' }],
      references: [{ excerpt: '他', role: '动作主体', targets: [1], certainty: '已确定',
        evidence: ['林渡走来'], reason: '动作延续' }] },
  ] }) },
})
try {
  const context = await browser.newContext()
  await context.addInitScript(() => { window.__ENV = { BACKEND_URL: location.origin } })
  const page = await context.newPage()
  page.setDefaultTimeout(15000)
  const other = await device({ viewport: { width: 1440, height: 900 } })
  const url = origin + '/projects/canvas-project?tab=chapters'
  const button = (name, p = page) => p.getByRole('button', { name, exact: true })
  const raw = page.getByRole('textbox', { name: '章节原文', exact: true })
  let endpoint = studio + '/chapters/conflict'
  const send = async (path = '', method = 'GET', data) => {
    const response = await other.request.fetch(endpoint + path, { method, data })
    assert.ok(response.ok(), await response.text())
    return (await response.json()).data
  }
  const create = await other.request.post(studio + '/chapters', { data: {
    id: 'conflict', index: 98, project_id: 'canvas-project', title: '早晨', raw_text: '林渡走来，他坐下。',
  } })
  assert.ok(create.ok(), await create.text())
  const projects = studio + '/projects'
  const project = await other.request.post(projects, { data: { id: 'gone', name: '暂存', style: '真人都市' } })
  assert.ok(project.ok(), await project.text())
  await page.goto(origin + '/projects/gone?tab=chapters')
  await button(/新建章节/).click()
  await page.getByRole('textbox', { name: '章节名称', exact: true }).fill('早晨')
  await raw.fill('暂留原稿。')
  const deleted = await other.request.delete(projects + '/gone')
  assert.ok(deleted.ok(), await deleted.text())
  await button('创建并继续').click()
  await page.getByText('原项目不可用，请复制本机输入后返回项目列表。').waitFor({ timeout: 4000 })
  assert.equal(await raw.inputValue(), '暂留原稿。')
  assert.equal((await send()).raw_text, '林渡走来，他坐下。')
  const projectAccess = async allowed => {
    const response = await page.request.post(api + '/test/runtime-controls', { data: {
      subject: ['default', 'artist'], denied_projects: allowed ? [] : ['canvas-project'],
    } })
    assert.ok(response.ok())
  }
  await projectAccess(true)
  await page.goto(url)
  await button(/早晨 · 编辑章节/).click()
  await raw.fill('本地手稿。')
  await page.getByText(/已暂存到本浏览器/).waitFor()
  const check = async (label, original, target = page) => {
    const before = await send('/history')
    await target.getByText('正式章节已更新', { exact: true }).first().waitFor()
    await target.getByText('他处已更新 · 待核对', { exact: true }).waitFor({ timeout: 3000 })
    const toggle = target.getByText('查看差异', { exact: true })
    await toggle.click()
    const basis = target.getByText(label + ' · 原依据', { exact: true })
    await basis.click()
    if (original) assert.ok((await basis.locator('..').innerText()).includes(original))
    await toggle.click()
    assert.equal(await target.getByRole('textbox', { name: '章节原文', exact: true }).inputValue(), '本地手稿。')
    assert.deepEqual(await send('/history'), before)
  }
  // 两台设备分别暂存。核对期间对端把正式内容改回原依据，不再要求重复取舍。
  await other.goto(url)
  await button(/早晨 · 编辑章节/, other).click()
  const remoteTitle = other.getByRole('textbox', { name: '章节名称', exact: true })
  const originalBasis = (await send()).basis_version
  await remoteTitle.fill('暂存晨景')
  await other.getByText(/已暂存到本浏览器/).waitFor()
  await other.reload()
  assert.equal(await remoteTitle.inputValue(), '暂存晨景')
  assert.equal(await raw.inputValue(), '本地手稿。')
  assert.equal((await send()).title, '早晨')
  const saveRemote = async () => {
    const saved = other.waitForResponse(r => r.request().method() === 'PATCH')
    await button('保存', other).click()
    assert.equal((await saved).status(), 200)
    await other.getByText('已保存', { exact: true }).first().waitFor()
  }
  await saveRemote()
  await button('保存').click()
  await check('章节名称', '早晨')
  await projectAccess(false)
  const denied = page.waitForResponse(r => r.url().endsWith('/chapters/conflict') && r.request().method() === 'GET')
  await button('保留本地修改').click()
  assert.equal((await denied).status(), 403)
  await projectAccess(true)
  await page.reload()
  await check('章节名称', '早晨')
  await remoteTitle.fill('早晨')
  await saveRemote()
  assert.equal((await send()).basis_version, originalBasis)
  const history = await send('/history')
  await button('保留本地修改').click()
  await button('保留本地修改').waitFor({ state: 'hidden', timeout: 3000 })
  assert.equal(await raw.inputValue(), '本地手稿。')
  assert.deepEqual(await send('/history'), history)
  await other.goto('about:blank')
  for (const [label, change, original] of [
    ['章节名称', { title: '夜景' }, '早晨'],
    ['精简内容', { condensed_text: '走来。' }],
    ['补充解释', { source_explanations: [{ id: 'note', text: '不揭示身份', source_version: '' }] }],
    ['章节原文', { raw_text: '林渡独坐。' }, '林渡走来，他坐下。'],
  ]) {
    const current = await send()
    await send('', 'PATCH', { expected_basis_version: current.basis_version, ...change })
    const before = await send('/history')
    await button('保存').click()
    await check(label, original)
    await page.reload()
    await check(label, original)
    assert.deepEqual(await send('/history'), before)
    await button('保留本地修改').click()
  }
  await button('保存').click()
  await page.getByText('已保存', { exact: true }).first().waitFor()
  assert.equal((await send()).raw_text, '本地手稿。')
  // 正式稿和本机稿恰好改成相同文字时，仍须核对原依据。
  await raw.fill('共同修改。')
  await send('', 'PATCH', { expected_basis_version: (await send()).basis_version, raw_text: '共同修改。' })
  for (let i = 0; i < 2; i++) {
    await page.reload()
    await page.getByText('他处已更新 · 待核对', { exact: true }).waitFor({ timeout: 5000 })
    await page.getByText('查看差异', { exact: true }).click()
    await page.getByText('章节原文 · 原依据', { exact: true }).click()
  }
  await button('保留本地修改').click()
  for (const manual of [false, true]) {
    const id = manual ? 'visitor' : 'reading'
    const title = manual ? '访客' : '来客'
    const text = manual ? '林渡是客人。' : '林渡走来，他坐下。'
    endpoint = studio + '/chapters/' + id
    const created = await other.request.post(studio + '/chapters', { data: {
      id, index: manual ? 100 : 99, project_id: 'canvas-project', title, raw_text: text,
      source_identities: manual ? [
        { id: 'a', name: '林渡', start: 0, end: 2, excerpt: '林渡', source: 'manual', mentioned_only: false },
        { id: 'b', name: '客人', start: 3, end: 5, excerpt: '客人', source: 'manual', mentioned_only: true },
      ] : [],
    } })
    assert.ok(created.ok(), await created.text())
    for (const target of [page, other]) {
      await target.goto(url)
      await button(new RegExp(title + ' · 编辑章节'), target).click()
      assert.equal(await target.getByRole('textbox', { name: '章节原文', exact: true }).inputValue(), text)
      if (target === page) await raw.fill('本地手稿。')
    }
    if (manual) {
      const change = { source: 'a', target: 'b', reason: '确认是同一位访客' }
      const current = await send()
      const { confirmation } = await send('/identity-preview', 'POST', { identity_changes: [change] })
      await send('', 'PATCH', { expected_basis_version: current.basis_version, identity_changes: [{ ...change, confirmation }] })
      assert.equal((await send()).manual_decisions[0].reason, '确认是同一位访客')
    } else {
      await button('分析原文', other).click()
      await other.getByText('待核对 0', { exact: true }).waitFor()
      assert.equal((await send()).understanding.references[0].reason, '动作延续')
      assert.equal((await (await other.request.get(api + '/test/runtime-controls')).json()).analysis_calls.length, 1)
    }
    const label = manual ? '人工决定' : '原文理解'
    const before = await send('/history')
    await button('保存').click()
    await check(label)
    await page.reload()
    await check(label)
    assert.deepEqual(await send('/history'), before)
    await button('放弃本地修改并使用最新内容').click()
    await button('保留本地修改').waitFor({ state: 'hidden' })
    assert.equal(await raw.inputValue(), text)
  }
  // 先保存同一别名，再用相同摘录合并身份，让正式依据只改变人工决定。
  endpoint = studio + '/chapters/decision'
  const primary = { id: 'lin', start: 0, end: 2, excerpt: '林渡', source: 'manual', name: '林渡', mentioned_only: false }
  const quote = { start: 3, end: 5, excerpt: '阿林' }
  const alias = { ...primary, ...quote, id: 'alias', name: '阿林' }
  const initial = await other.request.post(studio + '/chapters', { data: {
    id: 'decision', project_id: 'canvas-project', index: 101, title: '相逢', raw_text: '林渡。阿林。渡口。',
    source_identities: [{ ...primary, aliases: [quote] }],
  } })
  assert.ok(initial.ok(), await initial.text())
  await page.goto(url)
  await button(/相逢 · 编辑章节/).click()
  const split = async () => {
    await button('拆分身份').click()
    await page.getByRole('checkbox', { name: /阿林/ }).check()
    await page.getByRole('textbox', { name: '调整理由' }).fill('阿林另有其人')
    await button('预览影响').click()
    await button('确认到草稿').click()
    await button('撤销调整').waitFor()
  }
  await button('故事理解').click()
  await button('故事身份').click()
  await split()
  const writer = await device()
  await writer.goto(url)
  await button(/相逢 · 编辑章节/, writer).click()
  await writer.getByRole('textbox', { name: '章节原文', exact: true }).fill('本地手稿。')
  await writer.getByText(/已暂存到本浏览器/).waitFor()
  const previous = await send()
  const changes = { source_identities: [primary, alias], identity_changes: [{ source: 'alias', target: 'lin', reason: '同一人' }] }
  const decision = await send('/identity-preview', 'POST', changes)
  changes.identity_changes[0].confirmation = decision.confirmation
  const saveDecision = () => send('', 'PATCH', { ...changes, expected_basis_version: previous.basis_version })
  if (process.env.CANVAS_BROWSER_DATABASE_URL) {
    const [, conflict] = await raceChapterWrites('decision', saveDecision, async () => {
      const pending = page.waitForResponse(r => r.request().method() === 'PATCH')
      await button('保存').click()
      return pending
    })
    assert.equal(conflict.status(), 409)
  } else await saveDecision()
  const records = await send('/history')
  assert.equal(records.length, 2)
  assert.equal(records[0].manual_decisions[0].reason, '同一人')
  assert.deepEqual(records[1].manual_decisions, [])
  const content = ({ id, saved_at, manual_decisions, decided_by, ...rest }) => rest
  assert.deepEqual(content(records[0]), content(records[1]))
  await button('保存', writer).click()
  await check('人工决定', undefined, writer)
  await writer.reload()
  await check('人工决定', undefined, writer)
  assert.deepEqual(await send('/history'), records)
  await writer.close()
  if (!process.env.CANVAS_BROWSER_DATABASE_URL) await button('保存').click()
  for (const refresh of [false, true]) {
    if (refresh) await page.reload()
    const toggle = page.getByText('查看差异', { exact: true })
    await toggle.click()
    const compare = (label, side) => page.getByRole('region', { name: label, exact: true })
      .getByRole('textbox', { name: side, exact: true }).textContent({ timeout: 3000 })
    assert.match(await compare('人工决定', '本地'), /阿林另有其人/)
    assert.match(await compare('人工决定', '最新'), /同一人/)
    assert.match(await compare('故事身份', '本地'), /"source": "manual"/)
    assert.match(await compare('故事身份', '最新'), /阿林/)
    assert.equal(JSON.parse(await compare('故事身份', '本地')).length, 2)
    assert.equal(JSON.parse(await compare('故事身份', '最新')).length, 1)
    await toggle.click()
    assert.deepEqual(await send('/history'), records)
  }
  // 核对期间他处再次修改，旧核对不能直接切换依据。
  const title = page.getByRole('textbox', { name: '章节名称', exact: true })
  await title.fill('本地相逢')
  await send('', 'PATCH', { expected_basis_version: (await send()).basis_version, condensed_text: '渡口相逢' })
  await button('保留本地修改').click()
  await page.getByText('查看差异', { exact: true }).click({ timeout: 3000 })
  await page.getByText('精简内容 · 原依据', { exact: true }).waitFor({ timeout: 3000 })
  await button('放弃待保存调整并保留其他修改').click()
  await button('保留本地修改').waitFor({ state: 'hidden' })
  assert.equal(await title.inputValue(), '本地相逢')
  assert.equal((await send()).manual_decisions[0].reason, '同一人')
  await button('故事理解').click()
  await button('故事身份').click()
  await split()
  // 后端已保存拆分，原窗口尚未收到成功回执。另一窗口接管并继续修改。
  const next = await context.newPage()
  await next.goto(page.url())
  await button('接管编辑', next).waitFor()
  const received = Promise.withResolvers()
  const release = Promise.withResolvers()
  await page.route('**/chapters/decision', async route => {
    if (route.request().method() !== 'PATCH') return route.continue()
    const response = await route.fetch()
    received.resolve({ response, body: route.request().postDataJSON() })
    await release.promise
    await route.fulfill({ response })
  })
  const late = page.waitForResponse(response => response.request().method() === 'PATCH')
  const sent = page.waitForRequest(request => request.method() === 'PATCH')
  await button('保存').click()
  await sent
  const { response, body } = await received.promise
  const nextTitle = next.getByRole('textbox', { name: '章节名称', exact: true })
  try {
    assert.ok(response.ok(), await response.text())
    await button('接管编辑', next).click()
    await button('接管编辑').waitFor()
    await nextTitle.fill('接管后继续')
    assert.ok(await button('保存').isDisabled())
    assert.equal(await button('撤销调整').count(), 0)
  } finally { release.resolve() }
  assert.ok((await late).ok())
  const after = await send('/history')
  assert.equal(after.length, records.length + 2)
  const committed = (await response.json()).data
  assert.equal(committed.manual_decisions.at(-1).reason, '阿林另有其人')
  assert.deepEqual(await send('/receipts/' + body.request_id), committed)
  assert.deepEqual(await send('', 'PATCH', body), committed)
  const mismatch = await other.request.patch(endpoint, { data: { ...body, title: '同标识不同内容' } })
  assert.equal(mismatch.status(), 409)
  assert.deepEqual(await send('/history'), after)
  await next.reload()
  assert.equal(await nextTitle.inputValue(), '接管后继续')
  await button('保存', next).click()
  await next.getByText('章节已保存').waitFor()
  await next.reload()
  assert.equal(await nextTitle.inputValue(), '接管后继续')
  const final = await send()
  assert.equal(final.raw_text, previous.raw_text)
  assert.deepEqual(final.manual_decisions, committed.manual_decisions)
  assert.deepEqual(final.source_identities, committed.source_identities)
  assert.deepEqual((await send('/history')).slice(1), after)
} finally {
  await cleanup()
}
