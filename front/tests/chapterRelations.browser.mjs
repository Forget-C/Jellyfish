import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

await verifyRelations(false, false, true)

for (const family of [false, true]) await verifyRelations(family)

await verifyRelations(false, true)

async function verifyRelations(family, jobs = false, rights = false) {
  const raw = rights ? '2024年1月1日至2024年1月3日工程师与江涛共有眼镜，前者拥有四成并亲递给林渡受托保管至该日。2024年1月2日借用并接过，次日买下生效。' : jobs ? '林渡2024年1月1日任甲厂厂长，2024年1月4日离职，2024年1月7日再入职任顾问，同时从2024年1月2日至2024年1月9日任乙厂技师，三天后另任讲师。' : family ? '林渡是江涛的养父、导师兼合伙人。' : '林渡拥有铜表。'
  const other = family ? '江涛' : '铜表'
  const identities = (rights ? ['工程师', '眼镜', '江涛', '林渡'] : jobs ? ['林渡', '甲厂', '乙厂'] : ['林渡', other]).map((name, i) => ({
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
  const relations = rights ? [
    part, { ...part, source: 1, target: 0, reverse: true }, transfer(2, 'owns', 1, end),
    transfer(3, 'keeps', 1, end), transfer(3, 'holds', 2), transfer(3, 'owns', 3),
  ] : jobs ? [
    job(1, '厂长', '2024年1月1日', '2024年1月4日'), job(1, '顾问', '2024年1月7日'),
    job(2, '技师', '2024年1月2日', '2024年1月9日'), job(2, '讲师', '三天后'),
  ] : family ? ['parent', 'mentor', 'partner'].flatMap(code => {
    const row = { ...link, code, basis: 'story', restriction: '', qualifiers: code === 'parent' ? { term: '养父' } : {} }
    return [row, { ...row, source: 1, target: 0, reverse: code !== 'partner' }]
  }) : [link, { ...link, source: 1, target: 0, reverse: true }]
  const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
    prefix: 'chapter-relations-', port: 15262, apiPort: 18262,
    env: { JELLYFISH_SOURCE_AGENT: '1', CANVAS_TEST_CONTEXT: '1',
      CANVAS_BROWSER_FACTS: JSON.stringify({ events: [], relations }),
      CANVAS_BROWSER_CLASSIFICATIONS: JSON.stringify({ classifications: [{ excerpt: raw, category: '剧情正文' }] }),
      CANVAS_BROWSER_ANALYSIS: JSON.stringify({ identities }),
      CANVAS_BROWSER_REFERENCES: '[]', CANVAS_BROWSER_MENTIONS: JSON.stringify(mentions) },
  })
  try {
    const page = await device()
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
      const receipt = page.waitForResponse(r => r.url().endsWith('/analysis/tasks'))
      await button(name).click()
      const task = (await (await receipt).json()).data.task_id
      await button('取消分析').waitFor({ state: 'hidden' })
      const result = await send(api + '/api/v1/film/tasks/' + task + '/result')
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
    assert.equal(refs.source_mentions.length, identities.length)
    const facts = await analyze('分析剧情事实')
    assert.equal(facts.events?.length ?? 0, 0)
    assert.equal(facts.relations.length, rights ? 5 : jobs ? 4 : family ? 3 : 1)
    const [record] = facts.relations
    assert.deepEqual([record.source, record.target], people.slice(0, 2).map(item => item.id))
    assert.deepEqual((await read()).understanding.relations, facts.relations)
    assert.deepEqual((await analyze('分析剧情事实')).relations, facts.relations)
    await button('保存').click()
    await page.getByText('章节已保存').waitFor()
    await open()
    await button('故事身份').click()
    assert.deepEqual((await read()).understanding.relations, facts.relations)
    const group = page.getByRole('region', { name: '对象关系' })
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
    if (jobs) {
      const date = group.getByLabel('剧情日期')
      const day = async value => {
        await date.fill('2024-01-0' + value)
        return (await group.locator('p').allTextContents()).join(' ')
      }
      await date.waitFor({ timeout: 5000 })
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
      return
    }
    if (family) {
      assert.equal(await group.getByText('待语义复核').count(), 0)
      await group.getByRole('button', { name: other, exact: true }).click()
      for (const predicate of ['父母', '师从', '合伙人']) {
        await group.getByText('江涛 · ' + predicate + ' · 林渡', { exact: true }).waitFor()
      }
      await group.getByText('开场 · 养父').waitFor()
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
