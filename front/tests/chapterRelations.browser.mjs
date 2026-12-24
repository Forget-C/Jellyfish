import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const setting = '林渡是甲厂成员兼外聘顾问，另任乙厂技师。甲厂隶属乙厂。林渡管理并控制甲厂拥有的电机，电机位于大门左侧，与仓库相邻。齿轮是电机部件，临时连接大门。名册载明林渡是甲厂外聘顾问。该名册仅列有效聘约。林渡启动电机。'
await verifyRelations(false, false, false, setting)
await verifyRelations(false, true)
await verifyRelations(false, 'ended')
await verifyRelations(false, false, true)

for (const family of [false, true]) await verifyRelations(family)

async function verifyRelations(family, jobs = false, rights = false, settingText) {
  const appointment = '林渡2024年1月1日任甲厂厂长。'
  const departure = '2024年1月4日离职。'
  const ended = jobs === 'ended'
  const raw = ended ? appointment + departure : settingText || (rights ? '2024年1月1日至2024年1月3日工程师与江涛共有眼镜，前者拥有四成并亲递给林渡受托保管至该日。2024年1月2日借用并接过，次日买下生效。' : jobs ? '林渡2024年1月1日任甲厂厂长，2024年1月4日离职，2024年1月7日再入职任顾问，同时从2024年1月2日至2024年1月9日任乙厂技师，三天后另任讲师。' : family ? '林渡是江涛的养父、导师兼合伙人。' : '林渡拥有铜表。')
  const other = family ? '江涛' : '铜表'
  const identities = settingText ? ['林渡', '甲厂', '乙厂', '电机', '大门', '仓库', '齿轮'].map((name, i) => ({
    unit: 1, name, excerpt: ['林渡是甲厂成员', '甲厂成员', '乙厂技师', '拥有的电机', '大门左侧', '仓库', '齿轮'][i],
    attributes: { kind: ['person', 'group', 'group', 'object', 'object', 'place', 'object'][i] }, reason: '直接出现',
  })) : (rights ? ['工程师', '眼镜', '江涛', '林渡'] : ended ? ['林渡', '甲厂'] : jobs ? ['林渡', '甲厂', '乙厂'] : ['林渡', other]).map((name, i) => ({
    unit: 1, name, excerpt: name, attributes: { kind: i && jobs ? 'group' : i === 1 && !family ? 'object' : 'person' }, reason: '原文明确',
  }))
  const mentions = identities.map(({ name }, target) => ({
    unit: 1, excerpt: name, kind: target && !family ? '称谓' : '姓名', candidates: [
      { target, evidence: { unit: 1, excerpt: name }, reason: '直接出现', uncertainty: '无' },
    ],
  }))
  const link = { start: 0, excerpt: raw, code: 'owns', source: 0, target: 1, scope: '开场', restriction: '不展示表面' }
  const job = (target, position, when, until) => ({
    ...link, code: 'employed', scope: '现实', restriction: '', qualifiers: { position }, target,
    period: { change: 'started', when, until },
  })
  const transfer = (source, code, day, until, qualifiers = {}) => ({
    ...link, source, code, scope: '现实', restriction: '', qualifiers,
    period: { change: 'started', when: '2024年1月' + day + '日', until },
  })
  const end = '2024年1月3日'
  const part = transfer(0, 'owns', 1, end, { share: '四成' })
  const references = settingText ? identities.flatMap(({ name, excerpt }, i) =>
    Array.from(raw.matchAll(new RegExp(name, 'g')), (_, n) => ({
      excerpt: name, occurrence: n + 1, role: '提及', targets: [i], certainty: '已确定',
      reason: '原称谓重现', evidence: [excerpt],
    })).slice(1)) : []
  const settingLink = (code, source, target, sentence, qualifiers = {}) => {
    const excerpt = raw.split('。')[sentence]
    return { code, source, target, start: raw.indexOf(excerpt), excerpt, qualifiers, scope: '开场' }
  }
  const relations = settingText ? [
    settingLink('member', 0, 1, 0), settingLink('employed', 0, 2, 0, { position: '技师' }),
    settingLink('subordinate', 1, 2, 1), settingLink('manages', 0, 3, 2), settingLink('controls', 0, 3, 2),
    settingLink('owns', 1, 3, 2), settingLink('located', 3, 4, 2, { condition: '左侧' }),
    settingLink('adjacent', 3, 5, 2), settingLink('part_of', 6, 3, 3), settingLink('connected', 6, 4, 3),
    settingLink('employed', 0, 1, 0, { position: '外聘顾问' }),
    { ...settingLink('employed', 0, 1, 4, { position: '外聘顾问' }),
      joint_sources: [{ start: raw.indexOf('该名册'), excerpt: '该名册仅列有效聘约' }] },
  ] : rights ? [
    part, { ...part, source: 1, target: 0, reverse: true }, transfer(2, 'owns', 1, end),
    transfer(3, 'keeps', 1, end), transfer(3, 'holds', 2), transfer(3, 'owns', 3),
  ] : ended ? [
    { ...job(1, '厂长', '2024年1月1日', '2024年1月4日'), excerpt: appointment,
      joint_sources: Array(2).fill({ start: appointment.length, excerpt: departure }) },
    { ...job(1, '厂长', '2024年1月1日'), excerpt: appointment, period: { change: 'observed', when: '2024年1月1日' } },
  ] : jobs ? [
    job(1, '厂长', '2024年1月1日', '2024年1月4日'), job(1, '顾问', '2024年1月7日'),
    job(2, '技师', '2024年1月2日', '2024年1月9日'), job(2, '讲师', '三天后'),
  ] : family ? ['parent', 'mentor', 'partner'].flatMap(code => {
    const row = { ...link, code, basis: 'story', restriction: '', qualifiers: code === 'parent' ? { term: '养父' } : {} }
    return [row, { ...row, source: 1, target: 0, reverse: code !== 'partner' }]
  }) : [link, { ...link, source: 1, target: 0, reverse: true }]
  const events = settingText ? [{
    start: raw.indexOf('林渡启动'), excerpt: '林渡启动电机', action: '启动', nature: '实际发生', layer: '现实',
    story_time: '待定', audience: '可见', participants: [
      { identity_id: 0, role: '操作者', start: raw.lastIndexOf('林渡'), excerpt: '林渡' },
      { identity_id: 3, role: '设备', start: raw.lastIndexOf('电机'), excerpt: '电机' },
    ],
  }] : []
  const { api, studio, origin, browser, cleanup } = await chapterDeliveryRuntime({
    prefix: 'chapter-relations-', port: 15262, apiPort: 18262,
    env: { ...(family ? { CHAPTER_IDENTITY_TEST: '1' } : {}), JELLYFISH_SOURCE_AGENT: '1', CANVAS_TEST_CONTEXT: '1',
      ...(ended && { CANVAS_BROWSER_OUTLINE: JSON.stringify({ summary: '林渡在甲厂短暂任职。', relations: [1],
        items: [{ kind: '重要变化', text: '林渡离职', relations: [1] }] }) }),
      CANVAS_BROWSER_FACTS: JSON.stringify({ events, relations: settingText
        ? relations.filter(r => r.qualifiers.position !== '外聘顾问') : relations }),
      CANVAS_BROWSER_UPDATED_FACTS: JSON.stringify({ relations: [relations[0], relations.at(-2)] }),
      CANVAS_BROWSER_RECHECK_FACTS: JSON.stringify({ events, relations }),
      CANVAS_BROWSER_CLASSIFICATIONS: JSON.stringify({ classifications: [{ excerpt: raw, category: '剧情正文' }] }),
      CANVAS_BROWSER_ANALYSIS: JSON.stringify({ identities }),
      CANVAS_BROWSER_REFERENCES: JSON.stringify(references), ...(settingText ? {} : { CANVAS_BROWSER_MENTIONS: JSON.stringify(mentions) }) },
  })
  try {
    const context = await browser.newContext()
    context.setDefaultTimeout(15000)
    await context.addInitScript(() => { window.__ENV = { BACKEND_URL: window.location.origin } })
    const page = await context.newPage()
    const { send } = storyboardRequests(page)
    const button = name => page.getByRole('button', { name, exact: true })
    const field = name => page.getByRole('textbox', { name, exact: true })
    const url = origin + '/projects/canvas-project?tab=chapters'
    await page.goto(url)
    await button(/新建章节/).click()
    await page.getByRole('radio', { name: '已有章节内容' }).check()
    await field('章节名称').fill('归属')
    await field('章节原文').fill(raw)
    const created = page.waitForResponse(r => r.url().endsWith('/chapters') && r.request().method() === 'POST')
    await button('创建并继续').click()
    const id = (await (await created).json()).data.id
    const read = () => send(studio + '/chapters/' + id)
    const open = async () => {
      await page.goto(url)
      await button(/归属 · 编辑章节/).click()
      await button('故事理解').click()
    }
    const analyze = async name => {
      if (!await button(name).isVisible()) await button('分析设置').click()
      const [receipt] = await Promise.all([
        page.waitForResponse(r => r.url().endsWith('/analysis/tasks')),
        button(name).click(),
      ])
      const task = (await receipt.json()).data.task_id
      await button('取消分析').waitFor({ state: 'hidden' })
      const resultUrl = api + '/api/v1/film/tasks/' + task + '/result'
      let result = await send(resultUrl)
      for (let i = 0; i < 60 && ['queued', 'running'].includes(result.status); i++) {
        await new Promise(resolve => setTimeout(resolve, 250))
        result = await send(resultUrl)
      }
      assert.equal(result.status, 'succeeded', JSON.stringify(result))
      return result.result
    }
    await open()
    await button('内容分类').click()
    await analyze('仅内容分类')
    await button('故事身份').click()
    const people = (await analyze('仅全文身份')).identity_reading.identities
    await button('自动身份 ' + identities.length).waitFor()
    const refs = await analyze('逐处指代')
    if (!settingText) assert.equal(refs.source_mentions.length, identities.length)
    if (settingText) {
      const missing = await analyze('分析剧情事实')
      assert.equal(missing.goal.complete, false)
      assert.deepEqual(missing.stages[0].questions.filter(q => q.need === '任职关系').map(q => q.start),
        [raw.indexOf('外聘顾问'), raw.lastIndexOf('外聘顾问')])
    }
    const facts = await analyze('分析剧情事实')
    if (settingText) assert.ok(!facts.stages[0].questions.some(q => q.need === '任职关系'))
    assert.equal(facts.events?.length ?? 0, events.length)
    assert.equal(facts.relations.length, settingText ? 12 : rights ? 5 : ended ? 2 : jobs ? 4 : family ? 3 : 1)
    const [record] = facts.relations
    assert.deepEqual([record.source, record.target], people.slice(0, 2).map(item => item.id))
    assert.deepEqual((await read()).understanding.relations, facts.relations)
    assert.deepEqual((await analyze('分析剧情事实')).relations, facts.relations)
    if (ended) {
      const { outline } = await analyze('生成大纲')
      assert.deepEqual(outline.items[0].relations, [record])
      assert.deepEqual((await read()).understanding.outline, outline)
      const item = page.getByText('林渡离职', { exact: true }).locator('..')
      for (const excerpt of [appointment, departure]) {
        await item.getByRole('button', { name: excerpt, exact: true }).click()
        assert.equal(await field('章节原文').evaluate(el => el.value.slice(el.selectionStart, el.selectionEnd)), excerpt)
        await button('返回判断').click()
      }
    }
    await button('保存').click()
    await page.getByText('章节已保存').waitFor()
    await open()
    await button('故事身份').click()
    assert.deepEqual((await read()).understanding.relations, facts.relations)
    const group = page.getByRole('region', { name: '对象关系' })
    if (settingText) {
      assert.equal((await read()).understanding.events[0].action, '启动')
      await group.getByText('林渡 · 加入 · 甲厂').waitFor()
      await group.getByText('开场 · 技师').waitFor()
      await group.getByText('开场 · 外聘顾问').waitFor()
      assert.equal(await group.getByText('林渡 · 任职于 · 甲厂', { exact: true }).count(), 1)
      assert.equal(await group.getByText('需合读', { exact: true }).count(), 1)
      for (const sentence of [0, 4, 5]) {
        const excerpt = raw.split('。')[sentence]
        await group.getByRole('button', { name: excerpt, exact: true }).last().click()
        assert.deepEqual(await field('章节原文').evaluate(el => [el.selectionStart, el.selectionEnd]),
          [raw.indexOf(excerpt), raw.indexOf(excerpt) + excerpt.length])
      }
      await group.getByRole('button', { name: '甲厂', exact: true }).click()
      await group.getByText('甲厂 · 隶属于 · 乙厂').waitFor()
      await group.getByRole('button', { name: '电机', exact: true }).click()
      for (const line of ['由…管理 · 林渡', '受控于 · 林渡', '归…所有 · 甲厂', '位于 · 大门', '相邻 · 仓库', '包含部件 · 齿轮']) {
        await group.getByText('电机 · ' + line, { exact: true }).waitFor()
      }
      await group.getByText('开场 · 左侧').waitFor()
      await group.getByRole('button', { name: '大门', exact: true }).click()
      assert.equal(await group.getByText('电机 · 位于 · 大门', { exact: true }).count(), 1)
      await group.getByText('大门 · 临时连接 · 齿轮').waitFor()
      await group.getByRole('button', { name: '林渡', exact: true }).click()
      const advisors = facts.relations.filter(item => item.qualifiers.position === '外聘顾问')
      await assert.rejects(send(studio + '/chapters/' + id, { relation_decisions: [
        { action: '明确排除', reason: '不能拆开', evidence: advisors.slice(0, 1) },
      ] }, 'PATCH'), /409/)
      await group.getByText('开场 · 外聘顾问').locator('..').getByText('处理判断').click()
      await group.getByLabel('处理方式').selectOption('明确排除')
      await group.getByLabel('决定理由').fill('不纳入当前判断')
      await button('采用本章决定').click()
      await button('保存').click()
      await page.getByText('章节已保存').waitFor()
      await open()
      await button('剧情事实').click()
      const after = await read()
      assert.deepEqual(after.manual_decisions.at(-1).evidence, advisors)
      assert.equal(after.understanding.relations.filter(r => r.decision?.action === '明确排除').length, 2)
      const chapterPath = studio + '/chapters/' + id
      const query = '?project_id=canvas-project'
      const draft = chapterPath + '/storyboard-drafts/' + crypto.randomUUID() + query
      await send(draft, { revision: 0, stage: 'configure', source_version: createHash('sha256').update(raw).digest('hex'),
        scenes: [{ id: 'a', title: '开场', span: { start: 0, end: raw.length } }] }, 'PUT')
      const previous = await send(draft)
      const canvas = await send(chapterPath + '/canvases' + query + '&request_id=' + crypto.randomUUID(), {}, 'POST')
      await group.getByText('处理判断', { exact: true }).first().click()
      await button('补充原意解释').click()
      await field('解释1内容').fill('成员不代表受雇')
      await button('确认此解释').click()
      await button('保存').click()
      await page.getByText('章节已保存').waitFor()
      const explained = await read()
      assert.equal(explained.source_explanations[0].text, '成员不代表受雇')
      assert.equal(explained.source_explanations[0].excerpt, raw.split('。')[0])
      assert.equal(explained.raw_text, raw)
      const member = chapter => chapter.understanding.relations.find(row => row.code === 'member')
      assert.equal(member(explained).needs_review, true)
      assert.equal(explained.understanding.relations.find(row => row.code === 'connected').needs_review, undefined)
      await open()
      await button('剧情事实').click()
      assert.match(await group.innerText(), /原意解释已变化.*加入/)
      const excerpt = '林渡启动电机'
      const start = raw.indexOf(excerpt)
      const otherNote = { ...explained.source_explanations[0], id: 'motor', excerpt, start,
        end: start + excerpt.length, text: '启动不代表拥有电机' }
      await send(studio + '/chapters/' + id, {
        source_explanations: [...explained.source_explanations, otherNote],
      }, 'PATCH')
      assert.deepEqual(member(await read()), member(explained))
      await send(studio + '/chapters/' + id, { source_explanations: [] }, 'PATCH')
      const restored = await read()
      assert.deepEqual(member(restored), member(after))
      assert.ok(restored.understanding.relations.filter(row => row.decision).every(row => row.pending_review))
      await send(studio + '/chapters/' + id, { source_explanations: explained.source_explanations }, 'PATCH')
      await open()
      const prior = await read()
      await field('章节原文').evaluate((node, end) => {
        node.focus()
        node.setSelectionRange(0, end)
      }, raw.indexOf('。'))
      if (!await button('分析剧情事实').isVisible()) await button('分析设置').click()
      await page.getByLabel('剧情事实目标').selectOption('update')
      const impact = page.getByRole('region', { name: '本次更新范围' })
      assert.match(await impact.innerText(), /可重新核实.*林渡.*加入.*甲厂.*原意解释已变化/)
      assert.match(await impact.innerText(), /保留人工决定.*外聘顾问/)
      assert.match(await impact.innerText(), /范围外保留/)
      const updated = await analyze('分析剧情事实')
      assert.equal(updated.relations.length, 2)
      const local = await read()
      assert.deepEqual(local.manual_decisions, explained.manual_decisions)
      assert.deepEqual(local.understanding.events, prior.understanding.events)
      assert.deepEqual(local.understanding.relations, prior.understanding.relations.map(
        row => row.code === 'member' ? member(after) : row))
      await field('章节原文').fill(raw + '另立聘书。')
      await button('保存').click()
      await button('确认保存原文').click()
      await page.getByText('章节已保存').waitFor()
      assert.equal((await read()).raw_text, raw + '另立聘书。')
      assert.deepEqual((await send(draft)).adopted_understanding, previous.adopted_understanding)
      assert.deepEqual((await send(studio + '/generation-canvases/' + canvas.id + query)).document, canvas.document)
      return
    }
    if (rights) {
      await group.getByRole('button', { name: '眼镜', exact: true }).click()
      const date = group.getByLabel('剧情日期')
      await date.fill('2024-01-02')
      const rows = () => group.locator('p').allTextContents()
      assert.deepEqual(await rows(), ['眼镜 · 归…所有 · 工程师', '现实 · 四成', '眼镜 · 归…所有 · 江涛', '现实',
        '眼镜 · 由…保管 · 林渡', '现实', '眼镜 · 由…持有 · 林渡', '现实'])
      assert.equal(await group.getByText('待语义复核').count(), 2)
      await date.fill('2024-01-03')
      assert.deepEqual(await rows(), ['眼镜 · 归…所有 · 林渡', '现实'])
      await group.getByText('待语义复核').waitFor()
      return
    }
    if (ended) {
      assert.equal(record.joint_sources.length, 1)
      const date = group.getByLabel('剧情日期')
      await date.fill('2024-01-02')
      await group.getByText('现实 · 厂长', { exact: true }).waitFor()
      const original = (await read()).source_classifications
      const classify = rows => send(studio + '/chapters/' + id, { source_classifications: rows }, 'PATCH')
      await classify([...original, { id: 'departure', start: appointment.length, end: raw.length,
        excerpt: departure, category: '剧情正文', exclude: ['剧情事实'] }])
      const [blocked, unaffected] = (await read()).understanding.relations
      assert.equal(blocked.needs_review, true)
      assert.deepEqual(unaffected, facts.relations[1])
      await open()
      await button('剧情事实').click()
      assert.match(await group.innerText(), /用途分类已变化.*任职于/)
      await classify(original)
      assert.deepEqual((await read()).understanding.relations, facts.relations)
      await send(studio + '/chapters/' + id, { raw_text: appointment, source_classifications: [{
        id: 'appointment', excerpt: appointment, start: 0, end: appointment.length, category: '剧情正文',
      }] }, 'PATCH')
      const [lost, kept] = (await read()).understanding.relations
      assert.equal(lost.needs_review, true)
      assert.deepEqual(kept, facts.relations[1])
      await open()
      await button('剧情事实').click()
      await group.getByText(/合读依据待核对.*厂长.*2024年1月4日/).waitFor()
      await date.fill('2024-01-01')
      await group.getByText('现实 · 厂长', { exact: true }).waitFor()
      for (const day of ['2024-01-02', '2024-02-01']) {
        await date.fill(day)
        await group.getByText('当日无已证实的关系').waitFor()
      }
      const revise = prefix => send(studio + '/chapters/' + id, {
        raw_text: prefix + appointment, source_classifications: [{
          id: 'appointment', excerpt: appointment, start: prefix.length, end: prefix.length + appointment.length,
          category: '剧情正文',
        }],
      }, 'PATCH')
      const prefix = ' '.repeat(24)
      await revise(prefix)
      const shifted = (await read()).understanding.relations.find(row => row.period.change === 'observed')
      assert.deepEqual(shifted, { ...kept, start: prefix.length, end: prefix.length + appointment.length })
      await revise('传言：'.padStart(prefix.length))
      const uncertain = (await read()).understanding.relations.find(row => row.period.change === 'observed')
      assert.equal(uncertain.start, shifted.start)
      assert.equal(uncertain.needs_review, true)
      return
    }
    if (jobs) {
      const date = group.getByLabel('剧情日期')
      const day = async value => {
        await date.fill('2024-01-0' + value)
        return (await group.locator('p').allTextContents()).join(' ')
      }
      await date.waitFor({ timeout: 5000 })
      const decision = group.getByText('处理判断', { exact: true }).first()
      const note = group.getByLabel('决定理由')
      await decision.click()
      await group.getByLabel('处理方式').selectOption('暂缓')
      await note.fill('尚需确认离职时间')
      await button('返回').click()
      await button('取消，继续编辑').click()
      assert.equal(await note.inputValue(), '尚需确认离职时间')
      await day(5)
      await date.fill('')
      await decision.click()
      assert.equal(await note.inputValue(), '尚需确认离职时间')
      await button('内容分类').click()
      await button('剧情事实').click()
      await decision.click()
      assert.equal(await note.inputValue(), '尚需确认离职时间')
      assert.equal(await group.getByLabel('处理方式').inputValue(), '暂缓')
      const otherPage = await page.context().newPage()
      await otherPage.goto(url)
      await otherPage.getByRole('button', { name: /归属 · 编辑章节/ }).click()
      await otherPage.getByRole('button', { name: '接管编辑' }).click()
      await button('接管编辑').waitFor()
      assert.equal(await field('决定理由').first().inputValue(), '尚需确认离职时间')
      assert.equal(await field('决定理由').first().isEditable(), false)
      await button('接管编辑').click()
      await otherPage.getByRole('button', { name: '接管编辑' }).waitFor()
      await otherPage.close()
      await button('故事理解').click()
      await button('剧情事实').click()
      assert.match(await day(2), /厂长/)
      assert.match(await day(2), /技师/)
      assert.doesNotMatch(await day(4), /厂长/)
      assert.doesNotMatch(await day(5), /厂长|顾问/)
      assert.match(await day(7), /顾问/)
      assert.doesNotMatch(await day(8), /顾问/)
      await date.fill('')
      await group.getByText('时间不确定', { exact: true }).waitFor()
      const compare = group.getByRole('checkbox')
      await compare.nth(0).check()
      await compare.nth(2).check()
      await group.getByText('共同有效日期 · 2024-01-02').waitFor()
      await compare.nth(1).check()
      await group.getByText('未证实共同有效日期').waitFor()
      await group.getByText('前一段已结束，不能据此认定持续成立').waitFor()
      await compare.nth(0).uncheck()
      await compare.nth(3).check()
      await group.getByText('这些关系在剧情中何时同时成立？').waitFor()
      const decide = async (index, action, reason) => {
        await group.getByText('处理判断', { exact: true }).nth(index).click({ timeout: 3000 })
        await group.getByLabel('处理方式').selectOption(action)
        await group.getByLabel('决定理由').fill(reason)
        await button('采用本章决定').click()
      }
      const patch = change => send(studio + '/chapters/' + id, { relation_decisions: [change] }, 'PATCH')
      await assert.rejects(patch({ action: '暂缓', reason: '  ', evidence: [record] }), /422/)
      // 界面按整组原判提交。任何一项分组依据不同都不能改到本组。
      for (const change of [
        { code: 'member' }, { source: people[1].id }, { target: people[2].id }, { scope: '过去' },
        { restriction: '限于白天' }, { qualifiers: { position: '经理' } },
        { period: { ...record.period, when: '2024年1月3日' } }, { basis: 'address' },
        { pending_review: true }, { review_reason: 'pending' },
      ]) {
        await assert.rejects(patch({ action: '暂缓', reason: '与现值不符', evidence: [{ ...record, ...change }] }), /409/)
      }
      await decide(0, '分期保留', '离职后另聘')
      await button('保存').click()
      await page.getByText('章节已保存').waitFor()
      await open()
      await button('剧情事实').click()
      await group.getByText('人工决定 · 分期保留 · 离职后另聘').waitFor()
      const saved = await read()
      assert.equal(saved.raw_text, raw)
      assert.equal(saved.manual_decisions.at(-1).reason, '离职后另聘')
      assert.deepEqual(saved.understanding.relations.slice(1), facts.relations.slice(1))
      await decide(0, '纠正理解', '顾问只在七日受聘')
      await decide(0, '有意留白', '不交代乙厂细节')
      await decide(0, '暂缓', '需核对日期')
      await button('保存').click()
      await page.getByText('章节已保存').waitFor()
      await open()
      await button('剧情事实').click()
      const edited = await read()
      assert.deepEqual(edited.understanding.relations.map(item => item.decision.action),
        ['分期保留', '纠正理解', '有意留白', '暂缓'])
      assert.ok(edited.understanding.relations.slice(1).every(item => item.pending_review))
      await group.getByText('人工决定 · 有意留白 · 不交代乙厂细节').waitFor()
      return
    }
    if (family) {
      assert.equal(await group.getByText('待语义复核').count(), 0)
      await group.getByRole('button', { name: other, exact: true }).click()
      for (const predicate of ['父母', '师从', '合伙人']) {
        await group.getByText('江涛 · ' + predicate + ' · 林渡', { exact: true }).waitFor()
      }
      await group.getByText('开场 · 养父').waitFor()
      const history = () => send(studio + '/chapters/' + id + '/history')
      const initial = await history()
      const familyLink = group.getByText('开场 · 养父').locator('..')
      await familyLink.getByText('处理判断').click()
      await familyLink.getByLabel('处理方式').selectOption('补充适用限制', { timeout: 2000 })
      await familyLink.getByRole('textbox', { name: '补充适用限制' }).fill('只在家宴后揭示')
      await button('采用本章决定').click()
      await button('保存').click()
      await page.getByText('章节已保存').waitFor()
      await open()
      await button('剧情事实').click()
      await group.getByText('人工决定 · 补充适用限制 · 只在家宴后揭示').waitFor()
      const [latest, ...older] = await history()
      assert.deepEqual(older, initial)
      assert.equal(latest.raw_text, raw)
      assert.deepEqual(latest.understanding.relations, initial[0].understanding.relations.map(record =>
        record.code === 'parent' ? { ...record, decision: { action: '补充适用限制', reason: '只在家宴后揭示' } } : record))
      const partner = group.getByText('林渡 · 合伙人 · 江涛', { exact: true }).locator('..')
      await partner.getByText('处理判断').click()
      await partner.getByLabel('处理方式').selectOption('核实不存在并移除')
      await partner.getByLabel('决定理由').fill('作者核实合伙人只是戏称，双方未合伙')
      await partner.getByText(/保存后移除本组自动关系/).waitFor()
      await button('采用本章决定').click()
      assert.deepEqual((await read()).understanding.relations, latest.understanding.relations)
      const access = async denied_actions => {
        const response = await page.request.post(api + '/test/runtime-controls', {
          data: { subject: ['default', 'admin'], denied_actions },
        })
        assert.ok(response.ok())
      }
      await access(['update'])
      const revoked = page.waitForResponse(r => r.request().method() === 'PATCH' && r.url().endsWith('/chapters/' + id))
      await button('保存').click()
      assert.equal((await revoked).status(), 403)
      await page.getByText('无权访问此章节').first().waitFor()
      assert.deepEqual(await history(), [latest, ...older])
      assert.deepEqual((await read()).understanding.relations, latest.understanding.relations)
      await access([])
      await button('核实保存结果').click()
      await button('保存').click()
      await page.getByText('章节已保存').waitFor()
      const [removed, ...previous] = await history()
      assert.deepEqual(previous, [latest, ...older])
      assert.deepEqual(removed.understanding.relations, latest.understanding.relations.filter(r => r.code !== 'partner'))
      assert.deepEqual(removed.manual_decisions.at(-1).evidence, facts.relations.filter(r => r.code === 'partner'))
      await open()
      await analyze('分析剧情事实')
      assert.deepEqual((await read()).understanding.relations, removed.understanding.relations)
      return
    }
    await group.getByText('待语义复核').waitFor()
    for (const [name, description] of [['林渡', '林渡 · 拥有 · 铜表'], ['铜表', '铜表 · 归…所有 · 林渡']]) {
      await group.getByRole('button', { name, exact: true }).click()
      await group.getByText(description, { exact: true }).waitFor()
      await group.getByText('开场 · 不展示表面').waitFor()
      await group.getByRole('button', { name: raw }).click()
      assert.deepEqual(await field('章节原文').evaluate(el => [el.selectionStart, el.selectionEnd]), [0, raw.length])
    }
    const chapter = await read()
    assert.deepEqual(chapter.understanding.relations, facts.relations)
    assert.equal(chapter.understanding.events?.length ?? 0, 0)
  } finally {
    await cleanup()
  }
}
