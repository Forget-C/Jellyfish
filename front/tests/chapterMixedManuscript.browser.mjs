import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
import { createChapter } from './chapter-entry.mjs'

const raw = `镜01
黑衣人：“在吗？”
他敲门。

镜07
背景：旧屋临江。
拍摄：黑衣人就是林渡，禁止露脸。
场记：首镜他敲门。
镜01
黑衣人：“在吗？”
下集才开门。
片尾时长待定。`
const lines = raw.split('\n').filter(Boolean)
const classifications = lines.map((excerpt, i) => ({
  excerpt, ...([
    { category: '剧本结构', marker: '镜号' }, { category: '剧情正文' },
    { category: '剧情正文' }, { category: '剧本结构', marker: '镜号' },
    { category: '背景设定' },
    { category: '拍摄要求', marker: '拍摄约束', keep: ['分镜设计', '故事身份'] },
    { category: '连续性说明', scope: '首镜敲门' },
    { category: '剧本结构', marker: '镜号' }, { category: '剧情正文' },
    { category: '跨集说明', scope: '下集' },
    { category: '待定事项', scope: '片尾', question: '片尾多长？' },
  ][i]),
}))
const identities = [{ unit: 6, name: '林渡', excerpt: '黑衣人就是林渡',
  attributes: { kind: 'person' }, reason: '拍摄说明明示身份' }]
const references = [{ excerpt: '他', occurrence: 1, targets: [0], role: '主体',
  certainty: '已确定', reason: '承接对白', evidence: [lines[5]] }]
const start = raw.indexOf('他敲门')
const events = [{ start, excerpt: '他敲门。', action: '敲门', nature: '实际发生', layer: '现实',
  audience: '可见', story_time: '首镜', participants: [{ identity_id: 0, role: '敲门者', start, excerpt: '他' }],
  accounts: [{ start: raw.indexOf('场记'), excerpt: lines[6], viewpoint: '场记' }] }]
const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'chapter-mixed-', port: 31603, apiPort: 32603,
  env: { CANVAS_TEST_EMPTY_PROJECT: '1', JELLYFISH_SOURCE_AGENT: '1', CANVAS_BROWSER_EXPECT_SOURCE: raw,
    CANVAS_BROWSER_CLASSIFICATIONS: JSON.stringify({ classifications }),
    CANVAS_BROWSER_ANALYSIS: JSON.stringify({ identities }),
    CANVAS_BROWSER_REFERENCES: JSON.stringify(references), CANVAS_BROWSER_FACTS: JSON.stringify({ events }) },
})
try {
  let page = await device()
  const controls = api + '/test/runtime-controls'
  const { send, track } = storyboardRequests(page, controls)
  const calls = async () => ((await send(controls)).analysis_calls ?? []).map(value => JSON.parse(value))
  const project = await send(studio + '/projects', { id: 'mixed', name: '补稿测试', style: '真人都市' })
  const url = origin + '/projects/' + project.id + '?tab=chapters'
  const button = name => page.getByRole('button', { name, exact: true })
  const field = name => page.getByRole('textbox', { name, exact: true })
  const editor = () => field('章节原文')
  const selection = () => editor().evaluate(el => [el.selectionStart, el.selectionEnd])
  const open = async () => {
    await page.goto(url)
    await button(/江边 · 编辑章节/).click()
  }
  await page.goto(url)
  await button(/新建章节/).click()
  await page.getByRole('radio', { name: '已有章节内容' }).check()
  await field('章节名称').fill('江边')
  const id = await createChapter(page, false)
  const path = studio + '/chapters/' + id
  const empty = await send(path)
  assert.equal(empty.raw_text, '')
  assert.deepEqual(empty.source_classifications, [])
  assert.deepEqual(empty.source_identities, [])
  assert.equal((await send(path + '/history')).length, 1)
  await open()
  assert.equal(await editor().inputValue(), '')
  assert.deepEqual(await calls(), [])
  await button('版本历史').click()
  await button(/比较记录 #/).click()
  const original = field('记录 · 章节原文')
  assert.equal(await original.inputValue(), '')
  assert.equal(await original.isEditable(), false)
  await open()
  await editor().fill(raw)
  await button('保存').click()
  await page.getByText('章节已保存').waitFor()
  assert.equal((await send(path)).raw_text, raw)
  assert.deepEqual(await calls(), [])
  const second = raw.lastIndexOf('黑衣人：')
  await editor().evaluate((el, i) => el.setSelectionRange(i, i + 3), second)
  await button('故事理解').click()
  await button('内容分类').click()
  assert.deepEqual(await selection(), [second, second + 3])
  const analyze = async name => {
    if (!await button(name).isVisible()) await button('分析设置').click()
    const receipt = page.waitForResponse(r => r.url().endsWith('/' + id + '/analysis/tasks'))
    await button(name).click()
    const response = await receipt
    assert.ok(response.ok(), await response.text())
    const task = (await response.json()).data.task_id
    await button('取消分析').waitFor({ state: 'hidden' })
    const result = await send(api + '/api/v1/film/tasks/' + task + '/result')
    assert.equal(result.status, 'succeeded', JSON.stringify(result))
    return result.result
  }
  await analyze('仅内容分类')
  const [first] = await calls()
  assert.equal(first.raw_text, raw)
  assert.deepEqual(first.structure.map(row => row.marker), ['镜01', '镜07', '镜01'])
  await button('故事身份').click()
  await analyze('仅全文身份')
  await button('自动身份 1').waitFor()
  await analyze('逐处指代')
  const facts = await analyze('分析剧情事实')
  const received = await calls()
  assert.equal(received.length, 4)
  assert.deepEqual(received[1].units.map(row => row.text), lines)
  assert.equal(received[3].raw_text, raw)
  assert.deepEqual(received[3].classifications.map(row => row.excerpt), lines)
  assert.deepEqual(received[3].identities.map(row => row.name), ['林渡'])
  await button('内容分类').click()
  const go = async (text, offset) => {
    await button('第 ' + (offset + 1) + '–' + (offset + text.length) + ' 字').click()
    assert.deepEqual(await selection(), [offset, offset + text.length])
  }
  const locate = async (text = raw) => {
    for (const i of [text.indexOf('黑衣人：'), text.lastIndexOf('黑衣人：')]) {
      await go(lines[1], i)
    }
  }
  await locate()
  await field('分类疑问').nth(8).fill('第二次是否为回声？')
  await button('保存').click()
  await page.getByText('章节已保存').waitFor()
  await page.context().close()
  page = await device()
  track(page)
  await open()
  assert.equal(await editor().inputValue(), raw)
  await button('故事理解').click()
  await button('内容分类').click()
  await locate()
  assert.equal(await field('分类疑问').nth(8).inputValue(), '第二次是否为回声？')
  assert.equal(await field('分类疑问').last().inputValue(), '片尾多长？')
  const saved = await send(path)
  assert.equal(saved.raw_text, raw)
  assert.deepEqual(saved.source_classifications.map(row => row.category),
    ['剧本结构', '剧情正文', '剧情正文', '剧本结构', '背景设定', '拍摄要求', '连续性说明', '剧本结构', '剧情正文', '跨集说明', '待定事项'])
  assert.deepEqual(saved.source_classifications.map(row => raw.slice(row.start, row.end)), lines)
  assert.ok(!saved.source_classifications[1].question)
  assert.deepEqual(saved.source_classifications[5].keep, ['分镜设计', '故事身份'])
  assert.deepEqual([6, 9, 10].map(i => saved.source_classifications[i].scope), ['首镜敲门', '下集', '片尾'])
  assert.equal(saved.understanding.identity_reading.identities[0].name, '林渡')
  assert.equal(saved.understanding.identity_reading.identities[0].start, raw.indexOf('黑衣人就是'))
  assert.deepEqual(saved.understanding.events.map(row => row.action), ['敲门'])
  assert.deepEqual(saved.understanding.events, facts.events)
  const [knock] = saved.understanding.events
  assert.equal(knock.start, start)
  assert.ok(!knock.needs_review)
  assert.equal(knock.participants[0].identity_id, saved.understanding.identity_reading.identities[0].id)
  assert.equal(knock.participants[0].name, '林渡')
  assert.deepEqual(knock.accounts.map(row => row.start), [raw.indexOf('场记')])
  const history = await send(path + '/history')
  assert.equal(history.length, 3)
  assert.deepEqual(history[0].understanding.events, facts.events)
  assert.equal(history[0].understanding.classifications[8].question, '第二次是否为回声？')
  assert.deepEqual((await send(studio + '/chapters?project_id=' + project.id)).items.map(row => row.id), [id])
  const viewport = page.viewportSize()
  const position = await selection()
  await page.setViewportSize({ ...viewport, width: 390 })
  await page.waitForFunction(() => window.innerWidth === 390)
  assert.equal(await editor().inputValue(), raw)
  assert.deepEqual(await selection(), position)
  await page.setViewportSize(viewport)
  await button('内容分类').click()
  await locate()
  assert.equal(await field('分类疑问').nth(8).inputValue(), '第二次是否为回声？')
  assert.deepEqual(await calls(), received)

  // 将片尾说明移到开头，首镜对白、敲门和场记的语境都保持不变。
  const moved = lines[10] + '\n' + raw.slice(0, raw.lastIndexOf('片尾'))
  await editor().fill(moved)
  await button('内容分类').click()
  await locate(moved)
  await button('保存').click()
  await page.getByText('章节已保存').waitFor()
  const shifted = await send(path)
  assert.equal(shifted.raw_text, moved)
  const [event] = shifted.understanding.events
  assert.equal(event.start, moved.indexOf('他敲门'))
  assert.equal(event.accounts[0].start, moved.indexOf('场记'))
  assert.ok(!event.needs_review)
  assert.deepEqual(await calls(), received)
  const shiftedSecond = moved.lastIndexOf('黑衣人：')
  assert.equal(shifted.source_classifications.find(row => row.start === shiftedSecond).question, '第二次是否为回声？')
  await button('内容分类').click()
  await go(lines[2], event.start)
  await button('剧情事实').click()
  await button('场记 · ' + lines[6]).click()
  assert.deepEqual(await selection(), [event.accounts[0].start, event.accounts[0].end])
  await button('敲门').click()
  assert.deepEqual(await selection(), [event.start, event.end])
  await button('内容分类').click()
  // 复制第二处对白及其紧邻上下文，第一次对白仍能靠下一句消歧。
  await editor().fill(moved + lines.slice(7, 10).join('\n'))
  const ambiguous = button('第 ' + (shiftedSecond + 1) + '–' + (shiftedSecond + lines[1].length) + ' 字')
  assert.ok(await ambiguous.isDisabled())
  await go(lines[1], moved.indexOf('黑衣人：'))
  await go(lines[4], moved.indexOf('背景'))
  await field('分类疑问').nth(4).fill('旧屋在哪一岸？')
  await editor().fill(raw)
  await locate()
  await button('保存').click()
  await page.getByText('章节已保存').waitFor()
  await page.context().close()
  page = await device()
  track(page)
  await open()
  assert.equal(await editor().inputValue(), raw)
  await button('故事理解').click()
  await button('内容分类').click()
  await locate()
  const restored = await send(path)
  assert.equal(restored.raw_text, raw)
  assert.equal(restored.source_classifications.find(row => row.start === second).question, '第二次是否为回声？')
  assert.equal(restored.source_classifications.find(row => row.excerpt === lines[4]).question, '旧屋在哪一岸？')
  assert.ok(!restored.source_classifications.find(row => row.start === raw.indexOf('黑衣人：')).question)
  assert.ok(restored.source_classifications.find(row => row.excerpt === lines[10]).needs_review)
  assert.deepEqual(restored.understanding.events, facts.events)
  const records = await send(path + '/history')
  assert.deepEqual(records.slice(0, 3).map(row => row.raw_text), [raw, moved, raw])
  assert.equal(records[0].understanding.classifications.find(row => row.excerpt === lines[4]).question, '旧屋在哪一岸？')
  assert.ok(!records[2].understanding.classifications.find(row => row.excerpt === lines[4]).question)
  assert.deepEqual(await calls(), received)
} finally {
  await cleanup()
}
