import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const raw = '林渡把钥匙交给江涛，林渡把眼镜交给阿旧。江涛把钥匙交给阿旧。阿旧把钥匙和眼镜一并交还林渡。林渡抛来钥匙，江涛接住；林渡抛来眼镜，江涛没有接住。阿旧与江涛共同搬运柜门。林渡递出眼镜，阿旧拒收。林渡把眼镜暂放桌上。工程师在车间外。林渡把工程师的眼镜递给阿旧。阿旧误以为眼镜属于林渡。林渡澄清眼镜属于工程师。'
const identities = ['林渡', '钥匙', '江涛', '眼镜', '阿旧', '柜门', '工程师'].map((name, i) => ({
  unit: 1, name, excerpt: ['林渡把钥匙交给江涛', '钥匙交给江涛', '交给江涛', '眼镜交给阿旧', '眼镜交给阿旧', '柜门', '工程师在车间外'][i],
  reason: '直接出现', attributes: { kind: [1, 3, 5].includes(i) ? 'object' : 'person' },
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
  name === '柜门' ? [] : Array.from(raw.matchAll(new RegExp(name, 'g')), (_, n) => ({
    excerpt: name, occurrence: n + 1, role: '提及', targets: [i], certainty: '已确定',
    reason: '原称谓重现', evidence: [excerpt],
  })))
const delivery = (excerpt, action, result, giver, recipient, ...items) => ({
  ...event(excerpt, action, { [recipient]: '接收方', ...Object.fromEntries(items.map(name => [name, '被递交物'])), [giver]: '递交者' }),
  outcome: { excerpt: result, start: raw.indexOf(excerpt) + excerpt.indexOf(result) },
})
const events = [
  delivery('林渡把钥匙交给江涛', '交给', '交给江涛', '林渡', '江涛', '钥匙'),
  delivery('林渡把眼镜交给阿旧', '交给', '交给阿旧', '林渡', '阿旧', '眼镜'),
  delivery('江涛把钥匙交给阿旧', '交给', '交给阿旧', '江涛', '阿旧', '钥匙'),
  delivery('阿旧把钥匙和眼镜一并交还林渡', '交还', '一并交还林渡', '阿旧', '林渡', '眼镜', '钥匙'),
  delivery('林渡抛来钥匙，江涛接住', '抛来', '接住', '林渡', '江涛', '钥匙'),
  delivery('林渡抛来眼镜，江涛没有接住', '抛来', '没有接住', '林渡', '江涛', '眼镜'),
  event('阿旧与江涛共同搬运柜门', '搬运', { 江涛: '搬运者', 柜门: '搬运物', 阿旧: '搬运者' }),
  delivery('林渡递出眼镜，阿旧拒收', '递出', '拒收', '林渡', '阿旧', '眼镜'),
  { ...event('林渡把眼镜暂放桌上', '暂放', { 林渡: '放置者', 眼镜: '放置物' }), outcome: quote('暂放桌上') },
  delivery('林渡把工程师的眼镜递给阿旧', '递给', '递给阿旧', '林渡', '阿旧', '眼镜'),
]
// 同时递交“没有接住”和“拒收”的错误转移，只有实际交付的三件可以生效。
for (const i of [0, 4, 5, 7, 9]) {
  const [recipient, item, giver] = events[i].participants
  events[i].transfer = { giver: giver.start, recipient: recipient.start, item: item.start }
}
const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'chapter-deliveries-', port: 15320, apiPort: 18320,
  env: { JELLYFISH_SOURCE_AGENT: '1', CANVAS_BROWSER_ANALYSIS: JSON.stringify({ identities }),
    CANVAS_BROWSER_CLASSIFICATIONS: JSON.stringify({ classifications: [{ excerpt: raw, category: '剧情正文' }] }),
    CANVAS_BROWSER_REFERENCES: JSON.stringify(references), CANVAS_BROWSER_FACTS: JSON.stringify({ events: events.slice(0, 9) }),
    CANVAS_BROWSER_RECHECK_FACTS: JSON.stringify({ events }) },
})
try {
  const page = await device()
  const { send } = storyboardRequests(page)
  const button = name => page.getByRole('button', { name, exact: true })
  const url = origin + '/projects/canvas-project?tab=chapters'
  await page.goto(url)
  await button(/新建章节/).click()
  await page.getByRole('radio', { name: '已有章节内容' }).check()
  await page.getByRole('textbox', { name: '章节名称', exact: true }).fill('多物件交接')
  await page.getByRole('textbox', { name: '章节原文', exact: true }).fill(raw)
  const created = page.waitForResponse(r => r.url().endsWith('/chapters') && r.request().method() === 'POST')
  await button('创建并继续').click()
  const chapter = studio + '/chapters/' + (await (await created).json()).data.id
  const open = async () => {
    await page.goto(url)
    await button(/多物件交接 · 编辑章节/).click()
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
  await button('自动身份 7').waitFor()
  await analyze('逐处指代')
  const first = await analyze('分析剧情事实')
  assert.equal(first.events.length, 9)
  await button('保存').click()
  await page.getByText('章节已保存').waitFor()
  const [record] = await send(chapter + '/history')
  await open()
  const { events: rows } = await analyze('分析剧情事实')
  assert.equal(rows.length, 10, JSON.stringify(rows.map(row => row.excerpt)))
  await button('剧情事实').click()
  assert.deepEqual(rows.flatMap((row, i) => row.transfer ? [i] : []), [0, 4, 9])
  const glasses = button('眼镜 · 林渡结束持有 · 阿旧开始持有')
  await glasses.waitFor({ timeout: 3000 })
  const title = page.getByRole('textbox', { name: '章节名称', exact: true })
  await title.fill('交接 · 暂未保存')
  const impact = page.getByText('撤销本轮剧情事实分析，恢复此前的事件、关系和待查事项。')
  await impact.waitFor({ timeout: 3000 })
  await page.getByText('事件 10 → 9', { exact: true }).waitFor({ timeout: 3000 })
  const undo = page.waitForRequest(r => r.method() === 'PATCH' && r.postDataJSON().undo_fact_task_id)
  await button('撤销分析结果').click()
  await glasses.waitFor({ state: 'hidden', timeout: 5000 })
  assert.equal(await title.inputValue(), '交接 · 暂未保存')
  assert.equal((await send(chapter)).title, '多物件交接')
  await title.fill('多物件交接')
  const body = (await undo).postDataJSON()
  assert.deepEqual((await send(chapter, body, 'PATCH')).understanding.events, first.events)
  assert.equal((await page.request.patch(chapter, { data: { ...body, request_id: crypto.randomUUID(),
    expected_basis_version: (await send(chapter)).basis_version } })).status(), 409)
  await button('保存').click()
  await page.getByText('章节已保存').waitFor()
  assert.deepEqual((await send(chapter)).understanding.events, first.events)
  await open()
  await button('剧情事实').click()
  await glasses.waitFor({ state: 'hidden' })
  await analyze('分析剧情事实')
  await glasses.waitFor()
  const recipients = rows.slice(0, 4).map(row => {
    const names = role => row.participants.filter(person => person.role === role).map(person => person.name).sort()
    return [names('递交者'), names('被递交物'), names('接收方')]
  })
  assert.deepEqual(recipients, [
    [['林渡'], ['钥匙'], ['江涛']],
    [['林渡'], ['眼镜'], ['阿旧']],
    [['江涛'], ['钥匙'], ['阿旧']],
    [['阿旧'], ['眼镜', '钥匙'], ['林渡']],
  ])
  await button('保存').click()
  await page.getByText('章节已保存').waitFor()
  assert.deepEqual((await send(chapter)).understanding.events, rows)
  await open()
  await button('剧情事实').click()
  await glasses.waitFor()
  assert.equal((await send(chapter)).understanding.relations?.length ?? 0, 0)
  const filter = page.getByRole('combobox', { name: '按参与者查看行动' })
  const results = page.getByRole('button', { name: /^结果 · / })
  for (const [name, outcomes] of [
    ['钥匙', ['交给江涛', '交给阿旧', '一并交还林渡', '接住']],
    ['眼镜', ['交给阿旧', '一并交还林渡', '没有接住', '拒收', '暂放桌上', '递给阿旧']],
    ['柜门', []],
  ]) {
    await filter.click()
    await page.locator('.ant-select-item-option-content').filter({ hasText: name }).click()
    assert.deepEqual(await results.allTextContents(), outcomes.map(word => '结果 · ' + word))
  }
  await button(/江涛（搬运者）/).waitFor()
  await button(/阿旧（搬运者）/).waitFor()
  await button(/柜门（搬运物）/).click()
  assert.equal(await page.getByRole('textbox', { name: '章节原文', exact: true }).evaluate(el => el.selectionStart), raw.indexOf('柜门'))
  await button('版本历史').click()
  await button(new RegExp('比较记录 #' + record.id + ' ·')).click()
  await button('整条恢复到草稿').click()
  await button('保存').click()
  await page.getByText('章节已保存').waitFor()
  assert.deepEqual((await send(chapter)).understanding.events, first.events)
  await open()
  await button('剧情事实').click()
  await glasses.waitFor({ state: 'hidden' })
  assert.equal(await button('钥匙 · 林渡结束持有 · 江涛开始持有').count(), 2)
  const change = { source: first.events[0].transfer.ended, target: rows[9].transfer.started, reason: '阿旧就是林渡' }
  const preview = await send(chapter + '/identity-preview', { identity_changes: [change] })
  assert.equal(preview.understanding.events[0].transfer.ended, change.target)
  assert.deepEqual(preview.understanding.events[4].transfer, preview.understanding.events[0].transfer)
  const conflict = await send(chapter + '/identity-preview', { identity_changes: [{ ...change, target: first.events[0].transfer.started }] })
  assert.equal(conflict.understanding.events[0].needs_review, true)
  assert.deepEqual(conflict.understanding.events[0].transfer, first.events[0].transfer)
  await button('待核对').click()
  const recipient = page.locator('section.chapter-classification').filter({
    has: page.locator('blockquote').filter({ hasText: '江涛 · 江涛' }),
  }).first()
  await recipient.getByText('查看依据与反证').click({ timeout: 3000 })
  await recipient.getByLabel('仅此处指向').selectOption({ label: '阿旧' })
  const issue = page.locator('details').filter({ has: page.locator('summary', { hasText: '指代与行动主体不一致' }) })
  await issue.locator('summary').click({ timeout: 3000 })
  assert.match(await issue.innerText(), /钥匙 · 林渡结束持有 · 江涛开始持有/)
  assert.doesNotMatch(await issue.innerText(), /眼镜交给阿旧/)
  const other = page.locator('section.chapter-classification').filter({
    has: page.locator('blockquote').filter({ hasText: '阿旧 · 阿旧' }),
  }).first()
  await other.getByText('查看依据与反证').click({ timeout: 3000 })
  await other.getByLabel('仅此处指向').selectOption({ label: '江涛' })
  assert.equal(await issue.count(), 2)
  const swapped = issue.filter({ hasText: '林渡把眼镜交给阿旧' })
  await swapped.locator('summary').click({ timeout: 3000 })
  assert.match(await swapped.innerText(), /接收方 · 阿旧 · → · 江涛/)
  assert.doesNotMatch(await swapped.innerText(), /开始持有/)
} finally {
  await cleanup()
}
