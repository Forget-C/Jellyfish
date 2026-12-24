import { createChapter, enterUnderstanding } from './chapter-entry.mjs'
import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const fourEntries = process.argv.includes('--four-entries')
if (fourEntries) await verify('误认')
else {
  for (const entry of [0, 1]) await verify('误认', true, entry)

  for (const stance of ['误认', '相信']) {
    await verify(stance)
  }

  await verify('误认', true)
}

async function verify(stance, later = false, entry = 2) {
  const draft = entry !== 2
  const believed = stance === '相信'
  const proof = '2024年1月1日眼镜归林渡所有。'
  const view = '2024年1月1日阿旧' + stance + '林渡拥有眼镜。'
  const raw = view + (believed || later ? proof : '')
  const candidate = raw + '\n废弃片段：他归还眼镜。'
  const identities = ['林渡', '眼镜', '阿旧'].map((name, index) => ({
    unit: 1, name, excerpt: ['林渡拥有','拥有眼镜','阿旧' + stance][index], attributes: { kind: index === 1 ? 'object' : 'person' }, reason: '直接出现',
  }))
  const references = identities.map(({ name }, index) => ({
    excerpt: name, occurrence: 1, role: '行动者', targets: [index], certainty: '已确定', reason: '原名', evidence: [identities[index].excerpt],
  }))
  if (believed || later) references.push(...references.slice(0, 2).map(row => ({ ...row, occurrence: 2 })))
  const quote = excerpt => ({ start: raw.indexOf(excerpt), excerpt })
  const when = '2024年1月1日'
  const events = [{
    ...quote(view), action: stance, nature: '实际发生', layer: '现实', story_time: when, audience: '可见',
    participants: identities.map(({ name }, identity_id) => ({
      ...quote(name), identity_id, role: ['认知中的物主', '认知中的物件', '认知者'][identity_id],
    })),
    cognition: { ...quote('林渡拥有眼镜'), stance, when, scope: '现实', basis: quote(stance) },
  }]
  const relations = [{ ...quote(believed || later ? proof : raw), source: 0, target: 1, code: 'owns', scope: '现实', period: { change: 'observed', when } }]
  const { api, studio, origin, device, browser, cleanup } = await chapterDeliveryRuntime({
    prefix: 'chapter-ownership-', port: 15332, apiPort: 18332,
    env: { CHAPTER_IDENTITY_TEST: '1', JELLYFISH_SOURCE_AGENT: '1', CANVAS_TEST_CONTEXT: '1',
      CANVAS_TEST_SOURCE_REVIEW: JSON.stringify({ idea: { candidate } }),
      CANVAS_BROWSER_ANALYSIS: JSON.stringify({ identities: later && !draft ? identities.slice(1) : identities }),
      CANVAS_BROWSER_CLASSIFICATIONS: JSON.stringify({ classifications: [{ excerpt: raw, category: '剧情正文' }] }),
      CANVAS_BROWSER_REFERENCES: JSON.stringify(references), CANVAS_BROWSER_FACTS: JSON.stringify(later ? { relations } : { events }),
      CANVAS_BROWSER_RECHECK_FACTS: JSON.stringify(later ? { events, relations } : { relations }),
      ...(fourEntries && { CANVAS_BROWSER_OUTLINE: JSON.stringify({
        summary: '阿旧误认林渡拥有眼镜。', events: [1],
        views: [{ event: 1, field: 'cognition', value: '误认', when, wording: '阿旧误认' }],
      }) }),
      CANVAS_BROWSER_OWNER_REVIEW: JSON.stringify({ findings: [
        { claim: relations[0], kind: '客观归属', reason: '叙述者明确确认同日归属', counter: [] },
      ] }),
    },
  })
  try {
    const page = await device()
    const controls = api + '/test/runtime-controls'
    const { send } = storyboardRequests(page, controls)
    const button = name => page.getByRole('button', { name, exact: true })
    const field = name => page.getByRole('textbox', { name, exact: true })
    const url = origin + '/projects/canvas-project?tab=chapters'
    let { id, open: edit } = await enterUnderstanding({ page, url, index: entry, title: '归属', raw, candidate })
    const read = () => send(studio + '/chapters/' + id)
    const open = async () => {
      await edit()
      await button('故事理解').click()
    }
    const analyze = async name => {
      if (!await button(name).isVisible()) await button('分析设置').click()
      const receipt = page.waitForResponse(r => r.url().endsWith('/analysis/tasks'))
      await button(name).click()
      const task = (await (await receipt).json()).data.task_id
      await button('取消分析').waitFor({ state: 'hidden' })
      const result = await send(api + '/api/v1/film/tasks/' + task + '/result')
      assert.equal(result.status, 'succeeded', JSON.stringify(result))
      return result.result
    }
    await button('内容分类').click()
    await analyze('仅内容分类')
    await button('故事身份').click()
    const people = (await analyze('仅全文身份')).identity_reading.identities
    await button('自动身份 ' + people.length).first().waitFor()
    if (later && !draft) {
      const start = raw.indexOf('林渡')
      await send(studio + '/chapters/' + id, { source_identities: [
        { id: 'lin', name: '林渡', start, end: start + 2, excerpt: '林渡', source: 'manual',
          attributes: { kind: 'person' }, mentioned_only: false },
      ] }, 'PATCH')
      await open()
      await button('故事身份').click()
    }
    await analyze('逐处指代')
    const history = () => send(studio + '/chapters/' + id + '/history')
    const initial = draft ? undefined : await history()
    const thought = await analyze('分析剧情事实')
    if (!draft) assert.deepEqual(await history(), initial)
    if (later) {
      await button('剧情事实').click()
      const group = page.getByRole('region', { name: '对象关系' })
      assert.equal(thought.relations[0].pending_review, undefined)
      await group.getByText('处理判断', { exact: true }).click()
      await group.getByLabel('决定理由').fill('以同日归属为准')
      await button('采用本章决定').click()
      if (draft) id = await createChapter(page, !entry)
      else {
        await button('保存').click()
        await page.getByText('章节已保存').waitFor()
      }
      const before = await read()
      await open()
      if (draft) {
        assert.equal(before.manual_decisions[0].reason, '以同日归属为准')
        const [record] = await history()
        await analyze('分析剧情事实')
        const after = await read()
        assert.deepEqual(after.manual_decisions, before.manual_decisions)
        assert.equal(after.understanding.relations[0].review_reason, 'mistaken_ownership')
        assert.equal(after.understanding.relations[0].pending_review, true)
        assert.deepEqual(after.understanding.relations[0].decision, before.understanding.relations[0].decision)
        await button('剧情事实').click()
        await group.getByText('与误认冲突').waitFor()
        await group.getByText(/人工决定.*以同日归属为准/).waitFor()
        assert.deepEqual(await history(), [record])
        return
      }
      await button('故事身份').click()
      await field('章节原文').fill(raw + '补记。')
      await field('章节原文').fill(raw)
      await field('章节原文').fill(raw)
      await field('故事身份名称').fill('林工程师')
      await button('保存').click()
      await page.getByText('章节已保存').waitFor()
      const renamed = await read()
      assert.equal(renamed.source_identities[0].name, '林工程师')
      assert.deepEqual(renamed.understanding.relations, before.understanding.relations)
      await open()
      await analyze('分析剧情事实')
      const after = await read()
      assert.deepEqual(after.manual_decisions, before.manual_decisions)
      assert.equal(after.understanding.relations.length, 1)
      const [row] = after.understanding.relations
      assert.deepEqual(row.decision, { action: '确认当前判断', reason: '以同日归属为准' })
      assert.equal(row.pending_review, true)
      assert.equal(row.review_reason, 'mistaken_ownership')
      await button('剧情事实').click()
      const records = await history()
      assert.deepEqual(records[0].understanding, renamed.understanding)
      assert.deepEqual(records[1].understanding, before.understanding)
      await group.getByText('与误认冲突').waitFor()
      await button('故事身份').click()
      await group.getByText('林工程师 · 拥有 · 眼镜').waitFor()
      await group.getByRole('button', { name: '核对关系' }).click()
      const pending = page.getByRole('region', { name: '当前疑问' })
      assert.match(await pending.innerText(), /林工程师.*拥有.*眼镜/)
      assert.match(await pending.innerText(), /人工决定.*以同日归属为准/)
      assert.match(await pending.innerText(), /暂停原判自动使用/)
      assert.equal(await pending.getByText('处理判断', { exact: true }).count(), 0)
      const repeated = await page.request.patch(studio + '/chapters/' + id, { data: {
        expected_basis_version: after.basis_version, request_id: crypto.randomUUID(),
        relation_decisions: [{ action: '确认当前判断', reason: '再次保留', evidence: [row] }],
      } })
      assert.equal(repeated.status(), 409)
      assert.deepEqual(await read(), after)
      await button('剧情事实').click()
      await button('核对此事件的关系').click()
      assert.deepEqual((await read()).understanding.relations, [row])
      await send(studio + '/chapters/' + id, { title: '他处已核对归属' }, 'PATCH')
      await button('撤销分析结果').click()
      await page.getByText('他处已更新 · 待核对').waitFor()
      await page.getByText('查看差异', { exact: true }).click()
      await page.getByText('他处已核对归属', { exact: true }).first().waitFor()
      await button('放弃本地修改并使用最新内容').click()
      assert.deepEqual((await read()).understanding.relations, [row])
      return
    }
    assert.equal(thought.goal.complete, false)
    if (!believed) assert.equal(thought.stages[0].questions[0].need, '核实真实归属')
    assert.equal((await read()).understanding.relations?.length ?? 0, 0)
    const facts = await analyze('分析剧情事实')
    assert.equal(facts.goal.complete, false) // 本轮只提交关系，另句未重交。
    const [record] = facts.relations
    assert.deepEqual([record.source, record.target], people.slice(0, 2).map(item => item.id))
    assert.deepEqual((await read()).understanding.relations, facts.relations)
    assert.deepEqual((await analyze('分析剧情事实')).relations, facts.relations)
    await button('剧情事实').click()
    assert.equal(await page.getByText('本次目标未完成，可补查缺口', { exact: true }).count(), 1)
    if (believed) {
      await page.getByText(/客观归属.*叙述者明确确认同日归属/).waitFor()
      assert.equal(await button('核对关系').count(), 0)
    }
    if (fourEntries) await analyze('生成大纲')
    await button('保存').and(page.locator(':enabled')).click()
    await page.getByText('章节已保存').waitFor()
    if (!believed) await send(api + '/api/v1/llm/model-settings', { default_text_model_id: null }, 'PUT')
    await open()
    if (!believed) await page.getByText('请设置默认文本模型', { exact: true }).first().waitFor()
    await button('故事身份').click()
    assert.deepEqual((await read()).understanding.relations, facts.relations)
    const group = page.getByRole('region', { name: '对象关系' })
    const { understanding } = await read()
    if (believed) {
      assert.equal(understanding.events[0].cognition.stance, '相信')
      assert.equal(understanding.relations.length, 1)
      assert.equal(record.pending_review, undefined)
      assert.equal(record.excerpt, proof)
      assert.equal(facts.stages[0].ownership_reviews[0].adopted, true)
      const previous = await history()
      await button('剧情事实').click()
      await page.getByText('处理认知', { exact: true }).click()
      await page.getByLabel('处理方式').selectOption('纠正理解')
      await field('决定理由').fill('只说明阿旧相信，保留动机疑问')
      await button('采用本章决定').click()
      await open()
      await button('剧情事实').click()
      await button('撤回待保存决定').waitFor()
      assert.deepEqual(await history(), previous)
      const endpoint = studio + '/chapters/' + id
      const subject = async (user, denied_actions = []) => {
        assert.ok((await page.request.post(api + '/test/runtime-controls', { data: { subject: ['default', user], denied_actions } })).ok())
      }
      const saving = () => page.waitForResponse(r => r.request().method() === 'PATCH' && r.url().endsWith('/chapters/' + id))
      await subject('admin', ['update'])
      const denied = saving()
      await button('保存').click()
      assert.equal((await denied).status(), 403)
      assert.deepEqual(await history(), previous)
      await subject('admin')
      await button('核实保存结果').click()
      const original = (await denied).request().postDataJSON()
      const [change] = original.relation_decisions
      for (const [changes, status] of [
        [[{ ...change, action: '分期保留' }], 422],
        [[{ ...change, subject: 'statement' }], 409],
        [[{ ...change, evidence: [{ ...change.evidence[0], action: '否认' }] }], 409],
        [[change, change], 409],
      ]) {
        const invalid = await page.request.patch(endpoint, { data: { ...original, relation_decisions: changes } })
        assert.equal(invalid.status(), status)
      }
      assert.deepEqual(await history(), previous)
      // 不同受控主体、两个浏览器存储区，针对同一认知另作判断。
      await subject('other')
      const context = await browser.newContext()
      context.setDefaultTimeout(15000)
      await context.addInitScript(() => { window.__ENV = { BACKEND_URL: location.origin } })
      const other = await context.newPage()
      const control = (tab, name) => tab.getByRole('button', { name, exact: true })
      await other.goto(url + '&edit=' + id)
      await control(other, '故事理解').click()
      await control(other, '剧情事实').click()
      await other.getByText('处理认知', { exact: true }).click()
      await other.getByLabel('决定理由').fill('异端确认阿旧相信')
      await control(other, '采用本章决定').click()
      const title = other.getByRole('textbox', { name: '章节名称', exact: true })
      await title.fill('保留本机标题')
      await subject('admin')
      const accepted = saving()
      await button('保存').click()
      const response = await accepted
      assert.ok(response.ok())
      await page.getByText('章节已保存').waitFor()
      const request = response.request().postDataJSON()
      assert.ok((await page.request.patch(endpoint, { data: request })).ok())
      await subject('reader')
      assert.equal((await page.request.patch(endpoint, { data: request })).status(), 403)
      await subject('admin')
      const [latest, ...older] = await history()
      assert.deepEqual(older, previous)
      assert.equal(latest.raw_text, raw)
      assert.deepEqual(latest.understanding.relations, understanding.relations)
      assert.deepEqual(latest.understanding.events[0].cognition, understanding.events[0].cognition)
      assert.deepEqual(latest.understanding.events[0].judgments.cognition, {
        action: '纠正理解', reason: '只说明阿旧相信，保留动机疑问', pending_review: true,
      })
      assert.deepEqual(latest.manual_decisions.at(-1).evidence, [understanding.events[0]])
      await open()
      await button('剧情事实').click()
      await page.getByText(/人工决定.*纠正理解.*只说明阿旧相信/).waitFor()
      assert.deepEqual((await read()).understanding, latest.understanding)
      assert.equal(latest.decided_by, 'admin')
      await subject('other', ['update'])
      const revoked = other.waitForResponse(r => r.request().method() === 'PATCH' && r.url().endsWith('/chapters/' + id))
      await control(other, '保存').click()
      assert.equal((await revoked).status(), 403)
      await other.getByText('无权访问此章节').first().waitFor()
      assert.equal(await title.inputValue(), '保留本机标题')
      assert.deepEqual(await history(), [latest, ...older])
      await subject('other')
      await control(other, '核实保存结果').click()
      const rejected = other.waitForResponse(r => r.request().method() === 'PATCH' && r.url().endsWith('/chapters/' + id))
      await control(other, '保存').click()
      assert.equal((await rejected).status(), 409)
      await other.getByText('查看差异', { exact: true }).click()
      const compare = side => other.getByRole('region', { name: '人工决定', exact: true })
        .getByRole('textbox', { name: side, exact: true }).textContent()
      assert.match(await compare('本地'), /异端确认阿旧相信/)
      assert.match(await compare('最新'), /只说明阿旧相信/)
      await control(other, '放弃待保存调整并保留其他修改').click({ timeout: 3000 })
      await control(other, '撤回全部待保存事实决定').waitFor({ state: 'hidden' })
      assert.equal(await title.inputValue(), '保留本机标题')
      await control(other, '保存').click()
      await other.getByText('章节已保存').waitFor()
      assert.deepEqual((await read()).manual_decisions, latest.manual_decisions)
      await other.reload()
      await control(other, '故事理解').click()
      await control(other, '剧情事实').click()
      const next = await context.newPage()
      await next.goto(other.url())
      await control(next, '接管编辑').waitFor()
      const records = await history()
      await other.getByText('处理判断', { exact: true }).click()
      await other.getByLabel('决定理由').fill('同日明示归属')
      await control(other, '采用本章决定').click()
      await other.getByText('处理事件', { exact: true }).click()
      const reason = other.getByLabel('决定理由')
      await reason.fill('尚未采用的事件解释')
      // 服务端已写入，先交接编辑权，后送达原窗口回执。
      const committed = Promise.withResolvers()
      const release = Promise.withResolvers()
      await other.route('**/chapters/' + id, async route => {
        if (route.request().method() !== 'PATCH') return route.continue()
        const response = await route.fetch()
        committed.resolve(response)
        await release.promise
        await route.fulfill({ response })
      })
      const late = other.waitForResponse(r => r.request().method() === 'PATCH')
      const nextTitle = next.getByRole('textbox', { name: '章节名称', exact: true })
      try {
        await control(other, '保存').click()
        assert.equal((await committed.promise).status(), 200)
        await title.fill('接管前续写')
        const receipt = next.waitForResponse(r => r.url().includes('/chapters/' + id + '/receipts/'))
        await control(next, '接管编辑').click()
        await control(other, '接管编辑').waitFor()
        assert.equal((await (await receipt).json()).data.manual_decisions.at(-1).reason, '同日明示归属')
        await next.waitForFunction(() => document.querySelector('input[aria-label="章节名称"]')?.value === '接管前续写')
        await nextTitle.fill('接管后续写')
      } finally { release.resolve() }
      assert.ok((await late).ok())
      await next.reload()
      await next.waitForFunction(() => document.querySelector('input[aria-label="章节名称"]')?.value === '接管后续写')
      assert.equal((await history()).length, records.length + 1)
      assert.equal((await history())[0].decided_by, 'other')
      assert.equal(await control(other, '放弃草稿').count(), 0)
      assert.equal(await title.inputValue(), '接管前续写')
      assert.equal(await reason.inputValue({ timeout: 3000 }), '尚未采用的事件解释')
      assert.equal(await reason.isEditable(), false)
      assert.equal(await control(other, '撤回待保存决定').count(), 0)
      assert.ok(await control(other, '保存').isDisabled())
      return
    }
    const offlineCount = (await send(controls)).analysis_calls.length
    if (fourEntries) {
      const section = page.locator('section').filter({ has: button('编辑大纲') }).last()
      await section.getByRole('button', { name: '误认', exact: true }).click()
      await button(/核对选段.*拥有/).click()
      const same = page.getByRole('region', { name: '当前疑问' }).locator(':scope > details').filter({ hasText: '林渡 · 拥有 · 眼镜' })
      assert.equal(await same.count(), 1)
      await button('故事身份').click()
    }
    assert.equal(understanding.events[0].cognition.truth, false)
    assert.equal(understanding.relations.length, 1)
    assert.equal(record.pending_review, true)
    assert.equal(record.review_reason, 'mistaken_ownership')
    await group.getByText('与误认冲突').waitFor()
    await group.getByRole('button', { name: '林渡拥有眼镜', exact: true }).click()
    assert.deepEqual(await field('章节原文').evaluate(el => [el.selectionStart, el.selectionEnd]), [13, 19])
    await button('返回判断').click()
    await group.getByRole('button', { name: '核对关系' }).click()
    const pending = page.getByRole('region', { name: '当前疑问' })
    const review = pending.locator(':scope > details').filter({ hasText: '林渡 · 拥有 · 眼镜' })
    assert.equal(await review.count(), 1)
    await review.getByRole('button', { name: '暂缓', exact: true }).click()
    await button('故事身份').click()
    await button(/核对身份.*眼镜.*拥有/).click({ timeout: 2500 })
    assert.ok(await review.locator('summary').first().evaluate(el => el === document.activeElement))
    await review.getByRole('button', { name: '继续核对', exact: true }).click()
    assert.match(await review.innerText(), /反证.*林渡拥有眼镜/)
    assert.match(await review.innerText(), /仍可使用.*误认/)
    await review.getByRole('button', { name: /反证/ }).click()
    assert.deepEqual(await field('章节原文').evaluate(el => [el.selectionStart, el.selectionEnd]), [13, 19])
    await button('返回判断').click()
    await button('内容分类').click()
    await field('章节原文').evaluate(el => { el.focus(); el.setSelectionRange(13, 19) })
    await button(/核对选段.*拥有/).click()
    assert.equal(await review.count(), 1)
    assert.ok(await review.locator('summary').first().evaluate(el => el === document.activeElement))
    await button('剧情事实').click()
    await button('核对此事件的关系').click()
    assert.match(await review.innerText(), /反证.*林渡拥有眼镜/)
    const unchanged = await read()
    const beforeReview = await history()
    for (const action of ['纠正理解', '有意留白', '暂缓', '确认当前判断']) {
      await review.getByText('处理判断', { exact: true }).click({ timeout: 3000 })
      await review.getByLabel('处理方式').selectOption(action)
      await review.getByLabel('决定理由').fill('保留待查归属')
      await review.getByText('暂停原判自动使用', { exact: false }).first().waitFor()
      if (action === '确认当前判断') break
      await button('采用本章决定').click()
      await review.getByText('人工决定 · ' + action + ' · 保留待查归属').waitFor()
      assert.equal(await field('章节原文').inputValue(), raw)
      await review.getByText('仅撤回这组待保存决定，保留其他意见和原判的使用限制。').waitFor({ timeout: 3000 })
      if (action === '纠正理解') {
        const preview = page.getByText('核对待撤回的事实决定', { exact: true })
        await preview.click({ timeout: 3000 })
        const discard = button('撤回全部待保存事实决定')
        await discard.waitFor()
        await field('章节原文').fill(raw + '补记。')
        assert.ok(!await discard.isVisible())
        await page.getByText('依据已变化，请重新核对待保存决定。').waitFor()
        await field('章节原文').fill(raw)
        await review.locator('summary').first().click()
        await review.getByText('人工决定 · 纠正理解 · 保留待查归属').waitFor()
      }
      await button('撤回待保存决定').click()
    }
    assert.deepEqual(await read(), unchanged)
    assert.deepEqual(await history(), beforeReview)
    await button('采用本章决定').click()
    await button('保存').click()
    await page.getByText('章节已保存').waitFor()
    await open()
    await button('剧情事实').click()
    await button('核对此事件的关系').click()
    assert.match(await review.innerText(), /人工决定.*确认当前判断.*保留待查归属/)
    assert.match(await review.innerText(), /物主仍未证实.*剧情事实.*正向依据/)
    assert.match(await review.innerText(), /反证.*林渡拥有眼镜/)
    const saved = await read()
    assert.equal(saved.raw_text, raw)
    assert.deepEqual(saved.understanding.events, understanding.events)
    assert.equal(saved.understanding.relations[0].pending_review, true)

    await button('剧情事实').click()
    await page.getByText('处理认知', { exact: true }).click()
    await field('决定理由').fill('认知仍需核对')
    await page.getByText('处理事件', { exact: true }).click()
    const eventForm = page.locator('details').filter({ has: page.getByText('处理事件', { exact: true }) }).last()
    await eventForm.getByLabel('决定理由').fill('事件已经核实')
    await eventForm.getByRole('button', { name: '采用本章决定' }).click()
    await button('保存').click()
    await page.getByText('章节已保存').waitFor()
    const updated = await read()
    assert.equal(updated.manual_decisions.at(-1).reason, '事件已经核实')
    assert.ok(!updated.understanding.events[0].judgments.cognition)
    await button('返回').click()
    await button('取消，继续编辑').click()
    await page.getByText('未采用的决定理由', { exact: true }).click({ timeout: 3000 })
    await page.getByText('认知仍需核对', { exact: true }).waitFor()
    await button('清除此理由').click()
    await button('返回').click()
    await button(/归属 · 编辑章节/).waitFor()
    assert.deepEqual(await read(), updated)
    await open()
    await button('剧情事实').click()
    await group.getByRole('button', { name: '核对关系' }).click()
    const calls = async () => (await (await page.request.get(api + '/test/runtime-controls')).json()).analysis_calls.length
    const prior = await calls()
    const previousHistory = await history()
    await review.getByRole('button', { name: '修改正文' }).click({ timeout: 3000 })
    const editor = field('章节原文')
    assert.deepEqual(await editor.evaluate(el => [el.selectionStart, el.selectionEnd]), [0, raw.length])
    await editor.fill(raw + '阿旧转身。')
    await button('返回疑问').click()
    await page.getByRole('status').filter({ hasText: /依据失效.*林渡 · 拥有 · 眼镜/ }).waitFor()
    assert.equal(await editor.inputValue(), raw + '阿旧转身。')
    await editor.fill(raw)
    await button('剧情事实').click()
    await group.getByRole('button', { name: '核对关系' }).click()
    await review.getByRole('button', { name: '补充原意解释' }).click()
    await field('解释1内容').fill('此处只写阿旧的误认')
    await button('确认此解释').click()
    await button('返回疑问').click()
    await page.getByRole('status').filter({ hasText: /依据失效.*林渡 · 拥有 · 眼镜/ }).waitFor()
    assert.equal(await editor.inputValue(), raw)
    assert.deepEqual(await history(), previousHistory)
    assert.deepEqual(await read(), updated)
    assert.equal(await calls(), prior)
    await button('保存').click()
    await page.getByText('章节已保存').waitFor()
    const explained = await read()
    assert.equal(explained.raw_text, raw)
    assert.equal(explained.source_explanations[0].text, '此处只写阿旧的误认')
    assert.equal(explained.source_explanations[0].excerpt, raw)
    assert.deepEqual(explained.manual_decisions, updated.manual_decisions)
    assert.equal((await send(controls)).analysis_calls.length, offlineCount)
  } finally {
    await cleanup()
  }
}
