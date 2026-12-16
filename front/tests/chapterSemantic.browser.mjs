import assert from 'node:assert/strict'
import { isDeepStrictEqual } from 'node:util'
import { writeFileSync } from 'node:fs'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup, output } = await chapterDeliveryRuntime({
  prefix: 'chapter-semantic-', port: 5637, apiPort: 9637,
  env: { CANVAS_TEST_CONTEXT: '1', CANVAS_TEST_MEASURE_TEXT: '1' },
})
const usage = []
const clue = (quote, kind = '直接') => ({ quote, kind, condition: '上下文核对' })
const mention = (excerpt, target, ...clues) => ({ excerpt, name: excerpt, kind: '描述', target, clues })
const reference = (excerpt, role, targets, quote) => ({ excerpt, role, targets, evidence: [quote],
  certainty: targets.length ? '已确定' : '有意留白', reason: '按前后动作核对' })
const passage = (excerpt, mentions, references = []) => ({ excerpt, category: '剧情正文', mentions, references })

try {
  const page = await device()
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const button = name => page.getByRole('button', { name, exact: true })
  const analyze = async (title, classifications, source_identities = []) => {
    const started = Date.now()
    const index = usage.length + 1
    const id = 'semantic-' + index
    const raw_text = classifications.map(row => row.excerpt).join('')
    await send(controls, { sample_analysis: { classifications } })
    await send(studio + '/chapters', { id, index: 90 + index, project_id: 'canvas-project', title, raw_text, source_identities })
    await page.goto(origin + '/projects/canvas-project?tab=chapters&edit=' + id)
    await button('分析原文').click()
    await page.getByText('理解尚未保存').waitFor()
    await button('保存').click()
    await page.getByText('章节已保存').waitFor()
    const url = studio + '/chapters/' + id
    const { understanding } = await send(url)
    const receipt = await send(controls)
    assert.equal(receipt.model_invocations, index)
    usage.push({ title, elapsedMs: Date.now() - started, ...receipt.text_sizes.at(-1) })
    for (const ref of understanding.references ?? []) {
      for (const e of ref.evidence) assert.equal(raw_text.slice(e.start, e.end), e.excerpt)
    }
    for (const row of [...understanding.mentions, ...(understanding.references ?? [])]) {
      assert.equal(raw_text.slice(row.start, row.end), row.excerpt)
      for (const c of row.clues ?? []) assert.equal(raw_text.slice(c.start, c.end), c.quote)
    }
    return { ...understanding, edit: async data => (await send(url, data, 'PATCH')).understanding }
  }

  const east = '东门保安小王扶住西门另一名保安小王。'
  const west = '东门小王松手，西门小王却拉住了他。'
  const guards = await analyze('同称谓', [
    passage(east, [mention('东门保安小王'), mention('西门另一名保安小王')]),
    passage(west, [mention('东门小王', '东门保安小王', clue(east)), mention('西门小王', '西门另一名保安小王', clue(east))],
      [reference('松手', '动作主体', [3], west), reference('拉住', '动作主体', [4], west), reference('他', '受事', [3], west)]),
  ])
  // 期望分区独立于提供方的序号、候选和系统生成的 ID。仅在同一章内统计无序对。
  const score = (result, terms, groups, actions) => {
    const rows = result.mentions
    const metrics = usage.at(-1)
    const missing = terms.filter(term => !rows.some(row => row.excerpt === term))
    const invented = rows.filter(row => !terms.includes(row.excerpt))
    assert.deepEqual(rows.map(r => r.excerpt), terms)
    assert.equal(groups.length, terms.length)
    assert.deepEqual(result.references.map(r => [r.excerpt, r.role]), actions.map(([term, role]) => [term, role]))
    const ids = rows.map(row => row.identity_id)
    assert.ok(ids.every(Boolean))
    Object.assign(metrics, { mentions: terms.length, omissions: missing.length, invented: invented.length, mustJoin: 0, mustSeparate: 0,
      falseJoin: 0, missedJoin: 0, references: actions.length, wrongTarget: 0 })
    for (let i = 0; i < groups.length; i++) {
      for (let j = 0; j < i; j++) {
        const same = groups[i] === groups[j]
        metrics[same ? 'mustJoin' : 'mustSeparate']++
        if ((ids[i] === ids[j]) !== same) metrics[same ? 'missedJoin' : 'falseJoin']++
      }
    }
    assert.equal(metrics.falseJoin + metrics.missedJoin, 0, metrics.title)
    actions.forEach(([, , expected], i) => {
      const row = result.references[i]
      assert.equal(row.certainty, expected.length ? '已确定' : '有意留白')
      if (!isDeepStrictEqual(row.targets, expected.map(label => ids[groups.indexOf(label)]))) metrics.wrongTarget++
      assert.ok(row.evidence.length)
    })
    assert.equal(metrics.wrongTarget, 0, metrics.title)
    metrics.withheld = result.references.filter(r => r.certainty === '有意留白').length
    metrics.identityCount = new Set(ids).size
    metrics.positions = result.references.map(r => [r.start, r.end])
    metrics.mentionPositions = rows.map(r => [r.start, r.end])
    metrics.groups = groups
    metrics.bindings = actions.map(([, , labels]) => labels.join(''))
  }
  score(guards, ['东门保安小王', '西门另一名保安小王', '东门小王', '西门小王'], 'ABAB',
    [['松手', '动作主体', ['A']], ['拉住', '动作主体', ['B']], ['他', '受事', ['A']]])

  const give = '甲把红伞交给乙。'
  const pass = '乙接过，转身递给丙。'
  const leave = '三人一起离开。'
  score(await analyze('转手', [
    passage(give, [mention('甲'), mention('红伞'), mention('乙')], [reference('交给', '接收者', [3], give)]),
    passage(pass, [mention('乙接过', '乙', clue(give + pass)), mention('丙')], [
      reference('接过', '物品', [2], give), reference('转身', '动作主体', [4], pass),
      reference('递给', '物品', [2], give), reference('丙', '接收者', [5], pass)]),
    passage(leave, [], [reference('三人', '动作主体', [1, 3, 5], give + pass)]),
  ]), ['甲', '红伞', '乙', '乙接过', '丙'], 'APBBC', [['交给', '接收者', ['B']], ['接过', '物品', ['P']],
    ['转身', '动作主体', ['B']], ['递给', '物品', ['P']], ['丙', '接收者', ['C']], ['三人', '动作主体', ['A', 'B', 'C']]])

  const blank = '甲乙并肩站着。他笑了。叙述者刻意不说明是谁。'
  score(await analyze('留白', [passage(blank, [mention('甲'), mention('乙')],
    [reference('他', '动作主体', [], '叙述者刻意不说明是谁。')])]), ['甲', '乙'], 'AB', [['他', '动作主体', []]])

  const mistaken = '阿青以为访客是哥哥。'
  const truth = '访客摘帽，原来是弟弟。'
  score(await analyze('误认', [
    passage(mistaken, [mention('阿青'), mention('访客'), mention('哥哥', undefined, clue(mistaken, '误认'))]),
    passage('她叫他哥哥。', [mention('叫他哥哥', '哥哥', clue(mistaken))], [
      reference('她', '动作主体', [1], mistaken), reference('他', '受事', [2], mistaken)]),
    passage(truth, [mention('访客摘帽', '访客', clue(truth)), mention('弟弟', '访客', clue(truth))]),
  ]), ['阿青', '访客', '哥哥', '叫他哥哥', '访客摘帽', '弟弟'], 'AVGGVV',
  [['她', '动作主体', ['A']], ['他', '受事', ['V']]])

  const switchText = '东门保安扶起西门保安，他先松手，西门保安说他自己站得稳。'
  const change = await analyze('同句切换', [passage(switchText,
    [mention('东门保安'), mention('西门保安'), mention('西门保安说', '西门保安', clue(switchText))], [
      reference('他', '松手者', [1], '东门保安扶起西门保安'),
      reference('他', '站立者', [3], '西门保安说他自己站得稳'),
    ])])
  score(change, ['东门保安', '西门保安', '西门保安说'], 'ABB', [['他', '松手者', ['A']], ['他', '站立者', ['B']]])
  assert.deepEqual(change.references.map(row => row.start), [switchText.indexOf('他'), switchText.lastIndexOf('他')])

  const team = '处置队进门。一名队员举手。全队停步，他继续向前。'
  const crowd = await analyze('群体与个体', [passage(team, [mention('处置队'), mention('一名队员')], [
    { ...reference('全队', '停步者', [1], '处置队进门'), scope: '群体本身' },
    reference('他', '前进者', [2], '一名队员举手'),
  ])])
  score(crowd, ['处置队', '一名队员'], 'AB', [['全队', '停步者', ['A']], ['他', '前进者', ['B']]])
  assert.equal(crowd.references[0].scope, '群体本身')

  const age = '少年林青捡起铜铃。四十年后，老年林青摸着当年捡到的那只铜铃。'
  score(await analyze('年龄变化', [passage(age, [
    mention('少年林青'), mention('铜铃'), mention('老年林青', '少年林青', clue(age)),
    mention('当年捡到的那只铜铃', '铜铃', clue(age)),
  ], [reference('摸着', '动作主体', [3], age)])]),
  ['少年林青', '铜铃', '老年林青', '当年捡到的那只铜铃'], 'ABAB', [['摸着', '动作主体', ['A']]])

  const A = '红围巾客人进门。'
  const B = '戴眼镜的客人坐下。'
  const C = '进门的红围巾客人就是坐下的眼镜客人。'
  const D = '坐下的眼镜客人正是刚才戴红围巾进门的那人。'
  const conflict = '两位客人同时握手，一位戴红围巾，另一位戴眼镜。'
  const mistake = '小柳误以为' + C
  const anchor = { id: 'guest', name: '红围巾客人', start: 0, end: 5, excerpt: '红围巾客人', source: 'manual', mentioned_only: false }
  const control = '小柳倒茶。小柳收杯。'
  const prefix = A + B + control
  const bridge = async (title, ...facts) => {
    const result = await analyze(title, [
      passage(A, [mention('红围巾客人', 'i1', clue(A))]),
      passage(B, [mention('戴眼镜的客人', 'i1', ...facts.map(q =>
        clue(q, q === conflict ? '明确不同' : q === mistake ? '误认' : '直接')))]),
      passage(control, [mention('小柳'), mention('小柳收杯', '小柳', clue(control))]),
      ...facts.map(q => passage(q, [])),
    ], [anchor])
    assert.equal(result.mentions.length, 4)
    const [first, second, tea, cup] = result.mentions
    assert.equal(first.identity_id, 'guest')
    assert.equal(tea.identity_id, cup.identity_id)
    assert.notEqual(tea.identity_id, first.identity_id)
    const update = async change => {
      const next = await result.edit(change)
      assert.deepEqual(next.mentions.slice(2), [tea, cup])
      return next.mentions[1]
    }
    Object.assign(usage.at(-1), { matched: first.identity_id === second.identity_id,
      clues: second.clues.map(c => c.kind), controlMatched: tea.identity_id === cup.identity_id })
    return { second, update, result }
  }
  const single = await bridge('唯一依据', C)
  assert.equal(single.second.identity_id, 'guest')
  const withdrawn = await single.update({ raw_text: prefix })
  assert.notEqual(withdrawn.identity_id, 'guest')
  assert.match(withdrawn.question, /待定/)
  usage.at(-1).afterWithdrawal = withdrawn.identity_id === 'guest'
  const both = await bridge('双依据', C, D)
  assert.equal(both.second.evidence, C)
  const retained = await both.update({ raw_text: prefix + D })
  assert.equal(retained.identity_id, 'guest')
  assert.equal(retained.evidence, D)
  assert.deepEqual(retained.clues.map(c => c.quote), [D])

  usage.at(-1).afterWithdrawal = retained.identity_id === 'guest'
  const disputed = await bridge('冲突', conflict, C)
  assert.notEqual(disputed.second.identity_id, 'guest')
  assert.deepEqual(disputed.second.clues.map(c => c.quote), [conflict, C])
  assert.deepEqual(disputed.result.summaries.guest.conflicts, [1])
  const compact = await disputed.result.edit({ condensed_text: '客人进门坐下。' })
  assert.deepEqual(compact.summaries.guest.conflicts, [1])
  assert.deepEqual(compact.mentions, disputed.result.mentions)
  usage.at(-1).retainedConflicts = compact.summaries.guest.conflicts.length
  const error = await bridge('中间误认', mistake, conflict)
  assert.notEqual(error.second.identity_id, 'guest')
  assert.deepEqual(error.second.clues.map(c => c.kind), ['误认', '明确不同'])
  const manual = await bridge('人工排除', C)
  assert.equal(manual.second.identity_id, 'guest')
  const excluded = await manual.update({ source_identities: [{ ...anchor, references: [{
    start: A.length, end: A.length + 6, excerpt: '戴眼镜的客人', targets: [], excluded: ['guest'], certainty: '未知',
  }] }] })
  assert.match(excluded.question, /人工排除/)
  assert.notEqual(excluded.identity_id, 'guest')
  assert.equal(excluded.clues[0].quote, C)
  usage.at(-1).afterManualExclusion = excluded.identity_id === 'guest'
  assert.equal((await send(controls)).model_invocations, usage.length)
  writeFileSync(output + '/semantic.json', JSON.stringify(usage, null, 2))
} finally { await cleanup() }
