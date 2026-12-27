import { scriptPlan, verifyScript } from './script-facts.mjs'
import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
import { createChapter, enterUnderstanding } from './chapter-entry.mjs'
import { singleEnv, raw, events, outline, identities, claim } from './chapter-single-fixture.mjs'

const variants = ['相信了', '不相信', '旁人', '先保存', '润色', '空结果', '漏判断', '连续', '检索', '拆句漏判断', '无关接收', '无关认知']
const verifySource = process.argv.includes('--source')
const scriptRevision = Number(process.env.S07_SCRIPT_REVISION)
const delivery = process.argv.includes('--delivery')
const basis = process.argv.includes('--basis')
const interleave = process.argv.includes('--interleave')
if (interleave) assert.match(process.env.CANVAS_BROWSER_DATABASE_URL ?? '', /^mysql\+aiomysql:/)
const layouts = process.argv.includes('--layouts')
for (const variant of verifySource ? ['连续'] : basis ? ['漏判断'] : layouts || interleave ? ['检索'] : process.argv.length > 2 ? process.argv.slice(2) : variants) {
  assert.ok(variants.includes(variant))
  const offset = delivery ? -18956 : scriptRevision ? -18989 : verifySource ? 109 : basis ? 1233 : interleave ? 1326 : layouts ? 918 : variants.indexOf(variant) * 100
  const other = variant === '旁人'
  const saved = variant === '先保存'
  const weather = variant === '无关认知'
  const unrelated = weather || variant === '无关接收'
  const split = unrelated || variant === '拆句漏判断'
  const failure = ['空结果', '漏判断', '拆句漏判断'].includes(variant)
  const search = variant === '检索'
  const continuous = search || variant === '连续'
  const polish = continuous || failure || variant === '润色'
  const clues = ['工程师为何在车间外？', '林渡为何递交眼镜？']
  const wording = ['工程师为何留在外面？', '林渡为何递出这副眼镜？']
  const polished = outline.summary.replace('随即', '随后')
  const verb = polish || split ? '不相信' : saved ? '相信了' : variant
  const stance = verb === '相信了' ? '相信' : '不相信'
  const hearing = '阿旧听清了澄清。'
  const belief = '阿旧仍不相信眼镜属于工程师。'
  const ring = weather ? '阿旧听说要下雨，也相信要下雨。' : '阿旧听见铃声。'
  const ending = split ? hearing + belief
    : other ? '只有工程师听清了林渡的澄清。' : '但阿旧在离开前听清了林渡的澄清，' + verb + '眼镜属于工程师。'
  const replaceFrom = other || split ? '阿旧没有' : '随即'
  const text = raw.slice(0, raw.indexOf(replaceFrom)) + (unrelated ? ring : '') + ending
  const anchor = excerpt => ({ start: text.lastIndexOf(excerpt), excerpt })
  const turn = (action, identity_id, role, excerpt = ending) => {
    const { name } = identities[identity_id]
    const start = text.lastIndexOf(excerpt)
    return {
      start, excerpt, action, nature: '实际发生', layer: '现实', story_time: '待定', audience: '可见',
      participants: [{ start: text.indexOf(name, start), excerpt: name, identity_id, role }],
    }
  }
  const rows = events.slice(0, other || split ? 5 : 3)
  if (!other && !split) rows.push({ ...turn('澄清', 0, '原说话者'),
    statement: { ...anchor('眼镜属于工程师'), scope: '现实', channel: '对话', stance: '肯定' } })
  if (weather) rows.push(
    { ...turn('听说', 3, '听者', ring), reception: { ...anchor('要下雨'), channel: '直接', basis: anchor('听说') } },
    { ...turn('相信', 3, '认知者', ring), cognition: { ...anchor('要下雨'), scope: '现实', stance: '相信', basis: anchor('也相信') } },
  )
  else if (unrelated) rows.push({ ...turn('听见', 3, '听者', ring),
    reception: { ...anchor('铃声'), channel: '直接', basis: anchor('听见') } })
  rows.push({ ...turn('听清', other ? 1 : 3, '听者', split ? hearing : ending),
    reception: { ...anchor(split ? '澄清' : '林渡的澄清'), channel: '直接', basis: anchor('听清') } })
  const received = rows.length
  if (!other) rows.push({ ...turn(verb, 3, '认知者', split ? belief : ending),
    cognition: { ...anchor('眼镜属于工程师'), scope: '现实', stance, basis: anchor(verb) } })
  const conclusion = polish && !split ? '但阿旧离开前虽听清了林渡的澄清，仍不相信眼镜属于工程师。' : ending
  const summary = outline.summary.slice(0, outline.summary.indexOf(replaceFrom)) + conclusion
  const views = [outline.views[0], other || split ? outline.views[1] : { ...outline.views[1], event: 4, wording: '林渡的澄清' },
    { event: received, field: 'reception', value: '直接', when: '待定', wording: '听清' }]
  if (!other) views.push({ event: received + 1, field: 'cognition', value: stance, when: '待定', wording: verb })
  const references = identities.flatMap(({ name, excerpt }, i) =>
    Array.from(text.matchAll(new RegExp(name, 'g')), (_, n) => ({
      excerpt: name, occurrence: n + 1, targets: [i], certainty: '已确定', role: '提及', reason: '原名', evidence: [excerpt],
    })))
  const edited = {
    CLASSIFICATIONS: { classifications: text.match(/[^。]+。/g).map(excerpt => ({ excerpt, category: '剧情正文' })) },
    REFERENCES: references, FACTS: { events: rows, relations: [claim] }, OUTLINE: { ...outline, summary, views, items: saved ? outline.items : [] },
  }
  if (unrelated) edited.OUTLINE.events = [1, 2, 3, 4, 5, received, received + 1]
  const consistent = edited.OUTLINE
  if (failure) edited.OUTLINE = variant === '空结果' ? {} : { summary: '工程师在车间外。', events: [1] }
  const initial = polish ? { ...outline, items: clues.map((text, i) => ({ kind: '未决线索', text, events: [i + 1] })) } : outline
  const repaired = { ...consistent, items: initial.items }
  const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
    prefix: 'chapter-clarification-', port: 35713 + offset, apiPort: 38713 + offset,
    env: { ...singleEnv,
      ...(delivery && { CANVAS_BROWSER_OUTLINE_UPDATES: JSON.stringify(scriptRevision === 1 ? [initial, initial] : [edited.OUTLINE, repaired, repaired]) }),
      ...(scriptRevision && { CANVAS_BROWSER_NOVEL: JSON.stringify({ [text]: scriptPlan(text), [raw]: scriptPlan(raw) }) }),
      CANVAS_BROWSER_OUTLINE: JSON.stringify(initial), CANVAS_BROWSER_REVISION: JSON.stringify({ text, edited }) },
  })
  try {
    let page = await device()
    const writes = []
    const watch = request => {
      if (request.method() !== 'GET' && request.url().includes('/api/')) writes.push(new URL(request.url()).pathname)
    }
    if (basis) page.on('request', watch)
    const controls = api + '/test/runtime-controls'
    const { send, track } = storyboardRequests(page, controls)
    const url = origin + '/projects/canvas-project?tab=chapters'
    const button = name => page.getByRole('button', { name, exact: true })
    const taskIds = []
    let firstOutline
    const analyze = async (name, cancel = false) => {
      if (!await button(name).isVisible()) await button('分析设置').click()
      const receipt = page.waitForResponse(r => r.url().endsWith('/analysis/tasks'))
      await button(name).click()
      const response = await receipt
      assert.ok(response.ok(), await response.text())
      const task = (await response.json()).data.task_id
      taskIds.push(task)
      if (cancel) await button('取消分析').click()
      await button('取消分析').waitFor({ state: 'hidden' })
      const result = await send(api + '/api/v1/film/tasks/' + task + '/result')
      console.log(name, task, result.status, result.result?.outline?.items?.map(i => [i.text, i.needs_review]))
      if (cancel || (failure && name === '生成大纲' && firstOutline)) {
        assert.equal(result.status, cancel ? 'cancelled' : 'failed', JSON.stringify(result))
        if (!cancel && split) assert.ok(result.error.includes(belief), result.error)
        if (!cancel && variant === '漏判断') assert.ok(result.error.includes(ending), result.error)
        return
      }
      if (name === '生成大纲') firstOutline = result.result.outline
      if (result.status !== 'succeeded') console.log((await send(controls)).analysis_calls.at(-1))
      assert.equal(result.status, 'succeeded', JSON.stringify(result))
      return result.result
    }
    let facts
    const run = async (update = false) => {
      for (const name of ['仅内容分类', /^(仅|更新|重新分析)全文身份$/, '逐处指代', '分析剧情事实', '生成大纲']) {
        if (update && name === '分析剧情事实') {
          await page.getByRole('textbox', { name: '章节原文', exact: true }).evaluate(node => {
            node.focus()
            node.setSelectionRange(0, node.value.length)
          })
          if (!await button(name).isVisible()) await button('分析设置').click()
          await page.getByLabel('剧情事实目标').selectOption('update')
        }
        if (polish && firstOutline && name === '生成大纲') {
          await send(controls, { pause_worker: true })
          await analyze(name, true)
          await send(controls, { pause_worker: false })
          await check?.(original, '紧接着')
          assert.deepEqual(await send(path), original)
        }
        const result = await analyze(name)
        if (name === '分析剧情事实') facts = result
      }
    }
    const chapters = studio + '/chapters'
    let legacy, check
    if (search) {
      legacy = await send(chapters, { id: crypto.randomUUID(), project_id: 'canvas-project',
        index: 1, title: '车间', summary: '旧日镜匣', raw_text: raw })
      legacy = await send(chapters + '/' + legacy.id)
      check = searchChecks({ device, url, controls, chapters, id: legacy.id })
      await check(legacy, '镜匣')
      await page.goto(url)
      await button(/车间 · 编辑章节/).click()
      await button('故事理解').click()
    } else await enterUnderstanding({ page, url, index: 1, title: '车间', raw })
    await run()
    await button('编辑大纲').click()
    const kept = '林渡递出眼镜，阿旧接稳了。'
    if (polish) {
      await page.getByRole('textbox', { name: '大纲概述', exact: true }).fill(polished)
      for (const [i, line] of wording.entries()) await page.getByLabel('未决线索 ' + (i + 1)).fill(line)
    } else await page.getByLabel('关键行动 1').fill(kept)
    await button('预览大纲').click()
    if (search) {
      const analyzed = await send(chapters + '/' + legacy.id)
      assert.equal(analyzed.understanding_unsaved, true)
      assert.equal(analyzed.summary, legacy.summary)
      assert.equal(analyzed.understanding.outline.summary, outline.summary)
      await saveAndRead(page, check, analyzed, '镜匣', polished)
    }
    const id = legacy?.id ?? await createChapter(page, false)
    const path = studio + '/chapters/' + id
    let original = await send(path)
    if (polish) {
      assert.equal(firstOutline.summary, outline.summary)
      assert.deepEqual(firstOutline.items.map(i => i.text), clues)
      assert.deepEqual(original.understanding.events, facts.events)
      assert.deepEqual(original.understanding.relations, facts.relations)
      assert.deepEqual(original.understanding.outline.items.map(i => i.text), wording)
    } else assert.equal(original.understanding.outline.items[0].text, kept)
    assert.equal(original.raw_text, raw)
    assert.equal(original.summary, polish ? polished : outline.summary)
    assert.ok(original.understanding.events.every(e => !e.reception))
    const history = () => send(path + '/history')
    const verifyBasis = async (expected, revision) => {
      const fresh = await device()
      fresh.on('request', watch)
      await fresh.goto(url)
      await fresh.getByRole('button', { name: /车间 · 编辑章节/ }).click()
      const input = fresh.getByRole('textbox', { name: '章节原文', exact: true })
      assert.equal(await input.inputValue(), expected.raw_text)
      await fresh.getByRole('button', { name: '故事理解', exact: true }).click()
      await fresh.getByRole('button', { name: '剧情事实', exact: true }).click()
      await fresh.getByRole('button', { name: '眼镜 · 林渡结束持有 · 阿旧开始持有' }).waitFor()
      await fresh.getByRole('button', { name: /^剧\s*本$/ }).click()
      await fresh.getByRole('button', { name: '生成剧本', exact: true }).click()
      const preparation = fresh.getByRole('region', { name: '剧本生成准备' })
      await preparation.getByText(expected.raw_text, { exact: true }).waitFor()
      await preparation.getByText(/已分析指代/).waitFor()
      await preparation.getByText(/有效剧情事实 6/).waitFor({ timeout: 3000 })
      assert.equal(await preparation.getByRole('button', { name: /授权补查/ }).count(), 0)
      const read = storyboardRequests(fresh, controls).send
      assert.deepEqual(await read(path), expected)
      const records = await read(path + '/history')
      assert.equal(records.length, revision)
      const [record] = records
      console.log('依据', id, record.id, record.saved_at, expected.basis_version)
      const base = '/api/v1/studio/chapters'
      const analysis = base + '/drafts/analysis/tasks'
      const allowed = [base, analysis, base + '/' + id, base + '/' + id + '/identity-preview',
        ...taskIds.map(task => '/api/v1/film/tasks/' + task + '/cancel')]
      // 第二次正式改稿会预览失去最后支持的事实，首稿不需要预览。
      assert.deepEqual(writes.filter(url => !allowed.includes(url)),
        revision === 2 ? [base + '/' + id + '/source-preview'] : [])
      const tasks = await read(api + '/api/v1/film/tasks')
      assert.deepEqual(tasks.items.map(task => task.task_id).sort(), [...taskIds].sort())
      assert.deepEqual(record.manual_decisions, [])
      assert.deepEqual(record.source_explanations, [])
      assert.equal(record.raw_text, expected.raw_text)
      const u = record.understanding
      assert.deepEqual(u, expected.understanding)
      const ids = Object.fromEntries(u.identity_reading.identities.map(row => [row.name, row.id]))
      assert.deepEqual(Object.keys(ids).sort(), ['工程师', '林渡', '眼镜', '阿旧'].sort())
      const names = [...record.raw_text.matchAll(/工程师|林渡|眼镜|阿旧/g)]
      assert.deepEqual(u.references.map(row => [row.start, row.targets, row.certainty]),
        names.map(match => [match.index, [ids[match[0]]], '已确定']))
      for (const row of [...u.events, ...u.relations]) assert.equal(record.raw_text.slice(row.start, row.end), row.excerpt)
      assert.equal(u.events.length, 6)
      assert.ok([...u.events, ...u.relations].every(row => !row.pending_review && !row.needs_review))
      const [, handover, mistake, fourth, fifth, sixth] = u.events
      assert.deepEqual(handover.transfer, { ended: ids.林渡, started: ids.阿旧, item: ids.眼镜 })
      assert.equal(handover.outcome.excerpt, '阿旧接住了')
      assert.deepEqual(handover.participants.map(p => [p.identity_id, p.role]),
        [[ids.林渡, '递交者'], [ids.眼镜, '被递交物'], [ids.阿旧, '接收方'], [ids.工程师, '仅关联']])
      assert.deepEqual(u.relations.map(r => [r.code, r.source, r.target]), [['owns', ids.工程师, ids.眼镜]])
      assert.equal(mistake.cognition.excerpt, '这副眼镜属于林渡')
      assert.equal(mistake.cognition.stance, '误认')
      assert.equal(mistake.participants[0].identity_id, ids.阿旧)
      const speech = revision === 1 ? fifth : fourth
      assert.equal(speech.statement.excerpt, '眼镜属于工程师')
      assert.equal(speech.participants[0].identity_id, ids.林渡)
      assert.equal(sixth.participants[0].identity_id, ids.阿旧)
      if (revision === 1) {
        assert.equal(fourth.action, '离开')
        assert.equal(sixth.action, '没有听见')
      } else {
        assert.equal(fifth.participants[0].identity_id, ids.阿旧)
        assert.equal(fifth.reception.channel, '直接')
        assert.equal(sixth.cognition.stance, '不相信')
        assert.deepEqual(records[1].understanding, original.understanding)
      }
      if (revision === scriptRevision) await verifyScript(fresh, api, path, expected, read)
      if (delivery && revision === scriptRevision) {
        const { deliver } = await import('./script-handoff.mjs')
        await deliver({ device, url, api, studio, path, expected })
      }
      await fresh.close()
    }
    if (basis) await verifyBasis(original, 1)
    if (scriptRevision === 1) continue
    const first = original
    await check?.(first, '随后')
    const reopen = async () => {
      page = await device()
      track(page)
      await page.goto(url)
      await button(/车间 · 编辑章节/).click()
    }
    if (continuous) {
      await reopen()
      await button('故事理解').click()
      await page.getByText(polished, { exact: true }).first().waitFor()
      await button('编辑大纲').click()
      const revised = polished.replace('随后', '紧接着')
      await page.getByRole('textbox', { name: '大纲概述', exact: true }).fill(revised)
      await button('预览大纲').click()
      await saveAndRead(page, check, first, '随后', revised)
      original = await send(path)
      assert.equal(original.summary, revised)
      await check?.(original, '紧接着')
      assert.equal(original.raw_text, raw)
      assert.deepEqual(original.understanding.events, first.understanding.events)
      assert.deepEqual(original.understanding.relations, first.understanding.relations)
      const records = await history()
      console.log('同稿', id, records.map(r => [r.id, r.understanding?.outline?.summary]))
      assert.deepEqual(records.map(r => r.understanding?.outline?.summary),
        search ? [revised, polished, undefined] : [revised, polished])
      await send(path, { raw_text: raw }, 'PATCH')
      assert.deepEqual(await history(), records)
      await reopen()
    } else {
      await page.goto(url)
      await button(/车间 · 编辑章节/).click()
    }
    await page.getByRole('textbox', { name: '章节原文', exact: true }).fill(text)
    await button('故事理解').click()
    if (saved) {
      await button('保存').click()
      await page.getByText('章节已保存').waitFor()
      await page.goto(url)
      await button(/车间 · 编辑章节/).click()
      await button('故事理解').click()
    }
    const lookup = studio + '/chapters/saved-source?project_id=canvas-project&chapter_index=1&event=6'
    if (verifySource) assert.equal((await send(lookup)).action, '没有听见')
    await run(saved)
    if (verifySource) assert.equal((await send(lookup)).action, '没有听见')
    if (continuous) assert.equal((await history()).length, search ? 3 : 2)
    const calls = (await send(controls)).analysis_calls.map(JSON.parse)
    const prompt = calls.at(-1)
    assert.equal(calls.length, 12)
    for (const request of calls.slice(6, 11)) assert.equal(request.raw_text ?? request.units[0].text, text)
    assert.ok(!JSON.stringify(prompt).includes(kept))
    assert.equal((await send(path)).raw_text, saved ? text : raw)
    assert.equal(prompt.update.summary, true)
    assert.deepEqual(prompt.update.items, saved ? [{ position: 1, kind: '关键行动' }] : [])
    if (saved) assert.equal(calls[9].fact_target.mode, 'update')
    if (polish) {
      assert.deepEqual(await send(path), original)
      assert.deepEqual(prompt.events, facts.events)
      assert.deepEqual(prompt.relations, facts.relations)
      for (const line of [polished, ...wording]) assert.ok(!JSON.stringify(prompt).includes(line))
      if (failure) {
        assert.equal(await page.getByText(polished, { exact: true }).count(), 0)
        await button('保存').click()
        await page.getByText('章节已保存').waitFor()
        const fresh = await device()
        await fresh.goto(url)
        const changed = await storyboardRequests(fresh, controls).send(path)
        assert.equal(changed.raw_text, text)
        assert.equal(changed.summary, '')
        const u = changed.understanding
        assert.ok(u.outline.needs_review)
        assert.equal(u.outline.summary, polished)
        assert.deepEqual(u.outline.items.map(i => i.text), wording)
        assert.deepEqual(u.events, facts.events)
        assert.deepEqual(u.relations, facts.relations)
        if (basis) await verifyBasis(changed, 2)
        console.log(variant, id)
        continue
      }
    }
    const local = polished.replace('随后', search ? '旋即' : '接着')
    if (polish) {
      await button('编辑大纲').click()
      await page.getByRole('textbox', { name: '大纲概述', exact: true }).fill(local)
      await button('预览大纲').click()
    }
    await button('核对大纲更新').click()
    const review = page.getByRole('region', { name: '核对大纲更新' })
    if (polish) {
      for (const [name, value] of [['保留当前', local], ['自定义', summary.replace('但阿旧', '但他')]]) {
        await review.getByRole('button', { name, exact: true }).click()
        if (name === '自定义') await review.getByLabel('自定义大纲概述').fill(value)
        await button('预览完整大纲').click()
        const preview = await page.getByRole('region', { name: '完整大纲' }).innerText()
        for (const line of [value, ...wording]) assert.ok(preview.includes(line), preview)
        await button('关闭预览').click()
        await check?.(original, '紧接着')
        assert.deepEqual(await send(path), original)
      }
    }
    if (saved) {
      await review.getByRole('button', { name: '自定义', exact: true }).click()
      await review.getByLabel('自定义关键行动 1').fill(original.understanding.outline.items[0].text)
    } else await review.getByRole('button', { name: '采用建议', exact: true }).click()
    await button('预览完整大纲').click()
    const preview = await page.getByRole('region', { name: '完整大纲' }).innerText()
    for (const line of [summary, ...(polish ? wording : [kept])]) assert.ok(preview.includes(line))
    await button('应用到编辑稿').press('Enter')
    let receipt
    if (continuous) {
      // 暂缓真实回执，提交后继续编辑。
      const field = page.getByRole('textbox', { name: '章节原文', exact: true })
      const continued = text + '门关上了。'
      await page.route('**/chapters/' + id, async route => {
        if (route.request().method() !== 'PATCH') return route.continue()
        const response = await route.fetch()
        assert.ok(response.ok(), await response.text())
        await field.fill(continued)
        await route.fulfill({ response })
      })
      const savedResponse = page.waitForResponse(r => r.request().method() === 'PATCH' && r.url().endsWith('/' + id))
      await button('保存').click()
      receipt = (await savedResponse).request().postDataJSON().draft_analysis
      assert.ok(receipt?.task_id)
      await button('放弃草稿').click({ trial: true })
      assert.equal(await field.inputValue(), continued)
      await page.reload()
      assert.equal(await field.inputValue(), continued)
    } else {
      await button('保存').click()
      await page.getByText('章节已保存').waitFor()
    }
    const fresh = await device()
    await fresh.goto(url)
    await fresh.getByRole('button', { name: /车间 · 编辑章节/ }).click()
    await fresh.getByRole('button', { name: '故事理解', exact: true }).click()
    await fresh.getByText(summary, { exact: true }).first().waitFor()
    if (polish) {
      const section = fresh.getByText(summary, { exact: true }).first().locator('..')
      await section.getByRole('button', { name: '不相信', exact: true }).click()
      const input = fresh.getByRole('textbox', { name: '章节原文', exact: true })
      assert.equal(await input.evaluate(el => el.value.slice(el.selectionStart, el.selectionEnd)), ending)
    }
    const read = storyboardRequests(fresh, controls).send
    const current = await read(path)
    const u = current.understanding
    assert.equal(current.summary, summary)
    assert.equal(current.raw_text, text)
    if (polish) assert.deepEqual(u.outline.items.map(i => i.text), wording)
    else assert.equal(u.outline.items[0].text, kept)
    const active = u.outline.events
    assert.deepEqual(active.slice(0, 3), original.understanding.events.slice(0, 3))
    assert.deepEqual(u.relations, original.understanding.relations)
    if (unrelated) {
      assert.equal(u.events[5].reception.excerpt, weather ? '要下雨' : '铃声')
      assert.deepEqual(prompt.events, u.events)
      assert.deepEqual(active, u.events.filter((_, i) => i < 5 || i >= received - 1))
    } else assert.deepEqual(prompt.events, active)
    if (saved) {
      for (const event of active) assert.ok(u.events.some(row => JSON.stringify(row) === JSON.stringify(event)))
    } else if (!unrelated) assert.deepEqual(active, u.events)
    assert.deepEqual(u.outline.relations, u.relations)
    const ids = Object.fromEntries(u.identity_reading.identities.map(row => [row.name, row.id]))
    assert.deepEqual(active[1].transfer, { ended: ids.林渡, started: ids.阿旧, item: ids.眼镜 })
    assert.equal(active[1].outcome.excerpt, '阿旧接住了')
    assert.deepEqual(u.relations.map(r => [r.code, r.source, r.target]), [['owns', ids.工程师, ids.眼镜]])
    assert.deepEqual(active.filter(e => e.cognition).map(e => [e.participants[0].identity_id, e.cognition.stance, e.cognition.excerpt]),
      [[ids.阿旧, '误认', '这副眼镜属于林渡'], ...(other ? [] : [[ids.阿旧, stance, '眼镜属于工程师']])])
    assert.deepEqual(active.filter(e => e.reception).map(e => e.participants[0].identity_id), [other ? ids.工程师 : ids.阿旧])
    assert.deepEqual(active.filter(e => e.statement).map(e => e.participants[0].identity_id), [ids.林渡])
    for (const row of [...u.outline.events, ...u.outline.relations]) assert.equal(text.slice(row.start, row.end), row.excerpt)
    if (layouts) {
      const { checkSavedLayouts } = await import('./chapterOutlineLayouts.mjs')
      await checkSavedLayouts(device, url, text, summary, ending)
      assert.deepEqual(await read(path), current)
    }
    if (verifySource) {
      assert.equal((await read(lookup.replace('event=6', 'event=5'))).action, '听清')
      assert.equal((await read(lookup)).action, '不相信')
    }
    if (continuous) await restoreHistory({ fresh, read, path, controls, first, current, receipt, check, lookup })
    if (verifySource) assert.equal((await read(lookup)).action, '没有听见')
    assert.equal((await read(controls)).analysis_calls.length, calls.length)
    console.log(variant, id, current.basis_version, calls.length)
  } finally {
    await cleanup()
  }
}

async function restoreHistory({ fresh, read, path, controls, first, current, receipt, check, lookup }) {
  const button = name => fresh.getByRole('button', { name, exact: true })
  const field = fresh.getByRole('textbox', { name: '章节原文', exact: true })
  const history = () => read(path + '/history')
  const records = await history()
  assert.equal(records.length, check ? 4 : 3)
  assert.deepEqual(records[0].understanding, current.understanding)
  assert.deepEqual(records[2].understanding, first.understanding)
  await check?.(current, '仍不相信')
  const compare = async () => {
    await button('版本历史').click()
    await button(new RegExp('比较记录 #' + records[2].id + ' ·')).click()
    const prior = fresh.getByRole('textbox', { name: '记录 · 章节原文' })
    assert.equal(await prior.inputValue(), raw)
    assert.equal(await prior.isEditable(), false)
    if (verifySource) assert.equal((await read(lookup)).action, '不相信')
  }
  const permission = read_only => read(controls, { subject: ['default', 'admin'], read_only })
  await compare()
  await permission(true)
  const denied = fresh.waitForResponse(r => r.url().includes('/draft?project_id='))
  await button('整条恢复到草稿').click()
  assert.equal((await denied).status(), 403)
  assert.equal(await field.inputValue(), current.raw_text)
  await permission(false)
  await fresh.evaluate(() => window.dispatchEvent(new Event('focus')))
  await fresh.getByText('项目只读，可复制自己的输入。').waitFor({ state: 'hidden' })
  await button('取消恢复').click()
  for (const save of [false, true]) {
    await compare()
    await button('整条恢复到草稿').click()
    await fresh.getByRole('dialog', { name: '历史版本' }).waitFor({ state: 'hidden' })
    assert.equal(await field.inputValue(), raw)
    await button('故事理解').click()
    await fresh.getByText(first.summary, { exact: true }).first().waitFor()
    assert.deepEqual(await read(path), current)
    assert.deepEqual(await history(), records)
    if (verifySource) assert.equal((await read(lookup)).action, '不相信')
    if (!save) {
      await check?.(current, '仍不相信')
      await button('放弃草稿').click()
      await button('放弃修改并继续').click()
      await button(/车间 · 编辑章节/).click()
      assert.equal(await field.inputValue(), current.raw_text)
    }
  }
  await saveAndRead(fresh, check, current, '仍不相信', first.summary)
  const restored = await read(path)
  assert.equal(restored.raw_text, raw)
  assert.equal(restored.summary, first.summary)
  assert.deepEqual(restored.understanding, first.understanding)
  const stale = await fresh.request.patch(path, { data: { expected_basis_version: current.basis_version, raw_text: current.raw_text } })
  assert.equal(stale.status(), 409)
  const late = await fresh.request.patch(path, {
    data: { expected_basis_version: restored.basis_version, draft_analysis: receipt },
  })
  assert.equal(late.status(), 409, await late.text())
  console.log('旧任务', receipt.task_id, await late.text())
  assert.deepEqual(await read(path), restored)
  const after = await history()
  assert.deepEqual(after.slice(1), records)
  assert.equal(after[0].restored_from, records[2].id)
  assert.deepEqual(after[0].manual_decisions, records[2].manual_decisions)
  assert.deepEqual(after[0].understanding, first.understanding)
  console.log('恢复', after.map(r => r.id), restored.basis_version)
  if (check) {
    await check(restored, '随后')
    const original = restored.understanding.outline
    const items = original.items.map(item => item.text)
    items[0] = '工程师为何留在车间外？'
    await read(path, { outline_edit: { original, summary: first.summary, items } }, 'PATCH')
    const secondary = await read(path)
    assert.equal(secondary.summary, first.summary)
    assert.deepEqual(secondary.understanding.outline.items.map(item => item.text), items)
    await check(secondary, '随后')
    await read(path, { raw_text: raw.replace('阿旧没有听见。', '阿旧听清了。') }, 'PATCH')
    const invalid = await read(path)
    assert.ok(!invalid.summary)
    assert.equal(invalid.summary_from_outline, false)
    await check(invalid, '')
  }
}

function searchChecks({ device, url, controls, chapters, id }) {
  return async (expected, token) => {
    const page = await device()
    const { send } = storyboardRequests(page, controls)
    const path = chapters + '/' + id
    const history = await send(path + '/history')
    await page.goto(url)
    for (const q of ['镜匣', '随后', '紧接着', '仍不相信', '一直站在', '随即', '旋即', '但他离开前', '门关上了', '车间']) {
      const match = q === token || q === '车间'
      const result = await send(chapters + '?project_id=canvas-project&q=' + encodeURIComponent(q))
      assert.deepEqual(result.items.map(item => item.id), match ? [id] : [], q)
      assert.equal(result.pagination.total, Number(match))
      assert.equal(result.pagination.page, 1)
      if (match) {
        assert.equal(result.items[0].summary, expected.summary)
        assert.equal(result.items[0].summary_from_outline, expected.summary_from_outline)
      }
    }
    const filtered = page.waitForResponse(r => new URL(r.url()).searchParams.get('q') === (token || '车间'))
    await page.getByRole('searchbox', { name: '搜索章节' }).fill(token || '车间')
    assert.ok((await filtered).ok())
    await page.getByText('共 1 章', { exact: true }).waitFor()
    const row = page.getByRole('row').filter({ has: page.getByRole('button', { name: /车间 · 编辑章节/ }) })
    assert.equal(await row.locator('.chapter-table-preview').innerText(), expected.raw_text)
    if (token) {
      assert.ok((await row.innerText()).includes(expected.summary))
      assert.ok((await row.innerText()).includes(token === '镜匣' ? '历史摘要' : '大纲概述'))
    } else assert.doesNotMatch(await row.innerText(), /历史摘要|大纲概述/)
    assert.deepEqual(await send(path), expected)
    assert.deepEqual(await send(path + '/history'), history)
    console.log('检索', id, token, history.length)
    await page.close()
  }
}

// 暂缓浏览器的提交和回执，分别固定两个读取窗口。并发的单次查询可看到任一完整版本。
async function saveAndRead(page, check, before, token, summary) {
  const save = page.getByRole('button', { name: '保存', exact: true })
  if (!interleave) {
    await check?.(before, token)
    await save.click()
  } else {
    const pending = Promise.withResolvers()
    const timeout = setTimeout(() => pending.reject(new Error('未收到章节保存请求')), 15000)
    const target = '**/chapters/' + before.id
    const hold = route => {
      if (route.request().method() !== 'PATCH') return route.continue()
      pending.resolve(route)
    }
    await page.route(target, hold)
    const [route] = await Promise.all([pending.promise, save.click()]).finally(() => clearTimeout(timeout))
    await check(before, token)
    const reader = await page.context().browser().newPage()
    const path = route.request().url()
    const { send: read } = storyboardRequests(reader)
    const records = await read(path + '/history')
    const prior = await read(path)
    assert.equal(prior.basis_version, before.basis_version)
    const [receipt, hits] = await Promise.all([
      route.fetch(), read(path.slice(0, path.lastIndexOf('/')) + '?project_id=canvas-project&q=车间&page_size=6'),
    ])
    assert.ok(receipt.ok(), await receipt.text())
    const conflict = await reader.request.patch(path, {
      data: { expected_basis_version: prior.basis_version, raw_text: prior.raw_text + '门关上了。' },
    })
    assert.equal(conflict.status(), 409, await conflict.text())
    const after = await read(path)
    assert.equal(after.summary, summary)
    assert.equal(after.summary_from_outline, true)
    assert.equal((await receipt.json()).data.summary, summary)
    assert.deepEqual(hits.pagination, { page: 1, page_size: 6, total: 1, max_page: 1 })
    assert.deepEqual(hits.items.map(item => item.id), [before.id])
    const visible = hits.items[0]
    const version = visible.summary === summary ? after : before
    assert.equal(visible.basis_version, version.basis_version)
    assert.equal(visible.raw_text, version.raw_text)
    assert.equal(visible.summary, version.summary)
    assert.equal(visible.summary_from_outline, version.summary_from_outline)
    const history = await read(path + '/history')
    assert.deepEqual(history.slice(1), records)
    assert.equal(history[0].understanding.outline.summary, summary)
    console.log('交错', before.id, records[0].id, visible.summary, receipt.status(), conflict.status(), history[0].id)
    await check(after, token === '随后' ? '紧接着' : '随后')
    await reader.close()
    await route.fulfill({ response: receipt })
    await page.unroute(target, hold)
  }
  await page.getByText('章节已保存').waitFor()
}
