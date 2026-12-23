import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const name = 'AlexanderMontgomeryFitzgeraldWellingtonNorthumberlandConstantinopleBartholomew'
const restriction = '仅在本次展览期间的陈列室内有效，闭馆后立即解除，其余用途须另行确认。'.repeat(3)
const actions = Array.from({ length: 10 }, (_, i) => '林渡擦亮第' + (i + 1) + '块镜片')
const raw = name + '与学徒是合作伙伴。' + restriction + '夜深了。'.repeat(50) + '工程师和学徒站在一起，桌上有左镜和右镜。林渡把他的左镜递给阿旧。阿旧把那副镜递给林渡。阿旧说：东西已经交了。' + actions.join('。')
const identities = [name, '学徒', '左镜', '右镜', '林渡', '阿旧'].map((name, i) => ({
  unit: 1, name, excerpt: [name, '学徒是合作伙伴', '有左镜', '右镜', '林渡把', '递给阿旧'][i],
  reason: '直接出现', attributes: { kind: [2, 3].includes(i) ? 'object' : 'person' },
}))
const quote = excerpt => ({ start: raw.indexOf(excerpt), excerpt })
const event = (excerpt, action, roles = {}) => ({
  ...quote(excerpt), action, nature: '实际发生', layer: '现实', story_time: '待定', audience: '可见',
  participants: Object.entries(roles).map(([word, role]) => ({
    identity_id: identities.findIndex(item => item.name === word), role,
    start: raw.indexOf(excerpt) + excerpt.indexOf(word), excerpt: word,
  })),
})
const references = identities.flatMap(({ name, excerpt }, i) =>
  Array.from(raw.matchAll(new RegExp(name, 'g')), (_, n) => ({
    excerpt: name, occurrence: n + 1, role: '提及', targets: [i], certainty: '已确定',
    reason: '原称谓重现', evidence: [excerpt],
  })).slice(i < 2 ? 1 : 0))
const delivery = (excerpt, action, result, giver, recipient, ...items) => ({
  ...event(excerpt, action, { [recipient]: '接收方', ...Object.fromEntries(items.map(name => [name, '被递交物'])), [giver]: '递交者' }),
  outcome: { excerpt: result, start: raw.indexOf(excerpt) + excerpt.indexOf(result) },
})
references.push(
  { excerpt: '他', role: '主体', targets: [0, 1], certainty: '多候选', reason: '两人都可能', evidence: ['工程师和学徒',
    { excerpt: name, occurrence: 1, purpose: '反证', condition: '如果工程师已经离开' },
    { excerpt: '东西已经交了', occurrence: 1, purpose: '反证', condition: '如果交接发生在昨日' }] },
  { excerpt: '那副镜', role: '客体', targets: [2, 3], certainty: '多候选', reason: '未说明哪一副', evidence: ['左镜和右镜'] },
)
const events = [
  delivery('林渡把他的左镜递给阿旧', '递给', '递给阿旧', '林渡', '阿旧', '左镜'),
  delivery('阿旧把那副镜递给林渡', '递给', '递给林渡', '阿旧', '林渡', '那副镜'),
  { ...event('阿旧说：东西已经交了', '说', { 阿旧: '原说话者' }),
    statement: { ...quote('东西已经交了'), scope: '本章', channel: '对话', stance: '肯定' } },
]
events[1].participants[1].identity_id = 2
for (const row of events.slice(0, 2)) {
  const [recipient, item, giver] = row.participants
  row.transfer = { giver: giver.start, recipient: recipient.start, item: item.start }
}
for (const text of actions) events.push(event(text, '擦亮', { 林渡: '行动者' }))
const waits = [{ ...quote(events[0].excerpt), need: '关系', anchor: quote('他') }]
const relations = [
  { code: 'partner', source: 0, target: 1, ...quote(name + '与学徒是合作伙伴'), scope: '本章', restriction }]
const { api, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'chapter-fact-layouts-', port: 25663, apiPort: 28663,
  env: { JELLYFISH_SOURCE_AGENT: '1', CANVAS_BROWSER_ANALYSIS: JSON.stringify({ identities }),
    CANVAS_BROWSER_CLASSIFICATIONS: JSON.stringify({ classifications: [{ excerpt: raw, category: '剧情正文' }] }),
    CANVAS_BROWSER_FACT_SEARCHES: JSON.stringify([raw.length, raw.length + 1].map(offset => ({ query: '镜', offset }))),
    CANVAS_BROWSER_REFERENCES: JSON.stringify(references), CANVAS_BROWSER_FACTS: JSON.stringify({ events, relations, waits }),
    CANVAS_BROWSER_RECHECK_FACTS: JSON.stringify({ events, relations, waits }) },
})
async function prepare() {
  const page = await device()
  const { send } = storyboardRequests(page)
  const button = name => page.getByRole('button', { name, exact: true })
  const url = origin + '/projects/canvas-project?tab=chapters'
  await page.goto(url)
  await button(/新建章节/).click()
  await page.getByRole('radio', { name: '已有章节内容' }).check()
  await page.getByRole('textbox', { name: '章节名称', exact: true }).fill('长文核对')
  await page.getByRole('textbox', { name: '章节原文', exact: true }).fill(raw)
  const created = page.waitForResponse(r => r.url().endsWith('/chapters') && r.request().method() === 'POST')
  await button('创建并继续').click()
  assert.ok((await (await created).json()).data.id)
  const open = async () => {
    await page.goto(url)
    await button(/长文核对 · 编辑章节/).click()
    await button('故事理解').click()
  }
  const analyze = async name => {
    if (!await button(name).isVisible()) await button('分析设置').click()
    const receipt = page.waitForResponse(r => r.url().endsWith('/analysis/tasks'))
    await button(name).click()
    const task = (await (await receipt).json()).data.task_id
    await button('取消分析').waitFor({ state: 'hidden' })
    const result = await send(api + '/api/v1/film/tasks/' + task + '/result')
    assert.equal(result.status, 'succeeded', result.error)
    return result.result
  }
  await open()
  await button('内容分类').click()
  await analyze('仅内容分类')
  await button('故事身份').click()
  await analyze('仅全文身份')
  await button('自动身份 6').waitFor()
  const refs = await analyze('逐处指代')
  assert.ok(refs.references.some(row => row.excerpt === '他' && row.certainty === '多候选'))
  await button('保存').click()
  await page.getByText('章节已保存').waitFor()
  await page.close()
}
async function check(width, height, theme, language) {
  const page = await device({ viewport: { width, height }, hasTouch: true })
  const key = [width + 'x' + height, theme, language].join('-')
  console.log(key)
  await page.addInitScript(({ theme, language }) => {
    localStorage.setItem('jellyfish_appearance', theme)
    localStorage.setItem('jellyfish_language', language)
  }, { theme, language })
  const button = name => page.getByRole('button', { name, exact: true })
  const results = page.getByRole('complementary', { name: /理解结果|Source understanding results/ })
  const { send } = storyboardRequests(page)
  try {
    const readable = async control => {
      await control.scrollIntoViewIfNeeded()
      assert.ok(await control.evaluate(el => {
        const box = el.getBoundingClientRect()
        return box.left >= 0 && box.right <= innerWidth + 1 && box.width > 0 &&
          el.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2))
      }), 'feedback covered or outside the viewport')
    }
    await page.goto(origin + '/projects/canvas-project?tab=chapters')
    await button(/长文核对 · (编辑章节|Edit chapter)/).tap()
    const input = page.locator('textarea[aria-label="章节原文"],textarea[aria-label="Chapter source"]')
    await input.focus()
    await input.evaluate(el => el.setSelectionRange(0, 4))
    await button(/^(故事理解|Story understanding)$/).tap()
    await button(/^(剧情事实|Story facts)$/).tap()
    await readable(page.getByText(/暂无对应行动|No matching actions/))
    if (width <= 1024) await button(/^(原文|Source)$/).tap()
    await input.press('ArrowLeft')
    if (width <= 1024) await button(/^(结果|Result)$/).tap()
    const analyze = button(/^(分析剧情事实|Analyze story facts)$/)
    if (!await analyze.isVisible()) await button(/^(分析设置|Analysis settings)$/).tap()
    const receipt = page.waitForResponse(r => r.url().endsWith('/analysis/tasks'))
    await analyze.tap()
    const task = (await (await receipt).json()).data.task_id
    const cancel = button(/^(取消分析|Cancel analysis)$/)
    await cancel.waitFor()
    await cancel.waitFor({ state: 'hidden' })
    const result = await send(api + '/api/v1/film/tasks/' + task + '/result')
    assert.equal(result.status, 'succeeded', result.error)
    assert.equal(result.result.goal.complete, false)
    assert.deepEqual([...result.result.budget.search_results].sort(), ['无权访问', '查询失败'])
    for (const text of [/查询失败，请重新查阅|Query failed/, /无权查证|Access denied/, /本次目标未完成|Goal incomplete/]) {
      await readable(results.getByText(text))
    }
    assert.equal(await button('擦亮').count(), actions.length)
    assert.ok((await results.innerText()).includes(restriction))
    assert.ok(await results.evaluate(el => el.scrollWidth <= el.clientWidth + 1))
    const keyboard = theme === 'solid'
    const activate = async control => {
      await control.scrollIntoViewIfNeeded()
      if (keyboard) await control.press('Enter')
      else await control.tap()
    }
    const selection = () => input.evaluate(el => [el.selectionStart, el.value.slice(el.selectionStart, el.selectionEnd)])
    const focused = async control => page.waitForFunction(el => el === document.activeElement, await control.elementHandle(), { timeout: 1800 })
    const position = control => control.evaluate(el => Math.round(el.getBoundingClientRect().top))
    await activate(button(/左镜 · 林渡(结束持有| stopped holding)/))
    assert.deepEqual(await selection(), [raw.indexOf('递给阿旧'), '递给阿旧'])
    if (width <= 1024) await activate(button(/^(结果|Result)$/))
    await activate(button(/^(待核对|Pending review) · (关系|Relationship) · 他$/))
    const queue = results.getByRole('region', { name: /当前疑问|Open questions/ })
    const detail = queue.locator('details[open]')
    assert.match(await detail.innerText(), /原判|Original reading/)
    assert.match(await detail.innerText(), /本次待核对|Proposed reading for review/)
    assert.ok((await detail.innerText()).includes(name))
    assert.ok(await results.evaluate(el => el.scrollWidth <= el.clientWidth + 1))
    const prior = await selection()
    for (const excerpt of [name, '东西已经交了']) {
      const trigger = detail.getByRole('button', { name: new RegExp('(反证|Counterevidence) · ' + excerpt) })
      await trigger.scrollIntoViewIfNeeded()
      const top = await position(trigger)
      await activate(trigger)
      assert.deepEqual(await selection(), [raw.indexOf(excerpt), excerpt])
      await activate(button(/返回判断|Return to judgment/))
      await focused(trigger)
      assert.deepEqual(await selection(), prior)
      assert.ok(Math.abs(await position(trigger) - top) < 2)
    }
    await activate(detail.getByRole('button', { name: /^(暂缓|Defer)$/ }))
    await focused(queue.getByRole('button', { name: /^(继续核对|Continue review)$/ }))
    await activate(button(/^(剧情事实|Story facts)$/))
    const relation = results.locator('details').filter({ hasText: /处理判断|Review decision/ })
    const event = results.locator('details').filter({ hasText: /处理事件|Review event/ }).first()
    await activate(event.locator('summary'))
    const note = event.getByRole('textbox', { name: /决定理由|Reason for decision/ })
    await note.fill('保留尚未提交的另一条意见')
    await activate(relation.locator('summary'))
    await relation.getByRole('combobox').selectOption({ label: language === 'en-US' ? 'Defer' : '暂缓' })
    await relation.getByRole('textbox', { name: /决定理由|Reason for decision/ }).fill('需确认合作范围')
    assert.ok((await relation.innerText()).includes(restriction))
    assert.match(await relation.innerText(), /暂停原判自动使用|Suspend automatic use/)
    await activate(button(new RegExp(name + '与学徒是合作伙伴')))
    assert.deepEqual(await selection(), [0, name + '与学徒是合作伙伴'])
    await activate(button(/返回判断|Return to judgment/))
    const apply = relation.getByRole('button', { name: /采用本章决定|Apply chapter decision/ })
    await activate(apply)
    const undo = button(/^(撤回待保存决定|Discard unsaved decision)$/)
    if (width > 1024) {
      const source = await input.boundingBox()
      assert.ok(source.x + source.width <= (await results.boundingBox()).x, 'source and results must remain side by side')
    }
    await focused(undo)
    await readable(undo)
    assert.equal(await note.inputValue(), '保留尚未提交的另一条意见')
    assert.deepEqual(await selection(), prior)
    assert.equal(await input.inputValue(), raw)
    assert.ok(await results.evaluate(el => el.scrollWidth <= el.clientWidth + 1))
    console.log('PASS', key, keyboard ? 'keyboard' : 'touch', task, 'empty, processing, blocked, comparison, return x3, defer, focus, note')
  } catch (error) {
    console.error('FAILED', key)
    console.error((await page.locator('body').innerText()).slice(-1400))
    throw error
  } finally { await page.close() }
}
const sizes = [
  [375, 768], [683, 384], [768, 800], [1024, 440], [390, 844],
  [767, 800], [1024, 768], [1366, 768], [1440, 900], [1920, 1080],
]
try {
  await prepare()
  for (const [width, height] of sizes) {
    for (const theme of ['solid', 'mist']) {
      for (const language of ['en-US', 'zh-CN']) await check(width, height, theme, language)
    }
  }
} finally { await cleanup() }
