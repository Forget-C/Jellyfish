import { scriptPlan, verifyScript } from './script-facts.mjs'
import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
import { createChapter, enterUnderstanding } from './chapter-entry.mjs'

const shooting = process.env.S08_SHOOTING_CUSTODY === '1'
const script = shooting || process.env.S07_SCRIPT_CUSTODY === '1'
const parties = ['工程师', '林渡', '眼镜']
const owns = { source: 0, target: 2, code: 'owns' }
const owners = [['工程师', 'owns', '眼镜'], ['林渡', 'owns', '眼镜']]

function deal(kind) {
  const raw = '2024年1月1日工程师与林渡约定' + kind + '，工程师从2024年1月1日至2024年1月3日拥有眼镜，' +
    '2024年1月3日' + kind + '生效，林渡开始拥有眼镜。'
  return verify(raw, parties, [], [
    { ...owns, period: { change: 'started', when: '2024年1月1日', until: '2024年1月3日' } },
    { ...owns, source: 1, period: { change: 'started', when: '2024年1月3日' } },
  ], owners, [], rows => {
    assert.equal(rows[0].period.when, '2024年1月1日')
    assert.equal(rows[0].period.until, '2024年1月3日')
    assert.equal(rows[1].period.when, '2024年1月3日')
  })
}

function delivery(raw, names, excerpt, giver, item, recipient, action = '递给') {
  const start = raw.indexOf(excerpt)
  const position = id => raw.indexOf(names[id], start)
  const roles = ['递交者', '被递交物', '接收方']
  return {
    start, excerpt, action, nature: '实际发生', layer: '现实', story_time: '待定', audience: '可见',
    participants: [giver, item, recipient].map((id, i) => ({
      identity_id: id, role: roles[i], start: position(id), excerpt: names[id],
    })),
    transfer: { giver: position(giver), item: position(item), recipient: position(recipient) },
    outcome: { start: raw.indexOf(names[recipient] + '接住了', start), excerpt: names[recipient] + '接住了' },
  }
}

function single(kind) {
  const owner = '工程师拥有眼镜。'
  const missed = kind === 'miss'
  const returned = kind === 'return'
  const sentence = returned ? '林渡把眼镜交还工程师，工程师接住了。' :
    '工程师把眼镜递给林渡，林渡' + (missed ? '未接住。' : '接住了。')
  const raw = owner + sentence
  const event = returned ? delivery(raw, parties, sentence, 1, 2, 0, '交还') : delivery(raw, parties, sentence, 0, 2, 1)
  if (missed) {
    delete event.transfer
    event.outcome = { start: raw.indexOf('未接住'), excerpt: '未接住' }
  }
  const roles = returned ? ['林渡', '眼镜', '工程师'] : ['工程师', '眼镜', '林渡']
  return verify(raw, parties, [event], [{ ...owns, excerpt: owner }], [owners[0]], [roles])
}

const cases = {
  return: () => single('return'),
  miss: () => single('miss'),
  direct: () => single('direct'),
  sale: () => deal('买卖'),
  gift: () => deal('赠与'),
  shares: () => verify('工程师与林渡共同拥有眼镜，工程师占四成，林渡占六成。', parties, [],
    [{ ...owns, qualifiers: { share: '四成' } }, { ...owns, source: 1, qualifiers: { share: '六成' } }],
    owners, [], rows => assert.deepEqual(rows.map(r => r.qualifiers.share), ['四成', '六成'])),
  loan: () => verify('工程师拥有眼镜，林渡借用眼镜。', parties, [],
    [owns, { source: 1, target: 2, code: 'uses' }], [['工程师', 'owns', '眼镜'], ['林渡', 'uses', '眼镜']]),
  multi: async () => {
    const first = '林渡把眼镜递给阿旧，阿旧接住了。'
    const second = '与此同时，阿旧把镜盒递给林渡，林渡接住了。'
    const raw = first + second
    const names = ['林渡', '阿旧', '眼镜', '镜盒']
    await verify(raw, names, [delivery(raw, names, first, 0, 2, 1), delivery(raw, names, second, 1, 3, 0)], [], [],
      [['林渡', '眼镜', '阿旧'], ['阿旧', '镜盒', '林渡']])
  },
  custody: () => verify('工程师委托林渡保管眼镜。', parties,
    [], [{ source: 1, target: 2, code: 'keeps' }], [['林渡', 'keeps', '眼镜']]),
}
for (const key of process.argv.length > 2 ? process.argv.slice(2) : Object.keys(cases)) await cases[key]()

async function verify(raw, names, events, claims, expected, transfers = [], details) {
  const identities = names.map(name => ({
    unit: 1, name, excerpt: raw.slice(raw.indexOf(name), raw.indexOf(name) + name.length + 1), reason: '具名',
    attributes: { kind: ['眼镜', '镜盒'].includes(name) ? 'object' : 'person' },
  }))
  const references = names.flatMap((name, i) =>
    Array.from(raw.matchAll(new RegExp(name, 'g')), (_, n) => ({
      excerpt: name, occurrence: n + 1, targets: [i], certainty: '已确定', role: '提及', reason: '原名', evidence: [identities[i].excerpt],
    })))
  const relations = claims.map(row => ({ start: 0, excerpt: raw, scope: '现实', ...row }))
  const findings = relations.filter(r => r.code === 'owns').map(claim => ({
    claim, kind: '客观归属', reason: claim.excerpt, counter: [],
  }))
  const links = { events: events.map((_, i) => i + 1), relations: relations.map((_, i) => i + 1) }
  const outline = { summary: raw, ...links, items: [{ kind: '重要变化', text: raw, ...links }] }
  const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
    prefix: 'chapter-custody-', port: shooting ? 16841 : script ? 16725 : 35711, apiPort: script ? 19725 : 38711,
    env: { ...(script && { CANVAS_BROWSER_NOVEL: JSON.stringify({ [raw]: scriptPlan(raw) }) }),
      CHAPTER_IDENTITY_TEST: '1', CANVAS_TEST_EMPTY_PROJECT: '1', JELLYFISH_SOURCE_AGENT: '1',
      CANVAS_BROWSER_EXPECT_SOURCE: raw,
      CANVAS_BROWSER_CLASSIFICATIONS: JSON.stringify({ classifications: [{ excerpt: raw, category: '剧情正文' }] }),
      CANVAS_BROWSER_ANALYSIS: JSON.stringify({ identities }), CANVAS_BROWSER_REFERENCES: JSON.stringify(references),
      CANVAS_BROWSER_OWNER_REVIEW: JSON.stringify({ findings }),
      CANVAS_BROWSER_FACTS: JSON.stringify({ events, relations }), CANVAS_BROWSER_OUTLINE: JSON.stringify(outline) },
  })
  try {
    const page = await device()
    const controls = api + '/test/runtime-controls'
    const { send } = storyboardRequests(page, controls)
    const url = origin + '/projects/canvas-project?tab=chapters'
    await enterUnderstanding({ page, url, index: 1, title: '保管', raw })
    const button = name => page.getByRole('button', { name, exact: true })
    const analyze = async name => {
      if (!await button(name).isVisible()) await button('分析设置').click()
      const receipt = page.waitForResponse(r => r.url().endsWith('/analysis/tasks'))
      await button(name).click()
      const task = (await (await receipt).json()).data.task_id
      await button('取消分析').waitFor({ state: 'hidden' })
      const result = await send(api + '/api/v1/film/tasks/' + task + '/result')
      assert.equal(result.status, 'succeeded', JSON.stringify(result))
      console.log(name, task, result.result.budget.task.used.requests)
      return result.result
    }
    await analyze('仅内容分类')
    await button('故事身份').click()
    const people = (await analyze('仅全文身份')).identity_reading
    await button('自动身份 ' + names.length).waitFor()
    const byId = Object.fromEntries(people.identities.map(row => [row.id, row.name]))
    const refs = (await analyze('逐处指代')).references
    assert.equal(refs.length, references.length)
    const facts = await analyze('分析剧情事实')
    assert.ok(refs.every(r => r.certainty === '已确定'))
    assert.deepEqual(facts.relations.map(r => [byId[r.source], r.code, byId[r.target]]), expected)
    details?.(facts.relations)
    assert.ok(facts.relations.every(r => !r.pending_review))
    if (raw.includes('未接住')) {
      assert.equal(facts.events[0].outcome.excerpt, '未接住')
      assert.ok(!facts.events[0].transfer)
    } else {
      assert.deepEqual(facts.events.map(({ transfer }) =>
        [byId[transfer.ended], byId[transfer.item], byId[transfer.started]]), transfers)
    }
    assert.deepEqual(facts.events.map(e => e.participants.map(p => byId[p.identity_id])), transfers)
    for (const event of facts.events) {
      assert.deepEqual(event.participants.map(p => p.role), ['递交者', '被递交物', '接收方'])
      for (const p of event.participants) assert.equal(raw.slice(p.start, p.end), byId[p.identity_id])
    }
    const generated = (await analyze('生成大纲')).outline
    assert.equal(generated.summary, raw)
    assert.deepEqual(generated.events, facts.events)
    assert.deepEqual(generated.relations ?? [], facts.relations)
    const prompts = (await send(controls)).analysis_calls.map(value => JSON.parse(value))
    assert.deepEqual(prompts.at(-1).relations ?? [], facts.relations)
    const id = await createChapter(page, false)
    const fresh = await device()
    await fresh.goto(url)
    await fresh.getByRole('button', { name: /保管 · 编辑章节/ }).click()
    await fresh.getByRole('button', { name: '故事理解', exact: true }).click()
    await fresh.getByText(raw, { exact: true }).first().waitFor()
    const read = storyboardRequests(fresh, controls).send
    const chapter = await read(studio + '/chapters/' + id)
    assert.equal(chapter.raw_text, raw)
    assert.equal(chapter.summary, raw)
    assert.deepEqual(chapter.understanding.outline, generated)
    assert.deepEqual(chapter.understanding.relations ?? [], facts.relations)
    assert.deepEqual(chapter.understanding.events, facts.events)
    assert.equal((await read(controls)).analysis_calls.length, prompts.length)
    if (script) {
      await fresh.getByRole('button', { name: '剧本', exact: true }).click()
      await fresh.getByRole('button', { name: '生成剧本', exact: true }).click()
      const path = studio + '/chapters/' + id
      await verifyScript(fresh, api, path, chapter, read)
      if (shooting) {
        const { checkPreparation } = await import('./script-handoff.mjs')
        await checkPreparation(fresh, read, path)
        await fresh.getByRole('button', { name: '进入拍摄准备' }).click()
        await fresh.getByText('场记核对', { exact: true }).click({ timeout: 4000 })
        const record = await fresh.getByRole('region', { name: '剧本承接' }).innerText()
        if (raw.includes('委托')) {
          assert.match(record, /受托者 · 林渡 · 眼镜/)
          assert.doesNotMatch(record, /物主 · 林渡|使用者 · 林渡/)
        }
        if (raw.includes('借用')) {
          assert.match(record, /物主 · 工程师 · 眼镜/)
          assert.match(record, /使用者 · 林渡 · 眼镜/)
          assert.doesNotMatch(record, /物主 · 林渡/)
        }
        console.log(record)
      }
    }
    console.log('正式重读', raw, id, chapter.basis_version)
  } finally {
    await cleanup()
  }
}
